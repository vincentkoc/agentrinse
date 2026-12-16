import { expect, it } from "vitest";

import { nativeError, unsupportedOperation } from "../../src/core/native-error.js";

it("preserves the first errno name and falls back to EIO for unknown numbers", () => {
  const operation = { path: "fixture", syscall: "lockf" };
  const names = { EAGAIN: 11, EWOULDBLOCK: 11 };
  expect(nativeError("busy", operation, names, 11)).toMatchObject({
    ...operation,
    message: "busy: EAGAIN",
    errno: 11,
    code: "EAGAIN",
  });
  expect(nativeError("unknown", operation, names, 99)).toMatchObject({
    ...operation,
    message: "unknown: EIO",
    errno: 99,
    code: "EIO",
  });
});

it("retains the cause when a native function is unavailable", () => {
  const cause = new Error("missing symbol");
  const error = unsupportedOperation("unsupported", { cause });
  expect(error).toMatchObject({ code: "ENOTSUP", message: "unsupported" });
  expect(error.cause).toBe(cause);
});
