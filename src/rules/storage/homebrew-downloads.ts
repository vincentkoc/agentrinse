import type { BigIntStats } from "node:fs";
import { measureCacheTree, type CacheMeasurement } from "../../core/storage-measurement.js";
import type { StorageMount } from "../../core/storage-mounts.js";
import {
  directStorageEntries,
  fileTotals,
  sameFileObservation,
  type DirectEntry,
  type EntryBudget,
  type FileTotals,
} from "../../core/storage-observation.js";

export type HomebrewDownloadFiles = {
  extent: CacheMeasurement["extent"];
  excluded?: number;
  bottleName?: FileTotals;
  unclassified?: FileTotals;
};

// Homebrew's Bottle::Filename appends a platform tag and optional rebuild before tar.gz.
const bottleSuffix = /\.[a-z0-9_]+\.bottle\.(?:\d+\.)?tar\.gz$/u;

export async function measureHomebrewDownloads(
  root: string,
  expected: BigIntStats,
  mounts: StorageMount[],
  budget: EntryBudget,
): Promise<CacheMeasurement & { downloadFiles: HomebrewDownloadFiles }> {
  let downloadFiles: HomebrewDownloadFiles = { extent: "unknown" };
  const measurement = await measureCacheTree(
    root,
    expected,
    mounts,
    budget,
    async (path, ...args) => {
      const scan = await directStorageEntries(path, ...args);
      if (path === root && scan.observed) {
        const unique = new Map<string, DirectEntry | undefined>();
        let excluded = scan.excluded;
        for (const entry of scan.entries) {
          if (!entry.stats.isFile()) continue;
          const key = entry.stats.dev + ":" + entry.stats.ino;
          const previous = unique.get(key);
          if (!unique.has(key)) unique.set(key, entry);
          else if (previous && !sameFileObservation(previous.stats, entry.stats)) {
            unique.set(key, undefined);
            excluded++;
          }
        }
        const bottleName: BigIntStats[] = [];
        const unclassified: BigIntStats[] = [];
        for (const file of unique.values()) {
          if (!file) continue;
          const matches = file.stats.nlink === 1n && bottleSuffix.test(file.name);
          (matches ? bottleName : unclassified).push(file.stats);
        }
        downloadFiles = {
          extent: scan.coverage === "direct-complete" && !excluded ? "complete" : "lower-bound",
          excluded,
          bottleName: fileTotals(bottleName),
          unclassified: fileTotals(unclassified),
        };
      }
      return scan;
    },
  );
  return { ...measurement, downloadFiles };
}
