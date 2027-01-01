import { createHash } from "node:crypto";
import { lstat, opendir, readlink } from "node:fs/promises";
import { basename, join, relative } from "node:path";
import type { Stats } from "node:fs";
import { isErrno } from "./error-code.js";
import type { WindowsReparseKind } from "./windows-native.js";
import type { DirectoryChangeProof } from "./directory-change-proof.js";

const VCS_METADATA_NAMES = new Set([".git", ".hg", ".svn", ".jj"]);

export type Measurement = {
  bytes: number;
  entries: number;
  symlinksSkipped: number;
  specialEntries: number;
  vcsMetadataEntries: number;
  protectedEntries?: number;
  truncated: boolean;
  newestMtimeMs: number;
  fingerprint: string;
  mountBoundaries: number;
};

export type MeasureOptions = {
  maxEntries: number;
  signal?: AbortSignal;
  excludeRootEntries?: string[];
  protectEntry?: (name: string) => boolean;
  directoryProof?: DirectoryChangeProof;
};

type DirectoryEntry = {
  name: string;
};

type DirectoryReader = {
  close(): Promise<void>;
  [Symbol.asyncIterator](): AsyncIterableIterator<DirectoryEntry>;
};

export type MeasureDependencies = {
  inspect?: (path: string) => Promise<Stats>;
  openDirectory?: (path: string) => Promise<DirectoryReader>;
  readLink?: (path: string) => Promise<string>;
  /** Windows reparse classification; defaults to the Win32 attribute and tag check on win32. */
  readReparse?: (path: string) => Promise<WindowsReparseKind>;
  platform?: NodeJS.Platform;
};

async function closeDirectory(directory: DirectoryReader): Promise<void> {
  try {
    await directory.close();
  } catch (error) {
    if (!isErrno(error, "ERR_DIR_CLOSED")) {
      throw error;
    }
  }
}

export async function measurePath(
  root: string,
  options: MeasureOptions,
  dependencies: MeasureDependencies = {},
): Promise<Measurement> {
  if (!Number.isInteger(options.maxEntries) || options.maxEntries < 1) {
    throw new Error("measurePath maxEntries must be a positive integer");
  }

  const inspect = dependencies.inspect ?? lstat;
  const openDirectory = dependencies.openDirectory ?? opendir;
  const readLink = dependencies.readLink ?? readlink;
  const platform = dependencies.platform ?? process.platform;
  const readReparse =
    dependencies.readReparse ??
    (platform === "win32"
      ? async (path: string) => (await import("./windows-native.js")).readWindowsReparseKind(path)
      : undefined);
  const result: Measurement = {
    bytes: 0,
    entries: 0,
    symlinksSkipped: 0,
    specialEntries: 0,
    vcsMetadataEntries: 0,
    truncated: false,
    newestMtimeMs: 0,
    fingerprint: "",
    mountBoundaries: 0,
  };

  const pending = [root];
  const fingerprint = createHash("sha256");
  let rootDevice: number | undefined;
  let excludedEntriesRead = 0;

  while (pending.length > 0) {
    options.signal?.throwIfAborted();

    const path = pending.pop();
    if (path === undefined) {
      break;
    }

    if (result.entries >= options.maxEntries) {
      result.truncated = true;
      break;
    }

    if (path !== root && options.protectEntry?.(basename(path))) {
      result.entries += 1;
      result.protectedEntries = (result.protectedEntries ?? 0) + 1;
      continue;
    }

    // Classify reparse points before lstat: on Windows, lstat can retry a volume
    // mount point as a following stat and report the mounted volume instead.
    const reparse = readReparse === undefined ? undefined : await readReparse(path);
    let stats: Stats;
    if (reparse?.kind === "name-surrogate") {
      const linkStats = await lstat(path).catch(() => undefined);
      if (linkStats === undefined) {
        // The mount point itself is unreadable; count the link and never its target.
        result.entries += 1;
        result.symlinksSkipped += 1;
        continue;
      }
      stats = linkStats;
    } else {
      stats = await inspect(path);
    }
    const linkLike =
      stats.isSymbolicLink() ||
      reparse?.kind === "name-surrogate" ||
      (reparse !== undefined &&
        reparse.kind !== "none" &&
        reparse.kind !== "other-reparse" &&
        reparse.kind !== "missing");
    const unsupportedReparse = reparse?.kind === "other-reparse" || reparse?.kind === "unknown";
    rootDevice ??= stats.dev;
    result.entries += 1;
    result.newestMtimeMs = Math.max(result.newestMtimeMs, stats.mtimeMs);
    const identity = {
      path: relative(root, path),
      device: stats.dev,
      inode: stats.ino,
      mode: stats.mode,
      size: stats.size,
      mtimeMs: stats.mtimeMs,
      ...(path === root ? {} : { ctimeMs: stats.ctimeMs }),
      type: linkLike
        ? "symlink"
        : stats.isDirectory()
          ? "directory"
          : stats.isFile()
            ? "file"
            : "special",
      ...(stats.isSymbolicLink() ? { link: await readLink(path) } : {}),
      ...(reparse !== undefined && reparse.kind !== "none" ? { reparse: reparse.kind } : {}),
    };
    fingerprint.update(`${JSON.stringify(identity)}\n`);

    if (
      path !== root &&
      VCS_METADATA_NAMES.has(basename(path)) &&
      (stats.isDirectory() || stats.isFile())
    ) {
      result.vcsMetadataEntries += 1;
      // Do not descend into nested VCS metadata. Walking .git (etc.) can exhaust
      // the entry budget and mask ARTIFACT_NESTED_VCS with a truncation warning.
      continue;
    }

    if (path !== root && stats.dev !== rootDevice) {
      result.mountBoundaries += 1;
      continue;
    }

    if (unsupportedReparse) {
      result.specialEntries += 1;
      continue;
    }

    if (linkLike) {
      result.symlinksSkipped += 1;
      continue;
    }

    if (stats.isFile()) {
      result.bytes += stats.size;
      continue;
    }

    if (!stats.isDirectory()) {
      result.specialEntries += 1;
      continue;
    }

    const proof = options.directoryProof;
    const beforeRead = proof ? await proof.beforeRead(path) : undefined;
    const directory = await openDirectory(path);
    const names: string[] = [];
    try {
      for await (const entry of directory) {
        options.signal?.throwIfAborted();
        if (
          result.entries + pending.length + names.length + excludedEntriesRead >=
          options.maxEntries
        ) {
          result.truncated = true;
          break;
        }
        if (path === root && options.excludeRootEntries?.includes(entry.name) === true) {
          excludedEntriesRead += 1;
          continue;
        }
        names.push(entry.name);
      }
    } finally {
      await closeDirectory(directory);
    }
    if (proof && beforeRead) await proof.afterRead(path, beforeRead);
    names.sort((left, right) => right.localeCompare(left));
    for (const name of names) {
      pending.push(join(path, name));
    }
  }

  result.fingerprint = fingerprint.digest("hex");
  return result;
}
