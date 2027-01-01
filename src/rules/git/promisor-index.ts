import type { BigIntStats } from "node:fs";
import { join } from "node:path";
import type { StorageMount } from "../../core/storage-mounts.js";
import type { gitFileObservation } from "./inventory-bytes.js";
import { gitObjectFormat } from "./inventory-loose.js";
import { currentPackFile, observePinnedPackFile, recheckPackFiles } from "./pack-observation.js";
import { parseMultiPackIndex, comparePackIndex, type Pack } from "./pack-index.js";

type Observation = ReturnType<typeof gitFileObservation>;
export type PackPair = {
  pack?: { modified: bigint; file: Observation };
  index?: Observation;
  marker?: boolean;
};
type Sample = { path: string; file: Observation };
const maxIndexBytes = 128n * 1024n * 1024n;

async function readIndex(sample: Sample, directory: BigIntStats, mounts: StorageMount[]) {
  if (sample.file.logical > maxIndexBytes) return;
  const expected = await currentPackFile(sample, mounts);
  if (!expected) return;
  return observePinnedPackFile(sample.path, expected, directory, async (file) => {
    const data = Buffer.alloc(Number(expected.size));
    let i = 0;
    while (i < data.length) {
      const { bytesRead } = await file.read(data, i, data.length - i, i);
      if (!bytesRead) return;
      i += bytesRead;
    }
    return data;
  });
}

const unavailable = (reason: string) => ({ report: { coverage: "unavailable" as const, reason } });

function larger(candidate: Pack, current: Pack | undefined) {
  return !current ||
    candidate.size > current.size ||
    (candidate.size === current.size && candidate.name < current.name)
    ? candidate
    : current;
}

export async function comparePromisorIndex(
  common: string,
  directory: BigIntStats | undefined,
  mounts: StorageMount[],
  pairs: Map<string, PackPair>,
  midx: Observation | undefined,
  request: string,
  complete: boolean,
) {
  if (!complete) return unavailable("incomplete-pack-directory");
  const known = new Map<string, Pack>();
  let marked = 0;
  for (const [name, pair] of pairs) {
    if (!pair.pack || !pair.index || pair.pack.file.logical > BigInt(Number.MAX_SAFE_INTEGER))
      return unavailable("incomplete-pack-directory");
    if (pair.marker) marked++;
    known.set(name, { name, marked: !!pair.marker, size: Number(pair.pack.file.logical) });
  }
  const automatic = request === "auto";
  if (automatic && (!marked || marked === pairs.size))
    return { report: { coverage: "not-mixed" as const } };
  const named = known.get(request.slice(0, -5));
  if (!automatic && !named?.marked) return unavailable("not-a-marked-pair");
  if (!directory || !midx) return unavailable("missing-multi-pack-index");
  const format = await gitObjectFormat(common);
  if (format !== "sha1" && format !== "sha256") return unavailable("unknown-object-format");
  const root = join(common, "objects", "pack");
  const first = { path: join(root, "multi-pack-index"), file: midx };
  const bytes = await readIndex(first, directory, mounts);
  if (!bytes) return unavailable("unreadable-multi-pack-index");
  try {
    const index = parseMultiPackIndex(bytes, format === "sha1" ? 20 : 32, known);
    let largest: Pack | undefined,
      omitted: Pack | undefined,
      secondOmitted: Pack | undefined,
      unindexedMarkedPacks = 0,
      unindexedMarkedLogicalBytes = 0n;
    // Prefer the largest omitted marked pack. A newly written MIDX may have
    // reused old selections, so do not rely on file times for membership.
    for (const pack of known.values()) {
      if (!pack.marked) continue;
      largest = larger(pack, largest);
      if (!index.indexed.has(pack.name)) {
        unindexedMarkedPacks++;
        unindexedMarkedLogicalBytes += BigInt(pack.size);
        if (larger(pack, omitted) === pack) {
          secondOmitted = omitted;
          omitted = pack;
        } else secondOmitted = larger(pack, secondOmitted);
        // Every omitted size contributes to the total and ranking, even when
        // this invocation samples a different pack. Recheck each only once.
        index.referenced.add(pack);
      }
    }
    const sample = automatic ? (omitted ?? largest) : named;
    const pair = sample && pairs.get(sample.name);
    if (!sample || !pair?.index || !pair.pack) return unavailable("not-a-marked-pair");
    const id = sample.name + ".pack";
    const second = { path: join(root, sample.name + ".idx"), file: pair.index };
    const payload = await readIndex(second, directory, mounts);
    if (!payload) return unavailable("unreadable-pack-index");
    const { objects, ...counts } = comparePackIndex(payload, sample, index);
    // Recheck every size used for an offset bound. The sample can be omitted
    // or unreferenced, and in-place writes leave directory timestamps intact.
    index.referenced.add(sample);
    const files: Sample[] = [];
    for (const { name } of index.referenced) {
      const file = pairs.get(name)?.pack?.file;
      if (!file) return unavailable("incomplete-pack-directory");
      files.push({ path: join(root, name + ".pack"), file });
    }
    files.push(first, second);
    return {
      report: {
        coverage: "sampled" as const,
        indexedPacks: index.indexed.size,
        indexedObjects: index.objects,
        unindexedMarkedPacks,
        unindexedMarkedLogicalBytes: unindexedMarkedLogicalBytes.toString(),
        secondLargestUnindexedMarkedPack: secondOmitted
          ? { id: secondOmitted.name + ".pack", logicalBytes: secondOmitted.size.toString() }
          : null,
        sample: {
          id,
          objects,
          logicalBytes: pair.pack.file.logical.toString(),
          indexed: index.indexed.has(sample.name),
        },
        ...counts,
      },
      verify: async (current: StorageMount[]) =>
        (await recheckPackFiles(files, current)).every((row) => !row.changed),
    };
  } catch {
    return unavailable("invalid-or-unsupported-index");
  }
}
