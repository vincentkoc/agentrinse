import { describe, expect, it } from "vitest";

import { parseLogTime } from "../../src/rules/log-time.js";

describe("log timestamps", () => {
  it("preserves the epoch, leap days and milliseconds", () => {
    expect(parseLogTime("1970-01-01T00:00:00.000Z")).toBe(0);
    expect(parseLogTime("2024-02-29T23:59:59.999Z")).toBe(Date.UTC(2024, 1, 29, 23, 59, 59, 999));
  });

  it.each([
    "2025-02-29T00:00:00.000Z",
    "2024-02-29T24:00:00.000Z",
    "2024-02-29T00:00:00Z",
    "2024-02-29T00:00:00.000+00:00",
    "invalid",
  ])("rejects invalid or normalized timestamps (%s)", (value) => {
    expect(parseLogTime(value)).toBeUndefined();
  });
});
