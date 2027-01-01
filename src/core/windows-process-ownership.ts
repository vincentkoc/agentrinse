import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

import type { ProcessOwnershipResult } from "./process-ownership.js";
import {
  listWindowsResourceHolders,
  readWindowsReparseKind,
  type WindowsReparseKind,
  type WindowsRestartManagerResult,
  probeWindowsDirectoryDeleteAccess,
  windowsEntryIsDirectory,
  type WindowsDirectoryUse,
} from "./windows-native.js";

export type WindowsOwnershipDependencies = {
  readReparse?: (path: string) => Promise<WindowsReparseKind>;
  listDirectory?: (path: string) => Promise<string[]>;
  listHolders?: (
    paths: readonly string[],
    expired?: () => boolean,
  ) => Promise<WindowsRestartManagerResult>;
  isDirectory?: (path: string) => Promise<boolean>;
  probeDirectory?: (path: string) => Promise<WindowsDirectoryUse>;
  maxEntries?: number;
  timeoutMs?: number;
  now?: () => number;
};

const DEFAULT_MAX_ENTRIES = 100_000;

function unknown(reason: string): ProcessOwnershipResult {
  return { status: "unknown", matches: [], reason, scope: "path" };
}

type CollectedResources =
  | { status: "complete"; files: string[]; directories: string[] }
  | { status: "unknown"; reason: string };

/**
 * Collects files and directories below the target without following reparse
 * points. Restart Manager only accepts files, so directories are checked
 * separately with a delete-access probe.
 */
async function collectResources(
  target: string,
  exact: boolean,
  dependencies: WindowsOwnershipDependencies & { expired?: () => boolean },
): Promise<CollectedResources> {
  const readReparse = dependencies.readReparse ?? readWindowsReparseKind;
  const listDirectory = dependencies.listDirectory ?? ((path: string) => readdir(path));
  // lstat reports junctions and directory symlinks as links, so use the native
  // directory attribute, which describes the link itself.
  const isDirectory = dependencies.isDirectory ?? windowsEntryIsDirectory;
  const maxEntries = dependencies.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const expired = dependencies.expired ?? (() => false);
  const rootKind = await readReparse(target);
  if (rootKind.kind === "missing") return { status: "unknown", reason: `${target} is missing` };
  if (rootKind.kind === "unknown") return { status: "unknown", reason: rootKind.reason };
  const files: string[] = [];
  const directories: string[] = [];
  const rootIsDirectory = rootKind.kind === "none" && (await isDirectory(target));
  (rootIsDirectory ? directories : files).push(target);
  if (exact || !rootIsDirectory) return { status: "complete", files, directories };

  const pending = [target];
  while (pending.length > 0) {
    const directory = pending.pop()!;
    if (expired()) {
      return { status: "unknown", reason: "ownership scan of " + target + " timed out" };
    }
    let names: string[];
    try {
      names = await listDirectory(directory);
    } catch (error) {
      return {
        status: "unknown",
        reason: `could not list ${directory}: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    for (const name of names) {
      const path = join(directory, name);
      if (files.length + directories.length >= maxEntries) {
        return {
          status: "unknown",
          reason: `ownership scan of ${target} exceeded ${maxEntries} entries`,
        };
      }
      const kind = await readReparse(path);
      if (kind.kind === "missing") continue;
      if (kind.kind === "unknown") return { status: "unknown", reason: kind.reason };
      // Never descend through junctions, symlinks, mount points, or other reparse points.
      if (kind.kind === "none" && (await isDirectory(path))) {
        directories.push(path);
        pending.push(path);
      } else if (kind.kind === "name-surrogate" && (await isDirectory(path))) {
        // A directory junction or symlink is a directory to the Restart Manager.
        // Probe the link itself without following it, and never descend.
        directories.push(path);
      } else {
        files.push(path);
      }
    }
  }
  return { status: "complete", files, directories };
}

export async function inspectWindowsProcessOwnership(
  target: string,
  exact: boolean,
  dependencies: WindowsOwnershipDependencies = {},
): Promise<ProcessOwnershipResult> {
  const now = dependencies.now ?? Date.now;
  const deadline =
    dependencies.timeoutMs === undefined ? undefined : now() + dependencies.timeoutMs;
  const expired = () => deadline !== undefined && now() >= deadline;
  try {
    const resolvedTarget = resolve(target);
    const resources = await collectResources(resolvedTarget, exact, { ...dependencies, expired });
    if (resources.status === "unknown") return unknown(resources.reason);
    const probeDirectory = dependencies.probeDirectory ?? probeWindowsDirectoryDeleteAccess;
    for (const directory of resources.directories) {
      if (expired()) return unknown("ownership scan of " + resolvedTarget + " timed out");
      const use = await probeDirectory(directory);
      if (use === "busy") {
        return { status: "busy", matches: [{ pid: 0, source: "cwd", path: directory }] };
      }
      if (use !== "free") {
        return unknown(`delete access to ${directory} could not be checked`);
      }
    }
    let pids: number[] = [];
    if (resources.files.length > 0) {
      if (expired()) return unknown("ownership scan of " + resolvedTarget + " timed out");
      const holders = await (dependencies.listHolders ?? listWindowsResourceHolders)(
        resources.files,
        expired,
      );
      if (holders.status === "unknown") return unknown(holders.reason);
      pids = holders.pids;
    }
    pids = [...new Set(pids)].sort((left, right) => left - right);
    if (expired()) return unknown("ownership scan of " + resolvedTarget + " timed out");
    if (pids.length === 0) return { status: "idle", matches: [] };
    return {
      status: "busy",
      matches: pids.map((pid) => ({ pid, source: "fd", path: resolvedTarget })),
    };
  } catch (error) {
    return unknown(error instanceof Error ? error.message : String(error));
  }
}
