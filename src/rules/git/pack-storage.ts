import { join, resolve } from "node:path";
import type { BigIntStats } from "node:fs";
import {
  directStorageEntries,
  fileTotals,
  observeStoragePath,
  sameFileObservation,
  sameObservation,
  type Coverage,
  type EntryBudget,
} from "../../core/storage-observation.js";
import { coveringMount, type StorageMount } from "../../core/storage-mounts.js";
import { gitFileObservation, temporaryName } from "./inventory-bytes.js";
import { recheckTemporaryPackFiles } from "./temporary-pack-observation.js";

export function packFileKind(name: string) {
  if (/^tmp_pack_[a-zA-Z0-9]+$/u.test(name)) return "temporary-pack-name";
  if (/^tmp_idx_[a-zA-Z0-9]+$/u.test(name)) return "temporary-index-name";
  if (name.startsWith("tmp")) return "other-temporary-name";
  const match =
    /^pack-(?:[a-f0-9]{40}|[a-f0-9]{64})\.(pack|idx|rev|bitmap|mtimes|keep|promisor)$/u.exec(name);
  if (match?.[1] === "pack") return "pack";
  if (match?.[1] === "idx" || match?.[1] === "rev" || name === "multi-pack-index") return "index";
  return match ? "pack-sidecar" : "other";
}
type Kind = ReturnType<typeof packFileKind> | "ambiguous-identity";
type PackIdentity = { kind: Kind; stats: BigIntStats; changed?: boolean };
type RepositoryReport = {
  path: string;
  commonDirectory?: string;
  coverage: Coverage | "duplicate-store" | "requires-durable-owner";
  excluded?: number;
  directories?: number;
  changedNamesOmitted?: number;
  observedByKind?: Record<string, ReturnType<typeof fileTotals>>;
};

export async function collectPackStorage(
  repos: string[],
  mounts: StorageMount[] | undefined,
  budget: EntryBudget,
  list = directStorageEntries,
) {
  const stores = new Map<string, string>();
  const files = new Map<string, PackIdentity>();
  const groups = new Map<Kind, BigIntStats[]>();
  const repositories: RepositoryReport[] = [];
  const pending: {
    report: RepositoryReport;
    path: string;
    directory: BigIntStats | undefined;
    directoryChanged?: boolean;
    names: Map<Kind, PackIdentity[]>;
    temporaries: {
      path: string;
      file: ReturnType<typeof gitFileObservation>;
      identity: PackIdentity;
    }[];
  }[] = [];
  let repeatedFiles = 0,
    ambiguousFiles = 0;
  for (const repo of [...new Set(repos.map((path) => resolve(path)))].sort()) {
    if (!mounts || coveringMount(repo, mounts) !== coveringMount(join(repo, ".git"), mounts)) {
      repositories.push({ path: repo, coverage: mounts ? "mount-boundary" : "unavailable" });
      continue;
    }
    const marker = await observeStoragePath(join(repo, ".git"), mounts);
    let common = join(repo, ".git");
    if (marker.status === "missing") common = repo;
    else if (!marker.stats?.isDirectory()) {
      repositories.push({
        path: repo,
        coverage: marker.stats ? "requires-durable-owner" : marker.status,
      });
      continue;
    }
    if (
      !mounts ||
      coveringMount(repo, mounts) !== coveringMount(join(common, "objects/pack"), mounts)
    ) {
      repositories.push({ path: repo, coverage: "mount-boundary" });
      continue;
    }
    const [owner, head, objects, pointer] = await Promise.all(
      [common, join(common, "HEAD"), join(common, "objects"), join(common, "commondir")].map((p) =>
        observeStoragePath(p, mounts),
      ),
    );
    if (
      !owner?.stats?.isDirectory() ||
      !head?.stats?.isFile() ||
      !objects?.stats?.isDirectory() ||
      pointer?.status !== "missing"
    ) {
      repositories.push({ path: repo, coverage: "requires-durable-owner" });
      continue;
    }
    const key = owner.stats.dev + ":" + owner.stats.ino;
    if (stores.has(key)) {
      repositories.push({ path: repo, commonDirectory: common, coverage: "duplicate-store" });
      continue;
    }
    stores.set(key, common);
    const path = join(common, "objects", "pack");
    const directory = (await observeStoragePath(path, mounts)).stats;
    const scanned = await list(
      path,
      mounts,
      budget,
      directory ? { expected: directory } : undefined,
    );
    const names = new Map<Kind, PackIdentity[]>();
    const temporaries: (typeof pending)[number]["temporaries"] = [];
    let dirs = 0;
    for (const entry of scanned.entries) {
      if (!entry.stats.isFile()) {
        dirs++;
        continue;
      }
      const identity = entry.stats.dev + ":" + entry.stats.ino,
        kind = packFileKind(entry.name);
      const previous = files.get(identity);
      const file = previous ?? { kind, stats: entry.stats };
      const local = names.get(kind) ?? [];
      local.push(file);
      names.set(kind, local);
      if (temporaryName(kind))
        temporaries.push({
          path: entry.path,
          file: gitFileObservation(kind, entry.stats),
          identity: file,
        });
      if (previous) {
        repeatedFiles++;
        if (
          !sameFileObservation(previous.stats, entry.stats) ||
          previous.stats.nlink !== entry.stats.nlink
        )
          previous.changed = true;
        if (
          previous.kind !== "ambiguous-identity" &&
          (previous.kind !== kind || previous.changed)
        ) {
          previous.kind = "ambiguous-identity";
          ambiguousFiles++;
        }
        continue;
      }
      files.set(identity, file);
    }
    const report: RepositoryReport = {
      path: repo,
      commonDirectory: common,
      coverage: scanned.coverage,
      excluded: scanned.excluded,
      directories: dirs,
    };
    repositories.push(report);
    pending.push({ report, path, directory, names, temporaries });
  }
  // A later observation can invalidate names in earlier owners. Recheck temporary
  // paths after all listings, then compute local and unique totals from the same identities.
  for (const store of pending) {
    const { path, directory, temporaries } = store;
    if (!mounts || !temporaries.length) continue;
    async function directoryIntact() {
      const current = (await observeStoragePath(path, mounts)).stats;
      return directory?.isDirectory() && current && sameObservation(directory, current);
    }
    if (await directoryIntact()) {
      const checked = await recheckTemporaryPackFiles(temporaries, mounts);
      if (await directoryIntact()) {
        for (const { sample, changed } of checked) {
          if (changed) sample.identity.changed = true;
        }
        continue;
      }
    }
    store.directoryChanged = true;
    for (const { identity } of temporaries) identity.changed = true;
  }
  const stableFiles = new Map<PackIdentity, Kind>();
  for (const { report, names, directoryChanged } of pending) {
    const observedByKind: NonNullable<RepositoryReport["observedByKind"]> = {};
    let omitted = 0;
    for (const [kind, entries] of names) {
      const stable = directoryChanged ? [] : entries.filter(({ changed }) => !changed);
      omitted += entries.length - stable.length;
      if (stable.length) observedByKind[kind] = fileTotals(stable.map(({ stats }) => stats));
      for (const file of stable) {
        const previous = stableFiles.get(file);
        stableFiles.set(file, previous && previous !== kind ? "ambiguous-identity" : kind);
      }
    }
    report.observedByKind = observedByKind;
    if (directoryChanged) report.directories = 0;
    if (omitted) {
      report.changedNamesOmitted = omitted;
      if (report.coverage === "direct-complete") report.coverage = "changed";
    }
  }
  for (const [{ stats }, kind] of stableFiles) {
    const list = groups.get(kind) ?? [];
    list.push(stats);
    groups.set(kind, list);
  }
  return {
    repositories,
    commonStores: stores.size,
    repeatedFiles,
    ambiguousFiles,
    byKind: Object.fromEntries([...groups].map(([kind, stats]) => [kind, fileTotals(stats)])),
    uniqueDirectFiles: fileTotals([...stableFiles.keys()].map(({ stats }) => stats)),
    changedFilesOmitted: files.size - stableFiles.size,
    reclaimableBytes: null,
  };
}
