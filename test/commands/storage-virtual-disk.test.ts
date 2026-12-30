import { lstat, mkdir, open, realpath, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { executeStorageCommand, inventoryStorage } from "../../src/commands/storage.js";
import { executeStorageRulesCommand } from "../../src/commands/storage-rules.js";
import { parseStorageMounts } from "../../src/core/storage-mounts.js";
import * as storageObservation from "../../src/core/storage-observation.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";

const rule = "runtime.virtual-disk";
const mounts = parseStorageMounts("linux", "1 0 8:1 / / rw - ext4 /dev/example rw");
const deps = { platform: "linux" as const, readMounts: async () => mounts };
async function fixture() {
  const home = await realpath(createFixtureDirectory(join(tmpdir(), "ar-disk-")));
  const path = join(home, "guest.raw");
  return { home, path, options: { home, at: [rule + "=" + path], maxEntries: "1" } };
}

it.each([false, true])(
  "reports native leaf stats for offset-written and empty supplied disks with measure=%s",
  async (measure) => {
    const { path, options } = await fixture();
    const file = await open(path, "wx");
    try {
      await file.write(Buffer.from([1]), 0, 1, 8 * 1024 * 1024);
    } finally {
      await file.close();
    }
    for (const empty of [false, true]) {
      if (empty) await writeFile(path, "");
      const stats = await lstat(path, { bigint: true });
      const result = await inventoryStorage({ ...options, measure }, deps);
      expect(result.status).toBe("ok");
      expect(result.data.areas).toHaveLength(1);
      expect(result.data.areas[0]).toMatchObject({
        rule,
        scope: "retained",
        coverage: "stat-only",
        fileBytes: {
          files: 1,
          logicalBytes: stats.size.toString(),
          allocatedBytes: (stats.blocks * 512n).toString(),
        },
      });
      expect(stats.size).toBe(empty ? 0n : 8388609n);
      expect(result.data.areas[0]).not.toHaveProperty("measurement");
      expect(result.data.areas[0]).not.toHaveProperty("statFile");
      expect(result.data.entriesInspected).toBe(0);
      expect(result.data.reclaimableBytes).toBeNull();
    }
  },
);

it("keeps sparse stat allocation separate from logical length", async () => {
  const { path, options } = await fixture();
  await writeFile(path, "disk");
  const stats = await lstat(path, { bigint: true });
  stats.size = 67108864n;
  stats.blocks = 8n;
  using _probe = vi.spyOn(storageObservation, "observeStoragePath").mockResolvedValue({
    status: "stat-only",
    stats,
  });
  const result = await inventoryStorage(options, deps);
  expect(result.data.areas[0]?.fileBytes).toEqual({
    files: 1,
    logicalBytes: "67108864",
    allocatedBytes: "4096",
  });
  expect(result.data.reclaimableBytes).toBeNull();
});

it("keeps supplied directories and sibling retained files opaque even with measurement", async () => {
  const { home, path, options } = await fixture();
  await mkdir(path);
  await writeFile(join(path, "guest-secret"), "private");
  const sibling = join(home, "container.raw");
  await writeFile(sibling, "private");
  const result = await inventoryStorage(
    {
      ...options,
      at: [...options.at, "runtime.container-data=" + sibling, "npm.rescue=" + sibling],
      retainedRoot: [sibling],
      measure: true,
    },
    deps,
  );
  expect(result.data.areas).toHaveLength(4);
  for (const area of result.data.areas) {
    expect(area).toMatchObject({ scope: "retained", coverage: "stat-only" });
    expect(area).not.toHaveProperty("fileBytes");
    expect(area).not.toHaveProperty("measurement");
  }
  expect(result.data.entriesInspected).toBe(0);
  expect(JSON.stringify(result)).not.toContain("guest-secret");
});

it("requires the exact supplied descriptor and retains its family selection", async () => {
  const { home, path, options } = await fixture();
  await writeFile(path, "disk");
  for (const selected of [
    { home, family: ["retained"], measure: true },
    { ...options, family: ["vm"], measure: true },
  ]) {
    const result = await inventoryStorage(selected, deps);
    expect(result.data.areas.some((area) => area.rule === rule)).toBe(false);
  }
  await expect(inventoryStorage({ home, rule: [rule] }, deps)).rejects.toThrow(
    "Unknown storage rule",
  );
  const result = await inventoryStorage({ ...options, family: ["retained"] }, deps);
  expect(result.data.areas[0]?.fileBytes?.logicalBytes).toBe("4");
  expect(executeStorageRulesCommand(true)).not.toContain("statFile");
});

it("withholds missing disks and symlinked leaves or parents", async () => {
  const { home, path, options } = await fixture();
  expect((await inventoryStorage(options, deps)).data.areas[0]?.coverage).toBe("missing");
  const target = join(home, "target");
  await mkdir(target);
  await writeFile(join(target, "image"), "disk");
  await symlink(join(target, "image"), path);
  const parent = join(home, "alias");
  await symlink(target, parent, "dir");
  for (const supplied of [path, join(parent, "image")]) {
    const result = await inventoryStorage(
      { ...options, at: [rule + "=" + supplied], measure: true },
      deps,
    );
    expect(result.data.areas[0]?.coverage).toBe("linked");
    expect(result.data.areas[0]).not.toHaveProperty("fileBytes");
    expect(result.data.entriesInspected).toBe(0);
  }
});

it.each(["network", "automount", "unknown"] as const)(
  "withholds disks behind %s mounts",
  async (access) => {
    const { path, options } = await fixture();
    await writeFile(path, "disk");
    const result = await inventoryStorage(
      { ...options, measure: true },
      {
        ...deps,
        readMounts: async () => [...mounts, { ...mounts[0]!, path, access }],
      },
    );
    expect(result.data.areas[0]?.coverage).toBe("mount-boundary");
    expect(result.data.areas[0]).not.toHaveProperty("fileBytes");
    expect(result.data.entriesInspected).toBe(0);
  },
);

it("withholds disk bytes when mount evidence is unavailable", async () => {
  const { path, options } = await fixture();
  await writeFile(path, "disk");
  const result = await inventoryStorage(options, { ...deps, readMounts: async () => undefined });
  expect(result.status).toBe("degraded");
  expect(result.data.areas[0]?.coverage).toBe("unavailable");
  expect(result.data.areas[0]).not.toHaveProperty("fileBytes");
});

it.skipIf(process.platform === "win32")(
  "leaves a special leaf opaque without opening it",
  async () => {
    const { path, options } = await fixture();
    const server = createServer();
    try {
      await new Promise<void>((resolve, reject) =>
        server.once("error", reject).listen(path, resolve),
      );
      const result = await inventoryStorage({ ...options, measure: true }, deps);
      expect(result.data.areas[0]).toMatchObject({ scope: "retained", coverage: "stat-only" });
      expect(result.data.areas[0]).not.toHaveProperty("fileBytes");
      expect(result.data.entriesInspected).toBe(0);
    } finally {
      if (server.listening)
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
    }
  },
);

it("renders the same stat bytes in redacted human and JSON output without reclaim", async () => {
  const { home, path, options } = await fixture();
  await writeFile(path, "disk");
  const stats = await lstat(path, { bigint: true });
  const json = await executeStorageCommand({ ...options, json: true, redact: true }, deps);
  expect(json).not.toContain(home);
  expect(json).not.toContain("statFile");
  const report = JSON.parse(json);
  expect(report.data.areas[0].fileBytes).toEqual({
    files: 1,
    logicalBytes: "4",
    allocatedBytes: (stats.blocks * 512n).toString(),
  });
  expect(report.data.reclaimableBytes).toBeNull();
  const human = await executeStorageCommand({ ...options, redact: true }, deps);
  expect(human).not.toContain(home);
  expect(human).toContain("runtime.virtual-disk  stat-only");
  expect(human).toContain(`4 logical / ${stats.blocks * 512n} allocated bytes on observed files`);
  expect(human).toContain("Physical reclaim is unknown.");
});
