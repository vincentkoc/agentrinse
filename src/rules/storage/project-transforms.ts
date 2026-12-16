import { basename, dirname } from "node:path";
import type { AreaReport } from "../../core/storage-area.js";
import {
  coveringMount,
  mountIndex,
  sameStorageMount,
  type StorageMount,
} from "../../core/storage-mounts.js";
import {
  mapDirectStorageEntries,
  observeStoragePath,
  sameDirectoryBinding,
  sameObservation,
  type Coverage,
  type DirectEntry,
  type EntryBudget,
  storageFileSample as sample,
  inodeTotals,
} from "../../core/storage-observation.js";
import { projectTransformFilename } from "./supplied-locations.js";

// Parallel Vitest runs sanitize an indexed config path to one segment. Only
// recognize the root and test/vitest config layouts, never arbitrary subtrees.
function laneName(name: string) {
  return (
    name.length <= 180 &&
    /^(?:0|[1-9][0-9]*)-(?:test-vitest-)?vitest(?:\.[A-Za-z0-9_-]+)*\.config\.ts$/u.test(name)
  );
}

type TransformReport = Pick<
  AreaReport,
  "coverage" | "directExtent" | "fileBytes" | "excluded" | "measurement"
>;

export async function measureProjectTransforms(
  project: string,
  root: string,
  mounts: StorageMount[] | undefined,
  budget: EntryBudget,
  refresh: () => Promise<StorageMount[] | undefined>,
): Promise<TransformReport> {
  const unknown = (coverage: Coverage): TransformReport => ({
    coverage,
    directExtent: "unknown",
    measurement: { extent: "unknown", reason: coverage },
  });
  if (!mounts) return unknown("unavailable");
  const mount = coveringMount(root, mounts);
  if (mount?.access !== "local" || coveringMount(project, mounts) !== mount)
    return unknown("mount-boundary");
  const owner = await observeStoragePath(project, mounts);
  if (!owner.stats) return unknown(owner.status);
  const start = await observeStoragePath(root, mounts);
  if (!start.stats) return unknown(start.status);

  const pending: DirectEntry[] = [];
  const lanes = { matched: 0, complete: 0 };
  // Count hash exclusions separately so a withheld lane does not change flat coverage.
  let withheldHashes = 0;
  const direct = await mapDirectStorageEntries(
    root,
    mounts,
    budget,
    (entry) => {
      if (projectTransformFilename(entry.name)) {
        withheldHashes--;
        return sample(entry);
      }
      if (entry.stats.isDirectory()) pending.push(entry);
      return undefined;
    },
    {
      expected: start.stats,
      select(name) {
        if (projectTransformFilename(name)) withheldHashes++;
        else if (laneName(name)) lanes.matched++;
        else return false;
        return true;
      },
    },
  );
  if (!direct.observed) return unknown(direct.coverage);
  const files = inodeTotals();
  const excluded = withheldHashes + files.add(direct.entries);
  const fileBytes = files.totals();
  const directExtent =
    direct.coverage === "direct-complete" && !excluded ? "complete" : "lower-bound";
  let withheld = lanes.matched - pending.length;
  let reason: Coverage | undefined = direct.coverage === "entry-limit" ? "entry-limit" : undefined;
  const seen = new Set([start.stats.ino]);
  const observed: { lane: DirectEntry; entries: ReturnType<typeof sample>[]; complete: boolean }[] =
    [];
  pending.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const lane of pending) {
    if (!budget.remaining) {
      reason = "entry-limit";
      break;
    }
    if (lane.stats.ino <= 0n || seen.has(lane.stats.ino)) {
      withheld++;
      continue;
    }
    seen.add(lane.stats.ino);
    const scan = await mapDirectStorageEntries(lane.path, mounts, budget, sample, {
      expected: lane.stats,
      select: projectTransformFilename,
    });
    if (scan.coverage !== "direct-complete") reason = scan.coverage;
    if (!scan.observed) {
      withheld++;
      continue;
    }
    withheld += scan.excluded;
    observed.push({
      lane,
      entries: scan.entries,
      complete: scan.coverage === "direct-complete" && !scan.excluded,
    });
  }
  const current = await refresh();
  if (!current) return unknown("unavailable");
  const finalMount = coveringMount(root, current);
  if (
    !finalMount ||
    !sameStorageMount(mount, finalMount) ||
    coveringMount(project, current) !== finalMount
  )
    return unknown("changed");
  // A new mount over a hash file can hide an observation without changing the
  // parent directory timestamps. A stable lane must also survive later scans.
  const newMountParents = new Set(
    current
      .filter((m) => projectTransformFilename(basename(m.path)) && !mountIndex(mounts).has(m.path))
      .map((m) => dirname(m.path)),
  );
  if (newMountParents.has(root)) return unknown("changed");
  for (const { lane, entries, complete } of observed) {
    const after =
      coveringMount(lane.path, current) === finalMount && !newMountParents.has(lane.path)
        ? (await observeStoragePath(lane.path, current)).stats
        : undefined;
    if (!after || !sameDirectoryBinding(lane.stats, after) || !sameObservation(lane.stats, after)) {
      withheld++;
      reason ??= "changed";
      continue;
    }
    const conflicts = files.add(entries);
    if (conflicts) reason ??= "changed";
    withheld += conflicts;
    if (complete && !conflicts) lanes.complete++;
  }
  const verified = await observeStoragePath(project, current);
  const end = await observeStoragePath(root, current);
  if (
    !verified.stats ||
    !sameDirectoryBinding(owner.stats, verified.stats) ||
    !end.stats ||
    !sameDirectoryBinding(start.stats, end.stats) ||
    !sameObservation(start.stats, end.stats)
  )
    return unknown("changed");
  const totalExcluded = excluded + withheld;
  return {
    coverage: direct.coverage,
    directExtent,
    fileBytes,
    excluded,
    measurement: {
      lanes,
      excluded: totalExcluded,
      extent: totalExcluded || reason ? "lower-bound" : "complete",
      ...(reason ? { reason } : {}),
      fileBytes: files.totals(),
    },
  };
}
