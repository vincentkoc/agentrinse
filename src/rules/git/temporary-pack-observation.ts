import { fstat, type BigIntStats } from "node:fs";
import { lstat } from "node:fs/promises";
import { dirname, parse } from "node:path";
import { promisify } from "node:util";
import { openPinnedProviderFile, type PinnedFile } from "../../core/pinned-file.js";
import { coveringMount, type StorageMount } from "../../core/storage-mounts.js";
import {
  observeStoragePath,
  sameFileObservation,
  sameObservation,
} from "../../core/storage-observation.js";
import { gitFileObservation } from "./inventory-bytes.js";

const statFd = promisify(fstat);

export function canObserveTemporaryPack(expected: BigIntStats, directory: BigIntStats) {
  return (
    expected.isFile() &&
    expected.nlink === 1n &&
    expected.dev === directory.dev &&
    process.getuid?.() === Number(expected.uid)
  );
}

function sameFile(expected: BigIntStats, observed: BigIntStats) {
  return (
    observed.isFile() &&
    observed.nlink === 1n &&
    observed.uid === expected.uid &&
    observed.gid === expected.gid &&
    sameFileObservation(expected, observed)
  );
}

export async function observePinnedTemporaryPack<T>(
  path: string,
  expected: BigIntStats,
  directory: BigIntStats,
  observe: (file: PinnedFile) => Promise<T>,
): Promise<T | undefined> {
  if (!canObserveTemporaryPack(expected, directory)) return;
  try {
    const file = await openPinnedProviderFile(path, parse(path).root);
    try {
      const parent = await statFd(file.parent.fd, { bigint: true });
      if (
        !sameObservation(directory, parent) ||
        !sameFile(expected, await statFd(file.fd, { bigint: true }))
      )
        return;
      const observed = await observe(file);
      if (
        sameFile(expected, await statFd(file.fd, { bigint: true })) &&
        sameFile(expected, await lstat(path, { bigint: true })) &&
        sameObservation(parent, await lstat(dirname(path), { bigint: true }))
      )
        return observed;
    } finally {
      await file.close();
    }
  } catch {
    return undefined;
  }
}

type Sample = { path: string; file: ReturnType<typeof gitFileObservation> };

// A writer can grow a temporary file without changing its parent directory.
// Recheck only names admitted by the entry budget, without opening their bodies.
export async function recheckTemporaryPackFiles<T extends Sample, Header>(
  samples: T[],
  mounts: StorageMount[],
  readHeader?: (sample: T) => Promise<Header>,
) {
  const results: { sample: T; changed: boolean; header: Header | undefined }[] = [];
  for (let start = 0; start < samples.length; start += 32) {
    const batch = await Promise.all(
      samples.slice(start, start + 32).map(async (sample) => {
        const { path, file } = sample;
        const header = await readHeader?.(sample);
        const mount = coveringMount(path, mounts);
        const stats =
          mount && mount === coveringMount(dirname(path), mounts)
            ? (await observeStoragePath(path, mounts)).stats
            : undefined;
        const observed = stats?.isFile() ? gitFileObservation(file.kind, stats) : undefined;
        const changed =
          !observed ||
          observed.key !== file.key ||
          observed.stamp !== file.stamp ||
          observed.logical !== file.logical ||
          observed.allocated !== file.allocated ||
          observed.links !== file.links;
        return { sample, changed, header };
      }),
    );
    results.push(...batch);
  }
  return results;
}
