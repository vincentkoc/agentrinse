import type { Dirent } from "node:fs";
import { lstat, opendir } from "node:fs/promises";
import { join } from "node:path";

import { ompLog } from "../rules/omp/process-log.js";
import { geminiBackgroundPid } from "../rules/gemini/background-log.js";
import { probePid } from "./process-identity.js";
import { keepDatedLogs, newestDatedLogs } from "../rules/opencode/dated-logs.js";

export type Directory = AsyncIterable<Dirent<string>> & { close(): Promise<void> };

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

async function closeDirectory(directory: Directory): Promise<void> {
  try {
    await directory.close();
  } catch (error) {
    if (!hasCode(error, "ERR_DIR_CLOSED")) throw error;
  }
}

export async function readNames(
  path: string,
  limit: number,
  open: (path: string) => Promise<Directory> = opendir,
  signal?: AbortSignal,
) {
  const directory = await open(path);
  const names: string[] = [];
  try {
    for await (const entry of directory) {
      signal?.throwIfAborted();
      if (names.length === limit) return undefined;
      names.push(entry.name);
    }
  } finally {
    await closeDirectory(directory);
  }
  return names.sort((a, b) => a.localeCompare(b));
}

// A detached command may outlive Gemini. A reused or inaccessible PID
// conservatively keeps the log, even when it has no current open handles.
export function processLogInactive(name: string, owner: "gemini" | "omp"): boolean {
  const pid = owner === "omp" ? ompLog(name)?.pid : geminiBackgroundPid(name);
  return pid !== undefined && probePid(pid) === "dead";
}

export async function openCodeLogFloor(directory: string, names: readonly string[], now: Date) {
  const retained = newestDatedLogs(names, now.getTime());
  if (retained.length < keepDatedLogs) return undefined;
  // An alias or directory cannot stand in for a log in the retained set.
  for (const name of retained) {
    const stat = await lstat(join(directory, name));
    if (!stat.isFile() || stat.nlink !== 1) return undefined;
  }
  return retained[0];
}
