import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createCommandEnvelope, jsonDocument } from "../machine-output.js";
import { redactAuditValue } from "../core/redaction.js";
import { readStorageMounts, coveringMount, type StorageMount } from "../core/storage-mounts.js";
import { observeArea, type AreaReport } from "../core/storage-area.js";
import { protectedStorageName } from "../core/storage-measurement.js";
import { literal, selectStorageLocations } from "./storage-selection.js";
import { inspectNativeVolume } from "../rules/storage/native-volume.js";
import { inspectOpenUnlinkedVolume } from "../rules/storage/open-unlinked.js";
import { storageFamily } from "../rules/storage/location.js";
import { localStorageLocations } from "../rules/storage/catalog.js";
import { measureHomebrewDownloads } from "../rules/storage/homebrew-downloads.js";
import { linuxSystemMeasurement } from "../rules/storage/linux-system-files.js";
import { projectTransformRule } from "../rules/storage/supplied-locations.js";
import { measureProjectTransforms } from "../rules/storage/project-transforms.js";
import { formatStorageReport } from "./storage-output.js";
import { collectPackStorage } from "../rules/git/pack-storage.js";
import { discoverCrabboxStorage } from "../rules/openclaw/crabbox-storage.js";
import {
  collectPrAnchors,
  darwinAnchorPathKey,
  darwinPublicTemp,
  isDarwinAnchorAlias,
} from "../rules/openclaw/pr-anchors.js";
import { discoverPrDependencies } from "../rules/openclaw/pr-dependencies.js";
import { crabboxStagingRule, prDependenciesRule } from "../rules/openclaw/lane-caches.js";
import { loadConfigForHome } from "../config/load.js";
import { storageFamilies } from "../config/rule-options.js";
import { isPathInside } from "../core/safety.js";
import { collectGoBuildCache } from "../rules/storage/go-build-cache.js";

export type StorageOptions = {
  home: string;
  config?: string;
  family?: string[];
  retainedRoot?: string[];
  at?: string[];
  project?: string[];
  system?: boolean;
  repo?: string[];
  crabboxRoot?: string[];
  prAnchorRoot?: string[];
  goBuildCache?: string;
  volume?: string[];
  nativeVolume?: string[];
  openUnlinked?: string;
  maxEntries?: string;
  measure?: boolean;
  rule?: string[];
  json?: boolean;
  redact?: boolean;
};
type Dependencies = {
  platform?: NodeJS.Platform;
  systemRoot?: string;
  readMounts?: (platform: NodeJS.Platform) => Promise<StorageMount[] | undefined>;
};
export async function inventoryStorage(
  options: StorageOptions,
  deps: Dependencies = {},
  configuredRuleScope = false,
  reviewAges: Record<string, number | undefined> = {},
) {
  const home = literal(options.home);
  const nativeOnly =
    (options.nativeVolume?.length || options.openUnlinked !== undefined) &&
    !options.family?.length &&
    !options.rule?.length &&
    !options.at?.length &&
    !options.project?.length &&
    !options.prAnchorRoot?.length &&
    options.goBuildCache === undefined &&
    !options.system;
  const families = nativeOnly ? ["mounts"] : (options.family ?? []);
  const allowed: readonly string[] = storageFamilies;
  if (families.some((f) => !allowed.includes(f)))
    throw new Error("Unknown storage family; choose " + allowed.join(", "));
  const selected = (family: string) => !families.length || families.includes(family);
  const limit = options.maxEntries ?? "20000";
  if (!/^\d+$/u.test(limit) || Number(limit) < 1 || Number(limit) > 1_000_000)
    throw new Error("--max-entries must be between 1 and 1000000");
  const budget = { remaining: Number(limit) };
  const platform = deps.platform ?? process.platform;
  const catalog = localStorageLocations(home, platform, deps.systemRoot);
  const {
    rules,
    supplied,
    projects,
    projectAreas,
    explicitLocations: selectedLocations,
  } = selectStorageLocations(options, home, catalog);
  const anchorRoots = [...new Set((options.prAnchorRoot ?? []).map(literal))];
  const goBuildCache =
    options.goBuildCache === undefined ? undefined : literal(options.goBuildCache);
  const explicitLocations =
    configuredRuleScope ||
    selectedLocations ||
    anchorRoots.length > 0 ||
    goBuildCache !== undefined;
  const refresh = () => (deps.readMounts ?? readStorageMounts)(platform);
  const retained = [...new Set((options.retainedRoot ?? []).map(literal))];
  const volumes = [...new Set((options.volume ?? []).map(literal))];
  const nativeVolumes = [...new Set((options.nativeVolume ?? []).map(literal))];
  const openUnlinkedPath =
    options.openUnlinked === undefined ? undefined : literal(options.openUnlinked);
  if (nativeVolumes.length > 8) throw new Error("At most eight native volumes may be requested");
  const repos = [...new Set((options.repo ?? []).map(literal))];
  const staging = [...new Set((options.crabboxRoot ?? []).map(literal))];
  const pathCount =
    retained.length +
    projects.length +
    supplied.length +
    nativeVolumes.length +
    Number(openUnlinkedPath !== undefined) +
    volumes.length +
    repos.length +
    anchorRoots.length +
    staging.length +
    Number(goBuildCache !== undefined);
  if (pathCount > 64) throw new Error("At most 64 explicit storage paths are supported");
  // Keep the shared parent out of every collector that can descend into a payload.
  const publicTemp = platform === "darwin" && anchorRoots.includes(darwinPublicTemp);
  if (platform === "darwin" && anchorRoots.some(isDarwinAnchorAlias))
    throw new Error("Select the physical temporary directory");
  if (publicTemp && (pathCount !== 1 || selectedLocations || options.measure))
    throw new Error("Select the shared temporary directory alone without --measure");
  // Apply opaque descriptors even if their family wasn't selected for reporting.
  const pathKey = (path: string) => (platform === "darwin" ? darwinAnchorPathKey(path) : path);
  if (anchorRoots.length || goBuildCache) {
    const opaque = [
      ...catalog.filter((location) => location.scope !== "direct").map((location) => location.path),
      ...supplied.map((area) => area.path),
      ...projectAreas.map((area) => area.path),
      ...retained,
    ].map(pathKey);
    for (const root of [...anchorRoots, ...(goBuildCache ? [goBuildCache] : [])].map(pathKey)) {
      if (
        root.split("/").includes(".config") ||
        opaque.some((path) => isPathInside(path, root) || isPathInside(root, path))
      )
        throw new Error("Select a temporary directory outside retained storage");
    }
  }
  if (goBuildCache) {
    const root = pathKey(goBuildCache);
    const moduleCache = pathKey(join(home, "go/pkg/mod"));
    if (
      !["darwin", "linux"].includes(platform) ||
      (platform === "darwin" && isDarwinAnchorAlias(goBuildCache)) ||
      root === pathKey(darwinPublicTemp) ||
      root === pathKey(tmpdir()) ||
      isPathInside(root, pathKey(home)) ||
      isPathInside(root, moduleCache) ||
      isPathInside(moduleCache, root)
    )
      throw new Error("Select a physical task-local Go build cache outside protected storage");
  }
  const temporaryRoots = [...staging, ...anchorRoots, ...(goBuildCache ? [goBuildCache] : [])];
  for (const path of [...repos, ...temporaryRoots]) {
    if (
      isPathInside(path, home) ||
      (path === tmpdir() && (repos.includes(path) || staging.includes(path))) ||
      (!publicTemp && path === darwinPublicTemp) ||
      ["/tmp", "/Volumes", "/Users", "/home", "/var", "/private", "/opt", "/usr"].includes(path)
    )
      throw new Error("Select a specific owner location");
    if (
      path
        .split("/")
        .some((part) =>
          [
            ".codex",
            ".claude",
            ".ssh",
            ".gnupg",
            ".Trash",
            ".agents",
            ".openclaw",
            ".config",
          ].includes(part),
        )
    )
      throw new Error("Protected owner location");
  }
  for (const path of temporaryRoots) {
    if (
      path.split("/").some(protectedStorageName) ||
      [
        join(home, ".cache"),
        join(home, ".cache/openclaw"),
        join(home, ".local"),
        join(home, ".local/share"),
        join(home, "Library"),
      ].includes(path)
    )
      throw new Error("Select the staging container itself");
  }
  const mounts = await refresh();
  const gitPacks = await collectPackStorage(repos, mounts, budget);
  const crabboxObservations = [];
  const receiptBudget = { remaining: 256 };
  const now = Date.now();
  const crabboxSelected = selected("crabbox") || selected("openclaw");
  const defaultCrabbox =
    (families.includes("crabbox") && !explicitLocations) ||
    (crabboxSelected && (!explicitLocations || rules.has(crabboxStagingRule.id)));
  const measureCrabbox = Boolean(
    options.measure && (staging.length || families.length || rules.has(crabboxStagingRule.id)),
  );
  for (const root of staging.length
    ? staging
    : defaultCrabbox
      ? [join(home, ".cache/openclaw/crabbox-sync")]
      : []) {
    crabboxObservations.push(
      await discoverCrabboxStorage(
        root,
        mounts,
        budget,
        now,
        receiptBudget,
        measureCrabbox,
        undefined,
        reviewAges[crabboxStagingRule.id],
        home,
      ),
    );
  }
  const openClawFamily = families.includes("openclaw");
  const defaultScan =
    openUnlinkedPath === undefined &&
    ![staging, repos, retained, volumes, nativeVolumes].some((paths) => paths.length);
  const prRule = rules.has(prDependenciesRule.id);
  const prDependencyObservation =
    selected("openclaw") && (prRule || (!explicitLocations && (openClawFamily || defaultScan)))
      ? await discoverPrDependencies(
          home,
          mounts,
          budget,
          now,
          Boolean(options.measure && (openClawFamily || prRule)),
          undefined,
          reviewAges[prDependenciesRule.id],
        )
      : undefined;
  // Finish both lane listings before spending the shared budget on their trees.
  const crabbox = [];
  for (const observe of crabboxObservations) crabbox.push(await observe());
  const prDependencies = await prDependencyObservation?.();
  const prAnchors =
    anchorRoots.length && selected("openclaw")
      ? await collectPrAnchors(
          anchorRoots,
          mounts,
          budget,
          now,
          !!options.measure,
          refresh,
          platform,
        )
      : undefined;
  const catalogAreas: (AreaReport | (() => Promise<AreaReport>))[] = [];
  for (const { id, owner, path, scope, reason, measureTree, optIn, base, selectFile } of catalog) {
    const requested = rules.has(id) || (base === "system" && options.system);
    if (!requested && (explicitLocations || optIn)) continue;
    const crabboxRule = requested && id.startsWith("crabbox.") && selected("crabbox");
    if (!selected(storageFamily(scope)) && !crabboxRule) continue;
    const area = { rule: id, owner, path, scope, reason };
    // System-wide discovery keeps retained roots opaque unless a named rule opts in.
    const measure = Boolean(
      options.measure && measureTree && (scope !== "retained" || rules.has(id)),
    );
    if (
      base !== "system" &&
      mounts &&
      coveringMount(home, mounts) !== coveringMount(path, mounts)
    ) {
      catalogAreas.push({
        ...area,
        filesystem: coveringMount(path, mounts)?.filesystem ?? null,
        coverage: "mount-boundary",
        ...(measure ? { measurement: { extent: "unknown" } } : {}),
      });
    } else {
      const measureCache =
        id === "homebrew.downloads" && rules.has(id)
          ? measureHomebrewDownloads
          : linuxSystemMeasurement(id, refresh);
      const observe = () => observeArea(area, mounts, budget, measure, selectFile, measureCache);
      // Spend the shared budget on direct scans before optional tree measurements.
      catalogAreas.push(measure ? observe : await observe());
    }
  }
  const areas: AreaReport[] = [];
  if (goBuildCache && selected("developer"))
    areas.push(await collectGoBuildCache(goBuildCache, mounts, budget, refresh, pathKey));
  for (const observation of catalogAreas)
    areas.push(typeof observation === "function" ? await observation() : observation);
  for (const { project, measureTree, ...retainedArea } of projectAreas) {
    if (!selected("retained")) continue;
    const measureFiles =
      options.measure &&
      retainedArea.rule === projectTransformRule &&
      rules.has(projectTransformRule);
    const area = measureFiles ? { ...retainedArea, scope: "file-group" as const } : retainedArea;
    if (measureFiles) {
      areas.push({
        ...area,
        filesystem: mounts ? (coveringMount(area.path, mounts)?.filesystem ?? null) : null,
        ...(await measureProjectTransforms(project, area.path, mounts, budget, refresh)),
      });
    } else if (mounts && coveringMount(project, mounts) !== coveringMount(area.path, mounts)) {
      areas.push({
        ...area,
        coverage: "mount-boundary",
        filesystem: coveringMount(area.path, mounts)?.filesystem ?? null,
      });
    } else {
      areas.push(await observeArea(area, mounts, budget, options.measure && measureTree));
    }
  }
  for (const area of supplied) {
    if (selected("retained")) areas.push(await observeArea(area, mounts, budget));
  }
  for (const path of retained) {
    if (path === dirname(path) || path === home)
      throw new Error("Select a specific retained location");
    areas.push(
      await observeArea(
        {
          rule: "explicit.retained",
          owner: "operator",
          path,
          scope: "retained",
          reason: "Explicit retained location; contents uninspected",
        },
        mounts,
        budget,
      ),
    );
  }
  const nativeVolumeEvidence = [];
  for (const path of nativeVolumes)
    nativeVolumeEvidence.push(
      await inspectNativeVolume(path, platform, deps.readMounts ?? readStorageMounts),
    );
  const openUnlinkedEvidence =
    openUnlinkedPath === undefined
      ? undefined
      : await inspectOpenUnlinkedVolume(openUnlinkedPath, platform, deps.readMounts);
  const volumeEvidence = volumes.map((path) => ({
    path,
    coveringMount: mounts ? (coveringMount(path, mounts) ?? null) : null,
  }));
  const relevant =
    mounts?.filter(
      (m) =>
        (m.extentSharing === "possible" || m.access === "network" || m.access === "automount") &&
        !anchorRoots.some((root) => isPathInside(pathKey(root), pathKey(m.path))),
    ) ?? [];
  const partial =
    (prAnchors &&
      (prAnchors.coverage !== "direct-complete" ||
        prAnchors.excluded > 0 ||
        prAnchors.measurement !== undefined)) ||
    openUnlinkedEvidence !== undefined ||
    nativeVolumeEvidence.some((v) => v.status !== "observed") ||
    areas.some(
      (a) => a.coverage !== "missing" && a.measurement && a.measurement.extent !== "complete",
    ) ||
    areas.some((a) => ["entry-limit", "unavailable", "changed"].includes(a.coverage)) ||
    gitPacks.repositories.some(
      (r) => r.coverage !== "duplicate-store" && r.coverage !== "direct-complete",
    ) ||
    gitPacks.ambiguousFiles > 0 ||
    prDependencies?.namespaces.some(
      (ns) =>
        (ns.coverage !== "direct-complete" && ns.coverage !== "missing") ||
        ns.excluded > 0 ||
        ns.entries.some((entry) => entry.measurement && entry.measurement.extent !== "complete"),
    ) ||
    crabbox.some(
      (r) =>
        (r.coverage !== "direct-complete" && !(r.coverage === "missing" && !staging.length)) ||
        r.receiptsOmitted > 0 ||
        r.unverifiedEntries > 0 ||
        r.excluded > 0 ||
        r.entries.some((e) => e.measurement && e.measurement.extent !== "complete"),
    );
  return {
    status: !mounts || partial ? ("degraded" as const) : ("ok" as const),
    data: {
      mountCoverage: mounts ? "available" : "unknown",
      reportedMounts: publicTemp ? [] : relevant.slice(0, 128),
      omittedMounts: publicTemp ? relevant.length : Math.max(0, relevant.length - 128),
      volumeEvidence,
      ...(nativeVolumes.length ? { nativeVolumeEvidence } : {}),
      ...(openUnlinkedEvidence ? { openUnlinkedEvidence } : {}),
      gitPacks,
      crabbox,
      ...(prDependencies ? { prDependencies } : {}),
      ...(prAnchors ? { prAnchors } : {}),
      areas,
      entryBudget: Number(limit),
      entriesInspected: Number(limit) - budget.remaining,
      reclaimableBytes: null,
    },
  };
}

export async function executeStorageCommand(options: StorageOptions, deps: Dependencies = {}) {
  const startedAt = new Date().toISOString();
  const { config } = await loadConfigForHome(options.home, options.config);
  const policy = config.storage;
  const explicitScope =
    options.system ||
    options.openUnlinked !== undefined ||
    options.goBuildCache !== undefined ||
    [
      options.rule,
      options.family,
      options.repo,
      options.retainedRoot,
      options.nativeVolume,
      options.volume,
      options.project,
      options.at,
      options.crabboxRoot,
      options.prAnchorRoot,
    ].some((values) => values && values.length > 0);
  const useProfile = policy !== undefined && !explicitScope;
  const availableIds = new Set(
    [
      ...localStorageLocations(options.home, deps.platform ?? process.platform, deps.systemRoot),
      crabboxStagingRule,
      prDependenciesRule,
    ].map((rule) => rule.id),
  );
  const skippedRules = useProfile ? (policy.rules ?? []).filter((id) => !availableIds.has(id)) : [];
  const appliedOptions = useProfile
    ? {
        ...options,
        family: policy.families ?? [],
        rule: policy.rules?.filter((id) => !skippedRules.includes(id)) ?? [],
        system: policy.system ?? false,
      }
    : options;
  const { status, data: observation } = await inventoryStorage(
    appliedOptions,
    deps,
    Boolean(useProfile && policy.rules?.length),
    policy?.reviewAgeMinutes,
  );
  const data = skippedRules.length
    ? { ...observation, skippedPlatformRules: skippedRules }
    : observation;
  const view = options.redact ? redactAuditValue(data, options.home, randomUUID()) : data;
  if (options.json)
    return jsonDocument(
      createCommandEnvelope({
        command: "storage",
        startedAt,
        completedAt: new Date().toISOString(),
        status,
        data: view,
      }),
    );
  return (
    formatStorageReport(view, status) +
    (skippedRules.length ? "Unavailable on this platform: " + skippedRules.join(", ") + "\n" : "")
  );
}
