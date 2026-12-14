import type { BigIntStats } from "node:fs";
import type { EntryBudget } from "../../core/storage-observation.js";
import {
  canObserveTemporaryPack,
  observePinnedTemporaryPack,
} from "./temporary-pack-observation.js";

export const apfsPrivatePackProbeLimit = 256;

// Darwin sys/attr.h. The returned attribute set precedes the two signed off_t values.
const returnedAttributes = 0x80000000;
const fileAllocation = 0x00000004;
const privateAllocation = 0x00000008;
const extendedCommon = 0x00000020;
const resultLength = 40;

type ReadAllocation = (fd: number, allocated: bigint) => bigint | undefined;
let nativeRead: Promise<ReadAllocation> | undefined;

export function decodeApfsPrivateAllocation(result: Buffer, allocated: bigint) {
  if (
    result.length !== resultLength ||
    result.readUInt32LE(0) !== resultLength ||
    result.readUInt32LE(4) !== returnedAttributes ||
    result.readUInt32LE(8) !== 0 ||
    result.readUInt32LE(12) !== 0 ||
    result.readUInt32LE(16) !== fileAllocation ||
    result.readUInt32LE(20) !== privateAllocation ||
    result.readBigInt64LE(24) !== allocated
  )
    return undefined;
  const value = result.readBigInt64LE(32);
  return value >= 0n && value <= allocated ? value : undefined;
}

async function loadAllocationReader(): Promise<ReadAllocation> {
  const { default: koffi } = await import("koffi");
  const get = koffi
    .load(null)
    .func(
      "int fgetattrlist(int fd, const void *attributes, void *output, size_t size, unsigned long options)",
    );
  const attributes = Buffer.alloc(24);
  attributes.writeUInt16LE(5, 0);
  attributes.writeUInt32LE(returnedAttributes, 4);
  attributes.writeUInt32LE(fileAllocation, 16);
  attributes.writeUInt32LE(privateAllocation, 20);
  return (fd, allocated) => {
    const result = Buffer.alloc(resultLength);
    return get(fd, attributes, result, result.length, extendedCommon) === 0
      ? decodeApfsPrivateAllocation(result, allocated)
      : undefined;
  };
}

type Candidate = { path: string; stats: BigIntStats };
export async function observeApfsPrivatePacks(
  entries: Candidate[],
  directory: BigIntStats,
  budget: EntryBudget,
) {
  let attempted = 0;
  const samples = new Map<
    string,
    { allocated: bigint; privateBytes: bigint } | "skipped" | undefined
  >();
  entries.sort((a, b) => {
    if (a.stats.blocks !== b.stats.blocks) return a.stats.blocks > b.stats.blocks ? -1 : 1;
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  });
  for (const { path, stats } of entries) {
    if (!canObserveTemporaryPack(stats, directory)) {
      samples.set(path, undefined);
      continue;
    }
    if (budget.remaining === 0) {
      samples.set(path, "skipped");
      continue;
    }
    budget.remaining--;
    attempted++;
    const allocated = stats.blocks * 512n;
    const privateBytes = await observePinnedTemporaryPack(
      path,
      stats,
      directory,
      async ({ fd }) => {
        nativeRead ??= loadAllocationReader();
        return (await nativeRead)(fd, allocated);
      },
    );
    samples.set(path, privateBytes === undefined ? undefined : { allocated, privateBytes });
  }
  return { attempted, samples };
}

export function summarizeApfsPrivatePacks(
  { attempted, samples }: Awaited<ReturnType<typeof observeApfsPrivatePacks>>,
  changed: ReadonlySet<string>,
) {
  let measured = 0,
    withheld = 0,
    budgetSkipped = 0,
    allocated = 0n,
    privateBytes = 0n;
  for (const [path, sample] of samples) {
    if (!sample || changed.has(path)) withheld++;
    else if (sample === "skipped") budgetSkipped++;
    else {
      measured++;
      allocated += sample.allocated;
      privateBytes += sample.privateBytes;
    }
  }
  return {
    attempted,
    measured,
    withheld,
    budgetSkipped,
    measuredAllocatedBytes: measured ? allocated.toString() : null,
    observedPrivateBytes: measured ? privateBytes.toString() : null,
  };
}
