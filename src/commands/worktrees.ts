import { randomUUID } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { lstat, opendir, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { inventoryGit as git } from "../adapters/git/inventory-command.js";

import { parseWorktreePorcelain, type GitWorktreeRecord } from "../adapters/git/porcelain.js";
import { missingAdminSizes, registeredCheckoutPath } from "../adapters/git/worktree-admin-size.js";
import {
  directPr,
  openClawPrProject,
  reportPrWorktrees,
  type PrProject,
} from "../rules/openclaw/pr-worktrees.js";
import { readPrGcPreview } from "../rules/openclaw/pr-gc-preview.js";
import { selectedBinding } from "../rules/git/selected-binding.js";
import {
  linkedCheckoutSummary,
  managedWorktreeRoots,
  recheckedLinkedCheckoutEvidence,
  type LinkedCheckoutEvidence,
} from "../rules/git/checkout-age.js";
import {
  projectWorktreeContainers,
  projectWorktreeRoots,
} from "../rules/git/project-worktree-roots.js";
import { coveringMount, readStorageMounts } from "../core/storage-mounts.js";
import { sameDirectoryBinding, sameObservation } from "../core/storage-observation.js";
import { isArtifactAgentState } from "../core/artifact-measurement.js";
import { measurePath } from "../core/measure.js";
import { redactAuditValue } from "../core/redaction.js";
import { isPathInside } from "../core/safety.js";
import { createCommandEnvelope, jsonDocument } from "../machine-output.js";
import {
  finishedEvidence,
  lastRetentionFor,
  gitLifecycleInput,
  gwtHolderContracts,
  gwtHolderContractsText,
  lifecycleEvidence,
  projectedOwnerCounts,
} from "../rules/git/inventory-lifecycle.js";

import { lastRetentionText, type LastRetention } from "./worktree-lifecycle.js";
import { sameCanonicalPath } from "../core/windows-paths.js";

const DISCOVERY_LIMIT = 50_000;
const TIME_BUDGET_MS = 180_000;

type Root = { path: string; status: "available" | "absent" | "incomplete" };
type Kind = "registered-linked" | "standalone" | "unresolved" | "missing";
type Size = { status: "complete" | "lower-bound" | "unavailable"; logicalBytes: number | null };
type Entry = LinkedCheckoutEvidence &
  ReturnType<typeof lifecycleEvidence> & {
    lastRetention?: LastRetention;
    path: string;
    kind: Kind;
    unresolvedReason?:
      | "empty-group"
      | "group-with-nondirectory-entries"
      | "no-git-marker"
      | "unverified-checkout"
      | "inspection-incomplete";
    ownerRepository?: string;
    directoryAgeDays?: number;
    locked?: boolean;
    gwtLock?: boolean;
    prunable?: boolean;
    projectedOwners?: ReturnType<typeof projectedOwnerCounts>;
    finishedEvidence?: NonNullable<ReturnType<typeof finishedEvidence>>;
    disposition: "review-native-closeout" | "recorded-removed" | "retain";
    size?: Size;
    adminDirectFileBytes?: number | null;
  };
type Options = {
  home: string;
  root: string[];
  repo: string[];
  projectRoots?: boolean;
  openclawPrGcStdin?: boolean;
  measure?: boolean;
  maxEntries?: string;
  gwtStatusStdin?: boolean;
  json?: boolean;
  redact?: boolean;
};
type Dependencies = {
  environment?: NodeJS.ProcessEnv;
  input?: AsyncIterable<Uint8Array>;
  readMounts?: typeof readStorageMounts;
};

function missing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function absolute(path: string): string {
  if (!isAbsolute(path)) throw new Error("Worktree inventory paths must be absolute");
  return resolve(path);
}

function withinRoot(roots: Root[], path: string): boolean {
  return roots.some((root) => {
    const parts = relative(root.path, path).split(sep);
    return (
      root.status === "available" &&
      path !== root.path &&
      isPathInside(root.path, path) &&
      parts.length <= 2
    );
  });
}

export async function inventoryWorktrees(options: Options, dependencies: Dependencies = {}) {
  const started = new Date();
  const home = absolute(options.home);
  const env = dependencies.environment ?? process.env;
  if (
    options.openclawPrGcStdin &&
    (!options.projectRoots ||
      options.repo.length !== 1 ||
      options.gwtStatusStdin ||
      options.root.length)
  )
    throw new Error(
      "--openclaw-pr-gc-stdin requires --project-roots, exactly one --repo, no additional --root, and exclusive stdin",
    );
  const importOwner = options.openclawPrGcStdin ? absolute(options.repo[0]!) : undefined;
  const preview = importOwner
    ? await readPrGcPreview(dependencies.input ?? process.stdin, importOwner)
    : undefined;
  const configured = [...options.root];
  if (!configured.length && !importOwner) {
    configured.push(...managedWorktreeRoots(home));
    if (env.CODEX_HOME) configured.push(join(absolute(env.CODEX_HOME), "worktrees"));
    if (env.DOTFILES_WORKTREES_ROOT) configured.push(absolute(env.DOTFILES_WORKTREES_ROOT));
  }
  if (options.projectRoots && !options.repo.length)
    throw new Error("--project-roots requires --repo");
  const paths = new Set(configured.map(absolute));
  if ([...paths].some((path) => isPathInside(path, home) || dirname(path) === path))
    throw new Error(
      "Refusing the home, its ancestors, or a filesystem root as a worktree container",
    );
  const maxEntries = Number(options.maxEntries ?? 10_000);
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 1_000_000)
    throw new Error("--max-entries must be between 1 and 1000000");
  if (options.maxEntries !== undefined && !/^\d+$/u.test(options.maxEntries))
    throw new Error("--max-entries must be a positive integer");
  const statuses = await gitLifecycleInput(
    options.gwtStatusStdin ? (dependencies.input ?? process.stdin) : undefined,
  );
  const deadline = AbortSignal.timeout(TIME_BUDGET_MS);
  const roots: Root[] = [];
  const prProjects = new Map<string, PrProject>();
  const entries = new Map<string, Entry>();
  const registrations = new Map<string, GitWorktreeRecord>();
  const owners = new Map<string, string>();
  const conflicting = new Map<string, Set<string>>();
  const repositories = new Map<string, GitWorktreeRecord[]>();
  const explicitRegistrations = new Map<string, string>();
  const problems: { path: string; code: string }[] = [];
  let inspected = 0;

  function entry(path: string, kind: Kind): Entry {
    const value: Entry = {
      path,
      kind,
      ...lifecycleEvidence(statuses, path),
      disposition: "retain",
    };
    const projected = projectedOwnerCounts(statuses, path);
    if (projected) value.projectedOwners = projected;
    entries.set(path, value);
    return value;
  }

  async function bindRecord(
    item: Entry,
    record: GitWorktreeRecord,
    stats: BigIntStats,
    admin?: string,
  ) {
    if (admin !== undefined) {
      const current = await lstat(item.path, { bigint: true }).catch(() => undefined);
      if (
        current &&
        sameDirectoryBinding(stats, current) &&
        (await realpath(item.path)
          .then(async (real) => sameCanonicalPath(real, item.path))
          .catch(() => false))
      ) {
        Object.assign(
          item,
          await recheckedLinkedCheckoutEvidence(record, stats.birthtimeNs, started, {
            path: item.path,
            admin,
            signal: deadline,
          }),
        );
      } else item.checkoutAge = "unknown";
    }
    Object.assign(item, lifecycleEvidence(statuses, item.path, record));
    item.locked = record.locked !== undefined;
    item.gwtLock = /^gwt-finish\.v2:[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu.test(
      record.locked ?? "",
    );
    item.prunable = record.prunable !== undefined;
    if (statuses.mode === "inventory-v1") {
      // Only git-inventory checks all four recorded identities for native review.
      if (item.kind === "registered-linked" && item.detached !== undefined) {
        const evidence = finishedEvidence(statuses, item.path, record);
        if (evidence) item.finishedEvidence = evidence;
        if (!options.redact && evidence?.enrolledLock) {
          const retention = lastRetentionFor(statuses, item.path, {
            record,
            roots: paths,
            checkoutStats: stats,
          });
          if (retention) item.lastRetention = retention;
        }
      }
      return;
    }
    if (
      item.kind === "registered-linked" &&
      item.gwtLock &&
      ((item.lifecycle === "finished" && item.ownerSignoff === "released") ||
        (item.lifecycle === "cancelled" && item.ownerSignoff === "cancelled"))
    )
      item.disposition = "review-native-closeout";
  }

  async function readRepository(path: string, explicit = false) {
    if (!(await sameCanonicalPath(await realpath(path), path))) throw new Error("aliased checkout");
    const top = (await git(path, ["rev-parse", "--show-toplevel"], deadline)).replace(
      /\r?\n$/u,
      "",
    );
    if (resolve(top) !== path) throw new Error("parent repository");
    const common = (
      await git(path, ["rev-parse", "--path-format=absolute", "--git-common-dir"], deadline)
    ).replace(/\r?\n$/u, "");
    let records = repositories.get(common);
    if (!records) {
      records = parseWorktreePorcelain(
        await git(path, ["worktree", "list", "--porcelain", "-z"], deadline),
      );
      repositories.set(common, records);
      for (const record of records) {
        const checkout = resolve(record.path);
        const priorOwner = owners.get(checkout);
        if (priorOwner && records[0]) {
          const claims = conflicting.get(checkout) ?? new Set([priorOwner]);
          claims.add(resolve(records[0].path));
          conflicting.set(checkout, claims);
        }
        registrations.set(checkout, record);
        if (records[0]) owners.set(checkout, resolve(records[0].path));
      }
    }
    if (explicit && records[0]) {
      const owner = resolve(records[0].path);
      for (const record of records.slice(1)) explicitRegistrations.set(resolve(record.path), owner);
    }
    return records.find((record) => resolve(record.path) === path);
  }

  function incompleteCheckout(path: string) {
    entry(path, "unresolved").unresolvedReason = "inspection-incomplete";
    problems.push({ path, code: "WORKTREE_INSPECTION_INCOMPLETE" });
  }

  const deferredGroups = new Map<string, BigIntStats>();
  async function scan(directory: string, depth: 1 | 2, directoryStats: BigIntStats): Promise<void> {
    let directoryEntries = 0;
    let directEntries = 0;
    const children = await opendir(directory);
    for await (const child of children) {
      if (++inspected > DISCOVERY_LIMIT || deadline.aborted) throw new Error("discovery limit");
      directEntries++;
      // In preview-only mode the owner consumes direct pr-N children. Keep failed
      // templates and unrelated nested checkouts out of this traversal.
      const prProject = prProjects.get(directory);
      const path = join(directory, child.name);
      const pr = directPr(path, directory);
      if (importOwner && directory === join(importOwner, ".worktrees") && !pr) continue;
      if (!child.isDirectory() && !child.isSymbolicLink()) {
        if (prProject && pr) entry(path, "unresolved").unresolvedReason = "unverified-checkout";
        continue;
      }
      directoryEntries++;
      if (entries.has(path)) continue;
      try {
        const stats = await lstat(path, { bigint: true });
        if (stats.isSymbolicLink() || !stats.isDirectory() || stats.dev !== directoryStats.dev) {
          entry(path, "unresolved");
          continue;
        }
        if (pr && (prProject || (importOwner && directory === join(importOwner, ".worktrees")))) {
          const item = entry(path, "unresolved");
          const record = prProject?.records.get(pr);
          if (!prProject || !projectMounts || !record?.head || record.bare) continue;
          const binding = await selectedBinding(path, prProject.owner, projectMounts);
          if (!binding) continue;
          prProject.bindings.set(pr, binding);
          item.kind = "registered-linked";
          item.directoryAgeDays = Math.max(
            0,
            Math.floor((started.getTime() - Number(stats.mtimeMs)) / 86_400_000),
          );
          await bindRecord(item, record, stats, binding.admin);
          continue;
        }
        let marker;
        try {
          marker = await lstat(join(path, ".git"));
        } catch (error) {
          if (!missing(error)) throw error;
        }
        // A selected container owns its own scan, even when it is nested in another root.
        if (!marker && paths.has(path)) {
          deferredGroups.set(path, stats);
          continue;
        }
        if (!marker && depth === 1) {
          await scan(path, 2, stats);
          continue;
        }
        const item = entry(path, "unresolved");
        item.directoryAgeDays = Math.max(
          0,
          Math.floor((started.getTime() - Number(stats.mtimeMs)) / 86_400_000),
        );
        if (!marker) {
          item.unresolvedReason = "no-git-marker";
          continue;
        }
        if (!marker.isFile() && !marker.isDirectory()) continue;
        const record = await readRepository(path);
        if (!record) continue;
        // The main checkout may also use a gitfile (e.g. --separate-git-dir).
        if (owners.get(path) === path) {
          item.kind = "standalone";
          await bindRecord(item, record, stats);
        } else {
          const admin = resolve(
            (await git(path, ["rev-parse", "--absolute-git-dir"], deadline)).replace(/\r?\n$/u, ""),
          );
          if ((await registeredCheckoutPath(admin)) !== path) continue;
          item.kind = "registered-linked";
          await bindRecord(item, record, stats, admin);
        }
      } catch {
        incompleteCheckout(path);
      }
    }
    const group = depth === 2 ? directoryStats : deferredGroups.get(directory);
    if (group && !directoryEntries) {
      const end = await lstat(directory, { bigint: true });
      if (!sameObservation(group, end)) throw new Error("group changed during inspection");
      entry(directory, "unresolved").unresolvedReason = directEntries
        ? "group-with-nondirectory-entries"
        : "empty-group";
    }
  }

  const projectMounts = options.projectRoots
    ? await (dependencies.readMounts ?? readStorageMounts)(process.platform)
    : undefined;
  const withheldContainers: string[] = [];
  for (const path of new Set(options.repo.map(absolute))) {
    try {
      if (
        options.projectRoots &&
        (!projectMounts || coveringMount(path, projectMounts)?.access !== "local")
      ) {
        problems.push({ path, code: "WORKTREE_PROJECT_MOUNTS_UNAVAILABLE" });
        continue;
      }
      const record = await readRepository(path, true);
      if (projectMounts) {
        if (!record || owners.get(path) !== path) {
          problems.push({ path, code: "WORKTREE_PROJECT_OWNER_REQUIRED" });
          continue;
        }
        const { available, withheld } = await projectWorktreeRoots(
          path,
          home,
          projectMounts,
          !!importOwner,
        );
        for (const root of available) {
          paths.add(root);
        }
        const container = join(path, ".worktrees");
        if (available.includes(container)) {
          const records = repositories.get(join(path, ".git"));
          const project =
            records && (await openClawPrProject(path, projectMounts, records, deadline));
          if (project) prProjects.set(container, project);
        }
        for (const root of withheld) {
          withheldContainers.push(root);
          problems.push({ path: root, code: "WORKTREE_PROJECT_ROOT_INCOMPLETE" });
        }
      }
    } catch {
      problems.push({ path, code: "WORKTREE_REGISTRATIONS_UNAVAILABLE" });
    }
  }
  for (const path of [...paths].sort()) {
    const root: Root = { path, status: "available" };
    roots.push(root);
    const group = deferredGroups.get(path);
    try {
      deadline.throwIfAborted();
      const stats = await lstat(path, { bigint: true });
      deadline.throwIfAborted();
      if (!stats.isDirectory() || !(await sameCanonicalPath(await realpath(path), path)))
        throw new Error("unsafe root");
      if (group && !sameDirectoryBinding(group, stats)) throw new Error("group replaced");
      try {
        deadline.throwIfAborted();
        await lstat(join(path, ".git"));
        throw new Error("root is a checkout");
      } catch (error) {
        if (!missing(error)) throw error;
      }
      deadline.throwIfAborted();
      await scan(path, 1, stats);
    } catch (error) {
      if (group) incompleteCheckout(path);
      root.status = !group && missing(error) ? "absent" : "incomplete";
      if (root.status === "incomplete") problems.push({ path, code: "WORKTREE_ROOT_INCOMPLETE" });
    }
  }
  const externalRegistrations: {
    path: string;
    ownerRepository?: string;
    ownerRepositories?: string[];
    presence: "directory" | "missing" | "unresolved";
  }[] = [];
  for (const [path, ownerRepository] of explicitRegistrations) {
    if (importOwner && !directPr(path, join(importOwner, ".worktrees"))) continue;
    if (withinRoot(roots, path) || entries.has(path)) continue;
    const claims = conflicting.get(path);
    if (claims) {
      externalRegistrations.push({
        path,
        ownerRepositories: [...claims].sort(),
        presence: "unresolved",
      });
      problems.push({ path, code: "WORKTREE_REGISTRATION_CONFLICT" });
      continue;
    }
    let presence: "directory" | "missing" | "unresolved" = "unresolved";
    try {
      if (
        !deadline.aborted &&
        !(projectMounts && coveringMount(path, projectMounts)?.access !== "local") &&
        !withheldContainers.some((root) => path === root || path.startsWith(root + sep)) &&
        (await sameCanonicalPath(await realpath(dirname(path)), dirname(path)))
      ) {
        deadline.throwIfAborted();
        const stats = await lstat(path);
        if (stats.isDirectory()) presence = "directory";
      }
    } catch (error) {
      if (missing(error)) presence = "missing";
    }
    externalRegistrations.push({ path, ownerRepository, presence });
  }
  let historicalMissing = 0;
  for (const path of new Set([
    ...registrations.keys(),
    ...statuses.legacy.keys(),
    ...statuses.rows.keys(),
  ])) {
    if (importOwner && !directPr(path, join(importOwner, ".worktrees"))) continue;
    if (entries.has(path) || !withinRoot(roots, path)) continue;
    try {
      deadline.throwIfAborted();
      // Only inspect a literal registration below a verified container. A linked
      // parent may point outside it, so keep parent identity failures unresolved.
      const parent = dirname(path);
      try {
        const stats = await lstat(parent);
        deadline.throwIfAborted();
        if (!stats.isDirectory() || !(await sameCanonicalPath(await realpath(parent), parent))) {
          entry(path, "unresolved");
          continue;
        }
      } catch (error) {
        if (!missing(error)) throw error;
      }
      deadline.throwIfAborted();
      await lstat(path);
      entry(path, "unresolved");
    } catch (error) {
      if (deadline.aborted && error === deadline.reason) {
        incompleteCheckout(path);
        continue;
      }
      const item = entry(path, missing(error) ? "missing" : "unresolved");
      if (item.kind === "missing" && item.lifecycle === "removed" && !registrations.has(path)) {
        item.disposition = "recorded-removed";
        historicalMissing++;
      }
    }
  }
  const measurementDeadline = AbortSignal.timeout(TIME_BUDGET_MS);
  if (options.measure) {
    for (const [common, records] of repositories) {
      const missing = new Set(
        records
          .map((record) => resolve(record.path))
          .filter((path) => entries.get(path)?.kind === "missing"),
      );
      if (!missing.size) continue;
      const sizes = await missingAdminSizes(common, missing, measurementDeadline).catch(
        () => new Map<string, number>(),
      );
      for (const path of missing) {
        const item = entries.get(path);
        if (item) item.adminDirectFileBytes = sizes.get(path) ?? null;
      }
    }
  }
  const items = [...entries.values()].sort((a, b) => a.path.localeCompare(b.path));
  for (const item of items) {
    if (conflicting.has(item.path)) {
      item.kind = "unresolved";
      delete item.checkoutAge;
      delete item.detached;
      delete item.finishedEvidence;
      delete item.lastRetention;
      item.unresolvedReason = "unverified-checkout";
      item.disposition = "retain";
      problems.push({ path: item.path, code: "WORKTREE_REGISTRATION_CONFLICT" });
      continue;
    }
    if (item.kind === "unresolved") item.unresolvedReason ??= "unverified-checkout";
    if (item.kind === "missing") {
      const registration = registrations.get(item.path);
      if (registration) {
        item.prunable = registration.prunable !== undefined;
        item.locked = registration.locked !== undefined;
      }
    }
    const owner = owners.get(item.path);
    if (owner) item.ownerRepository = owner;
    if (options.measure && (item.kind === "registered-linked" || item.kind === "standalone")) {
      try {
        const result = await measurePath(item.path, {
          maxEntries,
          signal: measurementDeadline,
          ...(prProjects.has(dirname(item.path)) ? { protectEntry: isArtifactAgentState } : {}),
        });
        item.size = {
          status:
            result.truncated || result.mountBoundaries || result.protectedEntries
              ? "lower-bound"
              : "complete",
          logicalBytes: result.bytes,
        };
      } catch {
        item.size = { status: "unavailable", logicalBytes: null };
      }
    }
  }
  const gwtPathCoverage =
    statuses.mode === "not-supplied"
      ? null
      : {
          suppliedPaths: 0,
          representedPaths: 0,
          unrepresentedSelectedPaths: 0,
          outsideSelectedPaths: 0,
        };
  if (gwtPathCoverage) {
    // Account for requested containers even when discovery withheld them. This is
    // lexical coverage only and must never expand the filesystem selection.
    const selectedRoots = new Set(paths);
    if (options.projectRoots)
      for (const owner of options.repo)
        for (const parts of projectWorktreeContainers)
          selectedRoots.add(join(absolute(owner), ...parts));
    const coverageRoots = [...selectedRoots];
    const supplied = statuses.mode === "inventory-v1" ? statuses.rows : statuses.legacy;
    for (const path of supplied.keys()) {
      gwtPathCoverage.suppliedPaths++;
      if (entries.has(path)) {
        gwtPathCoverage.representedPaths++;
        continue;
      }
      if (coverageRoots.some((root) => isPathInside(root, path)))
        gwtPathCoverage.unrepresentedSelectedPaths++;
      else gwtPathCoverage.outsideSelectedPaths++;
    }
  }
  const summary = {
    ...linkedCheckoutSummary(items),
    registeredLinked: items.filter((i) => i.kind === "registered-linked").length,
    standalone: items.filter((i) => i.kind === "standalone").length,
    unresolved: items.filter((i) => i.kind === "unresolved").length,
    missing: items.filter((i) => i.kind === "missing").length,
    historicalMissing,
    checkoutSizesUnmeasured: items.filter(
      (item) => item.kind !== "missing" && item.size?.logicalBytes == null,
    ).length,
    missingRegistrations: items.filter((i) => i.kind === "missing" && registrations.has(i.path))
      .length,
    finishedAwaitingSignoff: items.filter(
      (i) =>
        i.kind === "registered-linked" &&
        i.lifecycle === "finished" &&
        i.ownerSignoff !== "released",
    ).length,
    observedLogicalBytesByDisposition: options.measure
      ? {
          nativeCloseoutReview: items
            .filter((i) => i.disposition === "review-native-closeout")
            .reduce((n, i) => n + (i.size?.logicalBytes ?? 0), 0),
          retained: items
            .filter((i) => i.disposition === "retain")
            .reduce((n, i) => n + (i.size?.logicalBytes ?? 0), 0),
        }
      : null,
    externalRegisteredDirectories: externalRegistrations.filter((r) => r.presence === "directory")
      .length,
    externalMissing: externalRegistrations.filter((r) => r.presence === "missing").length,
    externalUnresolved: externalRegistrations.filter((r) => r.presence === "unresolved").length,
    missingAdminDirectFileBytes: options.measure
      ? items.reduce((n, i) => n + (i.adminDirectFileBytes ?? 0), 0)
      : null,
    missingAdminMeasurementsUnavailable: items.filter((i) => i.adminDirectFileBytes === null)
      .length,
    presentByLifecycle: Object.fromEntries(
      (
        [
          "active",
          "finished",
          "cancelled",
          "pinned",
          "unresolved",
          "removed",
          "unreported",
        ] as const
      ).map((lifecycle) => [
        lifecycle,
        items.filter((i) => i.kind !== "missing" && i.lifecycle === lifecycle).length,
      ]),
    ),
    gwtEvidence: statuses.mode,
    gwtLedger: statuses.ledger,
    gwtHolderContracts: gwtHolderContracts(statuses),
    gwtPathCoverage,
    unreportedGwtLocks:
      statuses.mode === "inventory-v1"
        ? items.filter(
            (item) =>
              item.kind === "registered-linked" &&
              item.gwtLock === true &&
              item.lifecycle === "unreported",
          ).length
        : null,
    nativeCloseoutReviewBasis:
      statuses.mode === "inventory-v1"
        ? "inventory-v1-display-only"
        : "provisional-path-signoff-only",
    nativeCloseoutReview: items.filter((i) => i.disposition === "review-native-closeout").length,
    logicalBytesMeasured: options.measure
      ? items.reduce((n, i) => n + (i.size?.logicalBytes ?? 0), 0)
      : null,
    partialMeasurements: items.filter((i) => i.size && i.size.status !== "complete").length,
  };
  const prOwners = new Set([...prProjects.values()].map((project) => project.owner.path));
  if (importOwner) prOwners.add(importOwner);
  const openClawPrWorktrees = [];
  if (prOwners.size) {
    const currentMounts = preview
      ? await (dependencies.readMounts ?? readStorageMounts)(process.platform)
      : projectMounts;
    for (const path of prOwners) {
      const container = join(path, ".worktrees");
      const available = roots.some(
        (root) => root.path === container && root.status === "available",
      );
      const local =
        currentMounts &&
        (
          await projectWorktreeRoots(path, home, currentMounts, true).catch(() => undefined)
        )?.available.includes(container);
      openClawPrWorktrees.push(
        await reportPrWorktrees(
          path,
          prProjects.get(container),
          path === importOwner ? preview : undefined,
          items,
          !!(available && local),
          currentMounts,
          measurementDeadline,
        ),
      );
    }
  }
  return {
    ...(openClawPrWorktrees.length ? { openClawPrWorktrees } : {}),
    startedAt: started.toISOString(),
    roots,
    summary,
    entries: items,
    externalRegistrations,
    problems,
  };
}

export async function executeWorktreesCommand(
  options: Options,
  dependencies: Dependencies = {},
): Promise<string> {
  const report = await inventoryWorktrees(options, dependencies);
  const { startedAt, ...data } = report;
  const status =
    data.summary.gwtLedger === "absent" ||
    (options.root.length && data.roots.some((root) => root.status !== "available")) ||
    data.openClawPrWorktrees?.some(
      (report) =>
        !report.containerAvailable ||
        !report.ownerVerified ||
        report.source === "invalid" ||
        report.source === "incomplete" ||
        ["unavailable", "partial"].includes(report.currentNativeEvidence),
    ) ||
    data.problems.length ||
    data.summary.unresolved ||
    data.summary.externalUnresolved ||
    data.summary.partialMeasurements ||
    data.summary.missingAdminMeasurementsUnavailable
      ? "degraded"
      : "ok";
  const view = options.redact ? redactAuditValue(data, options.home, randomUUID()) : data;
  if (options.json)
    return jsonDocument(
      createCommandEnvelope({
        command: "worktrees",
        startedAt,
        completedAt: new Date().toISOString(),
        status,
        data: view,
      }),
    );
  const { summary } = view;
  return (
    [
      `Worktree inventory (${status}): ${summary.registeredLinked} registered linked, ${summary.standalone} standalone, ${summary.unresolved} unresolved, ${summary.missing} missing (${summary.historicalMissing} historical).`,
      `Linked checkout HEAD: ${summary.detached} detached, ${summary.attached} attached, ${summary.unknownHeadMode} unknown.`,
      `Linked checkout creation age: ${summary.checkoutAge.over48h} over 48 hours, ${summary.checkoutAge.within48h} within 48 hours, ${summary.checkoutAge.unknown} unknown. Age alone does not authorize cleanup.`,
      `GWT evidence: ${summary.gwtEvidence}. Ledger ${summary.gwtLedger ?? "unknown"}. ${summary.gwtEvidence === "inventory-v1" ? "Reported signoffs only." : `Provisional signoff review: ${summary.nativeCloseoutReview} path matches.`} Use git-inventory with the native inventory projection to verify recorded identity. Confirm checkout identity, HEAD, owners, holders, pins and history with the allocator.`,
      ...gwtHolderContractsText(summary.gwtHolderContracts),
      ...(summary.gwtPathCoverage
        ? [
            `GWT path coverage: ${summary.gwtPathCoverage.suppliedPaths} supplied, ${summary.gwtPathCoverage.representedPaths} represented, ${summary.gwtPathCoverage.unrepresentedSelectedPaths} unrepresented under selected roots, ${summary.gwtPathCoverage.outsideSelectedPaths} outside selected roots.`,
          ]
        : []),
      ...(summary.unreportedGwtLocks
        ? [
            `Unreported GWT locks ${summary.unreportedGwtLocks}. Concurrent creation can cause this. Preserve locks for native owner review.`,
          ]
        : []),
      ...(options.measure
        ? [
            `Checkout logical bytes observed: ${summary.logicalBytesMeasured} (${summary.partialMeasurements} partial or unavailable). Direct Git admin file bytes for missing registrations: ${summary.missingAdminDirectFileBytes} (${summary.missingAdminMeasurementsUnavailable} unavailable).`,
          ]
        : []),
      `Outside selected roots, explicit repositories register ${summary.externalRegisteredDirectories} existing directories, ${summary.externalMissing} missing and ${summary.externalUnresolved} unresolved. Sizes require selecting their container.`,
      ...(view.openClawPrWorktrees ?? []).flatMap((report) => [
        `OpenClaw PR worktrees (${report.source}): ${report.summary.reportedWouldRemove} reported merged/closed, ${report.summary.corroboratedWouldRemove} corroborated, ${report.summary.ownerReview} for owner review, ${report.summary.skipped} skipped, ${report.summary.unknown} unknown. Reported checkout logical bytes observed: ${report.summary.reportedCheckoutLogicalBytes ?? "unknown"} (${report.summary.reportedSizesComplete} complete, ${report.summary.reportedSizesPartial} partial, ${report.summary.reportedSizesUnknown} unmeasured). Reclaim unknown.`,
        `Unattributed metadata refusals: ${report.unattributedMetadataRefusals}.`,
        ...report.rows.map(
          (row) =>
            `  PR #${row.pr}  ${row.native}${"prState" in row ? " " + row.prState : ""}  ${row.grade}  ${row.reason}  ${row.path}`,
        ),
      ]),
      ...lastRetentionText(view.entries.map((item) => item.lastRetention)),
      ...view.roots.map((root) => `Root ${root.status}: ${root.path}`),
      ...view.entries
        .filter((item) => item.disposition !== "recorded-removed")
        .map(
          (item) =>
            `${item.kind}  ${item.lifecycle}  ${item.disposition}  ${item.path}${item.checkoutAge ? `  (age: ${item.checkoutAge})` : ""}${item.detached === true ? "  (detached)" : ""}${item.unresolvedReason ? `  (${item.unresolvedReason})` : ""}${item.size ? `  ${item.size.logicalBytes ?? "?"} logical bytes (${item.size.status})` : ""}`,
        ),
      ...view.problems.map((problem) => `${problem.code}: ${problem.path}`),
    ].join("\n") + "\n"
  );
}
