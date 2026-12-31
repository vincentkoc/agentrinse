import type { LastRetention } from "../../commands/worktree-lifecycle.js";
import type { BigIntStats } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { githubOrigin } from "../../adapters/git/refs.js";
import { inventoryGit } from "../../adapters/git/inventory-command.js";
import { parseWorktreePorcelain, type GitWorktreeRecord } from "../../adapters/git/porcelain.js";
import {
  observeStoragePath,
  directStorageEntries,
  mapDirectStorageEntries,
  sameDirectoryBinding,
  sameObservation,
  type EntryBudget,
} from "../../core/storage-observation.js";
import { coveringMount, sameStorageMount, type StorageMount } from "../../core/storage-mounts.js";
import { protectedStorageName } from "../../core/storage-measurement.js";
import { readProjectFile } from "../../core/project-file.js";
import { isPathInside } from "../../core/safety.js";
import { GitNameTotals, gitFileObservation, type GitIdentityLedger } from "./inventory-bytes.js";
import {
  nativeReview,
  gwtDirectoryBindings,
  finishedEvidence,
  lifecycleEvidence,
  type GitLifecycleInput,
} from "./inventory-lifecycle.js";
import { recheckedLinkedCheckoutEvidence, type LinkedCheckoutEvidence } from "./checkout-age.js";
import { inventoryPath } from "./inventory-path.js";

import type { InventoryOwner as Owner } from "./inventory-owner.js";

export type ReviewRegistrations = (owner: Owner, mounts: StorageMount[]) => Promise<void>;
type Observed = Awaited<ReturnType<typeof observeStoragePath>>;
type Slot = {
  admin: string;
  stats: BigIntStats;
  literal: string;
  path: string;
  checkout: Observed;
  marker: Observed | undefined;
};
type ProtectedSlot = {
  admin: string;
  stats: BigIntStats;
  target: string;
  common: string;
  path: string;
};
type SlotRead = {
  slot?: Slot;
  protectedSlot?: ProtectedSlot;
  local?: boolean;
  reason?: string;
  inert?: boolean;
};
type AdminInspectionReason =
  | "head-unavailable"
  | "head-malformed"
  | "admin-changed"
  | "duplicate-admin"
  | "conflicting-registration";
export type AdminInspection =
  | {
      source: "admin-slot";
      authority: "observation-only";
      identity: "unverified";
      status: "observed";
      detached: true;
      head: string;
    }
  | {
      source: "admin-slot";
      authority: "observation-only";
      identity: "unverified";
      status: "observed";
      detached: false;
      branch: `refs/heads/${string}`;
    }
  | {
      source: "admin-slot";
      authority: "observation-only";
      identity: "unverified";
      status: "unknown";
      reason: AdminInspectionReason;
    };
export type Registration = LinkedCheckoutEvidence & {
  lastRetention?: LastRetention;
  checkoutDevice?: "same-as-common" | "different-from-common";
  gwtDirectoryBindings: ReturnType<typeof gwtDirectoryBindings>;
  path: string;
  scope: string;
  presence: "missing" | "reciprocal" | "present-unverified" | "withheld";
  source: "git-porcelain" | "admin-backlink";
  nativeListed: boolean | null;
  prunable: boolean | null;
  locked: boolean | null;
  lifecycle: ReturnType<typeof lifecycleEvidence>["lifecycle"];
  ownerSignoff: ReturnType<typeof lifecycleEvidence>["ownerSignoff"];
  nativeReview: ReturnType<typeof nativeReview>;
  finishedEvidence: ReturnType<typeof finishedEvidence>;
  adminInspection?: AdminInspection;
  missingAdmin?: {
    coverage: string;
    excluded: number;
    directNames: ReturnType<GitNameTotals["report"]>;
  };
};

async function textFile(file: string, device: bigint, mounts: StorageMount[]) {
  if (coveringMount(file, mounts) !== coveringMount(dirname(file), mounts)) return;
  const raw = await readProjectFile(file, Number(device), { maxBytes: 16384 });
  if (!raw || !Buffer.from(raw.toString("utf8")).equals(raw)) return;
  const text = raw.toString("utf8").replace(/\r?\n$/u, "");
  if (!/[\0\r\n]/u.test(text)) return text;
}
async function pointer(file: string, device: bigint, mounts: StorageMount[], prefix = "") {
  const text = await textFile(file, device, mounts);
  if (text?.startsWith(prefix) && text.slice(prefix.length))
    return resolve(dirname(file), text.slice(prefix.length));
}
function scope(path: string, owner: string, roots: string[]) {
  if (
    [join(owner, ".worktrees"), join(owner, "worktrees"), join(owner, ".claude", "worktrees")].some(
      (root) => isPathInside(root, path),
    )
  )
    return "project-local";
  if (roots.some((root) => isPathInside(root, path))) return "managed-container";
  return "external";
}
export function protectedCheckout(path: string) {
  const parts = path.split(sep);
  return parts.some(
    (part, i) =>
      protectedStorageName(part) &&
      !([".codex", ".claude"].includes(part) && parts[i + 1] === "worktrees"),
  );
}
async function readSlot(
  admin: string,
  stats: BigIntStats,
  owner: Owner,
  mounts: StorageMount[],
): Promise<SlotRead> {
  const backlink = join(admin, "gitdir");
  const target = await pointer(backlink, stats.dev, mounts);
  if (!target || basename(target) !== ".git") {
    const state = await observeStoragePath(backlink, mounts);
    return {
      reason: state.status === "missing" ? "absent-backlink" : "invalid-backlink",
      inert: state.status === "missing",
    };
  }
  const common = await pointer(join(admin, "commondir"), stats.dev, mounts);
  if (!common || (await inventoryPath(common, mounts)) !== owner.common)
    return { reason: "common-binding", inert: false };
  const literal = dirname(target),
    physical = await inventoryPath(literal, mounts);
  if (!physical) return { reason: "withheld-checkout", inert: false };
  if (protectedCheckout(physical))
    return {
      protectedSlot: { admin, stats, target, common, path: physical },
      reason: "withheld-checkout",
      local: false,
    };
  const checkout = await observeStoragePath(physical, mounts);
  const marker = checkout.stats?.isDirectory()
    ? await observeStoragePath(join(physical, ".git"), mounts)
    : undefined;
  const local =
    checkout.status === "missing" ||
    (marker !== undefined &&
      (marker.status === "missing" || marker.stats?.isFile() === true) &&
      coveringMount(physical, mounts) === coveringMount(join(physical, ".git"), mounts));
  return { slot: { admin, stats, literal, path: physical, checkout, marker }, local };
}
function safeHeadsBranch(value: string): value is `refs/heads/${string}` {
  if (!value.startsWith("refs/heads/")) return false;
  const name = value.slice("refs/heads/".length);
  if (
    !name ||
    name.length > 1024 ||
    name.includes("..") ||
    name.includes("//") ||
    name.includes("@{")
  )
    return false;
  const forbidden = new Set([" ", "~", "^", ":", "?", "*", "[", "\\"]);
  for (const part of name.split("/")) {
    if (!part || part.startsWith(".") || part.endsWith(".") || part.endsWith(".lock")) return false;
    for (const char of part) {
      const code = char.codePointAt(0)!;
      if (code <= 0x20 || code === 0x7f || forbidden.has(char)) return false;
    }
  }
  return true;
}
function unknownAdminInspection(reason: AdminInspectionReason): AdminInspection {
  return {
    source: "admin-slot",
    authority: "observation-only",
    identity: "unverified",
    status: "unknown",
    reason,
  };
}
async function protectedAdminPointerBindingMatches(
  owner: Owner,
  slot: ProtectedSlot,
  mounts: StorageMount[],
): Promise<boolean> {
  const target = await pointer(join(slot.admin, "gitdir"), slot.stats.dev, mounts);
  const common = await pointer(join(slot.admin, "commondir"), slot.stats.dev, mounts);
  if (
    target !== slot.target ||
    basename(target ?? "") !== ".git" ||
    common !== slot.common ||
    !common ||
    (await inventoryPath(common, mounts)) !== owner.common
  )
    return false;
  return true;
}
async function protectedAdminInspection(
  owner: Owner,
  slot: ProtectedSlot,
  mounts: StorageMount[],
): Promise<AdminInspection> {
  const headPath = join(slot.admin, "HEAD"),
    first = await textFile(headPath, slot.stats.dev, mounts);
  if (!(await protectedAdminPointerBindingMatches(owner, slot, mounts)))
    return unknownAdminInspection("admin-changed");
  const second = await textFile(headPath, slot.stats.dev, mounts),
    final = await observeStoragePath(slot.admin, mounts);
  if (first !== second || !final.stats || !sameObservation(slot.stats, final.stats))
    return unknownAdminInspection("admin-changed");
  if (first === undefined) return unknownAdminInspection("head-unavailable");
  if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(first))
    return {
      source: "admin-slot",
      authority: "observation-only",
      identity: "unverified",
      status: "observed",
      detached: true,
      head: first,
    };
  if (first.startsWith("ref: ")) {
    const branch = first.slice(5);
    if (safeHeadsBranch(branch))
      return {
        source: "admin-slot",
        authority: "observation-only",
        identity: "unverified",
        status: "observed",
        detached: false,
        branch,
      };
  }
  return unknownAdminInspection("head-malformed");
}
async function lockFor(slot: Slot, mounts: StorageMount[]) {
  const path = join(slot.admin, "locked"),
    observed = await observeStoragePath(path, mounts);
  if (observed.status === "missing") return { known: true };
  if (observed.stats?.isFile()) {
    const reason = await textFile(path, slot.stats.dev, mounts);
    if (reason !== undefined) return { known: true, reason };
  }
  return { known: false };
}
async function reciprocal(slot: Slot, mounts: StorageMount[]) {
  if (!slot.checkout.stats?.isDirectory() || !slot.marker?.stats?.isFile()) return false;
  const target = await pointer(
    join(slot.path, ".git"),
    slot.checkout.stats.dev,
    mounts,
    "gitdir: ",
  );
  return !!target && (await inventoryPath(target, mounts)) === slot.admin;
}
async function adminRecord(
  owner: Owner,
  slot: Slot,
  mounts: StorageMount[],
): Promise<GitWorktreeRecord | undefined> {
  const lock = await lockFor(slot, mounts);
  if (!lock.known) return;
  const ref = await textFile(join(slot.admin, "HEAD"), slot.stats.dev, mounts);
  if (!ref) return;
  const branch = ref.startsWith("ref: refs/heads/") ? ref.slice(5) : undefined;
  const head = branch
    ? (
        await inventoryGit(
          owner.path,
          ["--git-dir", slot.admin, "rev-parse", "--verify", "HEAD"],
          AbortSignal.timeout(5000),
        ).catch(() => "")
      ).trim()
    : ref;
  if (!/^(?:[a-f\d]{40}|[a-f\d]{64})$/u.test(head)) return;
  return {
    path: slot.path,
    head,
    ...(branch ? { branch } : {}),
    detached: !branch,
    bare: false,
    ...(lock.reason === undefined ? {} : { locked: lock.reason }),
  };
}
async function review(
  item: Registration,
  slot: Slot,
  owner: Owner,
  roots: string[],
  mounts: StorageMount[],
  inputs: GitLifecycleInput,
  record: GitWorktreeRecord,
  repo: string | undefined,
  initialMounts: StorageMount[],
) {
  const current = {
    owner: owner.path,
    common: owner.common,
    admin: slot.admin,
    repo,
    record,
    roots,
    checkoutStats: slot.checkout.stats!,
    adminStats: slot.stats,
    commonStats: owner.commonStats,
    ownerStats: owner.ownerStats,
  };
  const grade = nativeReview(inputs, slot.path, current);
  // An earlier transient checkout change remains unknown even if it later recovers.
  const comparison = item.checkoutDevice
    ? gwtDirectoryBindings(inputs, slot.path, current)
    : "unknown";
  if (grade !== "review-native-closeout" && comparison === "unknown") return grade;
  // Stale lifecycle input does not invalidate the independent directory observation.
  // A change detected by the fresh native checks does.
  function changed(reason: "identity-mismatch" | "binding-mismatch") {
    // Diagnostic-only rechecks must not change an earlier native decision or
    // its independent checkout-device observation, even when those checks fail.
    if (grade !== "review-native-closeout") return grade;
    delete item.checkoutDevice;
    return reason;
  }
  // The native listing, filesystem pointers and enrollment were observed at different times.
  const bindings = [
    [slot.path, current.checkoutStats],
    [slot.admin, slot.stats],
    [owner.common, owner.commonStats],
    [owner.path, owner.ownerStats],
  ] as const;
  async function bindingsMatch() {
    for (const [path, stats] of bindings) {
      const initial = coveringMount(path, initialMounts);
      const final = coveringMount(path, mounts);
      if (
        initial?.access !== "local" ||
        final?.access !== "local" ||
        !sameStorageMount(initial, final)
      )
        return false;
      const observed = await observeStoragePath(path, mounts);
      if (!observed.stats || !sameObservation(stats, observed.stats)) return false;
    }
    return true;
  }
  if (!(await bindingsMatch())) return changed("identity-mismatch");
  const fresh = await readSlot(slot.admin, slot.stats, owner, mounts);
  const checked = await adminRecord(owner, slot, mounts);
  if (
    !fresh.slot ||
    fresh.slot.path !== slot.path ||
    !(await reciprocal(fresh.slot, mounts)) ||
    !checked ||
    checked.head !== record.head ||
    checked.branch !== record.branch ||
    checked.locked !== record.locked
  )
    return changed("binding-mismatch");
  if (!(await bindingsMatch())) return changed("identity-mismatch");
  item.gwtDirectoryBindings = comparison;
  return grade;
}

export async function inventoryRegistrations(
  owner: Owner,
  roots: string[],
  mounts: StorageMount[],
  budget: EntryBudget,
  slotsBudget: EntryBudget,
  ledger: GitIdentityLedger,
  statuses: GitLifecycleInput,
  reviews: ReviewRegistrations[],
  started: Date,
) {
  const base = join(owner.common, "worktrees"),
    entries: Registration[] = [];
  const reasons: Record<string, number> = {};
  const issue = (code: string) => {
    reasons[code] = (reasons[code] ?? 0) + 1;
  };
  if (coveringMount(base, mounts) !== coveringMount(owner.common, mounts))
    return { coverage: "mount-boundary", entries, reasons: { mountBoundary: 1 } };
  const scan = await directStorageEntries(base, mounts, slotsBudget);
  if (scan.coverage === "missing") return { coverage: "complete", entries, reasons };
  const slots: Slot[] = [],
    protectedSlots: ProtectedSlot[] = [];
  let nativeSafe = scan.coverage === "direct-complete" && scan.excluded === 0;
  for (const entry of scan.entries) {
    if (!entry.stats.isDirectory()) {
      issue("unexpected-admin-entry");
      continue;
    }
    const result = await readSlot(entry.path, entry.stats, owner, mounts);
    if (result.protectedSlot) {
      protectedSlots.push(result.protectedSlot);
      issue(result.reason!);
      nativeSafe = false;
    } else if (result.slot) {
      slots.push(result.slot);
      nativeSafe &&= !!result.local;
    } else {
      issue(result.reason!);
      nativeSafe &&= !!result.inert;
    }
  }
  if (scan.excluded) reasons["withheld-admin-entry"] = scan.excluded;
  const native = new Map<string, GitWorktreeRecord[]>(),
    seenPaths = new Map<string, number>();
  let listed = false;
  if (nativeSafe) {
    try {
      const records = parseWorktreePorcelain(
        await inventoryGit(
          owner.path,
          ["--git-dir", owner.common, "worktree", "list", "--porcelain", "-z"],
          AbortSignal.timeout(10000),
        ),
      );
      if (!records.length || records.some((r) => !isAbsolute(r.path)))
        throw new Error("incomplete native listing");
      for (const r of records.slice(1)) {
        const path = (await inventoryPath(resolve(r.path), mounts)) ?? r.path;
        const group = native.get(path) ?? [];
        group.push({ ...r, path });
        native.set(path, group);
      }
      listed = true;
    } catch {
      issue("native-list-unavailable");
    }
  } else issue("native-list-withheld");
  const candidates: { slot: Slot; record: GitWorktreeRecord; item: Registration }[] = [];
  for (const s of slots) seenPaths.set(s.path, (seenPaths.get(s.path) ?? 0) + 1);
  for (const s of protectedSlots) seenPaths.set(s.path, (seenPaths.get(s.path) ?? 0) + 1);
  for (const slot of slots) {
    const { path, admin, checkout } = slot,
      records = native.get(path);
    const nativeRecord = records?.length === 1 ? records[0] : undefined;
    const reciprocalPointer = await reciprocal(slot, mounts);
    const r =
      nativeRecord ??
      (!listed && reciprocalPointer ? await adminRecord(owner, slot, mounts) : undefined);
    const lock = r ? { known: true, reason: r.locked } : await lockFor(slot, mounts);
    const item: Registration = {
      path,
      scope: scope(path, owner.path, roots),
      presence: "withheld",
      source: nativeRecord ? "git-porcelain" : "admin-backlink",
      nativeListed: listed ? !!nativeRecord : null,
      locked: lock.known ? lock.reason !== undefined : null,
      prunable: nativeRecord
        ? nativeRecord.prunable !== undefined
        : lock.reason !== undefined
          ? false
          : null,
      ...lifecycleEvidence(statuses, path, r),
      finishedEvidence: finishedEvidence(statuses, path, reciprocalPointer ? r : undefined),
      nativeReview: nativeReview(statuses, path),
      gwtDirectoryBindings: "unknown",
    };
    if (seenPaths.get(path) === 1) {
      if (checkout.status === "missing") item.presence = "missing";
      else if (checkout.stats?.isDirectory()) {
        item.presence = reciprocalPointer && r ? "reciprocal" : "present-unverified";
        if (reciprocalPointer && r) {
          const current = await observeStoragePath(path, mounts);
          if (current.stats && sameDirectoryBinding(checkout.stats, current.stats)) {
            item.checkoutDevice =
              current.stats.dev === owner.commonStats.dev
                ? "same-as-common"
                : "different-from-common";
            Object.assign(
              item,
              await recheckedLinkedCheckoutEvidence(r, checkout.stats.birthtimeNs, started, {
                path: owner.path,
                admin,
                signal: AbortSignal.timeout(5000),
              }),
            );
          } else item.checkoutAge = "unknown";
          if (statuses.rows.has(path)) candidates.push({ slot, record: r, item });
        }
      }
    }
    if (item.presence === "missing") {
      const kind = item.locked
        ? "admin-locked"
        : item.prunable
          ? "admin-prunable"
          : item.prunable === false
            ? "admin-other"
            : "admin-unverified";
      const direct = await mapDirectStorageEntries(
        admin,
        mounts,
        budget,
        ({ stats }) => (stats.isFile() ? gitFileObservation(kind, stats) : null),
        { expected: slot.stats },
      );
      const totals = new GitNameTotals();
      for (const file of direct.entries) {
        if (file) {
          totals.observe(file);
          ledger.observe(file);
        }
      }
      item.missingAdmin = {
        coverage: direct.coverage,
        excluded: direct.excluded,
        directNames: totals.report(),
      };
      if (direct.coverage !== "direct-complete" || direct.excluded) issue("missing-admin-partial");
    }
    if (item.presence === "withheld" || item.presence === "present-unverified")
      issue("checkout-unverified");
    entries.push(item);
  }
  for (const slot of protectedSlots) {
    const { path } = slot;
    entries.push({
      path,
      scope: scope(path, owner.path, roots),
      presence: "withheld",
      source: "admin-backlink",
      nativeListed: null,
      prunable: null,
      locked: null,
      ...lifecycleEvidence(statuses, path),
      finishedEvidence: finishedEvidence(statuses, path),
      nativeReview: "retain",
      gwtDirectoryBindings: "unknown",
      adminInspection:
        seenPaths.get(path) === 1
          ? await protectedAdminInspection(owner, slot, mounts)
          : unknownAdminInspection("duplicate-admin"),
    });
  }
  for (const [path, records] of native) {
    if (seenPaths.has(path)) continue;
    const r = records.length === 1 ? records[0] : undefined;
    entries.push({
      path,
      scope: scope(path, owner.path, roots),
      presence: "withheld",
      source: "git-porcelain",
      nativeListed: true,
      prunable: r ? r.prunable !== undefined : null,
      locked: r ? r.locked !== undefined : null,
      ...lifecycleEvidence(statuses, path, r),
      finishedEvidence: finishedEvidence(statuses, path),
      nativeReview: "retain",
      gwtDirectoryBindings: "unknown",
    });
    issue("unmatched-native-record");
  }
  // Read the current origin, native HEAD, lock and four directory identities after long object scans.
  if (candidates.length) {
    reviews.push(async (current, currentMounts) => {
      const origin = githubOrigin(
        await inventoryGit(
          current.path,
          ["--git-dir", current.common, "remote", "get-url", "origin"],
          AbortSignal.timeout(5000),
        ).catch(() => ""),
      );
      for (const { slot, record, item } of candidates) {
        item.nativeReview = await review(
          item,
          slot,
          current,
          roots,
          currentMounts,
          statuses,
          record,
          origin,
          mounts,
        );
      }
    });
  }
  return {
    coverage:
      scan.coverage !== "direct-complete"
        ? scan.coverage
        : Object.keys(reasons).length
          ? "partial"
          : "complete",
    entries,
    reasons,
  };
}
