import type { AreaReport } from "../../core/storage-area.js";
import { coveringMount, sameStorageMount, type StorageMount } from "../../core/storage-mounts.js";
import {
  directStorageEntries,
  mapDirectStorageEntries,
  observeStoragePath,
  sameObservation,
  type Coverage,
  type DirectEntry,
  type EntryBudget,
} from "../../core/storage-observation.js";
import { isPathInside } from "../../core/safety.js";

export const goBuildCacheRule = {
  id: "go.build-task-local",
  owner: "Go",
  inventory: "storage --go-build-cache <path>",
  requires:
    "Select the physical GOCACHE explicitly. The standard disk-cache layout does not establish producer ownership, holders or cleanup eligibility.",
};

// Go's DiskCache creates all 256 shards and places each SHA-256 entry in its prefix shard.
const shardName = /^[0-9a-f]{2}$/u;
const entryName = /^[0-9a-f]{64}-[ad]$/u;
const controls = new Set(["README", "trim.txt", "log.txt"]);

export async function collectGoBuildCache(
  path: string,
  mounts: StorageMount[] | undefined,
  budget: EntryBudget,
  refresh: () => Promise<StorageMount[] | undefined>,
  pathKey: (path: string) => string,
): Promise<AreaReport> {
  const mount = mounts && coveringMount(path, mounts);
  const area = {
    rule: goBuildCacheRule.id,
    owner: goBuildCacheRule.owner,
    path,
    scope: "direct" as const,
    filesystem: mount?.filesystem ?? null,
    reason: "Explicit Go build-cache layout; ownership and live use unverified",
  };
  const unknown = (coverage: Coverage): AreaReport => ({
    ...area,
    coverage,
    measurement: { extent: "unknown", reason: coverage },
  });
  const rootKey = pathKey(path);
  const blockedMount = (table: StorageMount[]) =>
    table.some(({ path: mounted, access }) => {
      const key = pathKey(mounted);
      return isPathInside(rootKey, key) || (access !== "local" && isPathInside(key, rootKey));
    });
  const uid = process.getuid?.();
  if (!mounts || uid === undefined || uid !== process.geteuid?.()) return unknown("unavailable");
  if (!mount || mount.access !== "local" || blockedMount(mounts)) return unknown("mount-boundary");
  const root = await observeStoragePath(path, mounts);
  if (!root.stats) return unknown(root.status);
  const owned = ({ uid: owner, ino, mode }: DirectEntry["stats"]) =>
    owner === BigInt(uid) && ino > 0n && !(mode & 0o022n);
  if (!root.stats.isDirectory() || !owned(root.stats)) return unknown("unexpected-kind");

  const top = await directStorageEntries(path, mounts, budget, {
    expected: root.stats,
    protect: (name) => !shardName.test(name) && name !== "fuzz" && !controls.has(name),
  });
  if (top.coverage !== "direct-complete") return unknown(top.coverage);
  if (top.excluded || !top.entries.some((entry) => entry.name === "README"))
    return unknown("unexpected-kind");
  const shards = [];
  let excluded = 0;
  for (const entry of top.entries) {
    const { name, stats } = entry;
    if (!owned(stats)) return unknown("unexpected-kind");
    if (controls.has(name)) {
      if (!stats.isFile() || stats.nlink !== 1n) return unknown("unexpected-kind");
      continue;
    }
    if (!stats.isDirectory()) return unknown("unexpected-kind");
    if (name === "fuzz") excluded++;
    else shards.push(entry);
  }
  if (shards.length !== 256) return unknown("unexpected-kind");

  let files = 0;
  let logical = 0n;
  let allocated = 0n;
  for (const shard of shards) {
    let unexpected = false;
    const scan = await mapDirectStorageEntries(
      shard.path,
      mounts,
      budget,
      ({ name, stats }) => {
        if (owned(stats) && stats.isDirectory() && name.endsWith("-d")) excluded++;
        else if (!owned(stats) || !stats.isFile() || stats.nlink !== 1n) unexpected = true;
        else {
          files++;
          logical += stats.size;
          allocated += stats.blocks * 512n;
        }
      },
      {
        expected: shard.stats,
        protect: (name) => !entryName.test(name) || !name.startsWith(shard.name),
      },
    );
    if (scan.coverage !== "direct-complete") return unknown(scan.coverage);
    if (unexpected || scan.excluded) return unknown("unexpected-kind");
  }

  const currentMounts = await refresh();
  if (!currentMounts) return unknown("unavailable");
  const currentMount = coveringMount(path, currentMounts);
  if (!currentMount || !sameStorageMount(mount, currentMount) || blockedMount(currentMounts))
    return unknown("changed");
  for (const binding of [...shards, { path, stats: root.stats }]) {
    const current = await observeStoragePath(binding.path, currentMounts);
    if (!current.stats || !sameObservation(binding.stats, current.stats)) return unknown("changed");
  }

  return {
    ...area,
    coverage: excluded ? "tree-partial" : "tree-complete",
    measurement: {
      extent: excluded ? "lower-bound" : "complete",
      excluded,
      fileBytes: { files, logicalBytes: String(logical), allocatedBytes: String(allocated) },
    },
  };
}
