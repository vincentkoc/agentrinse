import type { BigIntStats } from "node:fs";
import { lstat } from "node:fs/promises";
import { relative } from "node:path";
import {
  measureCacheTree,
  type CacheMeasurement,
  type TreeSample,
} from "../../core/storage-measurement.js";
import { coveringMount, sameStorageMount, type StorageMount } from "../../core/storage-mounts.js";
import {
  fileTotals,
  observeStoragePath,
  sameFileObservation,
  type FileObservation,
  type NativeStat,
  type EntryBudget,
  type FileTotals,
} from "../../core/storage-observation.js";

export type LinuxSystemFiles = Pick<CacheMeasurement, "extent" | "excluded"> & {
  classified?: FileTotals;
  unclassified?: FileTotals;
  largestMatch?: FileTotals;
};

// Match paths within the selected tree, not just suffixes on partial transfers.
const patterns = new Map([
  ["apt.archives", /^[^/.][^/]*\.deb$/u],
  ["pacman.packages", /^[^/.][^/]*\.pkg\.tar(?:\.(?:gz|bz2|xz|zst|lzo|lrz|lz4|lz|Z))?$/u],
  ["dnf.cache", /^[^/.][^/]*\/packages\/[^/.][^/]*\.rpm$/u],
  ["systemd.journal", /^(?:[0-9a-f]{32}(?:\.[^/]+)?\/)?[^/.][^/]*\.journal~?$/u],
  ["systemd.coredumps", /^core\.[^/.][^/]*\.(?:zst|lz4|xz)$/u],
]);

export function linuxSystemMeasurement(
  rule: string,
  refresh: () => Promise<StorageMount[] | undefined>,
) {
  const pattern = patterns.get(rule);
  if (!pattern) return;

  return async (
    root: string,
    expected: BigIntStats,
    mounts: StorageMount[],
    budget: EntryBudget,
  ): Promise<CacheMeasurement & { linuxFiles: LinuxSystemFiles }> => {
    const entries: TreeSample[] = [];
    const measurement = await measureCacheTree(root, expected, mounts, budget, undefined, entries);
    const unknown = { extent: "unknown" } as const;
    if (!measurement.fileBytes) return { ...measurement, linuxFiles: unknown };

    // A writer can change a file without changing its parent directory's timestamps.
    const current = await refresh();
    const mount = coveringMount(root, mounts);
    if (!mount || !current) return { ...unknown, reason: "unavailable", linuxFiles: unknown };
    const stable = async (path: string, stats: FileObservation, stat?: NativeStat) => {
      const now = coveringMount(path, current);
      if (!now || !sameStorageMount(mount, now)) return false;
      const after = await observeStoragePath(path, current, stat);
      return (
        after.stats &&
        stats.ino > 0n &&
        stats.nlink === after.stats.nlink &&
        sameFileObservation(stats, after.stats)
      );
    };
    const changed = { ...unknown, reason: "changed", linuxFiles: unknown } as const;
    for (let i = 0; i < entries.length; i += 32) {
      // Coalesce concurrent ancestor checks only within this batch. Never reuse the root check.
      const pending = new Map<string, Promise<BigIntStats>>();
      const stat: NativeStat = (path) => {
        const check = pending.get(path) ?? lstat(path, { bigint: true });
        pending.set(path, check);
        return check;
      };
      const checks = entries.slice(i, i + 32).map((entry) => stable(entry.path, entry, stat));
      if (!(await Promise.all(checks)).every(Boolean)) return changed;
    }
    if (!(await stable(root, expected))) return changed;

    const classified: FileObservation[] = [];
    const unclassified = new Map<string, FileObservation>();
    for (const stats of entries) {
      if (!stats.file) continue;
      const name = relative(root, stats.path);
      if (stats.nlink === 1n && !/[\p{Cc}\uFFFD]/u.test(name) && pattern.test(name))
        classified.push(stats);
      else unclassified.set(stats.dev + ":" + stats.ino, stats);
    }
    const largest =
      rule === "systemd.coredumps" && measurement.extent === "complete" && classified.length
        ? classified.reduce((a, b) =>
            b.blocks > a.blocks || (b.blocks === a.blocks && b.size > a.size) ? b : a,
          )
        : undefined;
    return {
      ...measurement,
      linuxFiles: {
        extent: measurement.extent,
        excluded: measurement.excluded ?? 0,
        classified: fileTotals(classified),
        unclassified: fileTotals([...unclassified.values()]),
        ...(largest ? { largestMatch: fileTotals([largest]) } : {}),
      },
    };
  };
}
