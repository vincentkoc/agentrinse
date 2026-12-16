import { expect, it } from "vitest";

import { errorCode, isErrno } from "../../src/core/error-code.js";

it("only matches an exact errno on an Error", () => {
  expect(isErrno(Object.assign(new Error(), { code: "ENOENT" }), "ENOENT")).toBe(true);
  expect(isErrno({ code: "ENOENT" }, "ENOENT")).toBe(false);
  expect(isErrno(Object.assign(new Error(), { code: ["ENOENT"] }), "ENOENT")).toBe(false);
});

it("keeps numeric process exit codes separate from errno comparisons", () => {
  const error = Object.assign(new Error(), { code: 1 });
  expect(errorCode(error)).toBe("1");
  expect(isErrno(error, "1")).toBe(false);
  expect(errorCode({ code: 1 })).toBeUndefined();
  expect(errorCode(new Error())).toBeUndefined();
});
