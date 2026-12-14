import type { BigIntStats } from "node:fs";
import { join } from "node:path";
import { observePackHeader, packHeaderCounts } from "./temporary-pack-header.js";
import { observeApfsPrivatePacks, summarizeApfsPrivatePacks } from "./temporary-pack-apfs.js";
import { packFileKind } from "./pack-storage.js";
import {
  GitNameTotals,
  temporaryName,
  gitFileObservation,
  type GitFileKind,
  type GitIdentityLedger,
} from "./inventory-bytes.js";
import {
  mapDirectStorageEntries,
  observeStoragePath,
  sameObservation,
  type EntryBudget,
} from "../../core/storage-observation.js";
import { coveringMount, type StorageMount } from "../../core/storage-mounts.js";

function packName(name: string): GitFileKind {
  const type = packFileKind(name);
  if (
    type === "temporary-index-name" ||
    type === "temporary-pack-name" ||
    type === "other-temporary-name"
  )
    return type;
  if (name === "multi-pack-index") return "multi-pack-index";
  if (type === "index") return name.endsWith(".rev") ? "reverse-index" : "index";
  if (type === "pack-sidecar") {
    if (name.endsWith(".promisor")) return "promisor";
    if (name.endsWith(".keep")) return "keep";
    if (name.endsWith(".mtimes")) return "cruft-mtimes";
    return "bitmap";
  }
  return type;
}
async function observeMaintenanceLock(
  objects: string,
  expected: BigIntStats,
  mounts: StorageMount[],
): Promise<boolean | null> {
  const path = join(objects, "maintenance.lock");
  if (coveringMount(path, mounts) !== coveringMount(objects, mounts)) return null;
  const lock = await observeStoragePath(path, mounts);
  const current = await observeStoragePath(objects, mounts);
  if (!current.stats || !sameObservation(expected, current.stats)) return null;
  if (lock.status === "missing") return false;
  const stats = lock.stats;
  return stats?.dev === expected.dev && (stats.isFile() || stats.isDirectory()) ? true : null;
}

export async function inventoryPackStore(
  common: string,
  mounts: StorageMount[],
  budget: EntryBudget,
  ledger: GitIdentityLedger,
  headerBudget?: EntryBudget,
  apfsPrivateBudget?: EntryBudget,
) {
  const objects = join(common, "objects"),
    pack = join(objects, "pack");
  const totals = new GitNameTotals(),
    pairs = new Map<string, number>();
  const base = await observeStoragePath(objects, mounts);
  const objectMount = coveringMount(objects, mounts);
  const objectsStats =
    base.stats?.isDirectory() && objectMount === coveringMount(common, mounts)
      ? base.stats
      : undefined;
  const scratch = objectsStats
    ? await mapDirectStorageEntries(
        objects,
        mounts,
        budget,
        ({ stats }) => (stats.isFile() ? gitFileObservation("bitmap-ref-tips-name", stats) : null),
        {
          expected: objectsStats,
          select: (n) => n.startsWith("bitmap-ref-tips_"),
        },
      )
    : {
        coverage: base.status === "stat-only" ? ("mount-boundary" as const) : base.status,
        excluded: 0,
        entries: [],
      };
  // The exact lock name has a separate observation even when enumeration ends.
  const lockPresent = objectsStats
    ? await observeMaintenanceLock(objects, objectsStats, mounts)
    : null;
  let unexpected = 0;
  for (const file of scratch.entries) {
    if (file) {
      ledger.observe(file);
      totals.observe(file);
    } else unexpected++;
  }
  const withinStore =
    objectMount &&
    objectMount === coveringMount(common, mounts) &&
    objectMount === coveringMount(pack, mounts);
  const initialPack = withinStore ? await observeStoragePath(pack, mounts) : undefined;
  const apfsDirectory =
    apfsPrivateBudget &&
    process.platform === "darwin" &&
    objectMount?.access === "local" &&
    objectMount.filesystem === "apfs" &&
    initialPack?.stats?.isDirectory()
      ? initialPack.stats
      : undefined;
  const packs = withinStore
    ? await mapDirectStorageEntries(pack, mounts, budget, ({ name, path, stats }) => {
        const kind = packName(name);
        return {
          file: stats.isFile() ? gitFileObservation(kind, stats) : null,
          temporaryPath: temporaryName(kind) ? path : null,
          changed: false,
          packCandidate:
            (headerBudget || apfsDirectory) && kind === "temporary-pack-name" ? stats : undefined,
          pair: kind === "pack" || kind === "index" ? name.slice(0, name.lastIndexOf(".")) : null,
        };
      })
    : { coverage: "mount-boundary" as const, observed: false, excluded: 0, entries: [] };
  // A writer can grow an existing temporary pack without changing its parent directory.
  const temporaries = packs.entries.filter((row) => row.temporaryPath && row.file);
  // Recheck every temporary pathname after the bounded APFS pass. An in-place
  // pack write can change a sampled file without changing the pack directory.
  const apfsSamples =
    apfsDirectory && apfsPrivateBudget && packs.observed
      ? await observeApfsPrivatePacks(
          temporaries.flatMap((row) =>
            row.packCandidate ? [{ path: row.temporaryPath!, stats: row.packCandidate }] : [],
          ),
          apfsDirectory,
          apfsPrivateBudget,
        )
      : undefined;
  const headers = headerBudget ? packHeaderCounts() : undefined;
  // Reserve the shared header-read budget in a reproducible order within each store.
  if (headerBudget) temporaries.sort((a, b) => (a.temporaryPath! < b.temporaryPath! ? -1 : 1));
  for (let start = 0; start < temporaries.length; start += 32) {
    await Promise.all(
      temporaries.slice(start, start + 32).map(async (row) => {
        const header =
          headerBudget && row.packCandidate && initialPack?.stats
            ? await observePackHeader(
                row.temporaryPath!,
                row.packCandidate,
                initialPack.stats,
                headerBudget,
              )
            : undefined;
        try {
          const now = (await observeStoragePath(row.temporaryPath!, mounts)).stats;
          if (!now) {
            row.changed = true;
            return;
          }
          const observed = gitFileObservation(row.file!.kind, now);
          row.changed =
            !now.isFile() ||
            observed.key !== row.file!.key ||
            observed.stamp !== row.file!.stamp ||
            observed.logical !== row.file!.logical ||
            observed.allocated !== row.file!.allocated ||
            observed.links !== row.file!.links;
        } catch {
          row.changed = true;
        } finally {
          if (headers && header) headers[row.changed ? "withheld" : header]++;
        }
      }),
    );
  }
  const privateObservation = apfsSamples
    ? summarizeApfsPrivatePacks(
        apfsSamples,
        new Set(temporaries.flatMap((row) => (row.changed ? [row.temporaryPath!] : []))),
      )
    : undefined;
  const finalPack = withinStore ? await observeStoragePath(pack, mounts) : undefined;
  const changedDirectory =
    initialPack?.status !== finalPack?.status ||
    (initialPack?.stats &&
      (!finalPack?.stats || !sameObservation(initialPack.stats, finalPack.stats)));
  if (changedDirectory) {
    packs.entries.length = 0;
    packs.coverage = "changed";
  }
  for (const row of packs.entries) {
    if (!row.file) {
      unexpected++;
      continue;
    }
    ledger.observe(row.file, row.changed);
    if (!row.changed) totals.observe(row.file);
    if (row.pair)
      pairs.set(row.pair, (pairs.get(row.pair) ?? 0) | (row.file.kind === "pack" ? 1 : 2));
  }
  let withoutIndex = 0,
    withoutPack = 0;
  for (const mask of pairs.values()) {
    if (mask === 1) withoutIndex++;
    if (mask === 2) withoutPack++;
  }
  const pairsComplete =
    packs.coverage === "direct-complete" && packs.excluded === 0 && unexpected === 0;
  const headersObserved = !changedDirectory && (packs.observed || packs.coverage === "missing");
  const completeHeaderScope =
    (pairsComplete || packs.coverage === "missing") &&
    !headers?.withheld &&
    !headers?.readLimitSkipped;
  const apfsPrivate = apfsPrivateBudget
    ? privateObservation && !changedDirectory
      ? {
          coverage:
            pairsComplete && !privateObservation.withheld && !privateObservation.budgetSkipped
              ? "complete"
              : "partial",
          ...privateObservation,
        }
      : { coverage: "unavailable" as const }
    : undefined;
  return {
    ...(apfsPrivate ? { apfsPrivate } : {}),
    packCoverage: packs.coverage,
    ...(headers && headersObserved
      ? {
          observedPackHeaders: headers,
          headerCoverage: completeHeaderScope ? "complete" : "partial",
        }
      : {}),
    objectRootCoverage: scratch.coverage,
    excluded:
      packs.excluded +
      scratch.excluded +
      unexpected +
      Number(!!objectsStats && lockPresent === null),
    changedTemporaryNames: temporaries.filter((row) => row.changed).length,
    observedNamesByKind: totals.report(),
    maintenanceLockNamePresent: lockPresent,
    pairs: {
      complete: pairsComplete,
      packWithoutIndex: pairsComplete ? withoutIndex : null,
      indexWithoutPack: pairsComplete ? withoutPack : null,
    },
  };
}
