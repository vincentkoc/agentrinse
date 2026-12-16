import type { BigIntStats } from "node:fs";
import type { EntryBudget } from "../../core/storage-observation.js";
import {
  canObserveTemporaryPack,
  observePinnedTemporaryPack,
} from "./temporary-pack-observation.js";

const headerSize = 12;
export const packHeaderReadLimit = 4096;

export function packHeaderCounts() {
  return { empty: 0, headerOnly: 0, unknown: 0, withheld: 0, readLimitSkipped: 0 };
}

// A zero-length name has no bytes. Larger or shorter files stay opaque. Only
// an exact header-length file needs an open, so this probe never reads a body.
export async function observePackHeader(
  path: string,
  expected: BigIntStats,
  directory: BigIntStats,
  budget: EntryBudget,
): Promise<keyof ReturnType<typeof packHeaderCounts>> {
  if (!canObserveTemporaryPack(expected, directory)) return "withheld";
  if (expected.size === 0n) return "empty";
  if (expected.size !== BigInt(headerSize)) return "unknown";
  if (budget.remaining === 0) return "readLimitSkipped";
  budget.remaining--;
  return (
    (await observePinnedTemporaryPack(path, expected, directory, async (file) => {
      const header = Buffer.alloc(headerSize);
      const { bytesRead } = await file.read(header, 0, headerSize, 0);
      if (bytesRead !== headerSize) return "withheld";
      const version = header.readUInt32BE(4);
      return header.readUInt32BE(0) === 0x5041434b && (version === 2 || version === 3)
        ? "headerOnly"
        : "unknown";
    })) ?? "withheld"
  );
}
