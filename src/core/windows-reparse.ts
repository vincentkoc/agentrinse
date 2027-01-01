import { randomUUID } from "node:crypto";
import { lstat, readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import {
  moveWindowsPathNoReplace,
  readWindowsReparseKind,
  removeWindowsDirectoryEntry,
  removeWindowsFileEntry,
  windowsEntryIsDirectory,
  type WindowsReparseKind,
} from "./windows-native.js";

export type ReparseReader = (path: string) => Promise<WindowsReparseKind>;

export type WindowsTreeDependencies = {
  readReparse?: ReparseReader;
  isDirectory?: (path: string) => Promise<boolean | undefined>;
  listDirectory?: (path: string) => Promise<string[]>;
  removeDirectoryEntry?: (path: string) => Promise<void>;
  removeFileEntry?: (path: string) => Promise<void>;
  moveNoReplace?: (source: string, destination: string) => Promise<void>;
  maxEntries?: number;
};

const DEFAULT_MAX_ENTRIES = 1_000_000;

function resolved(dependencies: WindowsTreeDependencies) {
  return {
    readReparse: dependencies.readReparse ?? readWindowsReparseKind,
    isDirectory:
      dependencies.isDirectory ??
      (async (path: string) => {
        if (process.platform === "win32") return windowsEntryIsDirectory(path);
        return (await lstat(path)).isDirectory();
      }),
    listDirectory: dependencies.listDirectory ?? ((path: string) => readdir(path)),
    removeDirectoryEntry: dependencies.removeDirectoryEntry ?? removeWindowsDirectoryEntry,
    removeFileEntry: dependencies.removeFileEntry ?? removeWindowsFileEntry,
    maxEntries: dependencies.maxEntries ?? DEFAULT_MAX_ENTRIES,
  };
}

export class WindowsTreeError extends Error {
  override readonly name = "WindowsTreeError";
}

/**
 * Deletes a tree without ever traversing a reparse point. Junctions, directory
 * symlinks, and mount points are removed as directory entries, file symlinks as
 * files, so nothing outside the tree is touched. Other reparse tags (for example
 * cloud placeholders) fail closed before anything below them is removed.
 */
export async function removeWindowsTreeNoFollow(
  root: string,
  dependencies: WindowsTreeDependencies = {},
): Promise<void> {
  const deps = resolved(dependencies);
  let visited = 0;

  const removeEntry = async (path: string, isRoot: boolean): Promise<void> => {
    visited += 1;
    if (visited > deps.maxEntries) {
      throw new WindowsTreeError(`removal of ${root} exceeded ${deps.maxEntries} entries`);
    }
    const reparse = await deps.readReparse(path);
    if (reparse.kind === "missing") return;
    if (reparse.kind === "unknown") {
      throw new WindowsTreeError(`reparse state of ${path} is unknown: ${reparse.reason}`);
    }
    if (reparse.kind === "other-reparse") {
      throw new WindowsTreeError(
        `${path} is a reparse point with unsupported tag 0x${reparse.tag.toString(16)}`,
      );
    }
    const directory = await deps.isDirectory(path);
    if (directory === undefined) return;
    if (reparse.kind === "name-surrogate") {
      if (isRoot) {
        throw new WindowsTreeError(`refusing to remove ${path} because it is a reparse point`);
      }
      await (directory ? deps.removeDirectoryEntry(path) : deps.removeFileEntry(path));
      return;
    }
    if (!directory) {
      await deps.removeFileEntry(path);
      return;
    }
    for (const name of await deps.listDirectory(path)) {
      await removeEntry(join(path, name), false);
    }
    await deps.removeDirectoryEntry(path);
  };

  await removeEntry(root, true);
}

export type DetachedReparsePoint = {
  originalPath: string;
  heldPath: string;
  holdingDirectory: string;
};

async function moveNoReplaceDefault(source: string, destination: string): Promise<void> {
  const result = await moveWindowsPathNoReplace(source, destination);
  if (!result.ok) {
    throw new WindowsTreeError(
      `could not move ${source} to ${destination} (Win32 error ${result.win32Code})`,
    );
  }
}

/**
 * Moves every reparse point inside root (not root itself) into a private sibling
 * holding directory, moving the link itself and never its target. Callers that
 * hand the tree to another tool, such as `git worktree remove`, use this so the
 * tool cannot descend through a junction. Detached links can be restored.
 */
export async function detachWindowsReparsePoints(
  root: string,
  dependencies: WindowsTreeDependencies = {},
): Promise<DetachedReparsePoint[]> {
  const deps = resolved(dependencies);
  const move = dependencies.moveNoReplace ?? moveNoReplaceDefault;
  const holdingDirectory = join(
    dirname(root),
    `.${basename(root)}.agentrinse-links-${randomUUID()}`,
  );
  const detached: DetachedReparsePoint[] = [];
  let visited = 0;
  let holdingCreated = false;

  const visit = async (directory: string): Promise<void> => {
    for (const name of await deps.listDirectory(directory)) {
      const path = join(directory, name);
      visited += 1;
      if (visited > deps.maxEntries) {
        throw new WindowsTreeError(`scan of ${root} exceeded ${deps.maxEntries} entries`);
      }
      const reparse = await deps.readReparse(path);
      if (reparse.kind === "missing") continue;
      if (reparse.kind === "unknown") {
        throw new WindowsTreeError(`reparse state of ${path} is unknown: ${reparse.reason}`);
      }
      if (reparse.kind === "other-reparse") {
        throw new WindowsTreeError(
          `${path} is a reparse point with unsupported tag 0x${reparse.tag.toString(16)}`,
        );
      }
      if (reparse.kind === "name-surrogate") {
        if (!holdingCreated) {
          const { mkdir } = await import("node:fs/promises");
          await mkdir(holdingDirectory, { mode: 0o700 });
          holdingCreated = true;
        }
        const heldPath = join(holdingDirectory, `${detached.length}-${name}`);
        await move(path, heldPath);
        detached.push({ originalPath: path, heldPath, holdingDirectory });
        continue;
      }
      if ((await deps.isDirectory(path)) === true) await visit(path);
    }
  };

  const rootReparse = await deps.readReparse(root);
  if (rootReparse.kind !== "none" && rootReparse.kind !== "missing") {
    throw new WindowsTreeError(`refusing to scan ${root} because it is a reparse point`);
  }
  try {
    await visit(root);
  } catch (error) {
    await restoreWindowsReparsePoints(detached, dependencies).catch(() => undefined);
    throw error;
  }
  return detached;
}

/** Moves detached reparse points back to their original paths. */
export async function restoreWindowsReparsePoints(
  detached: readonly DetachedReparsePoint[],
  dependencies: WindowsTreeDependencies = {},
): Promise<void> {
  const deps = resolved(dependencies);
  const move = dependencies.moveNoReplace ?? moveNoReplaceDefault;
  for (const entry of [...detached].reverse()) {
    await move(entry.heldPath, entry.originalPath);
  }
  const holding = detached[0]?.holdingDirectory;
  if (holding !== undefined) await deps.removeDirectoryEntry(holding);
}

/** Deletes detached reparse points themselves after the tree they came from is gone. */
export async function discardWindowsReparsePoints(
  detached: readonly DetachedReparsePoint[],
  dependencies: WindowsTreeDependencies = {},
): Promise<void> {
  const deps = resolved(dependencies);
  for (const entry of detached) {
    const reparse = await deps.readReparse(entry.heldPath);
    if (reparse.kind === "missing") continue;
    if (reparse.kind !== "name-surrogate") {
      throw new WindowsTreeError(`held entry ${entry.heldPath} is no longer a link`);
    }
    if ((await deps.isDirectory(entry.heldPath)) === true) {
      await deps.removeDirectoryEntry(entry.heldPath);
    } else {
      await deps.removeFileEntry(entry.heldPath);
    }
  }
  const holding = detached[0]?.holdingDirectory;
  if (holding !== undefined) await deps.removeDirectoryEntry(holding);
}
