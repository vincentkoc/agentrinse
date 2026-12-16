import { chmod, link, mkdir, realpath, rename, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { executeStorageCommand, inventoryStorage } from "../../src/commands/storage.js";
import { parseStorageMounts } from "../../src/core/storage-mounts.js";
import { buildProgram } from "../../src/main.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";

const mountText = "sys on / (apfs, local)\ndata on /System/Volumes/Data (apfs, local)";
const mounts = parseStorageMounts("darwin", mountText);
const deps = { platform: "darwin" as const, readMounts: async () => mounts };
const action = "00" + "a".repeat(62) + "-a";
const output = "fa" + "b".repeat(62) + "-d";

// These fixtures represent trusted entries even on hosts with a group-writable umask.
const cacheDirectory = (path: string) => mkdir(path, { mode: 0o700 });
const cacheFile = (path: string, data: string) => writeFile(path, data, { mode: 0o600 });

async function fixture() {
  const root = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-go-cache-")));
  const home = join(root, "home");
  const cache = join(root, "task build cache");
  await mkdir(home);
  await cacheDirectory(cache);
  await Promise.all(
    Array.from({ length: 256 }, (_, i) =>
      cacheDirectory(join(cache, i.toString(16).padStart(2, "0"))),
    ),
  );
  await cacheFile(join(cache, "README"), "native control contents excluded");
  await cacheFile(join(cache, "trim.txt"), "123");
  return { cache, home, options: { home, goBuildCache: cache } };
}

it("reports only the explicit Go cache's regular shard files and recognizes the cleared layout", async () => {
  const { cache, home, options } = await fixture();
  const cleared = await inventoryStorage(options, deps);
  expect(cleared.status).toBe("ok");
  expect(cleared.data.areas).toHaveLength(1);
  expect(cleared.data.areas[0]).toMatchObject({
    rule: "go.build-task-local",
    coverage: "tree-complete",
    measurement: { extent: "complete", fileBytes: { files: 0, logicalBytes: "0" } },
  });
  await cacheFile(join(cache, "00", action), "entry");
  await cacheFile(join(cache, "fa", output), "artifact");
  await cacheFile(join(cache, "log.txt"), "excluded log");
  const loaded = await inventoryStorage(options, deps);
  expect(loaded.data.entriesInspected).toBe(261);
  expect(loaded.data.reclaimableBytes).toBeNull();
  expect(loaded.data.areas[0]?.measurement).toMatchObject({
    extent: "complete",
    fileBytes: { files: 2, logicalBytes: "13" },
  });
  const json = await executeStorageCommand({ ...options, json: true, redact: true }, deps);
  expect(JSON.parse(json).data.areas[0].measurement).toEqual(loaded.data.areas[0]?.measurement);
  expect(json).not.toContain(cache);
  expect(json).not.toContain(action);
  expect(json).not.toContain("excluded log");
  expect(await executeStorageCommand(options, deps)).toContain("Measured go.build-task-local");
  const command = buildProgram().commands.find((c) => c.name() === "storage");
  expect(command?.helpInformation()).toContain("--go-build-cache");

  const generic = await inventoryStorage(
    { home, at: ["runtime.temp=" + cache], measure: true },
    deps,
  );
  expect(generic.data.entriesInspected).toBe(0);
  expect(generic.data.areas[0]?.measurement).toBeUndefined();
});

it("keeps fuzz entries and native executable directories opaque", async () => {
  const { cache, options } = await fixture();
  const executable = join(cache, "fa", output);
  await cacheDirectory(executable);
  await cacheDirectory(join(cache, "fuzz"));
  await writeFile(join(executable, "opaque-executable"), "ignored");
  await cacheFile(join(cache, "fuzz", "opaque-reproducer"), "ignored");
  await cacheFile(join(cache, "00", action), "entry");
  const result = await inventoryStorage(options, deps);
  expect(result.status).toBe("degraded");
  expect(result.data.entriesInspected).toBe(261);
  expect(result.data.areas[0]).toMatchObject({
    coverage: "tree-partial",
    measurement: { extent: "lower-bound", excluded: 2, fileBytes: { files: 1, logicalBytes: "5" } },
  });
  expect(JSON.stringify(result)).not.toMatch(/opaque-executable|opaque-reproducer/u);
});

it.skipIf(process.platform === "win32")("withholds group-writable shard files", async () => {
  const { cache, options } = await fixture();
  const entry = join(cache, "00", action);
  await cacheFile(entry, "entry");
  await chmod(entry, 0o660);
  expect((await inventoryStorage(options, deps)).data.areas[0]?.measurement).toEqual({
    extent: "unknown",
    reason: "unexpected-kind",
  });
});

it("withholds mixed shapes, links, and incomplete entry-budget observations", async () => {
  const { cache, options } = await fixture();
  await cacheFile(join(cache, "00", action), "entry");
  const exhausted = await inventoryStorage({ ...options, maxEntries: "258" }, deps);
  expect(exhausted.data.entriesInspected).toBe(258);
  expect(exhausted.data.areas[0]).toMatchObject({
    coverage: "entry-limit",
    measurement: { extent: "unknown" },
  });
  expect(exhausted.data.areas[0]?.measurement?.fileBytes).toBeUndefined();

  const unrecognized = join(cache, "unrecognized-root");
  await mkdir(unrecognized);
  await writeFile(join(unrecognized, "owner-payload"), "ignored");
  const mixed = await inventoryStorage(options, deps);
  expect(mixed.data.entriesInspected).toBe(259);
  expect(mixed.data.areas[0]?.measurement).toEqual({
    extent: "unknown",
    reason: "unexpected-kind",
  });
  expect(JSON.stringify(mixed)).not.toMatch(/unrecognized-root|owner-payload/u);
  const renamed = cache + " discarded fixture";
  await rename(unrecognized, renamed);
  const invalidFile = join(cache, "fa", output);
  for (const [file, create] of [
    [invalidFile, (path: string) => symlink(renamed, path, "dir")],
    [invalidFile, (path: string) => link(join(cache, "00", action), path)],
    [join(cache, "fa", action), (path: string) => cacheFile(path, "wrong shard")],
  ] as const) {
    await create(file);
    expect((await inventoryStorage(options, deps)).data.areas[0]?.measurement).toEqual({
      extent: "unknown",
      reason: "unexpected-kind",
    });
    await unlink(file);
  }
});

it("checks protected paths before probing and withholds observations on mount or identity drift", async () => {
  const { cache, home, options } = await fixture();
  const readMounts = async () => {
    throw new Error("unexpected mount probe");
  };
  for (const bad of [home, join(home, "go/pkg/mod"), join(home, ".codex"), "/private/tmp"]) {
    await expect(
      inventoryStorage({ ...options, goBuildCache: bad }, { ...deps, readMounts }),
    ).rejects.toThrow(/protected|specific|retained/iu);
  }
  await expect(
    inventoryStorage({ ...options, retainedRoot: [cache] }, { ...deps, readMounts }),
  ).rejects.toThrow("outside retained storage");

  const aliased = parseStorageMounts(
    "darwin",
    mountText + "\nscope on /System/Volumes/Data" + join(cache, "fa") + " (apfs, local)",
  );
  const blocked = await inventoryStorage(options, { ...deps, readMounts: async () => aliased });
  expect(blocked.data.entriesInspected).toBe(0);
  expect(blocked.data.areas[0]?.coverage).toBe("mount-boundary");
  let reads = 0;
  const changed = await inventoryStorage(options, {
    ...deps,
    readMounts: async () => {
      if (++reads === 2) {
        await rename(join(cache, "00"), cache + " old shard");
        await cacheDirectory(join(cache, "00"));
      }
      return mounts;
    },
  });
  expect(changed.data.areas[0]?.measurement).toEqual({ extent: "unknown", reason: "changed" });
});
