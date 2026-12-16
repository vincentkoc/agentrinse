import { execFile, type ExecFileException } from "node:child_process";
import { lstat as fsLstat, statfs } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";

import type { OwnerDatabaseHook } from "../config/schema.js";
import {
  ownerDatabaseReportSchema,
  type OwnerDatabaseReport,
} from "../contracts/owner-db-maintenance.js";
import { sha256Json } from "./digest.js";

export const OWNER_HOOK_MAX_STDOUT_BYTES = 1024 * 1024;
export const OWNER_HOOK_MAX_RECORDED_STDERR_BYTES = 2048;
const OWNER_BLOCKER_DETAIL_BYTES = 512;

export type OwnerHookRunResult =
  | { kind: "exited"; exitCode: number; stdout: string; stderr: string }
  | { kind: "timeout"; stderr: string }
  | { kind: "output-exceeded"; stderr: string }
  | { kind: "signaled"; signal: string; stderr: string }
  | { kind: "aborted" }
  | { kind: "spawn-failed"; message: string };

export type OwnerHookRunner = (
  file: string,
  args: readonly string[],
  options: {
    timeoutMs: number;
    maxOutputBytes: number;
    env: NodeJS.ProcessEnv;
    signal?: AbortSignal | undefined;
  },
) => Promise<OwnerHookRunResult>;

/** Minimal lstat facts AgentRinse needs; node's Stats satisfies it. */
export type OwnerFileFacts = {
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
  uid: number;
  mode: number;
  dev: number;
  ino: number;
  size: number;
};

export type OwnerDatabaseDependencies = {
  runner?: OwnerHookRunner;
  lstat?: (path: string) => Promise<OwnerFileFacts>;
  currentUid?: () => number;
  availableBytes?: (path: string) => Promise<number>;
  environment?: NodeJS.ProcessEnv;
  /** Audit phase cancellation; kills a running report. Apply never passes one. */
  signal?: AbortSignal | undefined;
};

export type OwnerDatabaseRoot = { code: string; detail: string };

export type OwnerDatabaseLocalIdentity = {
  path: string;
  device: number;
  inode: number;
  bytes: number;
};

export type OwnerDatabaseAssessment = {
  hookId: string;
  hookDigest: string;
  database: string;
  confidence: "certain" | "unknown";
  roots: OwnerDatabaseRoot[];
  identity?: OwnerDatabaseLocalIdentity;
  report?: OwnerDatabaseReport;
  availableBytes?: number;
  requiredAvailableBytes?: number;
  ownerStderr?: string;
};

export function boundOwnerText(value: string, maxBytes = OWNER_HOOK_MAX_RECORDED_STDERR_BYTES) {
  const buffer = Buffer.from(value, "utf8");
  if (buffer.length <= maxBytes) return value;
  // Leave room for the marker and drop a possibly split trailing character.
  return `${buffer
    .subarray(0, maxBytes - 16)
    .toString("utf8")
    .replace(/�$/u, "")}...[truncated]`;
}

/** Digest of the normalized registration; any edit makes old plans stale. */
export function ownerHookDigest(hook: OwnerDatabaseHook): string {
  return sha256Json({
    id: hook.id,
    database: resolve(hook.database),
    command: hook.command,
    timeoutMs: hook.timeoutMs,
    minReclaimBytes: hook.minReclaimBytes,
    enabled: hook.enabled ?? true,
  });
}

/** Only PATH, HOME, and LANG reach the owner command. */
export function ownerHookEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {};
  for (const key of ["PATH", "HOME", "LANG"] as const) {
    const value = environment[key];
    if (value !== undefined) result[key] = value;
  }
  return result;
}

export const execFileOwnerHookRunner: OwnerHookRunner = (file, args, options) =>
  new Promise((resolvePromise) => {
    const child = execFile(
      file,
      [...args],
      {
        shell: false,
        cwd: "/",
        env: options.env,
        timeout: options.timeoutMs,
        maxBuffer: options.maxOutputBytes,
        killSignal: "SIGKILL",
        encoding: "utf8",
        windowsHide: true,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      },
      (error: ExecFileException | null, stdout: string, stderr: string) => {
        if (error === null) {
          resolvePromise({ kind: "exited", exitCode: 0, stdout, stderr });
          return;
        }
        if (error.name === "AbortError") {
          resolvePromise({ kind: "aborted" });
        } else if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
          resolvePromise({ kind: "output-exceeded", stderr });
        } else if (error.killed === true) {
          resolvePromise({ kind: "timeout", stderr });
        } else if (typeof error.code === "number") {
          resolvePromise({ kind: "exited", exitCode: error.code, stdout, stderr });
        } else if (typeof error.signal === "string") {
          resolvePromise({ kind: "signaled", signal: error.signal, stderr });
        } else {
          resolvePromise({ kind: "spawn-failed", message: error.message });
        }
      },
    );
    child.stdin?.end();
  });

async function defaultAvailableBytes(path: string): Promise<number> {
  const stats = await statfs(path);
  return Number(stats.bavail) * Number(stats.bsize);
}

function errorCode(error: unknown): string | undefined {
  return error instanceof Error && "code" in error
    ? String((error as NodeJS.ErrnoException).code)
    : undefined;
}

async function optionalLstat(
  read: (path: string) => Promise<OwnerFileFacts>,
  path: string,
): Promise<OwnerFileFacts | undefined> {
  try {
    return await read(path);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
}

function writableByOthers(mode: number): boolean {
  return (mode & 0o022) !== 0;
}

export async function checkOwnerExecutable(
  executable: string,
  dependencies: OwnerDatabaseDependencies = {},
): Promise<OwnerDatabaseRoot | undefined> {
  const read = dependencies.lstat ?? fsLstat;
  const uid = (dependencies.currentUid ?? (() => process.getuid?.() ?? -1))();
  const unsafe = (detail: string) => ({ code: "owner-db-executable-unsafe", detail });
  if (!isAbsolute(executable)) return unsafe("The owner command must be an absolute path.");
  const stats = await optionalLstat(read, executable);
  if (stats === undefined) return unsafe("The owner command does not exist.");
  if (stats.isSymbolicLink()) return unsafe("The owner command is a symlink.");
  if (!stats.isFile()) return unsafe("The owner command is not a regular file.");
  if (stats.uid !== uid && stats.uid !== 0)
    return unsafe("The owner command is owned by another user.");
  if (writableByOthers(stats.mode))
    return unsafe("The owner command is writable by group or other users.");
  if ((stats.mode & 0o111) === 0) return unsafe("The owner command is not executable.");
  const parent = await optionalLstat(read, dirname(executable));
  if (parent === undefined || parent.isSymbolicLink() || !parent.isDirectory())
    return unsafe("The owner command directory is not a real directory.");
  if (parent.uid !== uid && parent.uid !== 0)
    return unsafe("The owner command directory is owned by another user.");
  if (writableByOthers(parent.mode))
    return unsafe("The owner command directory is writable by group or other users.");
  return undefined;
}

export type OwnerDatabaseFileCheck =
  | { status: "ok"; identity: OwnerDatabaseLocalIdentity }
  | { status: "protected"; root: OwnerDatabaseRoot };

export async function checkOwnerDatabaseFile(
  database: string,
  dependencies: OwnerDatabaseDependencies = {},
): Promise<OwnerDatabaseFileCheck> {
  const read = dependencies.lstat ?? fsLstat;
  const uid = (dependencies.currentUid ?? (() => process.getuid?.() ?? -1))();
  const unsafe = (detail: string, code = "owner-db-database-unsafe") => ({
    status: "protected" as const,
    root: { code, detail },
  });
  if (!isAbsolute(database)) return unsafe("The registered database path must be absolute.");
  const stats = await optionalLstat(read, database);
  if (stats === undefined)
    return unsafe("The registered database does not exist.", "owner-db-database-missing");
  if (stats.isSymbolicLink()) return unsafe("The registered database is a symlink.");
  if (!stats.isFile()) return unsafe("The registered database is not a regular file.");
  if (stats.uid !== uid) return unsafe("The registered database is owned by another user.");
  if (writableByOthers(stats.mode))
    return unsafe("The registered database is writable by group or other users.");
  const journal = await optionalLstat(read, `${database}-journal`);
  if (journal !== undefined && (!journal.isFile() || journal.isSymbolicLink() || journal.size > 0))
    return unsafe(
      "A rollback journal is present; the owner must recover it first.",
      "database-hot-journal",
    );
  const wal = await optionalLstat(read, `${database}-wal`);
  if (wal !== undefined && (!wal.isFile() || wal.isSymbolicLink() || wal.size > 0))
    return unsafe(
      "The WAL contains data and must be checkpointed by the owner first.",
      "database-wal-not-empty",
    );
  return {
    status: "ok",
    identity: { path: database, device: stats.dev, inode: stats.ino, bytes: stats.size },
  };
}

function hookFailure(result: OwnerHookRunResult, timeoutMs: number): OwnerDatabaseRoot {
  switch (result.kind) {
    case "timeout":
      return {
        code: "owner-db-hook-timeout",
        detail: `The owner report did not finish within ${timeoutMs}ms.`,
      };
    case "output-exceeded":
      return {
        code: "owner-db-hook-failed",
        detail: "The owner report exceeded the 1 MiB output limit.",
      };
    case "signaled":
      return {
        code: "owner-db-hook-failed",
        detail: `The owner report ended with signal ${result.signal}.`,
      };
    case "aborted":
      return {
        code: "owner-db-hook-failed",
        detail: "The owner report was cancelled by the audit deadline.",
      };
    case "spawn-failed":
      return {
        code: "owner-db-hook-failed",
        detail: `The owner command could not start: ${boundOwnerText(result.message, 256)}`,
      };
    case "exited":
      return {
        code: "owner-db-hook-failed",
        detail: `The owner report exited with status ${result.exitCode}.`,
      };
  }
}

export function parseOwnerJson<T>(
  stdout: string,
  parse: (value: unknown) => { success: true; data: T } | { success: false },
): T | undefined {
  let value: unknown;
  try {
    value = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  const parsed = parse(value);
  return parsed.success ? parsed.data : undefined;
}

export function ownerIdentityMatches(
  reported: { path: string; device: number; inode: number; bytes: number },
  local: OwnerDatabaseLocalIdentity,
): boolean {
  return (
    isAbsolute(reported.path) &&
    resolve(reported.path) === resolve(local.path) &&
    reported.device === local.device &&
    reported.inode === local.inode &&
    reported.bytes === local.bytes
  );
}

/**
 * Runs every AgentRinse-owned check, then the owner's read-only report.
 * Collectors and revalidation share this so both apply the same gates.
 */
export async function assessOwnerDatabaseHook(
  hook: OwnerDatabaseHook,
  dependencies: OwnerDatabaseDependencies = {},
): Promise<OwnerDatabaseAssessment> {
  const database = resolve(hook.database);
  const base = { hookId: hook.id, hookDigest: ownerHookDigest(hook), database };
  const protectedResult = (
    roots: OwnerDatabaseRoot[],
    confidence: "certain" | "unknown",
    extra: Partial<OwnerDatabaseAssessment> = {},
  ): OwnerDatabaseAssessment => ({ ...base, confidence, roots, ...extra });

  let identity: OwnerDatabaseLocalIdentity;
  try {
    const executable = await checkOwnerExecutable(hook.command[0]!, dependencies);
    if (executable !== undefined) return protectedResult([executable], "certain");
    const file = await checkOwnerDatabaseFile(database, dependencies);
    if (file.status === "protected") return protectedResult([file.root], "certain");
    identity = file.identity;
  } catch (error) {
    return protectedResult(
      [
        {
          code: "owner-db-inspection-failed",
          detail: error instanceof Error ? error.message : String(error),
        },
      ],
      "unknown",
    );
  }

  const run = await (dependencies.runner ?? execFileOwnerHookRunner)(
    hook.command[0]!,
    [...hook.command.slice(1), "--report"],
    {
      timeoutMs: hook.timeoutMs,
      maxOutputBytes: OWNER_HOOK_MAX_STDOUT_BYTES,
      env: ownerHookEnvironment(dependencies.environment ?? process.env),
      signal: dependencies.signal,
    },
  ).catch((error: unknown): OwnerHookRunResult => ({
    kind: "spawn-failed",
    message: error instanceof Error ? error.message : String(error),
  }));
  const ownerStderr = "stderr" in run && run.stderr !== "" ? boundOwnerText(run.stderr) : undefined;
  const stderrFact = ownerStderr === undefined ? {} : { ownerStderr };
  if (run.kind !== "exited" || run.exitCode !== 0)
    return protectedResult([hookFailure(run, hook.timeoutMs)], "unknown", {
      identity,
      ...stderrFact,
    });

  const report = parseOwnerJson(run.stdout, (value) => ownerDatabaseReportSchema.safeParse(value));
  if (report === undefined)
    return protectedResult(
      [
        {
          code: "owner-db-report-invalid",
          detail: "The owner report is not one valid agentrinse-db-maintenance.v1 JSON object.",
        },
      ],
      "unknown",
      { identity, ...stderrFact },
    );

  // The owner must describe the exact file AgentRinse measured, before and after the report.
  let after: OwnerDatabaseFileCheck;
  try {
    after = await checkOwnerDatabaseFile(database, dependencies);
  } catch (error) {
    return protectedResult(
      [
        {
          code: "owner-db-inspection-failed",
          detail: error instanceof Error ? error.message : String(error),
        },
      ],
      "unknown",
      { identity, report },
    );
  }
  if (after.status === "protected") return protectedResult([after.root], "certain", { report });
  if (
    !ownerIdentityMatches(report.database, identity) ||
    !ownerIdentityMatches(report.database, after.identity)
  )
    return protectedResult(
      [
        {
          code: "owner-db-identity-mismatch",
          detail:
            "The owner report does not describe the registered database file AgentRinse measured.",
        },
      ],
      "certain",
      { identity, report },
    );
  if (report.reclaimableBytes > identity.bytes)
    return protectedResult(
      [
        {
          code: "owner-db-report-invalid",
          detail: "The owner reports more reclaimable bytes than the database contains.",
        },
      ],
      "unknown",
      { identity, report },
    );

  const roots: OwnerDatabaseRoot[] = [];
  let availableBytes: number | undefined;
  let requiredAvailableBytes: number | undefined;
  if (report.steps.includes("vacuum")) {
    requiredAvailableBytes = Math.max(report.requiredFreeBytes, 2 * identity.bytes);
    try {
      availableBytes = await (dependencies.availableBytes ?? defaultAvailableBytes)(
        dirname(database),
      );
    } catch (error) {
      roots.push({
        code: "owner-db-free-space-unknown",
        detail: error instanceof Error ? error.message : String(error),
      });
    }
    if (availableBytes !== undefined && availableBytes < requiredAvailableBytes)
      roots.push({
        code: "owner-db-free-space-insufficient",
        detail: `VACUUM needs ${requiredAvailableBytes} free bytes; ${availableBytes} are available.`,
      });
  }
  for (const blocker of report.blockers)
    roots.push({
      code: "owner-db-blocker",
      detail: boundOwnerText(blocker, OWNER_BLOCKER_DETAIL_BYTES),
    });
  if (!report.appliable)
    roots.push({
      code: "owner-db-not-appliable",
      detail: "The owner reports that maintenance cannot be applied now.",
    });
  if (report.reclaimableBytes < hook.minReclaimBytes)
    roots.push({
      code: "database-compaction-not-needed",
      detail: `Reclaimable bytes are below the registered ${hook.minReclaimBytes}-byte threshold.`,
    });

  return {
    ...base,
    confidence: roots.some((root) => root.code === "owner-db-free-space-unknown")
      ? "unknown"
      : "certain",
    roots,
    identity,
    report,
    ...(availableBytes === undefined ? {} : { availableBytes }),
    ...(requiredAvailableBytes === undefined ? {} : { requiredAvailableBytes }),
    ...stderrFact,
  };
}
