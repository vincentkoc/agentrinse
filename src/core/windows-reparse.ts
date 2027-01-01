import { lstat, readdir } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import {
  assertPrivateDirectory,
  ensurePrivateDirectory,
  syncDirectory,
} from "../state/json-file.js";
import { isWindowsPathInside, sameWindowsPath } from "./windows-paths.js";

import {
  moveWindowsPathNoReplace,
  readWindowsReparseKind,
  removeWindowsDirectoryEntry,
  removeWindowsFileEntry,
  clearWindowsReadOnlyAttribute,
  pinWindowsDirectory,
  readWindowsLinkCount,
  windowsEntryIsReadOnly,
  windowsEntryIsDirectory,
  type WindowsReparseKind,
} from "./windows-native.js";

export type ReparseReader = (path: string) => Promise<WindowsReparseKind>;

export type WindowsTreeDependencies = {
  /** Returns true for links that must stay in place, such as Git-tracked symlinks. */
  keepInPlace?: (path: string) => Promise<boolean>;
  readReparse?: ReparseReader;
  isDirectory?: (path: string) => Promise<boolean | undefined>;
  listDirectory?: (path: string) => Promise<string[]>;
  removeDirectoryEntry?: (path: string) => Promise<void>;
  removeFileEntry?: (path: string) => Promise<void>;
  clearReadOnly?: (path: string) => Promise<void>;
  identify?: (path: string) => Promise<string>;
  pinDirectory?: (path: string) => Promise<{ close(): Promise<void> }>;
  linkCount?: (path: string) => Promise<number | undefined>;
  isReadOnly?: (path: string) => Promise<boolean>;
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
    pinDirectory:
      dependencies.pinDirectory ??
      (process.platform === "win32"
        ? pinWindowsDirectory
        : async () => ({ close: async () => undefined })),
    linkCount: dependencies.linkCount ?? readWindowsLinkCount,
    isReadOnly:
      dependencies.isReadOnly ??
      (process.platform === "win32" ? windowsEntryIsReadOnly : async () => false),
    clearReadOnly:
      dependencies.clearReadOnly ??
      (process.platform === "win32" ? clearWindowsReadOnlyAttribute : async () => undefined),
    identify:
      dependencies.identify ??
      (async (path: string) => {
        const stats = await lstat(path, { bigint: true });
        return `${stats.dev}:${stats.ino}`;
      }),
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
      // Clearing read-only changes the underlying file, which a hard link elsewhere may share.
      if (((await deps.linkCount(path)) ?? 2) <= 1) await deps.clearReadOnly(path);
      await deps.removeFileEntry(path);
      return;
    }
    // Hold the directory open without FILE_SHARE_DELETE so it cannot be renamed
    // or replaced by a junction while its children are enumerated and removed.
    const guard = await deps.pinDirectory(path);
    try {
      await removeDirectoryContents(path, isRoot);
    } finally {
      await guard.close();
    }
    await deps.clearReadOnly(path);
    await deps.removeDirectoryEntry(path);
  };

  const removeDirectoryContents = async (path: string, isRoot: boolean): Promise<void> => {
    const identity = await deps.identify(path);
    const assertStillBound = async () => {
      const current = await deps.readReparse(path);
      if (current.kind !== "none" || (await deps.identify(path)) !== identity) {
        throw new WindowsTreeError(`directory ${path} changed during removal`);
      }
    };
    await assertStillBound();
    const names = await deps.listDirectory(path);
    await assertStillBound();
    for (const name of names) {
      await assertStillBound();
      // Keep a linked worktree's .git file until last so an interrupted purge can
      // still run Git checks against the remaining tree.
      if (isRoot && name === ".git") continue;
      await removeEntry(join(path, name), false);
    }
    if (isRoot && names.includes(".git")) {
      await assertStillBound();
      await removeEntry(join(path, ".git"), false);
    }
    await assertStillBound();
  };

  // A read-only file with other hard links cannot be deleted without clearing an
  // attribute those links share. Refuse before deleting anything so the tree is
  // not left partially removed.
  const refuseSharedReadOnly = async (directory: string): Promise<void> => {
    for (const name of await deps.listDirectory(directory)) {
      const path = join(directory, name);
      const reparse = await deps.readReparse(path);
      if (reparse.kind === "missing" || reparse.kind === "name-surrogate") continue;
      if (reparse.kind === "unknown") {
        throw new WindowsTreeError("reparse state of " + path + " is unknown: " + reparse.reason);
      }
      if (reparse.kind === "other-reparse") {
        throw new WindowsTreeError(
          path + " is a reparse point with unsupported tag 0x" + reparse.tag.toString(16),
        );
      }
      if ((await deps.isDirectory(path)) === true) {
        await refuseSharedReadOnly(path);
        continue;
      }
      if ((await deps.isReadOnly(path)) && ((await deps.linkCount(path)) ?? 2) > 1) {
        throw new WindowsTreeError(
          path + " is read-only and has other hard links; clear it or remove the other links first",
        );
      }
    }
  };
  const rootKind = await deps.readReparse(root);
  if (rootKind.kind === "none" && (await deps.isDirectory(root)) === true) {
    await refuseSharedReadOnly(root);
  }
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
  const holdingDirectory = windowsLinkHoldingDirectory(root);
  await recoverDetachedWindowsReparsePoints(root, dependencies);
  const detached: DetachedReparsePoint[] = [];
  let visited = 0;
  let holdingCreated = false;
  const guards: { close(): Promise<void> }[] = [];

  const visit = async (directory: string): Promise<void> => {
    const identity = await deps.identify(directory);
    const assertStillBound = async () => {
      const current = await deps.readReparse(directory);
      if (current.kind !== "none" || (await deps.identify(directory)) !== identity) {
        throw new WindowsTreeError(`directory ${directory} changed while detaching links`);
      }
    };
    await assertStillBound();
    for (const name of await deps.listDirectory(directory)) {
      await assertStillBound();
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
        if (dependencies.keepInPlace !== undefined && (await dependencies.keepInPlace(path))) {
          continue;
        }
        if (!holdingCreated) {
          const { mkdir } = await import("node:fs/promises");
          await mkdir(holdingDirectory, { mode: 0o700 });
          // Node ignores the mkdir mode on Windows, so restrict the ACL explicitly.
          await ensurePrivateDirectory(holdingDirectory);
          // Mark the directory as ours so recovery never deletes a sibling it did not create.
          const { writeFile } = await import("node:fs/promises");
          await writeFile(join(holdingDirectory, LINK_OWNER), OWNER_CONTENT, {
            encoding: "utf8",
            flag: "wx",
          });
          holdingCreated = true;
          guards.push(await deps.pinDirectory(holdingDirectory));
        }
        const heldPath = join(holdingDirectory, `${detached.length}-${name}`);
        const record = { originalPath: path, heldPath, holdingDirectory };
        // Record the mapping durably before moving so an interrupted purge can restore it.
        await writeLinkManifest(holdingDirectory, [...detached, record], root);
        // The containing directories stay pinned without FILE_SHARE_DELETE, but
        // recheck the link itself right before moving it.
        await assertStillBound();
        const beforeMove = await deps.readReparse(path);
        if (beforeMove.kind !== "name-surrogate") {
          throw new WindowsTreeError(`${path} changed before it could be detached`);
        }
        await move(path, heldPath);
        detached.push({ originalPath: path, heldPath, holdingDirectory });
        continue;
      }
      if ((await deps.isDirectory(path)) === true) {
        // Pin each subdirectory without FILE_SHARE_DELETE so it cannot be renamed
        // or replaced by a junction while its links are classified and moved.
        const guard = await deps.pinDirectory(path);
        try {
          await visit(path);
        } finally {
          await guard.close();
        }
      }
    }
    await assertStillBound();
  };

  const rootReparse = await deps.readReparse(root);
  if (rootReparse.kind !== "none" && rootReparse.kind !== "missing") {
    throw new WindowsTreeError(`refusing to scan ${root} because it is a reparse point`);
  }
  try {
    // Pin the parent too, because the holding directory is created beside root.
    guards.push(await deps.pinDirectory(dirname(root)));
    guards.push(await deps.pinDirectory(root));
    await visit(root);
  } catch (error) {
    await restoreWindowsReparsePoints(detached, dependencies).catch(() => undefined);
    throw error;
  } finally {
    for (const guard of guards.reverse()) await guard.close().catch(() => undefined);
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
  if (holding !== undefined) {
    const { rm } = await import("node:fs/promises");
    await rm(join(holding, LINK_MANIFEST), { force: true });
    if (await holdingDirectoryIsOwned(holding)) {
      await removeOwnedHoldingDirectory(holding);
    } else {
      await deps.removeDirectoryEntry(holding);
    }
  }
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
  if (holding !== undefined) {
    const { rm } = await import("node:fs/promises");
    await rm(join(holding, LINK_MANIFEST), { force: true });
    if (await holdingDirectoryIsOwned(holding)) {
      await removeOwnedHoldingDirectory(holding);
    } else {
      await deps.removeDirectoryEntry(holding);
    }
  }
}

const LINK_MANIFEST = "manifest.json";
const LINK_OWNER = "owner";
const OWNER_CONTENT = "agentrinse-link-holding\n";

async function holdingDirectoryIsOwned(holdingDirectory: string): Promise<boolean> {
  const { readFile } = await import("node:fs/promises");
  const marker = join(holdingDirectory, LINK_OWNER);
  const stats = await lstat(marker).catch(() => undefined);
  if (stats === undefined || !stats.isFile() || stats.isSymbolicLink()) return false;
  return (await readFile(marker, "utf8")) === OWNER_CONTENT;
}

async function removeTemporaryManifests(holdingDirectory: string): Promise<void> {
  const { rm } = await import("node:fs/promises");
  for (const name of await readdir(holdingDirectory)) {
    if (/^manifest\.json\.\d+\.tmp$/u.test(name)) {
      await rm(join(holdingDirectory, name), { force: true });
    }
  }
}

async function removeOwnedHoldingDirectory(holdingDirectory: string): Promise<void> {
  const { rm } = await import("node:fs/promises");
  await removeTemporaryManifests(holdingDirectory);
  await rm(join(holdingDirectory, LINK_OWNER), { force: true });
  const { rmdir } = await import("node:fs/promises");
  await rmdir(holdingDirectory);
}

export function windowsLinkHoldingDirectory(root: string): string {
  return join(dirname(root), `.${basename(root)}.agentrinse-links`);
}

async function writeLinkManifest(
  holdingDirectory: string,
  detached: readonly DetachedReparsePoint[],
  root: string,
): Promise<void> {
  const { open, rename, rm } = await import("node:fs/promises");
  const temporary = join(holdingDirectory, `${LINK_MANIFEST}.${process.pid}.tmp`);
  const handle = await open(temporary, "w", 0o600);
  try {
    await handle.writeFile(
      `${JSON.stringify({
        schemaVersion: 1,
        root,
        links: detached.map(({ originalPath, heldPath }) => ({ originalPath, heldPath })),
      })}\n`,
      "utf8",
    );
    // Flush before the rename so a crash cannot keep the moved link but lose its mapping.
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    // Replace atomically so an interrupted write leaves the previous manifest intact.
    await rename(temporary, join(holdingDirectory, LINK_MANIFEST));
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
  await syncDirectory(holdingDirectory);
}

/** Reads a persisted detach mapping for root, if an earlier purge left one behind. */
export async function readDetachedWindowsReparsePoints(
  root: string,
): Promise<DetachedReparsePoint[] | undefined> {
  const { readFile } = await import("node:fs/promises");
  const holdingDirectory = windowsLinkHoldingDirectory(root);
  const { lstat } = await import("node:fs/promises");
  const holdingStats = await lstat(holdingDirectory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (holdingStats === undefined) return undefined;
  // Check the holding directory is real and private before trusting anything in it.
  const holdingKind = await readWindowsReparseKind(holdingDirectory).catch(
    (): WindowsReparseKind => ({ kind: "unknown", reason: "holding directory unreadable" }),
  );
  if (holdingKind.kind !== "none" || !holdingStats.isDirectory()) {
    throw new WindowsTreeError(
      `link holding directory ${holdingDirectory} is not a real directory`,
    );
  }
  await assertPrivateDirectory(holdingDirectory).catch((error: unknown) => {
    throw new WindowsTreeError(
      `link holding directory ${holdingDirectory} is not private: ${String(error)}`,
    );
  });
  const manifestPath = join(holdingDirectory, LINK_MANIFEST);
  const manifestStats = await lstat(manifestPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (manifestStats === undefined) return undefined;
  if (!manifestStats.isFile() || manifestStats.isSymbolicLink()) {
    throw new WindowsTreeError(`link manifest ${manifestPath} is not a regular file`);
  }
  const raw = await readFile(manifestPath, "utf8");
  const parsed = JSON.parse(raw) as {
    root?: unknown;
    links?: { originalPath?: unknown; heldPath?: unknown }[];
  };
  if (parsed.root !== root || !Array.isArray(parsed.links)) {
    throw new WindowsTreeError(`link manifest in ${holdingDirectory} does not match ${root}`);
  }
  return parsed.links.map((link) => {
    if (typeof link.originalPath !== "string" || typeof link.heldPath !== "string") {
      throw new WindowsTreeError(`link manifest in ${holdingDirectory} is malformed`);
    }
    const originalInside =
      isWindowsPathInside(root, link.originalPath) && !sameWindowsPath(root, link.originalPath);
    const heldInside =
      isWindowsPathInside(holdingDirectory, link.heldPath) &&
      !sameWindowsPath(holdingDirectory, link.heldPath) &&
      sameWindowsPath(dirname(link.heldPath), holdingDirectory);
    if (
      !originalInside ||
      !heldInside ||
      resolve(link.originalPath) !== link.originalPath ||
      resolve(link.heldPath) !== link.heldPath
    ) {
      throw new WindowsTreeError(
        `link manifest in ${holdingDirectory} names a path outside the quarantined worktree`,
      );
    }
    return { originalPath: link.originalPath, heldPath: link.heldPath, holdingDirectory };
  });
}

/**
 * Restores links left detached by an interrupted purge. A recorded link that is
 * already back at its original path and absent from the holding directory is
 * skipped.
 */
export async function recoverDetachedWindowsReparsePoints(
  root: string,
  dependencies: WindowsTreeDependencies = {},
): Promise<void> {
  const detached = await readDetachedWindowsReparsePoints(root);
  if (detached === undefined) {
    // An interruption between creating the holding directory and writing its
    // manifest leaves it empty. Reclaim it only if it is a real, empty directory.
    const holdingDirectory = windowsLinkHoldingDirectory(root);
    const { lstat, readdir } = await import("node:fs/promises");
    const stats = await lstat(holdingDirectory).catch(() => undefined);
    if (stats === undefined) return;
    const kind = await (dependencies.readReparse ?? readWindowsReparseKind)(holdingDirectory);
    if (kind.kind !== "none" || !stats.isDirectory()) {
      throw new WindowsTreeError(`link holding path ${holdingDirectory} is not a real directory`);
    }
    // Only reclaim a directory this tool created, proven by its ownership marker.
    if (!(await holdingDirectoryIsOwned(holdingDirectory))) return;
    await assertPrivateDirectory(holdingDirectory);
    const names = (await readdir(holdingDirectory)).filter((name) => name !== LINK_OWNER);
    // A crash during the first atomic manifest write can leave only its temp file,
    // before any link moved. Reclaim only that verified temporary file.
    const onlyTemporaryManifest =
      names.length > 0 && names.every((name) => /^manifest\.json\.\d+\.tmp$/u.test(name));
    if (names.length === 0 || onlyTemporaryManifest) {
      await removeOwnedHoldingDirectory(holdingDirectory);
    }
    return;
  }
  const deps = resolved(dependencies);
  const move = dependencies.moveNoReplace ?? moveNoReplaceDefault;
  const { lstat } = await import("node:fs/promises");
  const exists = async (path: string) =>
    lstat(path).then(
      () => true,
      () => false,
    );
  for (const entry of [...detached].reverse()) {
    const held = await exists(entry.heldPath);
    const original = await exists(entry.originalPath);
    if (!held && original) continue;
    if (!held || original) {
      throw new WindowsTreeError(
        `detached link ${entry.heldPath} cannot be restored to ${entry.originalPath}`,
      );
    }
    const heldKind = await deps.readReparse(entry.heldPath);
    if (heldKind.kind !== "name-surrogate") {
      throw new WindowsTreeError(`held entry ${entry.heldPath} is no longer a link`);
    }
    await assertRealDirectoryChain(root, dirname(entry.originalPath), deps.readReparse);
    await move(entry.heldPath, entry.originalPath);
  }
  const { rm } = await import("node:fs/promises");
  const holdingDirectory = windowsLinkHoldingDirectory(root);
  await rm(join(holdingDirectory, LINK_MANIFEST), { force: true });
  // Remove interrupted manifest temp files too, so the holding directory can go away
  // and the next detach attempt does not fail with EEXIST.
  if (await holdingDirectoryIsOwned(holdingDirectory)) {
    await removeOwnedHoldingDirectory(holdingDirectory);
  } else {
    await deps.removeDirectoryEntry(holdingDirectory);
  }
}

/** Fails unless every directory from root down to parent is a real directory, not a reparse point. */
async function assertRealDirectoryChain(
  root: string,
  parent: string,
  readReparse: ReparseReader,
): Promise<void> {
  let current = parent;
  for (;;) {
    const kind = await readReparse(current);
    if (kind.kind !== "none") {
      throw new WindowsTreeError(
        `refusing to restore through ${current}, which is not a real directory`,
      );
    }
    if (current === root || dirname(current) === current) return;
    if (!current.startsWith(root)) {
      throw new WindowsTreeError(`${parent} is outside ${root}`);
    }
    current = dirname(current);
  }
}

/** Lists name-surrogate reparse points inside root without following any of them. */
export async function listWindowsReparsePoints(
  root: string,
  dependencies: WindowsTreeDependencies = {},
): Promise<string[]> {
  const deps = resolved(dependencies);
  const found: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    for (const name of await deps.listDirectory(directory)) {
      const path = join(directory, name);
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
        found.push(path);
        continue;
      }
      if ((await deps.isDirectory(path)) === true) await visit(path);
    }
  };
  await visit(root);
  return found;
}
