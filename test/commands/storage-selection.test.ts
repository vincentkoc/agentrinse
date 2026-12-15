import { link, mkdir, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { executeStorageCommand, inventoryStorage } from "../../src/commands/storage.js";
import { parseStorageMounts } from "../../src/core/storage-mounts.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";

async function fixture() {
  const root = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-catalog-")));
  const home = join(root, "home"),
    systemRoot = join(root, "system");
  await mkdir(home);
  await mkdir(systemRoot);
  const deps = {
    platform: "darwin" as const,
    systemRoot,
    readMounts: async () => parseStorageMounts("linux", "1 0 8:1 / / rw - ext4 /dev/example rw"),
  };
  return { home, systemRoot, deps };
}

it("requires selection for credential caches and global system locations and keeps them opaque", async () => {
  const { home, systemRoot, deps } = await fixture();
  const credential = join(home, ".aws/cli/cache"),
    updates = join(systemRoot, "Library/Updates");
  for (const path of [credential, updates]) {
    await mkdir(path, { recursive: true });
    await writeFile(join(path, "private-material"), "ignored");
  }
  const normal = await inventoryStorage({ home }, deps);
  expect(normal.data.areas.some((area) => area.path === credential || area.path === updates)).toBe(
    false,
  );
  const explicit = await inventoryStorage(
    { home, rule: ["aws.cli-cache", "apple.system-updates"], measure: true },
    deps,
  );
  expect(explicit.data.areas).toHaveLength(2);
  for (const area of explicit.data.areas) {
    expect(area.coverage).toBe("stat-only");
    expect(area).not.toHaveProperty("fileBytes");
    expect(area).not.toHaveProperty("measurement");
  }
  expect(explicit.data.entriesInspected).toBe(0);
  expect(JSON.stringify(explicit)).not.toContain("private-material");
});

it.each([
  ["homebrew.caskroom-arm64", "opt/homebrew/Caskroom"],
  ["homebrew.caskroom-intel", "usr/local/Caskroom"],
])("measures retained cask staging only when %s is named", async (rule, relative) => {
  const { home, systemRoot, deps } = await fixture();
  const path = join(systemRoot, relative);
  const options = { home, rule: [rule], measure: true };
  const lookup = (result: Awaited<ReturnType<typeof inventoryStorage>>) =>
    result.data.areas.find((area) => area.rule === rule);
  expect(lookup(await inventoryStorage(options, deps))).toMatchObject({ coverage: "missing" });

  const stage = join(path, "sample-cask", "1.2.3");
  const payload = join(stage, "installer.pkg");
  await mkdir(stage, { recursive: true });
  await writeFile(payload, "example");
  const alternate = join(home, relative);
  await mkdir(alternate, { recursive: true });
  await writeFile(join(alternate, "unrelated.pkg"), "home-relative file");

  expect(lookup(await inventoryStorage({ home }, deps))).toBeUndefined();
  const systemWide = lookup(await inventoryStorage({ home, system: true, measure: true }, deps));
  expect(systemWide).toMatchObject({ path, scope: "retained", coverage: "stat-only" });
  expect(systemWide).not.toHaveProperty("measurement");
  const statOnly = lookup(await inventoryStorage({ home, rule: [rule] }, deps));
  expect(statOnly).toMatchObject({ path, scope: "retained", coverage: "stat-only" });
  expect(statOnly).not.toHaveProperty("measurement");

  const measured = await inventoryStorage(options, deps);
  expect(lookup(measured)).toMatchObject({
    path,
    scope: "retained",
    coverage: "tree-complete",
    measurement: { extent: "complete", fileBytes: { files: 1, logicalBytes: "7" } },
  });
  expect(measured.data.reclaimableBytes).toBeNull();

  await link(payload, join(stage, "hardlink.pkg"));
  await symlink(alternate, join(stage, "linked"), "dir");
  const protectedDir = join(stage, "sessions");
  const mountedDir = join(stage, "mounted");
  await mkdir(protectedDir);
  await mkdir(mountedDir);
  await writeFile(join(protectedDir, "history.jsonl"), "protected");
  await writeFile(join(mountedDir, "mounted.pkg"), "withheld");
  const mounted = {
    ...deps,
    readMounts: async () => {
      const mounts = await deps.readMounts();
      return [...mounts, { ...mounts[0]!, path: mountedDir, access: "network" as const }];
    },
  };
  const partial = await inventoryStorage(options, mounted);
  expect(lookup(partial)).toMatchObject({
    scope: "retained",
    coverage: "tree-partial",
    measurement: {
      extent: "lower-bound",
      excluded: 3,
      fileBytes: { files: 1, logicalBytes: "7" },
    },
  });
  expect(JSON.stringify(partial)).not.toContain("history.jsonl");
  expect(lookup(await inventoryStorage({ ...options, maxEntries: "1" }, deps))).toMatchObject({
    coverage: "tree-partial",
    measurement: { extent: "lower-bound", reason: "entry-limit" },
  });
  await expect(inventoryStorage(options, { ...deps, platform: "linux" })).rejects.toThrow(
    "Unknown storage rule on this platform",
  );
});

it("binds protected roots by rule and keeps project directories opaque across a symlink", async () => {
  const { home, deps } = await fixture();
  const project = join(home, "project"),
    saved = join(home, "saved=archive");
  await mkdir(join(project, "vendor"), { recursive: true });
  await mkdir(join(saved, ".experimental-vitest-cache"), { recursive: true });
  await symlink(saved, join(project, "node_modules"), "dir");
  const result = await inventoryStorage(
    { home, at: ["npm.rescue=" + saved], project: [project], measure: true },
    deps,
  );
  expect(result.data.areas.map((a) => [a.rule, a.coverage]).sort()).toEqual([
    ["npm.rescue", "stat-only"],
    ["project.unverified-transform", "linked"],
    ["project.vendor", "stat-only"],
  ]);
  expect(result.data.entriesInspected).toBe(0);
  const selected = await inventoryStorage(
    { home, project: [project], rule: ["project.unverified-transform"], measure: true },
    deps,
  );
  expect(
    selected.data.areas.find((area) => area.rule === "project.unverified-transform"),
  ).toMatchObject({ coverage: "linked" });
  expect(selected.data.entriesInspected).toBe(0);
  const combined = await inventoryStorage(
    { home, at: ["npm.rescue=" + saved], system: true },
    deps,
  );
  expect(combined.data.areas.map((a) => a.rule)).toContain("apple.system-updates");
  expect(combined.data.areas.map((a) => a.rule)).toContain("npm.rescue");
  expect(combined.data.areas.map((a) => a.rule)).not.toContain("npm.content");
  await expect(inventoryStorage({ home, at: ["unknown=" + saved] }, deps)).rejects.toThrow("--at");
  await expect(inventoryStorage({ home, at: ["npm.rescue=" + home] }, deps)).rejects.toThrow(
    "specific",
  );
});

it("measures flat transform-shaped files only with explicit project, rule and measurement", async () => {
  const { home, deps } = await fixture();
  const project = join(home, "project");
  const cache = join(project, "node_modules/.experimental-vitest-cache");
  const options = {
    home,
    project: [project],
    rule: ["project.unverified-transform"],
    measure: true,
  };
  const transform = (result: Awaited<ReturnType<typeof inventoryStorage>>) =>
    result.data.areas.find((area) => area.rule === "project.unverified-transform");
  expect(transform(await inventoryStorage(options, deps))).toMatchObject({ coverage: "missing" });

  const nested = join(cache, "nested");
  const file = join(cache, "a".repeat(40));
  await mkdir(nested, { recursive: true });
  await writeFile(file, "abc");
  await link(file, join(cache, "b".repeat(40)));
  await writeFile(join(cache, "_metadata.json"), "opaque");
  await writeFile(join(nested, "c".repeat(40)), "unmeasured");
  const result = await inventoryStorage(options, deps);
  expect(transform(result)).toMatchObject({
    scope: "file-group",
    coverage: "direct-complete",
    directExtent: "complete",
    fileBytes: { files: 1, logicalBytes: "3" },
  });
  expect(result.data.entriesInspected).toBe(4);
  expect(result.data.reclaimableBytes).toBeNull();
  for (const selectors of [{ rule: [] }, { measure: false }]) {
    const metadata = await inventoryStorage({ ...options, ...selectors }, deps);
    expect(transform(metadata)).toMatchObject({ scope: "retained", coverage: "stat-only" });
    expect(metadata.data.entriesInspected).toBe(0);
  }
  const bounded = await inventoryStorage({ ...options, maxEntries: "1" }, deps);
  expect(transform(bounded)).toMatchObject({
    coverage: "entry-limit",
    directExtent: "lower-bound",
  });
  expect(bounded.status).toBe("degraded");
});

it("counts immediate Codex database metadata once per inode and leaves sessions and unrelated entries opaque", async () => {
  const { home, deps } = await fixture();
  const root = join(home, ".codex");
  await mkdir(join(root, "sessions"), { recursive: true });
  await writeFile(join(root, "state_99.sqlite"), "abcd");
  await link(join(root, "state_99.sqlite"), join(root, "alias.db"));
  await writeFile(join(root, "state_99.sqlite-wal"), "xy");
  await writeFile(join(root, "sessions", "private.sqlite"), "private");
  await writeFile(join(root, "unrelated.log"), "private");
  const result = await inventoryStorage(
    { home, rule: ["codex.database-files"], measure: true },
    deps,
  );
  expect(result.data.areas[0]).toMatchObject({
    directExtent: "complete",
    fileBytes: { files: 2, logicalBytes: "6" },
  });
  expect(JSON.stringify(result)).not.toMatch(/state_99|private\.sqlite|unrelated\.log/);
  const limited = await inventoryStorage(
    { home, rule: ["codex.database-files"], maxEntries: "1" },
    deps,
  );
  expect(limited.data.areas[0]?.coverage).toBe("entry-limit");
});

it("inventories only immediate hash-named regular Rustup downloads", async () => {
  const { home, deps } = await fixture();
  const downloads = join(home, ".rustup/downloads");
  const toolchains = join(home, ".rustup/toolchains");
  const archive = "a".repeat(64);
  const nested = join(downloads, "b".repeat(64));
  await mkdir(nested, { recursive: true });
  await mkdir(toolchains);
  await writeFile(join(downloads, archive), "abc");
  await link(join(downloads, archive), join(downloads, "1".repeat(64)));
  await symlink(join(downloads, archive), join(downloads, "c".repeat(64)));
  for (const name of [
    archive + ".partial",
    archive + ".lock",
    "D".repeat(64),
    "e".repeat(63),
    "f".repeat(63) + "\n",
  ]) {
    await writeFile(join(downloads, name), "unmeasured");
  }
  await writeFile(join(nested, archive), "unmeasured");
  await writeFile(join(toolchains, archive), "unmeasured");

  const result = await inventoryStorage({ home, rule: ["rustup.downloads"], measure: true }, deps);
  expect(result.data.areas).toHaveLength(1);
  expect(result.data.areas[0]).toMatchObject({
    rule: "rustup.downloads",
    scope: "file-group",
    path: downloads,
    coverage: "direct-complete",
    directExtent: "lower-bound",
    excluded: 1,
    fileBytes: { files: 1, logicalBytes: "3" },
  });
  expect(result.data.areas[0]).not.toHaveProperty("measurement");
  expect(result.data.reclaimableBytes).toBeNull();
  expect(JSON.stringify(result)).not.toContain(archive);
});

it("applies profile rules, skips off-platform locations without broadening, and honors explicit selection", async () => {
  const { home, deps } = await fixture();
  const config = join(home, "profile.json");
  await writeFile(
    config,
    JSON.stringify({
      schemaVersion: 1,
      storage: {
        rules: ["apple.system-updates"],
        reviewAgeMinutes: { "openclaw.pr-dependencies": 4320 },
      },
    }),
  );
  const options = { home, config, json: true };
  const native = JSON.parse(await executeStorageCommand(options, deps)).data;
  expect(native.areas.map((area: { rule: string }) => area.rule)).toEqual(["apple.system-updates"]);
  const other = JSON.parse(
    await executeStorageCommand(options, { ...deps, platform: "linux" }),
  ).data;
  expect(other.skippedPlatformRules).toEqual(["apple.system-updates"]);
  expect(other.areas).toEqual([]);
  expect(other.crabbox).toEqual([]);
  expect(other.prDependencies).toBeUndefined();
  const explicit = JSON.parse(
    await executeStorageCommand({ ...options, rule: ["openclaw.pr-dependencies"] }, deps),
  ).data;
  expect(explicit.areas).toEqual([]);
  expect(explicit.prDependencies.reviewAgeMinutes).toBe(4320);
});
