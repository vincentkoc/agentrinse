import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

import type { ProcessOwnershipResult } from "./process-ownership.js";
import {
  listWindowsResourceHolders,
  readWindowsReparseKind,
  type WindowsReparseKind,
  type WindowsRestartManagerResult,
} from "./windows-native.js";

export type WindowsOwnershipDependencies = {
  readReparse?: (path: string) => Promise<WindowsReparseKind>;
  listDirectory?: (path: string) => Promise<string[]>;
  listHolders?: (paths: readonly string[]) => Promise<WindowsRestartManagerResult>;
  maxEntries?: number;
};

const DEFAULT_MAX_ENTRIES = 100_000;

function unknown(reason: string): ProcessOwnershipResult {
  return { status: "unknown", matches: [], reason, scope: "path" };
}

/**
 * Collects the target and every entry below it without following reparse points.
 * Windows keeps a process's current directory open, so registering directories
 * also detects processes whose working directory lies inside the target.
 */
async function collectResources(
  target: string,
  exact: boolean,
  dependencies: WindowsOwnershipDependencies,
): Promise<{ status: "complete"; paths: string[] } | { status: "unknown"; reason: string }> {
  const readReparse = dependencies.readReparse ?? readWindowsReparseKind;
  const listDirectory = dependencies.listDirectory ?? ((path: string) => readdir(path));
  const maxEntries = dependencies.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const rootKind = await readReparse(target);
  if (rootKind.kind === "missing") return { status: "unknown", reason: `${target} is missing` };
  if (rootKind.kind === "unknown") return { status: "unknown", reason: rootKind.reason };
  const paths = [target];
  if (exact || rootKind.kind !== "none") return { status: "complete", paths };

  const pending = [target];
  while (pending.length > 0) {
    const directory = pending.pop()!;
    let names: string[];
    try {
      names = await listDirectory(directory);
    } catch (error) {
      // Files are registered too; listing a file fails with ENOTDIR, which is expected.
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOTDIR") continue;
      return {
        status: "unknown",
        reason: `could not list ${directory}: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    for (const name of names) {
      const path = join(directory, name);
      if (paths.length >= maxEntries) {
        return {
          status: "unknown",
          reason: `ownership scan of ${target} exceeded ${maxEntries} entries`,
        };
      }
      const kind = await readReparse(path);
      if (kind.kind === "missing") continue;
      if (kind.kind === "unknown") return { status: "unknown", reason: kind.reason };
      paths.push(path);
      // Never descend through junctions, symlinks, mount points, or other reparse points.
      if (kind.kind === "none") pending.push(path);
    }
  }
  return { status: "complete", paths };
}

export async function inspectWindowsProcessOwnership(
  target: string,
  exact: boolean,
  dependencies: WindowsOwnershipDependencies = {},
): Promise<ProcessOwnershipResult> {
  try {
    const resolvedTarget = resolve(target);
    const resources = await collectResources(resolvedTarget, exact, dependencies);
    if (resources.status === "unknown") return unknown(resources.reason);
    const holders = await (dependencies.listHolders ?? listWindowsResourceHolders)(resources.paths);
    if (holders.status === "unknown") return unknown(holders.reason);
    const pids = [...new Set(holders.pids)].sort((left, right) => left - right);
    if (pids.length === 0) return { status: "idle", matches: [] };
    return {
      status: "busy",
      matches: pids.map((pid) => ({ pid, source: "fd", path: resolvedTarget })),
    };
  } catch (error) {
    return unknown(error instanceof Error ? error.message : String(error));
  }
}
