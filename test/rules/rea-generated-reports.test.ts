import { mkdir, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { inventoryStorage } from "../../src/commands/storage.js";
import { parseStorageMounts } from "../../src/core/storage-mounts.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";

it.each([
  ["rea.project-site", "website/_site"],
  ["rea.project-docs-site", "docs/.vitepress/dist"],
  ["rea.project-coverage", "coverage"],
  ["rea.project-mutation", "reports/mutation"],
] as const)("measures %s within a selected checkout", async (rule, relative) => {
  const root = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-rea-build-")));
  const home = join(root, "home");
  const project = join(root, "checkout");
  const directory = join(project, relative);
  await mkdir(home);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "work-product"), "bytes");
  const deps = {
    platform: "linux" as const,
    readMounts: async () => parseStorageMounts("linux", "1 0 8:1 / / rw - ext4 /dev/example rw"),
  };

  const inventory = await inventoryStorage(
    { home, project: [project], rule: [rule], measure: true },
    deps,
  );
  expect(inventory.data.areas.find((area) => area.rule === rule)).toMatchObject({
    path: directory,
    scope: "retained",
    coverage: "tree-complete",
    measurement: { fileBytes: { files: 1, logicalBytes: "5" } },
  });
  expect(inventory.data.reclaimableBytes).toBeNull();
});
