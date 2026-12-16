import type { BigIntStats } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isPathInside } from "../../core/safety.js";
import { coveringMount, sameStorageMount, type StorageMount } from "../../core/storage-mounts.js";
import { protectedStorageName } from "../../core/storage-measurement.js";
import {
  directStorageEntries,
  inodeTotals,
  mapDirectStorageEntries,
  observeStoragePath,
  sameDirectoryBinding,
  sameObservation,
  storageFileSample,
  type Coverage,
  type DirectEntry,
  type EntryBudget,
  type FileTotals,
} from "../../core/storage-observation.js";
import { directoryMtimeReview } from "./lane-caches.js";

// scripts/pr used two mktemp templates before the v3 lifetime ledger.
// The embedded number is never evidence that the creator is alive or gone.
function layout(name: string) {
  if (/^openclaw-pr-anchor-v3\.[1-9][0-9]*\.[A-Za-z0-9]{6}$/u.test(name)) return "v3";
  if (/^openclaw-pr-anchor\.[1-9][0-9]*\.[A-Za-z0-9]{6}$/u.test(name)) return "legacyPid";
  if (/^openclaw-pr-anchor\.[A-Za-z0-9]{6}$/u.test(name)) return "legacy";
  return undefined;
}

const sources = new Set(["scripts", "src", "packages", "config", "test"]);

export const darwinPublicTemp = "/private/tmp";
const dataAlias = /^\/System\/Volumes\/Data(?=\/|$)/iu;
const tempAlias = /^\/(?:private\/)?tmp$/iu;

export function isDarwinAnchorAlias(path: string) {
  return dataAlias.test(path) || (path !== darwinPublicTemp && tempAlias.test(path));
}

// Retained aliases on the Data volume also protect their firmlink counterparts.
export function darwinAnchorPathKey(path: string) {
  return path.normalize("NFD").toLowerCase().replace(dataAlias, "") || "/";
}

// On Darwin the writable directory may also appear through the Data volume.
// Reject mounts on the path or below it before even looking up matching names.
function publicTempVolume(mounts: StorageMount[]) {
  if (
    coveringMount("/", mounts)?.access !== "local" ||
    mounts.some(({ path }) =>
      /^(?:\/System\/Volumes\/Data)?(?:\/private|\/(?:private\/)?tmp(?:\/.*)?)$/iu.test(path),
    )
  )
    return;
  const data = coveringMount("/System/Volumes/Data", mounts);
  return data?.access === "local" ? data : undefined;
}

function hasDarwinMountBoundary(root: string, mounts: StorageMount[], measure: boolean) {
  const rootKey = darwinAnchorPathKey(root);
  return mounts.some((mount) => {
    const key = darwinAnchorPathKey(mount.path);
    if (key === rootKey) return mount.path !== root || mount.access !== "local";
    if (isPathInside(rootKey, key)) {
      const parent = dirname(key);
      return (
        measure ||
        (parent === rootKey && !!layout(basename(key))) ||
        (dirname(parent) === rootKey &&
          layout(basename(parent)) === "v3" &&
          basename(key) === "node_modules")
      );
    }
    return mount.access !== "local" && isPathInside(key, rootKey);
  });
}

type AnchorReport = {
  coverage: Coverage | "parent-churn";
  excluded: number;
  liveHolders: "unverified";
  reclaimableBytes: null;
  layouts?: { legacy: number; legacyPid: number; v3: number };
  v3NodeModules?: Record<"directory" | "symlink" | "absent" | "other" | "unknown", number>;
  directoryMtimeReview?: Record<"older-than-48-hours" | "within-48-hours" | "unknown", number>;
  measurement?: {
    extent: "lower-bound";
    anchorsObserved: number;
    fileBytes: FileTotals;
    reason?: Coverage;
  };
};

export async function collectPrAnchors(
  roots: string[],
  mounts: StorageMount[] | undefined,
  budget: EntryBudget,
  now: number,
  measure: boolean,
  refresh: () => Promise<StorageMount[] | undefined>,
  platform: NodeJS.Platform,
): Promise<AnchorReport> {
  const layouts = { legacy: 0, legacyPid: 0, v3: 0 };
  const ages = { "older-than-48-hours": 0, "within-48-hours": 0, unknown: 0 };
  const base = { liveHolders: "unverified" as const, reclaimableBytes: null };
  const unknown = (coverage: Coverage) => ({ ...base, coverage, excluded: 0 });
  const uid = process.getuid?.();
  if (uid === undefined || !mounts) return unknown("unavailable");
  const shared = roots.includes(darwinPublicTemp);
  if (
    shared &&
    (platform !== "darwin" ||
      roots.length !== 1 ||
      measure ||
      uid <= 0 ||
      process.geteuid?.() !== uid)
  )
    return unknown("unavailable");
  const volume = shared ? publicTempVolume(mounts) : undefined;
  if (shared && !volume) return unknown("mount-boundary");
  const privateDarwin = platform === "darwin" && !shared;
  if (privateDarwin && roots.some((root) => hasDarwinMountBoundary(root, mounts, measure)))
    return unknown("mount-boundary");
  const prefix = shared ? await observeStoragePath("/private", mounts) : undefined;
  if (
    prefix &&
    (!prefix.stats?.isDirectory() || prefix.stats.uid !== 0n || prefix.stats.mode & 0o022n)
  )
    return unknown(prefix.stats ? "unexpected-kind" : prefix.status);
  const owned = (s: BigIntStats) => s.uid === BigInt(uid) && s.ino > 0n && !(s.mode & 0o022n);
  const seen = new Set<string>();
  const bindings: { path: string; stats: BigIntStats }[] = [];
  function bind(path: string, stats: BigIntStats) {
    const id = stats.dev + ":" + stats.ino;
    if (seen.has(id)) return false;
    seen.add(id);
    bindings.push({ path, stats });
    return true;
  }
  const anchors: DirectEntry[] = [];
  let excluded = 0;
  let coverage: AnchorReport["coverage"] = "direct-complete";
  // Enumerate all selected parents first. A large wrapper must not hide its siblings.
  for (const root of roots) {
    const start = await observeStoragePath(root, mounts);
    if (!start.stats) return unknown(start.status);
    const parent = start.stats;
    const trusted = shared
      ? parent.uid === 0n &&
        (parent.mode & 0o7777n) === 0o1777n &&
        parent.ino > 0n &&
        parent.dev === prefix?.stats?.dev
      : owned(parent);
    if (!parent.isDirectory() || !trusted || !bind(root, parent)) return unknown("unexpected-kind");
    const scan = await directStorageEntries(root, mounts, budget, {
      expected: start.stats,
      select: (name) => !!layout(name),
    });
    if (!scan.observed && scan.coverage !== "entry-limit") return unknown(scan.coverage);
    if (scan.coverage !== "direct-complete") coverage = scan.coverage;
    excluded += scan.excluded;
    for (const entry of scan.entries) {
      const { path, stats } = entry;
      if (
        !stats.isDirectory() ||
        !owned(stats) ||
        (stats.mode & 0o7777n) !== 0o700n ||
        !bind(path, stats)
      ) {
        excluded++;
        continue;
      }
      anchors.push(entry);
      layouts[layout(entry.name)!]++;
      const age = directoryMtimeReview(stats, now);
      if (age === "older-than-48-hours" || age === "within-48-hours") ages[age]++;
      else ages.unknown++;
    }
  }

  const v3NodeModules = { directory: 0, symlink: 0, absent: 0, other: 0, unknown: 0 };
  for (const anchor of anchors) {
    if (layout(anchor.name) !== "v3") continue;
    if (!budget.remaining) {
      v3NodeModules.unknown++;
      coverage = "entry-limit";
      continue;
    }
    budget.remaining--;
    const member = join(anchor.path, "node_modules");
    if (coveringMount(member, mounts) !== coveringMount(anchor.path, mounts)) {
      v3NodeModules.unknown++;
      if (coverage === "direct-complete") coverage = "mount-boundary";
      continue;
    }
    const { status, stats } = await observeStoragePath(member, mounts, undefined, {
      observeLeafSymlink: true,
    });
    // The final anchor recheck also detects replacement of its immediate member.
    if (status === "missing") v3NodeModules.absent++;
    else if (!stats || stats.dev !== anchor.stats.dev) {
      v3NodeModules.unknown++;
      if (coverage === "direct-complete") coverage = "unavailable";
    } else if (stats.isDirectory()) v3NodeModules.directory++;
    else if (stats.isSymbolicLink()) v3NodeModules.symlink++;
    else v3NodeModules.other++;
  }

  const files = inodeTotals();
  let observed = 0;
  let reason: Coverage | undefined = coverage === "entry-limit" ? coverage : undefined;
  if (measure) {
    anchors.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    for (const anchor of anchors) {
      if (!budget.remaining) {
        reason = "entry-limit";
        break;
      }
      let protectedRoot = false;
      const top = await directStorageEntries(anchor.path, mounts, budget, {
        expected: anchor.stats,
        select(name) {
          if (protectedStorageName(name)) protectedRoot = true;
          return sources.has(name);
        },
      });
      if (top.coverage !== "direct-complete") {
        reason = top.coverage;
        excluded++;
        continue;
      }
      const scripts = top.entries.find((e) => e.name === "scripts");
      if (protectedRoot || !scripts?.stats.isDirectory() || !owned(scripts.stats)) {
        excluded++;
        continue;
      }
      if (!budget.remaining) {
        reason = "entry-limit";
        break;
      }
      budget.remaining--;
      const marker = join(scripts.path, "pr");
      const startMount = coveringMount(anchor.path, mounts);
      if (coveringMount(marker, mounts) !== startMount) {
        excluded++;
        continue;
      }
      const { stats } = await observeStoragePath(marker, mounts);
      if (
        !stats?.isFile() ||
        !owned(stats) ||
        !(stats.mode & 0o100n) ||
        stats.dev !== anchor.stats.dev
      ) {
        excluded++;
        continue;
      }
      bindings.push({ path: marker, stats });
      // Count marker-qualified anchors separately from the subset of files reached.
      observed++;
      excluded += top.excluded;
      const pending = top.entries;
      while (pending.length) {
        if (!budget.remaining) {
          reason = "entry-limit";
          break;
        }
        const dir = pending.pop()!;
        if (!dir.stats.isDirectory() || !owned(dir.stats) || !bind(dir.path, dir.stats)) {
          excluded++;
          continue;
        }
        const scan = await mapDirectStorageEntries(
          dir.path,
          mounts,
          budget,
          (entry) => {
            if (!owned(entry.stats)) {
              excluded++;
              return;
            }
            if (entry.stats.isDirectory()) pending.push(entry);
            return storageFileSample(entry);
          },
          {
            expected: dir.stats,
            protect: (name) =>
              name.startsWith(".") ||
              name.toLowerCase() === "node_modules" ||
              protectedStorageName(name),
          },
        );
        if (!scan.observed) return unknown(scan.coverage);
        if (scan.coverage !== "direct-complete") reason = scan.coverage;
        excluded += scan.excluded + files.add(scan.entries);
      }
    }
  }
  const current = await refresh();
  if (!current) return unknown("unavailable");
  if (privateDarwin && roots.some((root) => hasDarwinMountBoundary(root, current, measure)))
    return unknown("changed");
  if (volume && prefix?.stats) {
    const last = publicTempVolume(current);
    if (!last || !sameStorageMount(volume, last)) return unknown("changed");
    const final = await observeStoragePath("/private", current);
    if (!final.stats || !sameDirectoryBinding(prefix.stats, final.stats)) return unknown("changed");
  }
  for (const root of roots) {
    const first = coveringMount(root, mounts);
    const last = coveringMount(root, current);
    if (
      !first ||
      !last ||
      !sameStorageMount(first, last) ||
      current.some(
        (m) => isPathInside(root, m.path) && !mounts.some((old) => sameStorageMount(old, m)),
      )
    )
      return unknown("changed");
  }
  const parents = new Set(roots);
  // Recheck the shared parent after its children to detect changes to the listing
  // that happen while verifying an individual anchor.
  if (shared) bindings.push(bindings.shift()!);
  for (const { path, stats } of bindings) {
    const final = await observeStoragePath(path, current);
    if (!final.stats) return unknown("changed");
    // A busy temp parent may gain unrelated files after enumeration. Preserve
    // rebound observations only for private roots. Shared listings must stay stable.
    if (!shared && parents.has(path)) {
      if (!sameDirectoryBinding(stats, final.stats)) return unknown("changed");
      if (!sameObservation(stats, final.stats) && coverage === "direct-complete")
        coverage = "parent-churn";
    } else if (
      !sameObservation(stats, final.stats) ||
      (shared && !sameDirectoryBinding(stats, final.stats))
    )
      return unknown("changed");
  }
  // Exported source is only a subset. Donors, private bootstrap state, and
  // top-level manifests are deliberately outside the measured trees.
  return {
    ...base,
    coverage,
    excluded,
    layouts,
    v3NodeModules,
    directoryMtimeReview: ages,
    ...(measure
      ? {
          measurement: {
            extent: "lower-bound" as const,
            anchorsObserved: observed,
            fileBytes: files.totals(),
            ...(reason ? { reason } : {}),
          },
        }
      : {}),
  };
}
