import {
  appendFile,
  chmod,
  link,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  stat,
  symlink,
  truncate,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  executeGitInventory,
  inventoryGitOwners,
  type GitInventoryOptions,
} from "../../src/commands/git-inventory.js";
import { parseStorageMounts } from "../../src/core/storage-mounts.js";
import * as pinned from "../../src/core/pinned-file.js";
import * as owner from "../../src/rules/git/inventory-owner.js";
import * as observation from "../../src/rules/git/pack-observation.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";
import { runFixtureGit } from "../helpers/git.js";

const mounts = async () => parseStorageMounts("linux", "1 0 1:0 / / rw - ext4 /dev/fixture rw");
async function fixture(format = "sha1", version = 1) {
  const home = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-promisor-")));
  const repo = join(home, "project"),
    dir = join(repo, ".git", "objects", "pack");
  await mkdir(repo);
  const git = async (...args: string[]) =>
    (
      await runFixtureGit(
        ["-C", repo, "-c", "maintenance.auto=false", "-c", "midx.version=" + version, ...args],
        { home },
      )
    ).stdout.trim();
  await git("init", "-b", "main", "--object-format=" + format);
  const pack = async (message: string) => {
    await git("commit", "--allow-empty", "-m", message);
    const before = new Set(await readdir(dir));
    // Without -d, a full repack retains the earlier pack for the overlap.
    await git("repack", "-a", "--no-write-bitmap-index", "--no-write-midx");
    const created = (await readdir(dir)).filter(
      (name) => name.endsWith(".pack") && !before.has(name),
    );
    expect(created).toHaveLength(1);
    return created[0]!.slice(0, -5);
  };
  const write = async (name: string) => {
    await git("multi-pack-index", "write", "--preferred-pack=" + name + ".pack");
    // Older Git ignores midx.version, which would silently leave v2 untested.
    expect((await readFile(join(dir, "multi-pack-index")))[4]).toBe(version);
  };
  const ordinary = await pack("ordinary");
  await write(ordinary);
  const marked = await pack("overlapping");
  await writeFile(join(dir, marked + ".promisor"), "");
  const midx = join(dir, "multi-pack-index");
  const index = join(dir, marked + ".idx");
  // A newer timestamp cannot prove this new pack is listed.
  await utimes(midx, 2_000_000_000, 2_000_000_000);
  const options: GitInventoryOptions = {
    home,
    repo: [repo],
    repoRoot: [],
    worktreeRoot: [],
    promisorIndex: "auto",
  };
  return { home, repo, dir, ordinary, marked, midx, index, options, write };
}

describe("git-inventory --promisor-index", () => {
  afterEach(() => vi.restoreAllMocks());
  it.each([
    ["sha1", 1],
    ["sha256", 2],
  ] as const)("checks actual Git selection for %s and midx.version=%d", async (format, version) => {
    const { repo, dir, ordinary, marked, midx, index, options, write } = await fixture(
      format,
      version,
    );
    const snapshot = async () =>
      Promise.all(
        (await readdir(dir)).sort().map(async (name) => {
          const path = join(dir, name),
            s = await stat(path, { bigint: true });
          return [name, s.ino, s.mtimeNs, s.ctimeNs, await readFile(path)];
        }),
      );
    const before = await snapshot();
    const opened = vi.spyOn(pinned, "openPinnedProviderFile");
    const defaults = { ...options };
    delete defaults.promisorIndex;
    const baseline = await inventoryGitOwners(defaults, { mounts });
    expect(baseline.data.repositories[0]?.packs?.promisorIndex).toBeUndefined();
    expect(opened.mock.calls.filter(([p]) => p.startsWith(dir))).toEqual([]);
    const audit = await inventoryGitOwners(options, { mounts });
    expect(audit.status).toBe("ok");
    expect(audit.data.holderStatus).toBe("not-inspected");
    expect(audit.data.reclaimableBytes).toBeNull();
    expect(audit.data.repositories[0]?.packs).toMatchObject({
      promisorPairs: { marked: 1, unmarked: 1, markedPacksNewerThanMidx: { files: 0 } },
      promisorIndex: {
        coverage: "sampled",
        indexedPacks: 1,
        indexedObjects: 2,
        unindexedMarkedPacks: 1,
        sample: { id: marked + ".pack", indexed: false, objects: 3 },
        selectedMarked: 0,
        selectedUnmarked: 2,
        unmapped: 1,
      },
    });
    expect(opened.mock.calls.map(([p]) => p).filter((p) => p.startsWith(dir))).toEqual([
      midx,
      index,
    ]);
    const text = await executeGitInventory({ ...options, redact: true }, { mounts });
    expect(text).toContain("2 unmarked");
    expect(text).toContain("Review fetch-time repacking");
    const json = await executeGitInventory({ ...options, redact: true, json: true }, { mounts });
    for (const value of [json, text]) {
      expect(value).not.toContain(repo);
      expect(value).not.toContain(marked);
      expect(value).not.toContain(ordinary);
    }
    expect(await snapshot()).toEqual(before);
    await write(ordinary);
    const named = { ...options, promisorIndex: marked + ".pack" };
    const read = async () =>
      (await inventoryGitOwners(named, { mounts })).data.repositories[0]?.packs?.promisorIndex;
    expect(await read()).toMatchObject({
      coverage: "sampled",
      indexedPacks: 2,
      unindexedMarkedPacks: 0,
      sample: { indexed: true },
      selectedMarked: 1,
      selectedUnmarked: 2,
      unmapped: 0,
    });
    // Build the fixture from scratch. Git can reuse a previous selection
    // when a preferred-pack write has the same input list.
    await rename(midx, join(options.home, "original-index"));
    await write(marked);
    expect(await read()).toMatchObject({
      coverage: "sampled",
      selectedMarked: 3,
      selectedUnmarked: 0,
      unmapped: 0,
    });
    expect(await executeGitInventory(named, { mounts })).not.toContain(
      "Review fetch-time repacking",
    );
  });
  it.each([
    ["sha1", 1, true],
    ["sha256", 2, false],
  ] as const)("rechecks packs outside the %s selection", async (format, version, preferred) => {
    const { repo, dir, ordinary, marked, midx, options, write } = await fixture(format, version);
    // Sample the smaller pack. The newer commit exists only in the other pack.
    await rename(join(dir, marked + ".promisor"), join(dir, ordinary + ".promisor"));
    await rename(midx, join(options.home, "original-index"));
    await write(preferred ? ordinary : marked);
    const path = join(dir, (preferred ? marked : ordinary) + ".pack");
    await chmod(path, 0o600);
    const opened = vi.spyOn(pinned, "openPinnedProviderFile");
    const baseline = await inventoryGitOwners(options, { mounts });
    expect(baseline.data.repositories[0]?.packs?.promisorIndex).toMatchObject({
      coverage: "sampled",
      indexedObjects: 3,
      sample: { id: ordinary + ".pack", objects: 2, indexed: true },
      selectedMarked: preferred ? 2 : 0,
      selectedUnmarked: preferred ? 0 : 2,
    });
    expect(opened.mock.calls.map(([p]) => p).filter((p) => p.startsWith(dir))).toEqual([
      midx,
      join(dir, ordinary + ".idx"),
    ]);
    const original = owner.recheckOwner;
    vi.spyOn(owner, "recheckOwner").mockImplementationOnce(async (...args) => {
      await truncate(path, 12);
      return original(...args);
    });
    const changed = await inventoryGitOwners(options, { mounts });
    expect(changed.status).toBe("degraded");
    expect(changed.data.repositories[0]?.packs?.promisorIndex).toEqual({
      coverage: "unavailable",
      reason: "changed-index-sample",
    });
    const invalid = await executeGitInventory({ ...options, redact: true, json: true }, { mounts });
    expect(JSON.parse(invalid).data.repositories[0].packs.promisorIndex).toEqual({
      coverage: "unavailable",
      reason: "invalid-or-unsupported-index",
    });
    for (const value of [repo, marked, ordinary]) expect(invalid).not.toContain(value);
  });
  it("requires a single explicit owner and a marked basename", async () => {
    const { repo, home, ordinary, options } = await fixture();
    for (const bad of ["", "../" + ordinary + ".pack", ordinary + ".idx", "auto\n"])
      await expect(
        inventoryGitOwners({ ...options, promisorIndex: bad }, { mounts }),
      ).rejects.toThrow("basename");
    for (const scope of [{ repo: [repo, repo] }, { repoRoot: [home] }])
      await expect(inventoryGitOwners({ ...options, ...scope }, { mounts })).rejects.toThrow(
        "one --repo",
      );
    const audit = await inventoryGitOwners(
      { ...options, promisorIndex: ordinary + ".pack" },
      { mounts },
    );
    expect(audit.status).toBe("degraded");
    expect(audit.data.repositories[0]?.packs?.promisorIndex).toEqual({
      coverage: "unavailable",
      reason: "not-a-marked-pair",
    });
  });
  it("skips unmixed stores and withholds missing, partial or invalid evidence", async () => {
    const { home, dir, midx, index, marked, options } = await fixture();
    const marker = join(dir, marked + ".promisor");
    await rename(marker, join(home, "marker"));
    const opened = vi.spyOn(pinned, "openPinnedProviderFile");
    const read = async (extra: Partial<GitInventoryOptions> = {}) =>
      (await inventoryGitOwners({ ...options, ...extra }, { mounts })).data.repositories[0]?.packs
        ?.promisorIndex;
    expect(await read()).toEqual({ coverage: "not-mixed" });
    expect(opened.mock.calls.map(([p]) => p).filter((p) => p.startsWith(dir))).toEqual([]);
    await rename(join(home, "marker"), marker);
    expect(await read({ maxEntries: "1" })).toMatchObject({ coverage: "unavailable" });
    const saved = join(home, "saved");
    await rename(midx, saved);
    expect(await read()).toEqual({ coverage: "unavailable", reason: "missing-multi-pack-index" });
    await link(saved, midx);
    expect(await read()).toMatchObject({ coverage: "unavailable" });
    await rename(midx, join(home, "other-name"));
    await writeFile(midx, await readFile(saved));
    await chmod(index, 0o600);
    await appendFile(index, "broken");
    expect(await read()).toEqual({
      coverage: "unavailable",
      reason: "invalid-or-unsupported-index",
    });
    await truncate(index, 128 * 1024 * 1024 + 1);
    opened.mockClear();
    expect(await read()).toEqual({ coverage: "unavailable", reason: "unreadable-pack-index" });
    expect(opened.mock.calls.some(([p]) => p === index)).toBe(false);
    await rename(index, join(home, "huge"));
    await symlink(saved, index);
    expect(await read()).toMatchObject({ coverage: "unavailable" });
  });
  it("withholds the pack section if a marker disappears during the last file checks", async () => {
    const { home, dir, marked, options } = await fixture();
    const original = observation.recheckPackFiles;
    vi.spyOn(observation, "recheckPackFiles").mockImplementation(async (samples, mounts, read) => {
      const result = await original(samples, mounts, read);
      if (samples.some((row) => row.file.kind === "multi-pack-index"))
        await rename(join(dir, marked + ".promisor"), join(home, "withdrawn"));
      return result;
    });
    const audit = await inventoryGitOwners(options, { mounts });
    expect(audit.status).toBe("degraded");
    expect(audit.data.repositories[0]?.changedSections).toContain("packs");
    expect(audit.data.repositories[0]?.packs).toBeUndefined();
  });
  it.each(["midx", "index", "pack", "other", "config"] as const)(
    "withholds a sample if %s changes during owner revalidation",
    async (key) => {
      const { repo, dir, midx, index, marked, ordinary, options } = await fixture();
      const files = {
        midx,
        index,
        pack: join(dir, marked + ".pack"),
        other: join(dir, ordinary + ".pack"),
        config: join(repo, ".git", "config"),
      };
      await chmod(files[key], 0o600);
      const original = owner.recheckOwner;
      vi.spyOn(owner, "recheckOwner").mockImplementationOnce(async (...args) => {
        if (key === "other") await truncate(files.other, 12);
        else await appendFile(files[key], "\n");
        return original(...args);
      });
      const result = await inventoryGitOwners(options, { mounts });
      expect(result.status).toBe("degraded");
      expect(result.data.repositories[0]?.packs?.promisorIndex).toEqual({
        coverage: "unavailable",
        reason: key === "config" ? "configuration-changed" : "changed-index-sample",
      });
    },
  );
});
