import { link, mkdir, realpath, rename, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { executeStorageCommand, inventoryStorage } from "../../src/commands/storage.js";
import {
  executeStorageRulesCommand,
  type storageRuleCatalog,
} from "../../src/commands/storage-rules.js";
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

it("lists macOS Content Caching as owner guidance and rejects scans before discovery", async () => {
  const id = "apple.content-cache";
  const { data } = JSON.parse(executeStorageRulesCommand(true)) as {
    data: ReturnType<typeof storageRuleCatalog>;
  };
  const entry = data.ownerEvidence.find((rule) => rule.id === id)!;
  expect(entry).toStrictEqual({
    id,
    owner: "macOS Content Caching",
    requires: expect.stringContaining("Active and CacheLimit with AssetCacheManagerUtil -j status"),
  });
  expect(entry.requires).toContain(
    "Only if active, check DataPath with AssetCacheManagerUtil -j settings",
  );
  expect(entry.requires).toContain("CacheUsed, ActualCacheUsed and transfer totals");
  expect(executeStorageRulesCommand(false)).toContain(`${id}  ${entry.owner}  ${entry.requires}`);

  const { home, deps } = await fixture();
  const readMounts = vi.fn(deps.readMounts);
  const inspect = { ...deps, readMounts };
  await expect(inventoryStorage({ home, rule: [id], measure: true }, inspect)).rejects.toThrow(
    "Unknown storage rule",
  );
  await expect(inventoryStorage({ home, at: [`${id}=${home}/cache`] }, inspect)).rejects.toThrow(
    "known supplied rule",
  );
  expect(readMounts).not.toHaveBeenCalled();
});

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

async function transformFixture() {
  const { home, deps } = await fixture();
  const project = join(home, "project");
  const cache = join(project, "node_modules/.experimental-vitest-cache");
  const lane = join(cache, "0-vitest.config.ts");
  const rule = "project.unverified-transform";
  const options = { home, project: [project], rule: [rule], measure: true };
  const area = (result: Awaited<ReturnType<typeof inventoryStorage>>) =>
    result.data.areas.find((entry) => entry.rule === rule)!;
  await mkdir(lane, { recursive: true });
  await writeFile(join(cache, "a".repeat(40)), "abc");
  await writeFile(join(lane, "b".repeat(40)), "xy");
  return { cache, lane, rule, options, deps, area };
}

it("counts indexed Vitest lanes once per inode without exposing names or visiting unrelated directories", async () => {
  const { cache, lane, rule, options, deps, area } = await transformFixture();
  const other = join(cache, "13-test-vitest-vitest.auto-reply.config.ts");
  await mkdir(other);
  await link(join(cache, "a".repeat(40)), join(lane, "c".repeat(40)));
  await link(join(lane, "b".repeat(40)), join(other, "d".repeat(40)));
  await writeFile(join(other, "e".repeat(40)), "x");
  await writeFile(join(other, "A".repeat(40)), "uppercase");
  await writeFile(join(lane, "_metadata.json"), "opaque");
  for (const dir of [
    join(lane, "3-vitest.config.ts"),
    join(cache, "1-archive"),
    join(cache, "02-vitest.config.ts"),
    join(cache, "2-vitest.config.ts.bak"),
    join(cache, "4-vitest." + "x".repeat(162) + ".config.ts"),
  ]) {
    await mkdir(dir);
    await writeFile(join(dir, "f".repeat(40)), "unmeasured");
  }
  const result = await inventoryStorage(options, deps);
  expect(result.status).toBe("ok");
  expect(area(result)).toMatchObject({
    coverage: "direct-complete",
    directExtent: "complete",
    fileBytes: { files: 1, logicalBytes: "3" },
    measurement: {
      extent: "complete",
      excluded: 0,
      lanes: { matched: 2, complete: 2 },
      fileBytes: { files: 3, logicalBytes: "6" },
    },
  });
  expect(result.data.entriesInspected).toBe(14);
  expect(result.data.reclaimableBytes).toBeNull();
  expect(JSON.stringify(result)).not.toMatch(/auto-reply|[a-f]{40}|_metadata/u);
  const json = await executeStorageCommand({ ...options, redact: true, json: true }, deps);
  expect(json).not.toContain(options.home);
  expect(area(JSON.parse(json)).measurement).toEqual(area(result).measurement);
  const human = await executeStorageCommand({ ...options, redact: true }, deps);
  expect(human).toContain("flat files only");
  expect(human).toContain("2/2 lanes complete");
  expect(human).not.toContain(options.home);
  const supplied = await inventoryStorage(
    { ...options, project: [], at: [rule + "=" + cache] },
    deps,
  );
  expect(area(supplied).coverage).toBe("stat-only");
  expect(supplied.data.entriesInspected).toBe(0);
});

it("reports transforms when the cache root contains only metadata and indexed directories", async () => {
  const { cache, lane, options, deps, area } = await transformFixture();
  await rename(join(cache, "a".repeat(40)), join(cache, "_metadata.json"));
  await writeFile(join(lane, "_metadata.json"), "metadata");
  const result = await inventoryStorage(options, deps);
  expect(area(result)).toMatchObject({
    directExtent: "complete",
    fileBytes: { files: 0, logicalBytes: "0" },
    measurement: {
      extent: "complete",
      lanes: { matched: 1, complete: 1 },
      fileBytes: { files: 1, logicalBytes: "2" },
    },
  });
  expect(result.data.reclaimableBytes).toBeNull();
});

it("shares the root budget with lane files and keeps direct totals separate on exhaustion", async () => {
  const { lane, options, deps, area } = await transformFixture();
  await writeFile(join(lane, "c".repeat(40)), "xy");
  for (const limit of [2, 3, 4]) {
    const result = await inventoryStorage({ ...options, maxEntries: String(limit) }, deps);
    expect(result.data.entriesInspected).toBe(limit);
    expect(result.status).toBe(limit === 4 ? "ok" : "degraded");
    expect(area(result)).toMatchObject({
      directExtent: "complete",
      fileBytes: { files: 1, logicalBytes: "3" },
      measurement: {
        extent: limit === 4 ? "complete" : "lower-bound",
        ...(limit === 4 ? {} : { reason: "entry-limit" }),
        lanes: { matched: 1, complete: limit === 4 ? 1 : 0 },
        fileBytes: { files: limit - 1, logicalBytes: String(3 + 2 * (limit - 2)) },
      },
    });
  }
  await expect(inventoryStorage({ ...options, maxEntries: "1000001" }, deps)).rejects.toThrow(
    "1000000",
  );
});

it("withholds linked and mounted lanes and hash aliases without degrading flat coverage", async () => {
  const { cache, lane, options, deps, area } = await transformFixture();
  const mount = join(cache, "1-vitest.config.ts");
  await mkdir(mount);
  await writeFile(join(mount, "a".repeat(40)), "withheld");
  await symlink(mount, join(cache, "2-vitest.config.ts"), "dir");
  await symlink(join(mount, "a".repeat(40)), join(lane, "c".repeat(40)));
  const mounts = await deps.readMounts();
  mounts.push({ ...mounts[0]!, path: mount });
  const result = await inventoryStorage(options, { ...deps, readMounts: async () => mounts });
  expect(result.status).toBe("degraded");
  expect(result.data.entriesInspected).toBe(6);
  expect(area(result)).toMatchObject({
    directExtent: "complete",
    excluded: 0,
    measurement: {
      extent: "lower-bound",
      excluded: 3,
      lanes: { matched: 3, complete: 0 },
      fileBytes: { files: 2, logicalBytes: "5" },
    },
  });
});

it("discards observations obscured by new lane or file mounts", async () => {
  const { cache, lane, options, deps, area } = await transformFixture();
  for (const path of [lane, join(lane, "b".repeat(40)), join(cache, "a".repeat(40))]) {
    let reads = 0;
    const result = await inventoryStorage(options, {
      ...deps,
      readMounts: async () => {
        const mounts = await deps.readMounts();
        if (++reads === 2) mounts.push({ ...mounts[0]!, path });
        return mounts;
      },
    });
    expect(result.status).toBe("degraded");
    expect(area(result).measurement).toMatchObject({ reason: "changed" });
    if (path === join(cache, "a".repeat(40))) expect(area(result).fileBytes).toBeUndefined();
    else expect(area(result).measurement?.fileBytes?.files).toBe(1);
  }
});

it("withholds changed lanes and invalidates all totals on cache replacement", async () => {
  const { cache, lane, options, deps, area } = await transformFixture();
  for (const replace of [false, true]) {
    let reads = 0;
    const result = await inventoryStorage(options, {
      ...deps,
      readMounts: async () => {
        if (++reads === 2) {
          if (replace) {
            await rename(cache, cache + "-moved");
            await mkdir(cache);
          } else await writeFile(join(lane, "c".repeat(40)), "new");
        }
        return deps.readMounts();
      },
    });
    expect(result.status).toBe("degraded");
    expect(area(result).measurement).toMatchObject({
      extent: replace ? "unknown" : "lower-bound",
      reason: "changed",
    });
    if (replace) {
      expect(area(result).fileBytes).toBeUndefined();
      expect(area(result).measurement?.fileBytes).toBeUndefined();
    } else {
      expect(area(result).measurement?.fileBytes).toMatchObject({ files: 1, logicalBytes: "3" });
    }
  }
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

it("measures explicitly selected REA build output within the project and entry budget", async () => {
  const { home, deps } = await fixture();
  const project = join(home, "project");
  const dist = join(project, "dist");
  const other = join(home, "outside");
  await mkdir(join(dist, "nested"), { recursive: true });
  await mkdir(other);
  await writeFile(join(dist, "nested", "generated.js"), "build");
  await link(join(dist, "nested", "generated.js"), join(dist, "hardlink"));
  await writeFile(join(other, "unmeasured"), "outside");
  await symlink(other, join(dist, "linked"), "dir");
  const rule = "rea.project-dist";
  const projectOptions = { home, project: [project], measure: true };
  const options = { ...projectOptions, rule: [rule] };
  expect(
    (await inventoryStorage(projectOptions, deps)).data.areas.some((area) => area.rule === rule),
  ).toBe(false);
  const result = await inventoryStorage(options, deps);
  const output = result.data.areas.find((area) => area.rule === rule);
  expect(output).toMatchObject({
    rule,
    path: dist,
    scope: "retained",
    coverage: "tree-partial",
    measurement: {
      extent: "lower-bound",
      excluded: 1,
      fileBytes: { files: 1, logicalBytes: "5" },
    },
  });
  expect(result.data.reclaimableBytes).toBeNull();
  const mixed = await inventoryStorage({ ...projectOptions, rule: ["npm.content"] }, deps);
  expect(mixed.data.areas.map((area) => area.rule)).toEqual([
    "npm.content",
    "project.vendor",
    "project.unverified-transform",
  ]);
  const limited = await inventoryStorage({ ...options, maxEntries: "1" }, deps);
  expect(limited.data.areas[0]?.measurement).toMatchObject({ reason: "entry-limit" });
  const supplied = await inventoryStorage({ home, at: [rule + "=" + dist], measure: true }, deps);
  expect(supplied.data.areas[0]).toMatchObject({ coverage: "stat-only", scope: "retained" });
  expect(supplied.data.areas[0]).not.toHaveProperty("measurement");
});

it("does not measure REA output when the selected tree moved to a different mount or a symlink", async () => {
  const { home, deps } = await fixture();
  const project = join(home, "project");
  const dist = join(project, "dist");
  const options = { home, project: [project], rule: ["rea.project-dist"], measure: true };
  await mkdir(dist, { recursive: true });
  const mounted = {
    ...deps,
    readMounts: async () => {
      const mounts = await deps.readMounts();
      return [...mounts, { ...mounts[0]!, path: dist }];
    },
  };
  expect((await inventoryStorage(options, mounted)).data.areas[0]?.coverage).toBe("mount-boundary");
  await rename(dist, join(project, "dist-old"));
  await symlink(join(project, "dist-old"), dist, "dir");
  expect((await inventoryStorage(options, deps)).data.areas[0]?.coverage).toBe("linked");
});
