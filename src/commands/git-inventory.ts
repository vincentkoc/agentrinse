import { randomUUID } from "node:crypto";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { createCommandEnvelope, jsonDocument } from "../machine-output.js";
import { redactAuditValue } from "../core/redaction.js";
import { isPathInside } from "../core/safety.js";
import { readStorageMounts, type StorageMount } from "../core/storage-mounts.js";
import { directStorageEntries, observeStoragePath } from "../core/storage-observation.js";
import {
  discoverOwner,
  observeInventorySections,
  compareInventorySections,
  recheckOwner,
} from "../rules/git/inventory-owner.js";
import { protectedStorageName } from "../core/storage-measurement.js";
import { gitObjectFormat, inventoryLooseObjects } from "../rules/git/inventory-loose.js";
import { inventoryPath } from "../rules/git/inventory-path.js";
import { GitIdentityLedger } from "../rules/git/inventory-bytes.js";
import { packHeaderCounts, packHeaderReadLimit } from "../rules/git/temporary-pack-header.js";
import { inventoryPackStore } from "../rules/git/inventory-packs.js";
import { packFileKind } from "../rules/git/pack-storage.js";
import { apfsPrivatePackProbeLimit } from "../rules/git/temporary-pack-apfs.js";
import {
  inventoryRegistrations,
  type ReviewRegistrations,
} from "../rules/git/inventory-registrations.js";
import { linkedCheckoutSummary, managedWorktreeRoots } from "../rules/git/checkout-age.js";
import { lastRetentionText } from "./worktree-lifecycle.js";
import {
  gitLifecycleInput,
  gwtHolderContracts,
  gwtHolderContractsText,
  lastRetentionFor,
} from "../rules/git/inventory-lifecycle.js";

export type GitInventoryOptions = {
  home: string;
  repo: string[];
  repoRoot: string[];
  worktreeRoot: string[];
  maxEntries?: string;
  gwtStatusStdin?: boolean;
  looseObjects?: boolean;
  packHeaders?: boolean;
  promisorIndex?: string;
  apfsPrivatePackBytes?: boolean;
  redact?: boolean;
  json?: boolean;
};
type Dependencies = {
  mounts?: () => Promise<StorageMount[] | undefined>;
  input?: AsyncIterable<Uint8Array>;
  environment?: NodeJS.ProcessEnv;
};
type Repository = {
  path: string;
  coverage: string;
  commonDirectory?: string;
  commonMetadataChanged?: boolean;
  changedSections?: string[];
  uniqueWithinOwner?: ReturnType<GitIdentityLedger["report"]>;
  packs?: Awaited<ReturnType<typeof inventoryPackStore>>["report"];
  looseObjects?: Awaited<ReturnType<typeof inventoryLooseObjects>>["report"];
  worktrees?: Awaited<ReturnType<typeof inventoryRegistrations>>;
};
const maxOwners = 8192;
function literal(p: string) {
  if (!isAbsolute(p) || /[\0\r\n]/u.test(p))
    throw new Error("Git inventory requires absolute literal paths");
  return resolve(p);
}
function repoPath(value: string, home: string) {
  const p = literal(value);
  if (dirname(p) === p || isPathInside(p, home) || p.split(sep).some(protectedStorageName))
    throw new Error("Select a specific durable owner or its direct parent outside protected data");
  return p;
}
export async function inventoryGitOwners(options: GitInventoryOptions, deps: Dependencies = {}) {
  const started = new Date(),
    startedAt = started.toISOString(),
    home = literal(options.home);
  const max = options.maxEntries ?? "1000000";
  if (
    !/^\d+$/u.test(max) ||
    !Number.isSafeInteger(Number(max)) ||
    Number(max) < 1 ||
    Number(max) > 5_000_000
  )
    throw new Error("--max-entries must be an integer between 1 and 5000000");
  if (!options.repo.length && !options.repoRoot.length)
    throw new Error("Select --repo-root or --repo for Git inventory");
  if (options.promisorIndex !== undefined) {
    if (options.repo.length !== 1 || options.repoRoot.length)
      throw new Error("--promisor-index requires one --repo and no --repo-root");
    if (options.promisorIndex !== "auto" && packFileKind(options.promisorIndex) !== "pack")
      throw new Error("--promisor-index requires auto or one pack-<hash>.pack basename");
  }
  if (
    options.repo.length > maxOwners ||
    options.repoRoot.length > 256 ||
    options.worktreeRoot.length > 256
  )
    throw new Error("Git inventory input limit exceeded");
  const budget = { remaining: Number(max) },
    discovery = { remaining: 50_000 },
    slotsBudget = { remaining: 100_000 };
  const headerBudget = options.packHeaders ? { remaining: packHeaderReadLimit } : undefined;
  const apfsPrivateBudget = options.apfsPrivatePackBytes
    ? { remaining: apfsPrivatePackProbeLimit }
    : undefined;
  const explicit = new Set(options.repo.map((p) => repoPath(p, home)));
  const paths = new Set(explicit),
    parents = [...new Set(options.repoRoot.map((p) => repoPath(p, home)))].sort();
  const env = deps.environment ?? process.env;
  const roots = [
    ...new Set([
      ...managedWorktreeRoots(home),
      ...(env.CODEX_HOME ? [join(literal(env.CODEX_HOME), "worktrees")] : []),
      ...(env.DOTFILES_WORKTREES_ROOT ? [literal(env.DOTFILES_WORKTREES_ROOT)] : []),
      ...options.worktreeRoot.map(literal),
    ]),
  ];
  if (roots.some((p) => dirname(p) === p || isPathInside(p, home)))
    throw new Error("Select a specific worktree container");
  const statuses = await gitLifecycleInput(
    options.gwtStatusStdin ? (deps.input ?? process.stdin) : undefined,
  );
  const readMounts = deps.mounts ?? (() => readStorageMounts(process.platform));
  const mounts = await readMounts();
  const repoRoots: {
    path: string;
    coverage: string;
    excluded: number;
    directDirectories: number;
  }[] = [];
  for (const literalPath of parents) {
    const path = mounts ? await inventoryPath(literalPath, mounts) : literalPath;
    if (!path) {
      repoRoots.push({
        path: literalPath,
        coverage: "unavailable-volume",
        excluded: 0,
        directDirectories: 0,
      });
      continue;
    }
    const state = await observeStoragePath(path, mounts);
    if (!state.stats?.isDirectory()) {
      repoRoots.push({
        path,
        coverage: state.stats ? "unexpected-kind" : state.status,
        excluded: 0,
        directDirectories: 0,
      });
      continue;
    }
    const existing = await discoverOwner(path, mounts);
    if (existing.coverage !== "not-owner") {
      repoRoots.push({
        path,
        coverage: "requires-repository-parent",
        excluded: 0,
        directDirectories: 0,
      });
      continue;
    }
    const result = await directStorageEntries(path, mounts, discovery, {
      expected: state.stats,
      protect: protectedStorageName,
    });
    let directDirectories = 0,
      omitted = 0;
    for (const entry of result.entries) {
      if (!entry.stats.isDirectory()) continue;
      directDirectories++;
      if (paths.size >= maxOwners && !paths.has(entry.path)) {
        omitted++;
        continue;
      }
      paths.add(entry.path);
    }
    repoRoots.push({
      path,
      coverage: omitted ? "owner-limit" : result.coverage,
      excluded: result.excluded + omitted,
      directDirectories,
    });
  }
  const ledger = new GitIdentityLedger(),
    stores = new Set<string>(),
    repositories: Repository[] = [];
  let nonRepositories = 0;
  for (const literalPath of [...paths].sort()) {
    const path = mounts ? await inventoryPath(literalPath, mounts) : literalPath;
    if (!path) {
      repositories.push({ path: literalPath, coverage: "unavailable-volume" });
      continue;
    }
    const discovery = await discoverOwner(path, mounts);
    if (!discovery.owner || !mounts) {
      if (discovery.coverage === "not-owner" && !explicit.has(literalPath)) nonRepositories++;
      else repositories.push({ path, coverage: discovery.coverage });
      continue;
    }
    const owner = discovery.owner,
      key = owner.commonStats.dev + ":" + owner.commonStats.ino;
    if (stores.has(key)) {
      repositories.push({ path, coverage: "duplicate-store", commonDirectory: owner.common });
      continue;
    }
    stores.add(key);
    const sections = await observeInventorySections(owner.common, mounts);
    const packLedger = new GitIdentityLedger();
    const adminLedger = new GitIdentityLedger();
    const reviews: ReviewRegistrations[] = [];
    const { report: packs, verifyIndex } = await inventoryPackStore(
      owner.common,
      mounts,
      budget,
      packLedger,
      headerBudget,
      apfsPrivateBudget,
      options.promisorIndex,
    );
    const worktrees = await inventoryRegistrations(
      owner,
      roots,
      mounts,
      budget,
      slotsBudget,
      adminLedger,
      statuses,
      reviews,
      started,
    );
    const loose = options.looseObjects
      ? await inventoryLooseObjects(owner.common, mounts, budget)
      : undefined;
    const looseObjects = loose?.report;
    let bound = await recheckOwner(owner, mounts, readMounts);
    if (bound && reviews.length) {
      for (const review of reviews) await review(bound.owner, bound.mounts);
      bound = await recheckOwner(owner, mounts, readMounts);
    }
    if (!bound) {
      repositories.push({ path, commonDirectory: owner.common, coverage: "changed" });
      continue;
    }
    // Marker names establish whether the selected packs are promisor packs.
    // Close the directory observation after the potentially long file recheck.
    const indexChanged = verifyIndex && !(await verifyIndex(bound.mounts));
    const changed = await compareInventorySections(owner.common, sections, mounts, bound.mounts);
    const keepPacks = !changed.objects && !changed.pack;
    if (keepPacks && packs.promisorIndex && (changed.config || indexChanged))
      packs.promisorIndex = {
        coverage: "unavailable",
        reason: changed.config ? "configuration-changed" : "changed-index-sample",
      };
    if (changed.maintenanceLockMount && packs.maintenanceLockNamePresent !== null) {
      packs.maintenanceLockNamePresent = null;
      packs.excluded++;
    }
    const keepRegistrations = !changed.worktrees;
    const sameFormat =
      !changed.config ||
      !looseObjects?.objectFormat ||
      (await gitObjectFormat(owner.common)) === looseObjects.objectFormat;
    const keepLoose =
      sameFormat && (!changed.objects || (loose && (await loose.verifyFanouts(bound.mounts))));
    const changedSections = [
      ...(keepPacks ? [] : ["packs"]),
      ...(keepRegistrations ? [] : ["worktrees"]),
      ...(!keepLoose && looseObjects ? ["looseObjects"] : []),
    ];
    const localLedger = new GitIdentityLedger();
    if (keepPacks) localLedger.merge(packLedger);
    if (keepRegistrations) localLedger.merge(adminLedger);
    ledger.merge(localLedger);
    const coverage =
      changedSections.length ||
      (looseObjects && looseObjects.coverage !== "complete") ||
      packs.changedTemporaryNames ||
      packs.promisorIndex?.coverage === "unavailable" ||
      (packs.apfsPrivate && packs.apfsPrivate.coverage !== "complete") ||
      packs.observedPackHeaders?.withheld ||
      packs.observedPackHeaders?.readLimitSkipped ||
      !["direct-complete", "missing"].includes(packs.packCoverage) ||
      packs.objectRootCoverage !== "direct-complete" ||
      packs.excluded ||
      worktrees.coverage !== "complete"
        ? "partial"
        : "complete";
    repositories.push({
      path,
      commonDirectory: owner.common,
      coverage,
      ...(bound.commonMetadataChanged ? { commonMetadataChanged: true } : {}),
      ...(changedSections.length ? { changedSections } : {}),
      ...(keepPacks ? { packs } : {}),
      ...(keepRegistrations ? { worktrees } : {}),
      ...(looseObjects && keepLoose ? { looseObjects } : {}),
      uniqueWithinOwner: localLedger.report(started),
    });
  }
  const registrations = repositories.flatMap((r) => r.worktrees?.entries ?? []);
  const counts = new Map<string, number>();
  for (const r of registrations) counts.set(r.path, (counts.get(r.path) ?? 0) + 1);
  let conflictingRegistrations = 0;
  for (const r of registrations)
    if (counts.get(r.path) !== 1) {
      r.presence = "withheld";
      delete r.checkoutAge;
      delete r.checkoutDevice;
      delete r.detached;
      r.nativeReview = "retain";
      r.gwtDirectoryBindings = "unknown";
      r.finishedEvidence = null;
      if (r.adminInspection)
        r.adminInspection = {
          source: "admin-slot",
          authority: "observation-only",
          identity: "unverified",
          status: "unknown",
          reason: "conflicting-registration",
        };
      conflictingRegistrations++;
    }
  if (!options.redact)
    for (const r of registrations) {
      if (
        r.presence === "reciprocal" &&
        r.detached !== undefined &&
        counts.get(r.path) === 1 &&
        r.nativeReview === "review-native-closeout"
      ) {
        const retention = lastRetentionFor(statuses, r.path);
        if (retention) r.lastRetention = retention;
      }
    }
  const headerCounts = packHeaderCounts();
  let observedHeaderStores = 0,
    completeHeaderStores = 0;
  for (const repo of repositories) {
    const counts = repo.packs?.observedPackHeaders;
    if (!counts) continue;
    observedHeaderStores++;
    if (repo.packs?.headerCoverage === "complete") completeHeaderStores++;
    for (const key of Object.keys(counts) as (keyof typeof counts)[])
      headerCounts[key] += counts[key];
  }
  const headerScopeIncomplete =
    completeHeaderStores !== stores.size ||
    repoRoots.some((root) => root.coverage !== "direct-complete" || root.excluded > 0) ||
    repositories.some((repo) => !repo.commonDirectory);
  const headerCoverage = !headerBudget
    ? "not-requested"
    : !headerScopeIncomplete
      ? "complete"
      : observedHeaderStores
        ? "partial"
        : "unavailable";
  const bytes = ledger.report(started),
    summary = {
      packHeaders: {
        requested: !!headerBudget,
        coverage: headerCoverage,
        observedStores: headerBudget ? observedHeaderStores : null,
        completeStores: headerBudget ? completeHeaderStores : null,
        observed:
          headerBudget && (observedHeaderStores || !headerScopeIncomplete) ? headerCounts : null,
        readsAttempted: headerBudget ? packHeaderReadLimit - headerBudget.remaining : null,
        readLimit: packHeaderReadLimit,
      },
      looseObjects: {
        requested: !!options.looseObjects,
        regularNames: options.looseObjects
          ? repositories.reduce((n, r) => n + (r.looseObjects?.regularNames ?? 0), 0)
          : null,
        completeStores: repositories.filter((r) => r.looseObjects?.coverage === "complete").length,
      },
      commonStores: stores.size,
      nonRepositories,
      partialOwners: repositories.filter(
        (r) => !["complete", "duplicate-store"].includes(r.coverage),
      ).length,
      ...linkedCheckoutSummary(registrations),
      linkedRegistrations: registrations.length,
      checkoutDevices: {
        registrations: registrations.length,
        sameAsCommon: registrations.filter((r) => r.checkoutDevice === "same-as-common").length,
        differentFromCommon: registrations.filter(
          (r) => r.checkoutDevice === "different-from-common",
        ).length,
        unknown: registrations.filter((r) => r.checkoutDevice === undefined).length,
      },
      gwtDirectoryBindings: {
        registrations: registrations.length,
        same: registrations.filter((r) => r.gwtDirectoryBindings === "same").length,
        deviceOnlyDifference: registrations.filter(
          (r) => r.gwtDirectoryBindings === "device-only-difference",
        ).length,
        otherMismatch: registrations.filter((r) => r.gwtDirectoryBindings === "other-mismatch")
          .length,
        unknown: registrations.filter((r) => r.gwtDirectoryBindings === "unknown").length,
      },
      nativeListedRegistrations: registrations.filter((r) => r.nativeListed === true).length,
      adminBacklinkOnly: registrations.filter((r) => r.source === "admin-backlink").length,
      missing: registrations.filter((r) => r.presence === "missing").length,
      reciprocal: registrations.filter((r) => r.presence === "reciprocal").length,
      unresolved: registrations.filter(
        (r) => r.presence === "withheld" || r.presence === "present-unverified",
      ).length,
      missingPrunable: registrations.filter((r) => r.presence === "missing" && r.prunable === true)
        .length,
      missingLocked: registrations.filter((r) => r.presence === "missing" && r.locked === true)
        .length,
      prunable: registrations.filter((r) => r.prunable === true).length,
      locked: registrations.filter((r) => r.locked === true).length,
      finishedHeadAndRelease:
        statuses.mode === "inventory-v1"
          ? registrations.filter((r) => r.finishedEvidence?.signedHead).length
          : null,
      enrolledUnpinnedMatchingLock:
        statuses.mode === "inventory-v1"
          ? registrations.filter((r) => r.finishedEvidence?.enrolledLock).length
          : null,
      nativeCloseoutReview:
        statuses.mode === "inventory-v1"
          ? registrations.filter((r) => r.nativeReview === "review-native-closeout").length
          : null,
      gwtEvidence: statuses.mode,
      gwtLedger: statuses.ledger,
      gwtHolderContracts: gwtHolderContracts(statuses),
      unmatchedGwtPaths: [...statuses.rows.keys(), ...statuses.legacy.keys()].filter(
        (p) => !counts.has(p),
      ).length,
      conflictingRegistrations,
    };
  const status =
    summary.gwtLedger === "absent" ||
    summary.partialOwners ||
    conflictingRegistrations ||
    bytes.changedIdentitiesOmitted ||
    repoRoots.some((r) => r.coverage !== "direct-complete" || r.excluded)
      ? ("degraded" as const)
      : ("ok" as const);
  return {
    startedAt,
    status,
    data: {
      summary,
      bytes,
      repoRoots,
      repositories,
      bounds: {
        maxEntries: Number(max),
        entriesObserved: Number(max) - budget.remaining,
        ownerDiscoveryLimit: 50_000,
        registrationSlotLimit: 100_000,
        maxOwners,
      },
      worktreeRoots: roots,
      holderStatus: "not-inspected",
      reclaimableBytes: null,
    },
  };
}

export async function executeGitInventory(
  options: GitInventoryOptions,
  dependencies: Dependencies = {},
) {
  const { startedAt, status, data } = await inventoryGitOwners(options, dependencies);
  const view = options.redact ? redactAuditValue(data, options.home, randomUUID()) : data;
  if (options.json)
    return jsonDocument(
      createCommandEnvelope({
        command: "git-inventory",
        startedAt,
        completedAt: new Date().toISOString(),
        status,
        data: view,
      }),
    );
  const { summary: s, bytes: b } = view;
  const age = b.temporaryNames.packMetadataAge;
  const lines = [
    `Git inventory (${status}): ${s.commonStores} stores, ${s.partialOwners} partial or withheld owners.`,
    `Observed direct Git files: ${b.uniqueFiles.files} unique identities, ${b.uniqueFiles.logicalBytes} logical bytes, ${b.uniqueFiles.allocatedBytes} allocated bytes; ${b.changedIdentitiesOmitted} changing identities omitted.`,
    `Temporary pack-directory names: ${b.temporaryNames.observedNames}, ${b.temporaryNames.uniqueIdentities.files} unique inodes, ${b.temporaryNames.uniqueIdentities.allocatedBytes} allocated bytes; all observed links temporary: ${b.temporaryNames.allLinksAccountedForAndTemporary.allocatedBytes} allocated bytes; shared with other names: ${b.temporaryNames.alsoHasNonTemporaryName.allocatedBytes}; unknown links: ${b.temporaryNames.unobservedLinks.allocatedBytes}.`,
    s.packHeaders.observed
      ? `Temporary pack name classification (${s.packHeaders.coverage}, ${s.packHeaders.completeStores}/${s.commonStores} complete stores): ${s.packHeaders.observed.empty} empty, ${s.packHeaders.observed.headerOnly} header only, ${s.packHeaders.observed.unknown} unknown contents, ${s.packHeaders.observed.withheld} withheld, ${s.packHeaders.observed.readLimitSkipped} skipped at the read limit.`
      : s.packHeaders.requested
        ? "Temporary pack name classification unavailable for the selected scope."
        : "Use --pack-headers to classify temporary pack names.",
    ...(s.packHeaders.readsAttempted === null
      ? []
      : [
          `Temporary pack header reads attempted: ${s.packHeaders.readsAttempted}. Only exact 12-byte files are eligible.`,
        ]),
    `Loose objects: ${s.looseObjects.requested ? `${s.looseObjects.regularNames} observed regular names, ${s.looseObjects.completeStores}/${s.commonStores} complete stores` : "not measured; use --loose-objects"}.`,
    `Observed linked registrations: ${s.linkedRegistrations} (${s.nativeListedRegistrations} Git-listed, ${s.adminBacklinkOnly} admin-backlink only), ${s.reciprocal} reciprocal, ${s.missing} missing (${s.missingPrunable} prunable, ${s.missingLocked} locked), ${s.prunable} Git-prunable, ${s.locked} locked, ${s.unresolved} unresolved.`,
    `Linked checkout HEAD: ${s.detached} detached, ${s.attached} attached, ${s.unknownHeadMode} unknown.`,
    `Linked checkout directory devices (${s.checkoutDevices.registrations} observed registrations): ${s.checkoutDevices.sameAsCommon} same as the common Git directory, ${s.checkoutDevices.differentFromCommon} different, ${s.checkoutDevices.unknown} unknown.`,
    ...(s.gwtEvidence === "not-supplied"
      ? []
      : [
          `Compared GWT directory bindings for ${s.gwtDirectoryBindings.registrations} observed registrations. ${s.gwtDirectoryBindings.same} same, ${s.gwtDirectoryBindings.deviceOnlyDifference} device-only difference, ${s.gwtDirectoryBindings.otherMismatch} other mismatch, ${s.gwtDirectoryBindings.unknown} unknown. These observations do not establish device continuity or authorize cleanup.`,
        ]),
    `Linked checkout creation age: ${s.checkoutAge.over48h} over 48 hours, ${s.checkoutAge.within48h} within 48 hours, ${s.checkoutAge.unknown} unknown. Age alone does not authorize cleanup.`,
    ...view.repositories.flatMap(
      (repo) =>
        repo.worktrees?.entries
          .filter((r) => r.detached === true || r.checkoutAge === "over-48h")
          .map(
            (r) =>
              `  ${r.detached === true ? "detached  " : ""}${r.checkoutAge ?? "unknown"}  ${r.path}`,
          ) ?? [],
    ),
    `Direct files of missing registrations: ${b.missingAdminFiles.allocatedBytes} allocated bytes. Reclaimable bytes unknown.`,
    `GWT evidence: ${s.gwtEvidence}. Ledger ${s.gwtLedger ?? "unknown"}. Native closeout review: ${s.gwtEvidence === "inventory-v1" ? s.nativeCloseoutReview : "unverified"}. Confirm holders, protected history and native retirement gates with the allocator.`,
    ...gwtHolderContractsText(s.gwtHolderContracts),
    `Temporary pack metadata age: ${age.over48h.files} distinct inodes over 48 hours (${age.over48h.allocatedBytes} allocated bytes), ${age.within48h.files} within 48 hours (${age.within48h.allocatedBytes} allocated bytes), ${age.unknown.files} unknown (${age.unknown.allocatedBytes} allocated bytes).`,
    `Single-link temporary packs over 48 hours: ${age.singleLinkOver48h.files} inodes, ${age.singleLinkOver48h.allocatedBytes} allocated bytes.`,
    ...Object.entries(b.byKind).map(
      ([kind, n]) =>
        `${kind}: ${n.files} unique files, ${n.logicalBytes} logical bytes, ${n.allocatedBytes} allocated bytes`,
    ),
    ...Object.entries(b.missingAdminByState).map(
      ([kind, n]) => `Missing registration ${kind}: ${n.allocatedBytes} allocated bytes`,
    ),
    ...lastRetentionText(
      view.repositories.flatMap(
        (repo) => repo.worktrees?.entries.map((r) => r.lastRetention) ?? [],
      ),
    ),
    ...view.repoRoots.map(
      (r) => `Repository parent ${r.path}: ${r.coverage}, ${r.excluded} withheld.`,
    ),
    ...view.repositories.map((r) => {
      if (!r.uniqueWithinOwner) return `${r.coverage}  ${r.path}`;
      const files = r.uniqueWithinOwner.temporaryNames;
      const pack = r.packs
        ? `${files.observedNames} temporary names, ${files.uniqueIdentities.allocatedBytes} temporary-name allocated bytes, ${files.packMetadataAge.singleLinkOver48h.allocatedBytes} allocated bytes in single-link temporary packs over 48 hours`
        : "pack count withheld";
      const registrations = r.worktrees
        ? `${r.worktrees.entries.length} registration entries`
        : "registration count withheld";
      const changed = r.changedSections?.length
        ? `  changed sections: ${r.changedSections.join(", ")}`
        : "";
      const apfs = r.packs?.apfsPrivate;
      const privateBytes = apfs
        ? "observedPrivateBytes" in apfs
          ? `; APFS private (${apfs.coverage}): ${apfs.observedPrivateBytes ?? "unknown"} bytes across ${apfs.measured} measured packs (${apfs.measuredAllocatedBytes ?? "unknown"} allocated bytes, ${apfs.withheld} withheld, ${apfs.budgetSkipped} skipped)`
          : "; APFS private: unavailable"
        : "";
      const pairs = r.packs?.promisorPairs;
      const selection = r.packs?.promisorIndex;
      let lookup = "";
      if (selection?.coverage === "sampled") {
        const {
          sample,
          indexedPacks,
          unindexedMarkedPacks,
          unindexedMarkedLogicalBytes,
          secondLargestUnindexedMarkedPack,
          selectedMarked,
          selectedUnmarked,
          unmapped,
        } = selection;
        lookup =
          `. The index lists ${indexedPacks} packs and omits ${unindexedMarkedPacks} marked packs (${unindexedMarkedLogicalBytes} logical bytes). ` +
          (secondLargestUnindexedMarkedPack
            ? `The second-largest omitted marked pack is ${secondLargestUnindexedMarkedPack.id} (${secondLargestUnindexedMarkedPack.logicalBytes} logical bytes). `
            : "") +
          `Sample ${sample.id} (${sample.logicalBytes} logical bytes, ${sample.objects} objects) maps to ${selectedMarked} marked copies, ${selectedUnmarked} unmarked copies and ${unmapped} unindexed objects.`;
        if (selectedUnmarked)
          lookup += " Review fetch-time repacking before another fetch. Preserve all packs.";
      } else if (selection?.coverage === "unavailable")
        lookup = `. Promisor index comparison unavailable (${selection.reason}).`;
      else if (selection) lookup = ". No mixed pack pairs observed.";
      const newer = pairs?.markedPacksNewerThanMidx;
      const markers =
        pairs && (pairs.marked || pairs.markersWithoutPair)
          ? `, ${pairs.marked} marked and ${pairs.unmarked} unmarked pack pairs, ${pairs.markersWithoutPair} .promisor marker${pairs.markersWithoutPair === 1 ? "" : "s"} without a pair`
          : "";
      const recent = newer?.files
        ? `, ${newer.files} marked pack${newer.files === 1 ? "" : "s"} newer than the multi-pack index (${newer.allocatedBytes} allocated bytes)`
        : "";
      return `${r.coverage}  ${r.path}  ${pack}${markers}${recent}, ${registrations}${changed}${privateBytes}${lookup}`;
    }),
  ];
  return lines.join("\n") + "\n";
}
