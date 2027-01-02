import { mkdir, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { inventoryStorage } from "../../src/commands/storage.js";
import { parseStorageMounts } from "../../src/core/storage-mounts.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";

it.each([
  ["darwin", "rea.kuna-macos", "Library/Caches/rea/kuna"],
  ["linux", "rea.kuna-linux", ".cache/rea/kuna"],
] as const)(
  "observes only the explicitly selected %s REA default",
  async (platform, rule, relative) => {
    const root = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-rea-")));
    const home = join(root, "home");
    const deps = {
      platform,
      readMounts: async () => parseStorageMounts("linux", "1 0 8:1 / / rw - ext4 /dev/example rw"),
    };
    const path = join(home, relative);
    await mkdir(path, { recursive: true });
    await writeFile(join(path, "retained-analysis"), "keep");
    expect(
      (await inventoryStorage({ home }, deps)).data.areas.some((area) => area.rule === rule),
    ).toBe(false);
    const result = await inventoryStorage({ home, rule: [rule], measure: true }, deps);
    expect(result.data.areas).toMatchObject([
      { rule, path, scope: "retained", coverage: "stat-only" },
    ]);
    expect(result.data.areas[0]).not.toHaveProperty("measurement");
    expect(result.data.entriesInspected).toBe(0);
    expect(result.data.reclaimableBytes).toBeNull();
  },
);

it("keeps missing or symlinked REA state opaque", async () => {
  const root = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-rea-state-")));
  const home = join(root, "home");
  const saved = join(root, "saved");
  await mkdir(home);
  await mkdir(join(saved, "state"), { recursive: true });
  const deps = {
    platform: "linux" as const,
    readMounts: async () => parseStorageMounts("linux", "1 0 8:1 / / rw - ext4 /dev/example rw"),
  };
  const options = { home, rule: ["rea.legacy-state"], measure: true };
  expect((await inventoryStorage(options, deps)).data.areas[0]?.coverage).toBe("missing");
  await symlink(saved, join(home, ".rea"), "dir");
  expect((await inventoryStorage(options, deps)).data.areas[0]).toMatchObject({
    scope: "retained",
    coverage: "linked",
  });
});

it.each([
  ["darwin", "rea.process-helper", "Library/Caches/rea/process-helper"],
  ["linux", "rea.hopper-releases", ".cache/rea/hopper-releases"],
  ["darwin", "rea.build-computer-macos", "Library/Caches/rea/build-computer"],
  ["linux", "rea.build-computer-linux", ".cache/rea/build-computer"],
] as const)(
  "counts metadata only for the selected %s cache rule %s",
  async (platform, rule, relative) => {
    const root = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-rea-cache-")));
    const home = join(root, "home");
    const path = join(home, relative);
    await mkdir(path, { recursive: true });
    await writeFile(join(path, "cache-file"), "example");
    const deps = {
      platform,
      readMounts: async () => parseStorageMounts("linux", "1 0 8:1 / / rw - ext4 /dev/example rw"),
    };
    const options = { home, rule: [rule] };
    const stat = await inventoryStorage(options, deps);
    expect(stat.data.areas[0]).toMatchObject({ scope: "retained", coverage: "stat-only" });
    const measured = await inventoryStorage({ ...options, measure: true }, deps);
    expect(measured.data.areas[0]).toMatchObject({
      path,
      scope: "retained",
      coverage: "tree-complete",
      measurement: { fileBytes: { files: 1, logicalBytes: "7" } },
    });
    expect(measured.data.reclaimableBytes).toBeNull();
  },
);
