import { readdir, readFile, readlink } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";

import { isPathInside } from "./safety.js";

import { runBoundedCommand } from "./bounded-command.js";
import { inspectWindowsProcessOwnership } from "./windows-process-ownership.js";

const DEFAULT_PROCESS_OWNERSHIP_TIMEOUT_MS = 10_000;
const DEFAULT_PROCESS_OWNERSHIP_MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

export type ProcessPathMatch = {
  pid: number;
  source: "cwd" | "exe" | "fd";
  path: string;
};

export type ProcessOwnershipResult =
  | { status: "idle"; matches: [] }
  | { status: "busy"; matches: ProcessPathMatch[] }
  | {
      status: "unknown";
      matches: ProcessPathMatch[];
      reason: string;
      scope?: "path" | "host";
    };

export type ProcessOwnershipOptions = {
  platform?: NodeJS.Platform;
  procRoot?: string;
  uid?: number;
  runLsof?: (target: string, args: string[]) => Promise<{ stdout: string; stderr: string }>;
  timeoutMs?: number;
  maxOutputBytes?: number;
};

export type LsofFileRecord = {
  pid: number;
  descriptor: string;
  path?: string;
};

type LsofInspection =
  | { status: "complete"; records: LsofFileRecord[] }
  | { status: "unknown"; reason: string; scope: "path" | "host" };

function cleanProcLink(value: string): string {
  return value.endsWith(" (deleted)") ? value.slice(0, -" (deleted)".length) : value;
}

export function parseLsofFileRecords(stdout: string): LsofFileRecord[] {
  if (stdout === "") {
    return [];
  }
  const fields = stdout.split("\0");
  const remainder = fields.pop();
  if (remainder !== "\n") {
    throw new Error("malformed lsof output: unterminated set");
  }

  const records: LsofFileRecord[] = [];
  let pid: number | undefined;
  let descriptor: string | undefined;
  let path: string | undefined;

  const incomplete = "lsof reported an incomplete file set";
  const finishFile = (): void => {
    if (pid !== undefined && descriptor !== undefined) {
      records.push({
        pid,
        descriptor,
        ...(path === undefined ? {} : { path }),
      });
    }
    descriptor = undefined;
    path = undefined;
  };

  // A process header without a file set cannot establish that the target is idle.
  const finishProcess = (): void => {
    if (pid !== undefined && descriptor === undefined) throw new Error(incomplete);
    finishFile();
  };

  for (const rawField of fields) {
    const field = rawField.startsWith("\n") ? rawField.slice(1) : rawField;
    if (field === "") {
      continue;
    }
    const tag = field[0];
    const value = field.slice(1);
    if (tag === "p") {
      finishProcess();
      if (!/^[1-9]\d*$/u.test(value)) {
        throw new Error("malformed lsof output: invalid process id");
      }
      pid = Number.parseInt(value, 10);
    } else if (tag === "f") {
      finishFile();
      if (pid === undefined || value === "") {
        throw new Error("malformed lsof output: invalid file descriptor");
      }
      // For these diagnostic FDs the NAME field contains an error, possibly with a private path.
      if (value === "err" || value === "NOFD") throw new Error(incomplete);
      descriptor = value;
    } else if (tag === "n") {
      if (pid === undefined || descriptor === undefined || value === "") {
        throw new Error("malformed lsof output: unowned path field");
      }
      path = value;
    } else if (tag !== "c") {
      throw new Error(`malformed lsof output: unexpected ${JSON.stringify(tag)} field`);
    }
  }
  finishProcess();
  return records;
}

function isGone(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    ["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "")
  );
}

async function readProcessStatus(statusPath: string) {
  const status = await readFile(statusPath, "utf8");
  const uid = status.match(/^Uid:\s+(\d+)\s/m)?.[1];
  return {
    uid: uid === undefined ? undefined : Number(uid),
    state: status.match(/^State:\s+(\w)/m)?.[1],
    singleThread: /^Threads:\s+1\s*$/m.test(status),
    kernelThread: /^Kthread:\s+1\s*$/m.test(status),
  };
}

async function inspectLinux(
  target: string,
  options: ProcessOwnershipOptions,
  exactFile: boolean,
): Promise<ProcessOwnershipResult> {
  const procRoot = options.procRoot ?? "/proc";
  const uid = options.uid ?? process.getuid?.();
  if (uid === undefined) {
    return {
      status: "unknown",
      matches: [],
      reason: "current user identity is unavailable",
      scope: "host",
    };
  }

  const matches: ProcessPathMatch[] = [];
  let incomplete: string | undefined;
  let missingCoverage: string | undefined;
  const matchesTarget = (path: string): boolean =>
    isAbsolute(path) && (exactFile ? path === target : isPathInside(target, path));
  const matchingProcPath = (value: string): string | undefined => {
    const path = cleanProcLink(value);
    // The kernel's deletion marker is also a valid literal filename suffix.
    // Prefer deleted-target provenance, but do not discard a matching raw path.
    return matchesTarget(path) ? path : matchesTarget(value) ? value : undefined;
  };
  // Read names only. procfs reports DT_UNKNOWN for a PID whose task is
  // exiting, and `withFileTypes` then lstat()s that entry; if the process is
  // already gone the whole readdir rejects with ENOENT. A vanished PID is
  // handled per entry below (isGone), and a numeric entry that is not a
  // process directory fails its status read with ENOTDIR, which marks the
  // scan incomplete instead of idle.
  const names = await readdir(procRoot);

  for (const name of names) {
    if (!/^\d+$/.test(name)) {
      continue;
    }

    const pid = Number.parseInt(name, 10);
    const processRoot = resolve(procRoot, name);
    const statusPath = resolve(processRoot, "status");
    const missingSources: string[] = [];
    const recordGap = (source: string): void => {
      incomplete ??= `Cannot inspect ${source} for Linux PID ${pid}. Cleanup remains blocked until process ownership can be checked.`;
    };

    try {
      const status = await readProcessStatus(statusPath);
      if (status.uid === undefined) recordGap("status UID");
      if (status.uid !== uid) {
        continue;
      }
    } catch (error) {
      if (!isGone(error)) {
        recordGap("status");
      }
      continue;
    }

    // These proc links can disappear or become unreadable independently. Keep
    // every observable holder even when another source cannot be inspected.
    for (const source of ["cwd", "exe"] as const) {
      try {
        const path = matchingProcPath(await readlink(resolve(processRoot, source)));
        if (path !== undefined) {
          matches.push({ pid, source, path });
        }
      } catch (error) {
        if (isGone(error)) missingSources.push(source);
        else recordGap(source);
      }
    }

    try {
      const descriptors = await readdir(resolve(processRoot, "fd"));
      for (const descriptor of descriptors) {
        try {
          const path = matchingProcPath(await readlink(resolve(processRoot, "fd", descriptor)));
          if (path !== undefined) {
            matches.push({ pid, source: "fd", path });
          }
        } catch (error) {
          if (!isGone(error)) {
            recordGap(`fd ${descriptor}`);
          }
        }
      }
    } catch (error) {
      if (isGone(error)) missingSources.push("fd");
      else recordGap("fd directory");
    }

    if (missingSources.length > 0) {
      let explained = false;
      try {
        const status = await readProcessStatus(statusPath);
        // A zombie leader can still have live threads. Only a sole zombie has
        // released all resources; PF_KTHREAD explains missing cwd/exe, not fd.
        explained =
          status.uid === uid &&
          status.singleThread &&
          (status.state === "Z" || (status.kernelThread && !missingSources.includes("fd")));
      } catch (error) {
        explained = isGone(error);
      }
      // pthread_exit can remove aggregate links while other threads retain the
      // target. lsof also skips zombie leaders, so an empty fallback is no proof.
      if (!explained)
        missingCoverage ??= `Linux PID ${pid} has unavailable ${missingSources.join("/")} information. Cleanup remains blocked until kernel status explains the missing entries or confirms process exit.`;
    }
  }

  if (matches.length > 0) {
    return { status: "busy", matches };
  }
  const reason = missingCoverage ?? incomplete;
  if (reason !== undefined) {
    // lsof +D requires a directory. Preserve the caller’s file selection on fallback.
    const fallback = await inspectWithLsof(target, options, exactFile);
    // Target selection can hide lsof's unreadable-file diagnostics as well as
    // zombie leaders. It may add holders, but cannot close a known procfs gap.
    return fallback.status === "busy"
      ? fallback
      : { status: "unknown", matches: [], reason, scope: "host" };
  }
  return { status: "idle", matches: [] };
}

async function inspectWithLsof(
  target: string,
  options: ProcessOwnershipOptions,
  exact: boolean,
): Promise<ProcessOwnershipResult> {
  return ownershipFromLsofInspection(target, await collectLsofInspection(target, exact, options));
}

async function collectLsofInspection(
  target: string,
  exact: boolean,
  options: ProcessOwnershipOptions,
): Promise<LsofInspection> {
  try {
    const args = exact ? ["-nP", "-F0pcfn", "--", target] : ["-nP", "-F0pcfn", "+D", target];
    const result = await (
      options.runLsof === undefined
        ? runBoundedCommand("lsof", args, {
            maxOutputBytes: options.maxOutputBytes ?? DEFAULT_PROCESS_OWNERSHIP_MAX_OUTPUT_BYTES,
            timeoutMs: options.timeoutMs ?? DEFAULT_PROCESS_OWNERSHIP_TIMEOUT_MS,
          })
        : options.runLsof(target, args)
    ).catch((error: { code?: string | number; stdout?: string; stderr?: string }) => {
      if (Number(error.code) === 1 && (error.stderr ?? "") === "") {
        return { stdout: error.stdout ?? "", stderr: "", nonzero: true };
      }
      throw error;
    });
    if (result.stderr !== "") {
      return {
        status: "unknown",
        reason: `lsof reported an incomplete scan: ${result.stderr.trim()}`,
        scope: /permission|not permitted|operation not permitted|access denied/iu.test(
          result.stderr,
        )
          ? "host"
          : "path",
      };
    }
    const records = parseLsofFileRecords(result.stdout);
    if ("nonzero" in result && result.stdout !== "") {
      // macOS lsof +D can exit 1 even when it emits a verified holder. With
      // populated output, a nonzero exit establishes only concrete matches.
      const holders = records.filter(
        ({ path }) =>
          path !== undefined &&
          isAbsolute(path) &&
          (exact ? path === target : isPathInside(target, path)),
      );
      return holders.length
        ? { status: "complete", records: holders }
        : {
            status: "unknown",
            reason: "lsof exited with status 1 without a verified holder",
            scope: "path",
          };
    }
    return { status: "complete", records };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const { code: errorCode } = error as { code?: string | number };
    const code = typeof errorCode === "string" ? errorCode.toUpperCase() : errorCode;
    return {
      status: "unknown",
      reason,
      scope:
        code === "ETIMEDOUT" || /timed out|timeout/iu.test(reason)
          ? "path"
          : code === "EPERM" || code === "EACCES" || code === "ENOENT"
            ? "host"
            : /permission|not permitted|operation not permitted|access denied/iu.test(reason)
              ? "host"
              : "path",
    };
  }
}

function ownershipFromLsofInspection(
  target: string,
  inspection: LsofInspection,
): ProcessOwnershipResult {
  if (inspection.status === "unknown") {
    return {
      status: "unknown",
      matches: [],
      reason: inspection.reason,
      scope: inspection.scope,
    };
  }
  const matches: ProcessPathMatch[] = [];
  for (const record of inspection.records) {
    matches.push({
      pid: record.pid,
      source: record.descriptor === "cwd" ? "cwd" : "fd",
      path: record.path ?? target,
    });
  }
  return matches.length > 0 ? { status: "busy", matches } : { status: "idle", matches: [] };
}

export function createProcessOwnershipProbe(
  options: ProcessOwnershipOptions = {},
): (target: string) => Promise<ProcessOwnershipResult> {
  const platform = options.platform ?? process.platform;
  if (platform !== "darwin") {
    return (target) => findProcessesUsingPath(target, options);
  }
  let unavailable: Extract<ProcessOwnershipResult, { status: "unknown" }> | undefined;
  return async (target) => {
    if (unavailable !== undefined) {
      return unavailable;
    }
    const result = await findProcessesUsingPath(target, options);
    if (result.status === "unknown" && result.scope === "host") {
      unavailable = result;
    }
    return result;
  };
}

async function inspectOwnership(
  target: string,
  options: ProcessOwnershipOptions,
  exactFile: boolean,
): Promise<ProcessOwnershipResult> {
  const platform = options.platform ?? process.platform;
  if (platform === "linux") {
    return inspectLinux(resolve(target), options, exactFile);
  }
  if (platform === "darwin") {
    return inspectWithLsof(resolve(target), options, exactFile);
  }
  if (platform === "win32") {
    return inspectWindowsProcessOwnership(target, exactFile, {
      timeoutMs: options.timeoutMs ?? DEFAULT_PROCESS_OWNERSHIP_TIMEOUT_MS,
    });
  }
  return {
    status: "unknown",
    matches: [],
    reason: `process ownership is unsupported on ${platform}`,
    scope: "host",
  };
}

export function findProcessesUsingPath(
  target: string,
  options: ProcessOwnershipOptions = {},
): Promise<ProcessOwnershipResult> {
  return inspectOwnership(target, options, false);
}

export function findProcessesUsingFile(
  target: string,
  options: ProcessOwnershipOptions = {},
): Promise<ProcessOwnershipResult> {
  return inspectOwnership(target, options, true);
}
