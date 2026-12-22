import type { BigIntStats } from "node:fs";
import { join } from "node:path";
import { observePackHeader, packHeaderCounts } from "./temporary-pack-header.js";
import { observeApfsPrivatePacks, summarizeApfsPrivatePacks } from "./temporary-pack-apfs.js";
import { recheckPackFiles } from "./pack-observation.js";
import { packFileKind } from "./pack-storage.js";
import { comparePromisorIndex, type PackPair } from "./promisor-index.js";
import {
  GitNameTotals,
  temporaryName,
  gitFileObservation,
  serialCount,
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
  promisorIndex?: string,
) {
  const objects = join(common, "objects"),
    pack = join(objects, "pack");
  const totals = new GitNameTotals();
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
          modified: stats.mtimeNs,
          pair:
            kind === "pack" || kind === "index" || kind === "promisor"
              ? name.slice(0, name.lastIndexOf("."))
              : null,
        };
      })
    : { coverage: "mount-boundary" as const, observed: false, excluded: 0, entries: [] };
  const temporaries = packs.entries.flatMap((row) =>
    row.temporaryPath && row.file ? [{ path: row.temporaryPath, file: row.file, row }] : [],
  );
  // Recheck the same samples after native APFS and header observations so an
  // in-place pack write with an unchanged parent withholds both results.
  const apfsSamples =
    apfsDirectory && apfsPrivateBudget && packs.observed
      ? await observeApfsPrivatePacks(
          temporaries.flatMap(({ path, row }) =>
            row.packCandidate ? [{ path, stats: row.packCandidate }] : [],
          ),
          apfsDirectory,
          apfsPrivateBudget,
        )
      : undefined;
  const headers = headerBudget ? packHeaderCounts() : undefined;
  // Reserve the shared header-read budget in a reproducible order within each store.
  if (headerBudget) temporaries.sort((a, b) => (a.path < b.path ? -1 : 1));
  const rechecked = await recheckPackFiles(
    temporaries,
    mounts,
    headerBudget
      ? async ({ path, row }) =>
          row.packCandidate && initialPack?.stats
            ? observePackHeader(path, row.packCandidate, initialPack.stats, headerBudget)
            : undefined
      : undefined,
  );
  for (const { sample, changed, header } of rechecked) {
    sample.row.changed = changed;
    if (headers && header) headers[changed ? "withheld" : header]++;
  }
  const changedTemporaries = rechecked.filter((result) => result.changed);
  const privateObservation = apfsSamples
    ? summarizeApfsPrivatePacks(
        apfsSamples,
        new Set(changedTemporaries.map(({ sample }) => sample.path)),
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
  const pairs = new Map<string, PackPair>();
  let midxModified: bigint | undefined;
  let midx: ReturnType<typeof gitFileObservation> | undefined;
  for (const row of packs.entries) {
    if (!row.file) {
      unexpected++;
      continue;
    }
    ledger.observe(row.file, row.changed);
    if (!row.changed) totals.observe(row.file);
    if (row.file.kind === "multi-pack-index") {
      midxModified = row.modified;
      midx = row.file;
    }
    if (!row.pair) continue;
    const pair = pairs.get(row.pair) ?? {};
    if (row.file.kind === "pack") pair.pack = { modified: row.modified, file: row.file };
    else if (row.file.kind === "index") pair.index = row.file;
    else pair.marker = true;
    pairs.set(row.pair, pair);
  }
  let withoutIndex = 0,
    withoutPack = 0,
    marked = 0,
    unmarked = 0,
    markersWithoutPair = 0;
  const newer = { files: 0, logical: 0n, allocated: 0n };
  for (const { pack: pairedPack, index, marker } of pairs.values()) {
    if (!pairedPack || !index) {
      if (pairedPack) withoutIndex++;
      if (index) withoutPack++;
      if (marker) markersWithoutPair++;
    } else if (!marker) {
      unmarked++;
    } else {
      marked++;
      if (midxModified !== undefined && pairedPack.modified > midxModified) {
        newer.files++;
        newer.logical += pairedPack.file.logical;
        newer.allocated += pairedPack.file.allocated;
      }
    }
  }
  const pairsComplete =
    packs.coverage === "direct-complete" && packs.excluded === 0 && unexpected === 0;
  const selection = promisorIndex
    ? await comparePromisorIndex(
        common,
        initialPack?.stats,
        mounts,
        pairs,
        midx,
        promisorIndex,
        (pairsComplete || packs.coverage === "missing") &&
          !withoutIndex &&
          !withoutPack &&
          !markersWithoutPair,
      )
    : undefined;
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
  const report = {
    ...(selection ? { promisorIndex: selection.report } : {}),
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
    changedTemporaryNames: changedTemporaries.length,
    observedNamesByKind: totals.report(),
    maintenanceLockNamePresent: lockPresent,
    promisorPairs: pairsComplete
      ? {
          marked,
          unmarked,
          markersWithoutPair,
          markedPacksNewerThanMidx: midxModified === undefined ? null : serialCount(newer),
        }
      : null,
    pairs: {
      complete: pairsComplete,
      packWithoutIndex: pairsComplete ? withoutIndex : null,
      indexWithoutPack: pairsComplete ? withoutPack : null,
    },
  };
  return { report, verifyIndex: selection && "verify" in selection ? selection.verify : undefined };
}
