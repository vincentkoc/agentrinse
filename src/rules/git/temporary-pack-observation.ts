import { fstat, type BigIntStats } from "node:fs";
import { lstat } from "node:fs/promises";
import { dirname, parse } from "node:path";
import { promisify } from "node:util";
import { openPinnedProviderFile, type PinnedFile } from "../../core/pinned-file.js";
import { sameFileObservation, sameObservation } from "../../core/storage-observation.js";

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
