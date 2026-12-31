import type { Stats } from "node:fs";
import { lstat } from "node:fs/promises";
import { isAbsolute, join, sep } from "node:path";

import { readNames, type Directory } from "../../core/provider-file-names.js";

// https://code.claude.com/docs/en/env-vars documents CLAUDE_CODE_TMPDIR as a
// base that receives /claude-<uid>/ on Unix, defaulting to /tmp on macOS and
// os.tmpdir() elsewhere. Windows uses %TEMP%\claude\ and is not supported here.
export function claudeTempRoot(
  environment: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  uid: number | undefined = process.getuid?.(),
): string | undefined {
  if ((platform !== "darwin" && platform !== "linux") || uid === undefined) return undefined;
  const override = environment.CLAUDE_CODE_TMPDIR?.trim();
  const base = override || (platform === "darwin" ? "/tmp" : environment.TMPDIR?.trim() || "/tmp");
  return isAbsolute(base) ? join(base, "claude-" + uid) : undefined;
}

const projectSlug = /^-[A-Za-z0-9-]+$/u;
const sessionId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const scratchpadId = /^[0-9]{6,20}$/u;
// Bash background tasks write regular b<8>.output files. Subagent task
// entries are symlinks to transcripts under ~/.claude/projects and never match.
const bashTaskOutput = /^b[a-z0-9]{8}\.output$/u;

export type ClaudeTempSession =
  | { kind: "task-session"; slug: string; session: string; relativePath: string }
  | { kind: "scratchpad"; id: string; relativePath: string };

export function isClaudeProjectSlug(name: string) {
  return projectSlug.test(name);
}

export function isClaudeSessionId(name: string) {
  return sessionId.test(name);
}

export function isClaudeScratchpadId(name: string) {
  return scratchpadId.test(name);
}

export function claudeTaskOutputSession(relativePath: string) {
  const parts = relativePath.split(sep);
  if (
    parts.length !== 4 ||
    !projectSlug.test(parts[0]!) ||
    !sessionId.test(parts[1]!) ||
    parts[2] !== "tasks" ||
    !bashTaskOutput.test(parts[3]!)
  )
    return undefined;
  return { slug: parts[0]!, session: parts[1]! };
}

export type ClaudeTempRootSafety =
  | { status: "safe"; stats: Stats }
  | { status: "unsafe"; reason: string };

// Claude refuses a temp root that is not owned by the user with mode 0700.
// AgentRinse applies the same contract before enumerating it.
export async function inspectClaudeTempRoot(
  root: string,
  uid: number | undefined = process.getuid?.(),
  inspect: (path: string) => Promise<Stats> = lstat,
): Promise<ClaudeTempRootSafety> {
  const stats = await inspect(join(root, "."));
  if (!stats.isDirectory() || stats.isSymbolicLink())
    return { status: "unsafe", reason: "Claude temp root is not a directory" };
  if (uid === undefined || stats.uid !== uid)
    return { status: "unsafe", reason: "Claude temp root is not owned by the current user" };
  if ((stats.mode & 0o077) !== 0)
    return { status: "unsafe", reason: "Claude temp root is accessible to other users" };
  return { status: "safe", stats };
}

export type SessionActivity =
  | { status: "measured"; newestMtimeMs: number; entries: number }
  | { status: "unknown"; reason: string };

// A session is idle only when the folder, its direct children and every
// direct entry of tasks/ are older than the threshold. Any other shape,
// including a truncated listing, leaves the session protected.
export async function claudeSessionActivity(
  sessionPath: string,
  limit: number,
  open?: (path: string) => Promise<Directory>,
  inspect: (path: string) => Promise<Stats> = lstat,
  signal?: AbortSignal,
): Promise<SessionActivity> {
  const session = await inspect(sessionPath);
  if (!session.isDirectory() || session.isSymbolicLink())
    return { status: "unknown", reason: "session folder is not a directory" };
  let newest = session.mtimeMs;
  const children = await readNames(sessionPath, limit, open, signal);
  if (!children) return { status: "unknown", reason: "session folder listing was truncated" };
  let entries = children.length;
  for (const child of children) {
    signal?.throwIfAborted();
    const stats = await inspect(join(sessionPath, child));
    newest = Math.max(newest, stats.mtimeMs);
    if (child !== "tasks") continue;
    if (!stats.isDirectory() || stats.isSymbolicLink())
      return { status: "unknown", reason: "tasks is not a directory" };
    const tasks = await readNames(join(sessionPath, child), limit - entries, open, signal);
    if (!tasks) return { status: "unknown", reason: "tasks listing was truncated" };
    entries += tasks.length;
    for (const task of tasks) {
      signal?.throwIfAborted();
      newest = Math.max(newest, (await inspect(join(sessionPath, child, task))).mtimeMs);
    }
  }
  return { status: "measured", newestMtimeMs: newest, entries };
}
