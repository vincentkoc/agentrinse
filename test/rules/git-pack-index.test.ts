import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  comparePackIndex,
  parseMultiPackIndex,
  type Pack,
} from "../../src/rules/git/pack-index.js";

const sample = { name: "pack-" + "b".repeat(40), marked: true, size: 2 ** 33 };
const other = { name: "pack-" + "a".repeat(40), marked: false, size: 2 ** 33 };
const known = new Map<string, Pack>([
  [sample.name, sample],
  [other.name, other],
]);
const u32 = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};
const u64 = (value: number) => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(BigInt(value));
  return bytes;
};
const signed = (data: Buffer) => Buffer.concat([data, createHash("sha1").update(data).digest()]);
const ids = Buffer.concat([Buffer.alloc(20, 1), Buffer.alloc(20, 2)]);
const fanout = Buffer.concat(Array.from({ length: 256 }, (_, i) => u32(Math.min(i, 2))));

function chunks() {
  // MIDX v2 uses ordinal order here, deliberately different from lexical order.
  return new Map([
    ["PNAM", Buffer.from(sample.name + ".idx\0" + other.name + ".idx\0")],
    ["OIDF", fanout],
    ["OIDL", ids],
    ["OOFF", Buffer.concat([u32(0), u32(0x80000000), u32(1), u32(12)])],
  ]);
}
function midx(rows = chunks(), version = 2, bases = 0) {
  const header = Buffer.concat([
    Buffer.from("MIDX"),
    Buffer.from([version, 1, rows.size, bases]),
    u32(2),
  ]);
  let start = 12 + (rows.size + 1) * 12;
  const offsets = [];
  for (const [key, body] of rows) {
    offsets.push(Buffer.from(key), u64(start));
    start += body.length;
  }
  return signed(Buffer.concat([header, ...offsets, u32(0), u64(start), ...rows.values()]));
}
function packIndex(position: number) {
  return signed(
    Buffer.concat([
      u32(0xff744f63),
      u32(2),
      fanout,
      ids,
      Buffer.alloc(8),
      u32(0x80000000),
      u32(13),
      u64(position),
      Buffer.from(sample.name.slice(5), "hex"),
    ]),
  );
}
const parse = (buf: Buffer) => parseMultiPackIndex(buf, 20, known);

describe("pack index selection", () => {
  it.each([2 ** 31, 2 ** 32 + 10])("handles a v2 ordinal and pack offset %i", (position) => {
    const rows = chunks();
    if (position > 2 ** 32) rows.set("LOFF", u64(position));
    const parsed = parse(midx(rows));
    expect(parsed.referenced).toEqual(new Set([sample, other]));
    expect(comparePackIndex(packIndex(position), sample, parsed)).toMatchObject({
      objects: 2,
      selectedMarked: 1,
      selectedUnmarked: 1,
      unmapped: 0,
    });
    expect(() => comparePackIndex(packIndex(position + 1), sample, parsed)).toThrow();
  });
  it.each([2 ** 31, 2 ** 32 + 10])("bounds offset %i before sampling", (position) => {
    const rows = chunks().set("OOFF", Buffer.concat([u32(0), u32(12), u32(1), u32(0x80000000)]));
    if (position > 2 ** 32) rows.set("LOFF", u64(position));
    const bytes = midx(rows);
    const read = (size: number) =>
      parseMultiPackIndex(bytes, 20, new Map(known).set(other.name, { ...other, size }));
    expect(read(position + 21).objects).toBe(2);
    expect(() => read(position + 20)).toThrow();
  });
  it("refuses bad checksums, non-standalone formats, wrong order, missing names and invalid tables", () => {
    const bytes = midx();
    bytes[20] = 255;
    expect(() => parse(bytes)).toThrow();
    expect(() => parse(midx(chunks(), 3))).toThrow();
    expect(() => parse(midx(chunks(), 2, 1))).toThrow();
    expect(() => parse(midx(chunks(), 1))).toThrow();
    expect(() => parseMultiPackIndex(midx(), 20, new Map([[sample.name, sample]]))).toThrow();
    for (const [key, bad] of [
      ["PNAM", Buffer.from((sample.name + ".idx\0").repeat(2))],
      ["OIDF", Buffer.alloc(1024)],
      ["OIDL", Buffer.alloc(40, 1)],
      ["OOFF", Buffer.concat([u32(2), u32(12), u32(0), u32(13)])],
      ["LOFF", Buffer.alloc(0)],
    ] as const)
      expect(() => parse(midx(chunks().set(key, bad)))).toThrow();
  });
  it("withholds a mislabeled index or a selected copy outside the observed pack", () => {
    const index = packIndex(2 ** 31);
    expect(() => comparePackIndex(index, other, parse(midx()))).toThrow();
    const small = new Map(known).set(other.name, { ...other, size: 32 });
    expect(() => comparePackIndex(index, sample, parseMultiPackIndex(midx(), 20, small))).toThrow();
  });
});
