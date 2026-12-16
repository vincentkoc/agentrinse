import { expect, it } from "vitest";
import { decodeApfsPrivateAllocation } from "../../src/rules/git/temporary-pack-apfs.js";

it("distinguishes measured zero from a missing, malformed or changing APFS response", () => {
  const result = Buffer.alloc(40);
  result.writeUInt32LE(40, 0);
  result.writeUInt32LE(0x80000000, 4);
  result.writeUInt32LE(4, 16);
  result.writeUInt32LE(8, 20);
  result.writeBigInt64LE(4096n, 24);
  expect(decodeApfsPrivateAllocation(result, 4096n)).toBe(0n);
  expect(decodeApfsPrivateAllocation(result, 8192n)).toBeUndefined();
  expect(decodeApfsPrivateAllocation(result.subarray(0, 32), 4096n)).toBeUndefined();
  result.writeBigInt64LE(4097n, 32);
  expect(decodeApfsPrivateAllocation(result, 4096n)).toBeUndefined();
  result.writeBigInt64LE(-1n, 32);
  expect(decodeApfsPrivateAllocation(result, 4096n)).toBeUndefined();
  result.writeBigInt64LE(0n, 32);
  result.writeUInt32LE(0, 20);
  expect(decodeApfsPrivateAllocation(result, 4096n)).toBeUndefined();
});
