import { dirname } from "node:path";
import { coveringMount, type StorageMount } from "../../core/storage-mounts.js";
import { observeStoragePath } from "../../core/storage-observation.js";
import { gitFileObservation } from "./inventory-bytes.js";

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
