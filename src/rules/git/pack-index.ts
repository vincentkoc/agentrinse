import { createHash } from "node:crypto";

export type Pack = { name: string; marked: boolean; size: number };
type Width = 20 | 32;

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Invalid or unsupported Git index");
}

// gitformat-pack. Verify the trailer before using offsets or object counts.
// Buffer slices are views so comparison never materializes a set of object IDs.
function verified(bytes: Buffer, width: Width) {
  const data = bytes.subarray(0, -width);
  const digest = createHash(width === 20 ? "sha1" : "sha256")
    .update(data)
    .digest();
  check(digest.equals(bytes.subarray(-width)));
  return data;
}

function objectTable(fanout: Buffer, ids: Buffer, width: Width) {
  check(fanout.length === 1024);
  const count = fanout.readUInt32BE(1020);
  check(ids.length === count * width);
  let cursor = 0;
  for (let prefix = 0; prefix < 256; prefix++) {
    const end = fanout.readUInt32BE(prefix * 4);
    check(cursor <= end && end <= count);
    for (; cursor < end; cursor++) {
      const i = cursor * width;
      check(ids[i] === prefix);
      if (i) check(ids.compare(ids, i, i + width, i - width, i) < 0);
    }
  }
  return count;
}

// The high bit is an indirection only when a MIDX has LOFF. In a v2 pack
// index it always refers to the following eight-byte offset table.
function offset(raw: number, large: Buffer | undefined) {
  const value =
    large && raw >= 0x80000000 ? Number(large.readBigUInt64BE((raw - 0x80000000) * 8)) : raw;
  check(Number.isSafeInteger(value) && value >= 12);
  return value;
}

export function parseMultiPackIndex(bytes: Buffer, width: Width, known: Map<string, Pack>) {
  const data = verified(bytes, width);
  const version = data.readUInt8(4);
  check(data.toString("latin1", 0, 4) === "MIDX" && (version === 1 || version === 2));
  check(data[5] === (width === 20 ? 1 : 2) && data[7] === 0);
  const count = data.readUInt32BE(8),
    n = data.readUInt8(6);
  const chunks = new Map<string, Buffer>();
  let start = 12 + (n + 1) * 12;
  for (let j = 12; j <= 12 + n * 12; j += 12) {
    const key = data.toString("latin1", j, j + 4);
    check(Number(data.readBigUInt64BE(j + 4)) === start);
    if (j === 12 + n * 12) {
      check(data.readUInt32BE(j) === 0 && start === data.length);
      break;
    }
    const end = Number(data.readBigUInt64BE(j + 16));
    check(data.readUInt32BE(j) !== 0 && !chunks.has(key) && start <= end && end <= data.length);
    chunks.set(key, data.subarray(start, end));
    start = end;
  }
  const names = chunks.get("PNAM"),
    fanout = chunks.get("OIDF"),
    ids = chunks.get("OIDL"),
    offsets = chunks.get("OOFF"),
    large = chunks.get("LOFF");
  check(names && fanout && ids && offsets && count <= known.size);
  const stride = 10 + 2 * width;
  check(names.length === Math.ceil((count * stride) / 4) * 4);
  const packs: Pack[] = [],
    indexed = new Set<string>();
  for (let i = 0; i < count * stride; i += stride) {
    const name = names.toString("latin1", i, i + stride - 5);
    const pack = known.get(name);
    check(
      pack &&
        !indexed.has(name) &&
        names.toString("latin1", i + stride - 5, i + stride) === ".idx\0",
    );
    // v2 pack ordinals follow the stored name order, which need not be sorted.
    if (version === 1) check((packs.at(-1)?.name ?? "") < name);
    indexed.add(name);
    packs.push(pack);
  }
  check(names.subarray(count * stride).every((byte) => byte === 0));
  const objects = objectTable(fanout, ids, width);
  check(offsets.length === 8 * objects && (!large || large.length % 8 === 0));
  // Invalid ordinals or offsets outside the sample still invalidate this
  // index as evidence. Check every row without opening the named packs.
  for (let i = 0; i < offsets.length; i += 8) {
    check(offsets.readUInt32BE(i) < count);
    offset(offsets.readUInt32BE(i + 4), large);
  }
  return { indexed, objects, ids, offsets, large, packs, width };
}

export function comparePackIndex(
  bytes: Buffer,
  sample: Pack,
  midx: ReturnType<typeof parseMultiPackIndex>,
) {
  const { width, ids, offsets, large, packs } = midx;
  const data = verified(bytes, width);
  check(data.readUInt32BE(0) === 0xff744f63 && data.readUInt32BE(4) === 2);
  check(data.subarray(-width).toString("hex") === sample.name.slice(5));
  const count = data.readUInt32BE(1028);
  const sampleIds = data.subarray(1032, 1032 + count * width);
  objectTable(data.subarray(8, 1032), sampleIds, width);
  const base = 1032 + count * (width + 4);
  const end = base + count * 4;
  check(end <= data.length - width && (data.length - width - end) % 8 === 0);
  const extended = data.subarray(end, -width);
  const selectedPacks = new Set<string>([sample.name]);
  let cursor = 0,
    selectedMarked = 0,
    selectedUnmarked = 0,
    unmapped = 0;
  // Merge two verified sorted tables. An unindexed pack can still overlap
  // with the MIDX, including objects that resolve to an unmarked copy.
  for (let i = 0; i < count; i++) {
    const position = offset(data.readUInt32BE(base + i * 4), extended);
    check(position < sample.size - width);
    const j = i * width;
    while (cursor < ids.length && ids.compare(sampleIds, j, j + width, cursor, cursor + width) < 0)
      cursor += width;
    if (
      cursor === ids.length ||
      ids.compare(sampleIds, j, j + width, cursor, cursor + width) !== 0
    ) {
      unmapped++;
      continue;
    }
    const entry = (cursor / width) * 8;
    const selected = packs[offsets.readUInt32BE(entry)];
    check(selected);
    const mapped = offset(offsets.readUInt32BE(entry + 4), large);
    check(mapped < selected.size - width);
    if (selected.name === sample.name) check(mapped === position);
    selectedPacks.add(selected.name);
    if (selected.marked) selectedMarked++;
    else selectedUnmarked++;
  }
  check(!unmapped || !midx.indexed.has(sample.name));
  return { objects: count, selectedMarked, selectedUnmarked, unmapped, selectedPacks };
}
