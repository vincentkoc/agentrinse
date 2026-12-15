import { readdir, readFile, readlink } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";

import { isPathInside } from "./safety.js";

import { runBoundedCommand } from "./bounded-command.js";

const DEFAULT_PROCESS_OWNERSHIP_TIMEOUT_MS = 10_000;
const DEFAULT_PROCESS_OWNERSHIP_MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

export type ProcessPathMatch = {
  pid: number;
  source: "cwd" | "fd";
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

// A same-user snapshot can identify holders of already protected checkouts.
// It cannot substitute for the target-selected check required for removal.
export async function openWorktreeDirectories(
  paths: string[],
  options: ProcessOwnershipOptions = {},
): Promise<Map<string, ProcessPathMatch[]> | undefined> {
  if (!paths.length) return;
  const inspection = await collectLsofInspection(paths[0]!, "user", options);
  if (inspection.status !== "complete") return;
  const roots = new Set(paths);
  const matches = new Map<string, ProcessPathMatch[]>();
  for (const { pid, descriptor, path } of inspection.records) {
    if (!path || !isAbsolute(path)) continue;
    for (let parent = resolve(path); parent !== dirname(parent); parent = dirname(parent)) {
      if (!roots.has(parent)) continue;
      const list = matches.get(parent) ?? [];
      list.push({ pid, source: descriptor === "cwd" ? "cwd" : "fd", path });
      matches.set(parent, list);
    }
  }
  return matches;
}

function isGone(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    ["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "")
  );
}

async function readProcessUid(statusPath: string): Promise<number | undefined> {
  const status = await readFile(statusPath, "utf8");
  const uidLine = status.split("\n").find((line) => line.startsWith("Uid:"));
  const uid = uidLine?.split(/\s+/)[1];
  return uid === undefined ? undefined : Number.parseInt(uid, 10);
}

async function inspectLinux(
  target: string,
  options: ProcessOwnershipOptions,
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
  let incomplete = false;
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

    try {
      const processUid = await readProcessUid(resolve(processRoot, "status"));
      if (processUid !== uid) {
        continue;
      }

      const cwd = cleanProcLink(await readlink(resolve(processRoot, "cwd")));
      if (isPathInside(target, cwd)) {
        matches.push({ pid, source: "cwd", path: cwd });
      }

      const descriptors = await readdir(resolve(processRoot, "fd"));
      for (const descriptor of descriptors) {
        try {
          const path = cleanProcLink(await readlink(resolve(processRoot, "fd", descriptor)));
          if (isAbsolute(path) && isPathInside(target, path)) {
            matches.push({ pid, source: "fd", path });
          }
        } catch (error) {
          if (!isGone(error)) {
            incomplete = true;
          }
        }
      }
    } catch (error) {
      if (!isGone(error)) {
        incomplete = true;
      }
    }
  }

  if (matches.length > 0) {
    return { status: "busy", matches };
  }
  if (incomplete) {
    return inspectWithLsof(target, options);
  }
  return { status: "idle", matches: [] };
}

async function inspectWithLsof(
  target: string,
  options: ProcessOwnershipOptions,
  exact = false,
): Promise<ProcessOwnershipResult> {
  return ownershipFromLsofInspection(
    target,
    await collectLsofInspection(target, exact ? "file" : "tree", options),
  );
}

async function collectLsofInspection(
  target: string,
  selection: "user" | "file" | "tree",
  options: ProcessOwnershipOptions,
): Promise<LsofInspection> {
  try {
    const uid = options.uid ?? process.getuid?.();
    if (selection === "user" && uid === undefined)
      return { status: "unknown", reason: "Current user is unknown", scope: "host" };
    const args =
      selection === "user"
        ? ["-nP", "-F0pfn", "-a", "-d", "^txt,^mem", "-u", String(uid)]
        : ["-nP", "-F0pcfn", selection === "file" ? "--" : "+D", target];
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
    if (selection === "user" && "nonzero" in result)
      return { status: "unknown", reason: "Incomplete user process listing", scope: "host" };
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
    // A user-wide listing includes descriptors without names. Omit only their
    // empty name fields. Target-selected removal probes remain strict.
    const output = selection === "user" ? result.stdout.replaceAll("\0n\0", "\0") : result.stdout;
    const records = parseLsofFileRecords(output);
    if ("nonzero" in result && result.stdout !== "") {
      // macOS lsof +D can exit 1 even when it emits a verified holder. With
      // populated output, a nonzero exit establishes only concrete matches.
      const holders = records.filter(
        ({ path }) =>
          path !== undefined &&
          isAbsolute(path) &&
          (selection === "file" ? path === target : isPathInside(target, path)),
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

export async function findProcessesUsingPath(
  target: string,
  options: ProcessOwnershipOptions = {},
): Promise<ProcessOwnershipResult> {
  const platform = options.platform ?? process.platform;
  if (platform === "linux") {
    return inspectLinux(resolve(target), options);
  }
  if (platform === "darwin") {
    return inspectWithLsof(resolve(target), options);
  }
  return {
    status: "unknown",
    matches: [],
    reason: `process ownership is unsupported on ${platform}`,
    scope: "host",
  };
}

export async function findProcessesUsingFile(
  target: string,
  options: ProcessOwnershipOptions = {},
): Promise<ProcessOwnershipResult> {
  const platform = options.platform ?? process.platform;
  if (platform === "linux") {
    return inspectLinux(resolve(target), options);
  }
  if (platform === "darwin") {
    return inspectWithLsof(resolve(target), options, true);
  }
  return {
    status: "unknown",
    matches: [],
    reason: `process ownership is unsupported on ${platform}`,
    scope: "host",
  };
}
