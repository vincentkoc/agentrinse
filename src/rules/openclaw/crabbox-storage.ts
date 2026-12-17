import { createHash } from "node:crypto";
import { join, parse, relative, resolve, sep } from "node:path";
import { lstat } from "node:fs/promises";
import { z } from "zod";
import { measureCacheTree } from "../../core/storage-measurement.js";
import { openPinnedProviderFile } from "../../core/pinned-file.js";
import {
  directStorageEntries,
  observeStoragePath,
  sameObservation,
  type DirectEntry,
  type EntryBudget,
} from "../../core/storage-observation.js";
import { coveringMount, type StorageMount } from "../../core/storage-mounts.js";
import { isPathInside } from "../../core/safety.js";
import { managedWorktreeRoots } from "../git/checkout-age.js";

import { currentStagingIdentity, directoryIdentity } from "./crabbox-identity.js";
import { directoryMtimeReview, defaultReviewAgeMinutes, lastUseReview } from "./lane-caches.js";

const prefix = "openclaw-crabbox-sync-";
const limit = 32 * 1024;

const receipt = z.object({
  version: z.literal(2),
  id: z.uuid(),
  kind: z.enum(["worktree", "capsule"]),
  ownerPid: z.number().int().min(2),
  rootIdentity: directoryIdentity,
  identityRecordedAtNs: z
    .string()
    .regex(/^[1-9]\d*$/u)
    .optional(),
  payloadIdentity: directoryIdentity,
  durable: z.boolean(),
  repository: z.string(),
  manifest: z
    .string()
    .regex(/^[a-f0-9]{64}$/u)
    .optional(),
  users: z.enum(["none", "admitted", "settled"]),
  state: z.enum(["preparing", "prepared", "admitted", "settled", "preserved", "removing"]),
  leases: z.array(z.string()).max(16).optional(),
  hold: z.enum(["artifacts", "claims", "writers", "registration"]).optional(),
  mirror: z
    .object({
      key: z.string().regex(/^[a-f0-9]{64}$/u),
      slotIdentity: directoryIdentity,
      idle: z.boolean(),
      lastUsed: z.number().int().nonnegative(),
      payloadBytes: z.number().int().nonnegative().optional(),
      disposing: z.literal(true).optional(),
    })
    .optional(),
});

const idleAgeMinutes = 24 * 60;
const idleBudget = 8n * 1024n ** 3n;

function retention(data: z.infer<typeof receipt>, lock: string, now: number) {
  if (lock === "stat-only") return "recovery-locked";
  if (lock !== "missing") return "unverified";
  if (data.mirror?.disposing) return "disposing";
  if (data.hold === "writers" || data.users === "admitted") return "writers-unverified";
  if (data.hold) return "held";
  if (!data.durable || !data.manifest || data.state === "preparing") return "incomplete";
  if (data.mirror?.idle && (data.mirror.lastUsed <= 0 || data.mirror.lastUsed > now))
    return "unverified";
  if (
    data.kind === "capsule" &&
    data.mirror?.idle &&
    ((data.state === "preserved" && data.users === "settled") ||
      (data.state === "prepared" && data.users === "none"))
  )
    return "reported-idle";
  return "other";
}

// A receipt cannot select an arbitrary path to probe. Only check directory presence
// under the selected home's managed worktrees, without opening the source or its Git state.
async function sourceDirectory(
  home: string | undefined,
  repository: string,
  key: string,
  mounts: StorageMount[],
) {
  if (!home) return "unknown";
  const root = managedWorktreeRoots(home).find((path) => isPathInside(path, repository));
  if (
    !root ||
    resolve(repository) !== repository ||
    relative(root, repository).split(sep).length !== 2 ||
    coveringMount(home, mounts) !== coveringMount(repository, mounts) ||
    createHash("sha256").update(repository).digest("hex") !== key
  )
    return "unknown";
  const observed = await observeStoragePath(repository, mounts);
  if (observed.status === "missing") return "missing";
  return observed.stats?.isDirectory() ? "present" : "unknown";
}

type ReceiptObservation = {
  classification: string;
  receipt: string;
  fingerprint?: string;
  identityReview?: string;
  state?: string;
  users?: string;
  recordedLeaseCount?: number;
  liveHolders?: "unverified";
  lastUseReview?: ReturnType<typeof lastUseReview>;
  idle?: boolean;
  lastUsedMs?: number | null;
  retention?: ReturnType<typeof retention>;
  hold?: string;
  sourceDirectory?: Awaited<ReturnType<typeof sourceDirectory>>;
  idleAgeReached?: boolean;
  reportedPayloadBytes?: number;
};

function summarize(entries: ReceiptObservation[], complete: boolean) {
  const counts: Partial<Record<ReturnType<typeof retention>, number>> = {};
  let knownBytes = 0n;
  let missingBytes = 0,
    missingSources = 0,
    ageReached = 0;
  for (const entry of entries) {
    const reason = entry.retention ?? "unverified";
    counts[reason] = (counts[reason] ?? 0) + 1;
    if (reason !== "reported-idle") continue;
    if (entry.sourceDirectory === "missing") missingSources++;
    if (entry.idleAgeReached) ageReached++;
    if (entry.reportedPayloadBytes === undefined) missingBytes++;
    else knownBytes += BigInt(entry.reportedPayloadBytes);
  }
  return {
    counts,
    idleAgeMinutes,
    ageReached,
    missingSources,
    idleBudgetBytes: String(idleBudget),
    knownIdlePayloadBytes: missingBytes === counts["reported-idle"] ? null : String(knownBytes),
    idleWithoutSize: missingBytes,
    budgetStatus:
      knownBytes > idleBudget ? "over" : !complete || missingBytes ? "unknown" : "within",
  };
}

async function inspectReceipt(
  entry: DirectEntry,
  mounts: StorageMount[],
  now: number,
  reviewAgeMinutes: number,
  home?: string,
): Promise<ReceiptObservation> {
  const path = join(entry.path, "staging.json");
  if (coveringMount(path, mounts) !== coveringMount(entry.path, mounts))
    return { classification: "unverified-staging", receipt: "mount-boundary" };
  const observed = await observeStoragePath(path, mounts);
  const before = observed.stats;
  if (
    !before ||
    !before.isFile() ||
    before.nlink !== 1n ||
    before.dev !== entry.stats.dev ||
    before.size < 2n ||
    before.size > BigInt(limit) ||
    before.uid !== entry.stats.uid ||
    (typeof process.getuid === "function" && before.uid !== BigInt(process.getuid()))
  )
    return {
      classification: "unverified-staging",
      receipt: observed.status === "missing" ? "absent" : "unavailable",
    };
  try {
    const handle = await openPinnedProviderFile(path, parse(path).root);
    try {
      const stat = await handle.stat();
      if (
        !stat.isFile() ||
        stat.nlink !== 1 ||
        BigInt(stat.dev) !== before.dev ||
        BigInt(stat.ino) !== before.ino ||
        BigInt(stat.size) !== before.size
      )
        throw new Error("changed receipt");
      const buffer = Buffer.alloc(Number(before.size));
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
        if (!bytesRead) throw new Error("short receipt");
        offset += bytesRead;
      }
      const data = receipt.parse(
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer)),
      );
      if (entry.name !== prefix + data.id) throw new Error("mismatched receipt");
      const recorded = data.identityRecordedAtNs
        ? BigInt(data.identityRecordedAtNs)
        : before.mtimeNs;
      const deadline = recorded < before.mtimeNs ? recorded : before.mtimeNs;
      if (!(await currentStagingIdentity(entry, data, mounts, deadline)))
        return {
          classification: "unverified-staging",
          receipt: "current-identity-mismatch",
          identityReview: "producer-stable-identity-required",
        };
      const mirror = data.mirror;
      const lock = await observeStoragePath(join(entry.path, "recovery.lock"), mounts);
      const reason = retention(data, lock.status, now);
      const reuse = reason === "reported-idle" ? mirror : undefined;
      const idleEvidence: Partial<ReceiptObservation> = reuse
        ? {
            lastUseReview: lastUseReview(now, reuse.lastUsed, reviewAgeMinutes),
            idleAgeReached: now - reuse.lastUsed >= idleAgeMinutes * 60_000,
            sourceDirectory: await sourceDirectory(home, data.repository, reuse.key, mounts),
          }
        : {};
      if (
        !sameObservation(before, await lstat(path, { bigint: true })) ||
        !sameObservation(entry.stats, await lstat(entry.path, { bigint: true }))
      )
        throw new Error("stale receipt");
      const validLastUse = mirror && mirror.lastUsed > 0 && mirror.lastUsed <= now;
      return {
        classification: reuse
          ? "reported-reusable-mirror"
          : mirror
            ? "reported-mirror"
            : "reported-" + data.kind,
        receipt: "v2-observation",
        fingerprint: createHash("sha256").update(buffer).digest("hex"),
        state: data.state,
        users: data.users,
        retention: reason,
        ...(data.hold ? { hold: data.hold } : {}),
        recordedLeaseCount: data.leases?.length ?? 0,
        liveHolders: "unverified",
        ...idleEvidence,
        ...(mirror ? { idle: mirror.idle, lastUsedMs: validLastUse ? mirror.lastUsed : null } : {}),
        ...(mirror?.payloadBytes !== undefined
          ? { reportedPayloadBytes: mirror.payloadBytes }
          : {}),
      };
    } finally {
      await handle.close();
    }
  } catch {
    return { classification: "unverified-staging", receipt: "invalid-or-changed" };
  }
}

export async function discoverCrabboxStorage(
  root: string,
  mounts: StorageMount[] | undefined,
  budget: EntryBudget,
  now: number,
  receiptBudget: EntryBudget,
  measure = false,
  measureTree = measureCacheTree,
  reviewAgeMinutes = defaultReviewAgeMinutes,
  home?: string,
) {
  const scan = await directStorageEntries(root, mounts, budget);
  const inspect = (entry: DirectEntry) =>
    inspectReceipt(entry, mounts!, now, reviewAgeMinutes, home);
  const staged: { entry: DirectEntry; observation: ReceiptObservation }[] = [];
  let otherEntries = 0,
    mirrorIndex = false,
    receiptsOmitted = 0;
  for (const entry of scan.entries) {
    if (entry.name === "mirrors" && entry.stats.isDirectory()) {
      mirrorIndex = true;
      continue;
    }
    if (!entry.stats.isDirectory() || !entry.name.startsWith(prefix)) {
      otherEntries++;
      continue;
    }
    const id = entry.name.slice(prefix.length);
    const validId = z.uuid().safeParse(id).success;
    if (validId && !receiptBudget.remaining) {
      receiptsOmitted++;
      continue;
    }
    if (validId) receiptBudget.remaining--;
    const observation: ReceiptObservation = validId
      ? await inspect(entry)
      : { classification: "legacy-or-unidentified", receipt: "uninspected" };
    staged.push({ entry, observation });
  }
  return async () => {
    const entries = [];
    let unverifiedEntries = 0;
    for (const { entry, observation: initial } of staged) {
      let observation = initial;
      let measurement;
      if (measure && initial.fingerprint) {
        // Discovery can wait while other lanes are listed. Rebind the receipt before entering it.
        let current = await inspect(entry);
        if (current.fingerprint === initial.fingerprint) {
          measurement = await measureTree(entry.path, entry.stats, mounts!, budget);
          current = await inspect(entry);
          observation = current;
        }
        if (current.fingerprint !== initial.fingerprint) {
          observation = {
            classification: "unverified-staging",
            receipt: "changed-during-measurement",
          };
          measurement = undefined;
        }
      }
      if (!observation.fingerprint || observation.retention === "unverified") unverifiedEntries++;
      const { fingerprint: _, ...evidence } = observation;
      entries.push({
        path: entry.path,
        directoryMtimeReview: directoryMtimeReview(entry.stats, now, reviewAgeMinutes),
        ...evidence,
        ...(measure
          ? { measurement: measurement ?? { extent: "unknown", reason: "unverified-receipt" } }
          : {}),
      });
    }
    const coverage =
      scan.coverage === "direct-complete" && (scan.excluded || unverifiedEntries || receiptsOmitted)
        ? "direct-partial"
        : scan.coverage;
    return {
      root,
      coverage,
      summary: summarize(entries, coverage === "direct-complete"),
      entries,
      reviewAgeMinutes,
      mirrorIndex,
      otherEntries,
      receiptsOmitted,
      unverifiedEntries,
      excluded: scan.excluded,
      reclaimableBytes: null,
    };
  };
}
