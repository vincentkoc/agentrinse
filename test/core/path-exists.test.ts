import { symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { pathExists } from "../../src/core/path-exists.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";

describe("pathExists", () => {
  it.skipIf(process.platform === "win32")("counts a dangling link as occupied", async () => {
    const root = createFixtureDirectory(join(tmpdir(), "agentrinse-path-"));
    const link = join(root, "link");
    const missing = join(root, "missing");
    await symlink(missing, link);
    expect(await pathExists(missing)).toBe(false);
    expect(await pathExists(link)).toBe(true);
  });

  it("preserves inspection errors unless the path is confirmed missing", async () => {
    for (const error of [Object.assign(new Error(), { code: "EACCES" }), { code: "ENOENT" }]) {
      await expect(
        pathExists("fixture", async () => {
          throw error;
        }),
      ).rejects.toBe(error);
    }
  });
});
