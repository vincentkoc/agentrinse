import { link, lstat, mkdir, realpath, rename, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { executeStorageCommand, inventoryStorage } from "../../src/commands/storage.js";
import { parseStorageMounts } from "../../src/core/storage-mounts.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";

const mountText = "sys on / (apfs, local)\ndata on /System/Volumes/Data (apfs, local)";
const mounts = parseStorageMounts("darwin", mountText);
const deps = { platform: "darwin" as const, readMounts: async () => mounts };
const rule = "homebrew.downloads";

async function fixture() {
  const home = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-bottles-")));
  const root = join(home, "Library/Caches/Homebrew/downloads");
  await mkdir(root, { recursive: true });
  return { home, root, options: { home, rule: [rule], measure: true } };
}

it("counts immediate bottle-shaped and unclassified files from the existing tree scan", async () => {
  const { home, root, options } = await fixture();
  const native = "opaque-one--formula--1.0.arm64_tahoe.bottle.tar.gz";
  const rebuild = "opaque-two--formula--1.0.arm64_tahoe.bottle.2.tar.gz";
  const ordinary = "opaque-third-source.tar.gz";
  await writeFile(join(root, native), "a".repeat(5));
  await writeFile(join(root, rebuild), "b".repeat(7));
  await writeFile(join(root, ordinary), "c".repeat(11));
  const shared = join(root, "shared-download.arm64_tahoe.bottle.tar.gz");
  await writeFile(shared, "d".repeat(13));
  await link(shared, join(root, "unclassified-alias.tar.gz"));
  const nested = join(root, "nested-directory");
  await mkdir(nested);
  await writeFile(join(nested, native), "e".repeat(17));
  const blocks = async (...paths: string[]) =>
    String(
      (await Promise.all(paths.map((path) => lstat(path, { bigint: true })))).reduce(
        (sum, stats) => sum + stats.blocks * 512n,
        0n,
      ),
    );

  const result = await inventoryStorage(options, deps);
  expect(result.status).toBe("ok");
  expect(result.data.entriesInspected).toBe(7);
  expect(result.data.reclaimableBytes).toBeNull();
  const measurement = result.data.areas[0]?.measurement;
  expect(measurement).toMatchObject({
    extent: "complete",
    fileBytes: { files: 5, logicalBytes: "53" },
    downloadFiles: {
      extent: "complete",
      excluded: 0,
      bottleName: {
        files: 2,
        logicalBytes: "12",
        allocatedBytes: await blocks(join(root, native), join(root, rebuild)),
      },
      unclassified: {
        files: 2,
        logicalBytes: "24",
        allocatedBytes: await blocks(join(root, ordinary), shared),
      },
    },
  });
  for (const selection of [
    { home, measure: true },
    { home, rule: [rule] },
  ]) {
    const area = (await inventoryStorage(selection, deps)).data.areas.find(
      (item) => item.rule === rule,
    );
    expect(area?.measurement?.downloadFiles).toBeUndefined();
  }
  const json = await executeStorageCommand({ ...options, json: true, redact: true }, deps);
  expect(JSON.parse(json).data.areas[0].measurement).toEqual(measurement);
  const human = await executeStorageCommand({ ...options, redact: true }, deps);
  expect(human).toContain("bottle-name  2 files  12 logical");
  expect(human + json).not.toMatch(/opaque-one|opaque-two|unclassified-alias|nested-directory/u);
});

it("keeps links and mounts opaque and respects the shared budget", async () => {
  const { home, root, options } = await fixture();
  const outside = join(home, "retained-input");
  await writeFile(outside, "outside bytes");
  await symlink(outside, join(root, "redirected.arm64_tahoe.bottle.tar.gz"));
  const mounted = join(root, "mounted.arm64_tahoe.bottle.tar.gz");
  await writeFile(mounted, "mount bytes");
  await writeFile(join(root, "only-visible.arm64_tahoe.bottle.tar.gz"), "123");
  const nestedMount = parseStorageMounts(
    "darwin",
    mountText + `\nexternal on ${mounted} (apfs, local)`,
  );
  const blocked = await inventoryStorage(options, { ...deps, readMounts: async () => nestedMount });
  expect(blocked.status).toBe("degraded");
  expect(blocked.data.areas[0]?.measurement?.downloadFiles).toMatchObject({
    extent: "lower-bound",
    excluded: 2,
    bottleName: { files: 1, logicalBytes: "3" },
    unclassified: { files: 0 },
  });
  const limited = await inventoryStorage({ ...options, maxEntries: "1" }, deps);
  expect(limited.data.entriesInspected).toBe(1);
  expect(limited.data.areas[0]?.measurement?.downloadFiles?.extent).toBe("lower-bound");
  const previous = root + "-retained";
  await rename(root, previous);
  await symlink(previous, root, "dir");
  const linked = await inventoryStorage(options, deps);
  expect(linked.data.entriesInspected).toBe(0);
  expect(linked.data.areas[0]).toMatchObject({
    coverage: "linked",
    measurement: { extent: "unknown" },
  });
  expect(linked.data.areas[0]?.measurement?.downloadFiles).toBeUndefined();
});
