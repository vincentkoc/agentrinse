import { randomBytes } from "node:crypto";
import {
  appendFile,
  lstat,
  link,
  mkdir,
  readFile,
  readlink,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  executeGitInventory,
  inventoryGitOwners,
  type GitInventoryOptions,
} from "../../src/commands/git-inventory.js";
import * as pinned from "../../src/core/pinned-file.js";
import * as projectFile from "../../src/core/project-file.js";
import * as gitCommand from "../../src/adapters/git/inventory-command.js";
import { observePackHeader } from "../../src/rules/git/temporary-pack-header.js";
import * as apfsPacks from "../../src/rules/git/temporary-pack-apfs.js";
import * as loose from "../../src/rules/git/inventory-loose.js";
import * as registrations from "../../src/rules/git/inventory-registrations.js";
import * as owners from "../../src/rules/git/inventory-owner.js";
import { executeWorktreeGrades } from "../../src/commands/worktree-grades.js";
import {
  coveringMount,
  parseStorageMounts,
  readStorageMounts,
} from "../../src/core/storage-mounts.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";
import { runFixtureGit } from "../helpers/git.js";

const mounts = async () => parseStorageMounts("linux", "1 0 1:0 / / rw - ext4 /dev/fixture rw");
async function setup({ disableAutoMaintenance = false } = {}) {
  const home = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-git-inventory-")));
  const parent = join(home, "repos"),
    repo = join(parent, ".github");
  await mkdir(parent);
  await runFixtureGit(["init", "-b", "main", repo]);
  await runFixtureGit([
    "-C",
    repo,
    ...(disableAutoMaintenance ? ["-c", "maintenance.auto=false"] : []),
    "commit",
    "--allow-empty",
    "-m",
    "fixture",
  ]);
  const options: GitInventoryOptions = { home, repo: [], repoRoot: [parent], worktreeRoot: [] };
  return { home, parent, repo, options };
}
const input = (value: unknown) =>
  (async function* () {
    yield Buffer.from(JSON.stringify(value));
  })();
const lock = "gwt-finish.v2:11223344-1234-1234-1234-123456789abc";
async function snapshotTree(root: string) {
  const entries: string[] = [];
  async function visit(path: string) {
    const stats = await lstat(path, { bigint: true });
    const relative = path === root ? "." : path.slice(root.length + 1);
    entries.push(
      `${relative}\0${stats.dev}:${stats.ino}:${stats.mode}:${stats.size}:${stats.mtimeNs}:${stats.ctimeNs}`,
    );
    if (stats.isDirectory()) {
      for (const name of (await readdir(path)).sort()) await visit(join(path, name));
    } else if (stats.isFile())
      entries.push(`data\0${relative}\0${(await readFile(path)).toString("base64")}`);
    else if (stats.isSymbolicLink()) entries.push(`link\0${relative}\0${await readlink(path)}`);
  }
  await visit(root);
  return entries;
}
describe("git-inventory", () => {
  afterEach(() => vi.restoreAllMocks());

  it("compares verified checkout devices without GWT input and preserves redacted counts", async () => {
    const { repo, parent, home, options } = await setup();
    const checkout = join(home, "linked");
    const missing = join(home, "missing");
    const unverified = join(home, "unverified");
    for (const path of [checkout, missing, unverified])
      await runFixtureGit(["-C", repo, "worktree", "add", "--detach", path, "HEAD"]);
    await rm(missing, { recursive: true });
    await writeFile(join(unverified, ".git"), "gitdir: ../foreign\n");
    const alias = join(parent, "same-store");
    await mkdir(alias);
    const discover = owners.discoverOwner;
    // Exercise two qualified owner routes that identify the same shared directory.
    vi.spyOn(owners, "discoverOwner").mockImplementation((path, mounts) =>
      discover(path === alias ? repo : path, mounts),
    );
    const selected = { ...options, repo: [repo] };
    const before = await snapshotTree(home);
    const { data } = await inventoryGitOwners(selected, { mounts });
    expect(data.summary).toMatchObject({
      commonStores: 1,
      gwtEvidence: "not-supplied",
      checkoutDevices: { registrations: 3, sameAsCommon: 1, differentFromCommon: 0, unknown: 2 },
    });
    expect(data.repositories.some((r) => r.coverage === "duplicate-store")).toBe(true);
    const entries = data.repositories.flatMap((r) => r.worktrees?.entries ?? []);
    expect(entries.find((r) => r.path === checkout)?.checkoutDevice).toBe("same-as-common");
    for (const path of [missing, unverified])
      expect(entries.find((r) => r.path === path)).not.toHaveProperty("checkoutDevice");
    const redacted = await executeGitInventory(
      { ...selected, json: true, redact: true },
      { mounts },
    );
    expect(JSON.parse(redacted).data.summary.checkoutDevices).toEqual(data.summary.checkoutDevices);
    expect(redacted).toContain('"checkoutDevice": "same-as-common"');
    expect(redacted).not.toContain(home);
    expect(redacted).not.toMatch(/"(?:dev|ino)"\s*:/u);
    expect(await executeGitInventory({ ...selected, redact: true }, { mounts })).toContain(
      "Linked checkout directory devices (3 observed registrations): 1 same as the common Git directory, 0 different, 2 unknown.",
    );
    expect(data.reclaimableBytes).toBeNull();
    expect(data.holderStatus).toBe("not-inspected");
    expect(await snapshotTree(home)).toEqual(before);
  });

  it("compares a different trusted common device without consulting lifecycle evidence", async () => {
    const { repo, home, options } = await setup();
    await runFixtureGit(["-C", repo, "worktree", "add", "--detach", join(home, "linked"), "HEAD"]);
    const collect = registrations.inventoryRegistrations;
    vi.spyOn(registrations, "inventoryRegistrations").mockImplementation((owner, ...args) =>
      collect(
        {
          ...owner,
          commonStats: Object.assign(Object.create(owner.commonStats), {
            dev: owner.commonStats.dev + 1n,
          }),
        },
        ...args,
      ),
    );
    const { data } = await inventoryGitOwners(options, { mounts });
    expect(data.repositories[0]?.worktrees?.entries[0]?.checkoutDevice).toBe(
      "different-from-common",
    );
    expect(data.summary.checkoutDevices).toEqual({
      registrations: 1,
      sameAsCommon: 0,
      differentFromCommon: 1,
      unknown: 0,
    });
    expect(data.summary.nativeCloseoutReview).toBeNull();
    expect(data.reclaimableBytes).toBeNull();
  });

  it.each(["same owner", "other owner"])(
    "withholds checkout devices for duplicate paths in %s",
    async (duplicateOwner) => {
      const { repo, parent, home, options } = await setup();
      const checkout = join(home, "linked");
      await runFixtureGit(["-C", repo, "worktree", "add", "--detach", checkout, "HEAD"]);
      const other = duplicateOwner === "same owner" ? repo : join(parent, "other");
      if (other !== repo) await runFixtureGit(["init", "-b", "main", other]);
      const admin = join(other, ".git", "worktrees", "duplicate");
      await mkdir(admin, { recursive: true });
      await writeFile(join(admin, "gitdir"), join(checkout, ".git") + "\n");
      await writeFile(join(admin, "commondir"), "../..\n");
      await writeFile(join(admin, "HEAD"), "a".repeat(40) + "\n");
      const { data } = await inventoryGitOwners(options, { mounts });
      expect(data.summary.conflictingRegistrations).toBe(2);
      expect(data.summary.checkoutDevices).toEqual({
        registrations: 2,
        sameAsCommon: 0,
        differentFromCommon: 0,
        unknown: 2,
      });
      expect(
        data.repositories
          .flatMap((r) => r.worktrees?.entries ?? [])
          .every((r) => r.checkoutDevice === undefined),
      ).toBe(true);
    },
  );

  it("preserves Git observations when the requested GWT ledger is absent", async () => {
    const { options } = await setup();
    const report = (ledger: string, json = true) =>
      executeGitInventory(
        { ...options, json, redact: true, gwtStatusStdin: true },
        {
          mounts,
          input: input({
            schema: "gwt-finish-inventory.v1",
            source: "gwt finish-status --all --read-only --inventory-json",
            ledger,
            records: [],
          }),
        },
      );
    const present = JSON.parse(await report("present"));
    expect(present.status).toBe("ok");
    expect(present.data.summary.gwtLedger).toBe("present");
    const absent = JSON.parse(await report("absent"));
    expect(absent.status).toBe("degraded");
    expect(absent.data.summary).toMatchObject({
      commonStores: 1,
      gwtEvidence: "inventory-v1",
      gwtLedger: "absent",
    });
    expect(absent.data.reclaimableBytes).toBeNull();
    expect(await report("absent", false)).toContain("Ledger absent");
    await expect(report("invalid")).rejects.toThrow("gwt-finish-inventory.v1");
  });

  it("counts only stable empty and complete headers, without opening object bodies or aliases", async () => {
    const { repo, options } = await setup();
    const pack = join(repo, ".git", "objects", "pack");
    const v2 = Buffer.from("5041434b0000000200000008", "hex");
    const v3 = Buffer.from("5041434b0000000300000000", "hex");
    const invalid = Buffer.from("5041434b0000000400000000", "hex");
    for (const [name, content] of Object.entries({
      tmp_pack_empty: Buffer.alloc(0),
      tmp_pack_v2: v2,
      tmp_pack_v3: v3,
      tmp_pack_short: v2.subarray(0, 4),
      tmp_pack_opaque: Buffer.alloc(12),
      tmp_pack_invalid: invalid,
      tmp_pack_body: Buffer.concat([v2, Buffer.from("private body")]),
      tmp_idx_ignore: v3,
      tmp_unrecognized: v2,
    }))
      await writeFile(join(pack, name), content);
    await link(join(pack, "tmp_pack_v2"), join(pack, "tmp_pack_alias"));
    await writeFile(join(pack, "tmp_pack_singleV2"), v2);
    await symlink(join(pack, "tmp_pack_singleV2"), join(pack, "tmp_pack_link"));

    const opened = vi.spyOn(pinned, "openPinnedProviderFile");
    const baseline = await inventoryGitOwners(options, { mounts });
    expect(baseline.data.summary.packHeaders.observed).toBeNull();
    expect(opened.mock.calls.filter(([p]) => p.startsWith(pack))).toHaveLength(0);
    const output = await executeGitInventory(
      { ...options, packHeaders: true, json: true, redact: true },
      { mounts },
    );
    const data = JSON.parse(output).data;
    expect(data.summary.packHeaders).toMatchObject({
      requested: true,
      readsAttempted: 4,
      observed: { empty: 1, headerOnly: 2, unknown: 4, withheld: 2, readLimitSkipped: 0 },
    });
    expect(data.repositories[0].packs.observedPackHeaders).toEqual(
      data.summary.packHeaders.observed,
    );
    expect(data.reclaimableBytes).toBeNull();
    expect(output).not.toContain("private body");
    expect(output).not.toContain("tmp_pack_singleV2");
    expect(output).not.toContain(repo);
    expect(
      opened.mock.calls
        .filter(([p]) => p.startsWith(pack))
        .map(([p]) => p)
        .sort(),
    ).toEqual(
      ["tmp_pack_v3", "tmp_pack_opaque", "tmp_pack_invalid", "tmp_pack_singleV2"]
        .map((n) => join(pack, n))
        .sort(),
    );
  });

  it("checks maintenance lock names in later owners after the entry budget is exhausted", async () => {
    const { repo, parent, home, options } = await setup();
    const active = join(parent, "later-active");
    const clear = join(parent, "later-clear");
    const unsafe = join(parent, "later-unsafe");
    for (const owner of [active, clear, unsafe]) await runFixtureGit(["init", "--bare", owner]);
    await writeFile(join(active, "objects", "maintenance.lock"), "");
    const retained = join(home, "retained-lock-target");
    await writeFile(retained, "retained");
    await symlink(retained, join(unsafe, "objects", "maintenance.lock"));

    const result = await inventoryGitOwners(
      { ...options, repo: [unsafe, clear, active, repo], repoRoot: [], maxEntries: "1" },
      { mounts },
    );
    expect(result.status).toBe("degraded");
    expect(result.data.bounds.entriesObserved).toBe(1);
    expect(result.data.summary.commonStores).toBe(4);
    for (const [owner, presence] of [
      [active, true],
      [clear, false],
      [unsafe, null],
    ] as const) {
      expect(result.data.repositories.find((r) => r.path === owner)?.packs).toMatchObject({
        objectRootCoverage: "entry-limit",
        packCoverage: "entry-limit",
        maintenanceLockNamePresent: presence,
      });
    }
  });

  it("leaves APFS measurement opt-in and withholds it on other filesystems", async () => {
    const { repo, options } = await setup();
    await writeFile(join(repo, ".git/objects/pack/tmp_pack_fixture"), "fixture");
    const plain = await inventoryGitOwners(options, { mounts });
    const requested = await inventoryGitOwners(
      { ...options, apfsPrivatePackBytes: true },
      { mounts },
    );
    expect(plain.data.repositories[0]?.packs).not.toHaveProperty("apfsPrivate");
    expect(requested.status).toBe("degraded");
    expect(requested.data.repositories[0]?.coverage).toBe("partial");
    expect(requested.data.repositories[0]?.packs?.apfsPrivate).toEqual({
      coverage: "unavailable",
    });
    expect(requested.data.bytes.byKind).toEqual(plain.data.bytes.byKind);
    expect(requested.data.bytes.uniqueFiles).toEqual(plain.data.bytes.uniqueFiles);
    expect(requested.data.bytes.reclaimableBytes).toBeNull();
  });

  it.skipIf(process.platform !== "darwin")(
    "reports native private bytes separately from allocated blocks for an APFS clone",
    async (context) => {
      const { home, repo, options } = await setup();
      const actualMounts = await readStorageMounts("darwin");
      if (!actualMounts || coveringMount(home, actualMounts)?.filesystem !== "apfs")
        return context.skip("APFS fixture filesystem required");
      const directory = join(repo, ".git", "objects", "pack");
      const shared = join(directory, "tmp_pack_shared");
      const sole = join(directory, "tmp_pack_sole");
      await writeFile(shared, randomBytes(32 * 1024));
      const { default: koffi } = await import("koffi");
      const clonefile = koffi
        .load(null)
        .func("int clonefile(const char *src, const char *dst, int flags)");
      expect(clonefile(shared, join(home, "retained"), 0)).toBe(0);
      await writeFile(sole, randomBytes(64 * 1024));
      const dir = await lstat(directory, { bigint: true });
      const sharedStats = await lstat(shared, { bigint: true });
      const soleStats = await lstat(sole, { bigint: true });
      expect(sharedStats.blocks).toBeGreaterThan(0n);
      expect(soleStats.blocks).toBeGreaterThan(sharedStats.blocks);
      const apfs = async () => parseStorageMounts("darwin", "/dev/disk0 on / (apfs, local)");
      const result = await inventoryGitOwners(
        { ...options, apfsPrivatePackBytes: true },
        { mounts: apfs },
      );
      expect(result.data.repositories[0]?.packs?.apfsPrivate).toEqual({
        coverage: "complete",
        attempted: 2,
        measured: 2,
        withheld: 0,
        budgetSkipped: 0,
        measuredAllocatedBytes: String((soleStats.blocks + sharedStats.blocks) * 512n),
        observedPrivateBytes: String(soleStats.blocks * 512n),
      });
      expect(result.data.reclaimableBytes).toBeNull();
      const sampler = apfsPacks.observeApfsPrivatePacks;
      const budget = await sampler(
        [
          { path: shared, stats: sharedStats },
          { path: sole, stats: soleStats },
        ],
        dir,
        { remaining: 1 },
      );
      expect(apfsPacks.summarizeApfsPrivatePacks(budget, new Set())).toMatchObject({
        attempted: 1,
        measured: 1,
        budgetSkipped: 1,
        observedPrivateBytes: String(soleStats.blocks * 512n),
      });
      vi.spyOn(apfsPacks, "observeApfsPrivatePacks").mockImplementation(async (...args) => {
        const samples = await sampler(...args);
        await appendFile(sole, "in-place write");
        return samples;
      });
      const changed = await inventoryGitOwners(
        { ...options, apfsPrivatePackBytes: true, packHeaders: true },
        { mounts: apfs },
      );
      expect((await lstat(directory, { bigint: true })).mtimeNs).toBe(dir.mtimeNs);
      expect(changed.status).toBe("degraded");
      expect(changed.data.repositories[0]?.packs?.apfsPrivate).toMatchObject({
        coverage: "partial",
        attempted: 2,
        measured: 1,
        withheld: 1,
        measuredAllocatedBytes: String(sharedStats.blocks * 512n),
        observedPrivateBytes: "0",
      });
      expect(changed.data.bytes.byKind["temporary-pack-name"]?.files).toBe(1);
      expect(changed.data.summary.packHeaders).toMatchObject({
        coverage: "partial",
        observed: { unknown: 1, withheld: 1 },
      });
    },
  );

  it("withholds header counts when the pack entry budget or final binding prevents observation", async () => {
    const { repo, home, options } = await setup();
    const pack = join(repo, ".git", "objects", "pack");
    await writeFile(join(pack, "tmp_pack_saved"), Buffer.from("5041434b0000000200000001", "hex"));
    const limited = await inventoryGitOwners(
      { ...options, packHeaders: true, maxEntries: "1" },
      { mounts },
    );
    expect(limited.data.summary.packHeaders).toMatchObject({
      requested: true,
      coverage: "unavailable",
      observed: null,
      readsAttempted: 0,
    });
    afterLooseScan(async () => {
      await rename(pack, join(home, "previous-pack"));
      await mkdir(pack);
    });
    const changed = await inventoryGitOwners(
      { ...options, packHeaders: true, looseObjects: true },
      { mounts },
    );
    expect(changed.data.summary.packHeaders).toMatchObject({
      coverage: "unavailable",
      observed: null,
      readsAttempted: 1,
    });
    expect(changed.data.repositories[0]?.changedSections).toContain("packs");
    expect(changed.data.repositories[0]?.packs).toBeUndefined();
  });

  it("holds replaced files and exhausted header reads", async () => {
    const { repo } = await setup();
    const pack = join(repo, ".git", "objects", "pack");
    const name = join(pack, "tmp_pack_fixture");
    const header = Buffer.from("5041434b0000000200000008", "hex");
    await writeFile(name, header);
    const dir = await lstat(pack, { bigint: true });
    const initial = await lstat(name, { bigint: true });
    const open = pinned.openPinnedProviderFile;
    const spy = vi.spyOn(pinned, "openPinnedProviderFile");
    await expect(observePackHeader(name, initial, dir, { remaining: 0 })).resolves.toBe(
      "readLimitSkipped",
    );
    expect(spy).not.toHaveBeenCalled();
    spy.mockImplementationOnce(async (...args) => {
      await rename(name, join(pack, "retained"));
      await writeFile(name, header);
      return open(...args);
    });
    await expect(observePackHeader(name, initial, dir, { remaining: 1 })).resolves.toBe("withheld");
  });

  // Change the actual filesystem after the independent scans and before the owner is credited.
  function afterLooseScan(change: () => Promise<void>) {
    const scan = loose.inventoryLooseObjects;
    vi.spyOn(loose, "inventoryLooseObjects").mockImplementationOnce(async (...args) => {
      const observed = await scan(...args);
      await change();
      return observed;
    });
  }

  it("withholds maintenance lock evidence when the object root changes after observation", async () => {
    const { repo, options } = await setup();
    const lockPath = join(repo, ".git", "objects", "maintenance.lock");
    afterLooseScan(() => writeFile(lockPath, ""));
    const { data } = await inventoryGitOwners({ ...options, looseObjects: true }, { mounts });
    expect(data.repositories[0]?.changedSections).toContain("packs");
    expect(data.repositories[0]?.packs).toBeUndefined();
  });

  it("withholds only the maintenance lock when a refreshed mount covers its path", async () => {
    const { repo, options } = await setup();
    const common = join(repo, ".git");
    const lockPath = join(common, "objects", "maintenance.lock");
    const initial = (await mounts())!;
    const refreshed = [...initial, { ...initial[0]!, path: lockPath }];
    const readMounts = vi.fn().mockResolvedValueOnce(initial).mockResolvedValue(refreshed);
    await writeFile(lockPath, "");
    afterLooseScan(() => writeFile(join(common, "FETCH_HEAD"), "fixture"));
    const { data } = await inventoryGitOwners(
      { ...options, looseObjects: true },
      { mounts: readMounts },
    );
    expect(readMounts).toHaveBeenCalledTimes(2);
    expect(data.repositories[0]).toMatchObject({
      coverage: "partial",
      packs: { packCoverage: "direct-complete", maintenanceLockNamePresent: null },
    });
  });

  it("reports complete pack name classification with zero reads for a partial owner", async () => {
    const { repo, options, home } = await setup();
    const common = join(repo, ".git");
    const pack = join(common, "objects", "pack");
    const worktrees = join(common, "worktrees");
    await runFixtureGit(["-C", repo, "worktree", "add", "--detach", join(home, "linked"), "HEAD"]);
    await writeFile(
      join(pack, "tmp_pack_body"),
      Buffer.concat([Buffer.from("5041434b0000000200000001", "hex"), Buffer.from("private body")]),
    );
    const opened = vi.spyOn(pinned, "openPinnedProviderFile");
    afterLooseScan(async () => {
      await rename(worktrees, join(home, "retained-worktrees"));
      await mkdir(worktrees);
    });

    const output = await executeGitInventory(
      { ...options, packHeaders: true, looseObjects: true },
      { mounts },
    );

    expect(output).toContain("Git inventory (degraded): 1 stores, 1 partial or withheld owners.");
    expect(output).toContain(
      "Temporary pack name classification (complete, 1/1 complete stores): 0 empty, 0 header only, 1 unknown contents",
    );
    expect(output).toContain(
      "Temporary pack header reads attempted: 0. Only exact 12-byte files are eligible.",
    );
    expect(opened.mock.calls.filter(([path]) => path.startsWith(pack))).toHaveLength(0);
  });

  it.each([
    "index update",
    "replaced pack",
    "replaced worktrees",
    "replaced objects",
    "indirect common",
    "linked common",
    "replaced common",
    "remounted owner",
  ])("attributes only independently stable sections after %s", async (change) => {
    const { repo, options, home } = await setup();
    const common = join(repo, ".git");
    const objects = join(common, "objects");
    const pack = join(objects, "pack");
    const worktrees = join(common, "worktrees");
    const missing = join(home, "missing");
    await runFixtureGit(["-C", repo, "worktree", "add", "--detach", missing, "HEAD"]);
    await rm(missing, { recursive: true });
    await writeFile(join(pack, "tmp_pack_fixture"), "pack bytes");
    const baseline = (await inventoryGitOwners({ ...options, looseObjects: true }, { mounts }))
      .data;
    expect(baseline.summary.missingPrunable).toBe(1);
    expect(baseline.summary.looseObjects.regularNames).toBeGreaterThan(0);
    expect(baseline.bytes.missingAdminFiles.files).toBeGreaterThan(0);
    expect(baseline.bytes.temporaryNames.uniqueIdentities.files).toBe(1);
    let remounted = false;
    afterLooseScan(async () => {
      await writeFile(join(common, "FETCH_HEAD"), "unrelated update");
      if (
        change === "replaced worktrees" ||
        change === "replaced pack" ||
        change === "replaced objects"
      ) {
        const dir =
          change === "replaced worktrees" ? worktrees : change === "replaced pack" ? pack : objects;
        await rename(dir, join(home, "retained-section"));
        await mkdir(dir);
      } else if (change === "indirect common") {
        await writeFile(join(common, "commondir"), "../elsewhere");
      } else if (change === "linked common" || change === "replaced common") {
        const retained = join(home, "retained-common");
        await rename(common, retained);
        if (change === "linked common") await symlink(retained, common);
        else await runFixtureGit(["init", repo]);
      } else if (change === "remounted owner") {
        remounted = true;
      }
    });
    const result = await inventoryGitOwners(
      { ...options, looseObjects: true },
      {
        mounts: async () =>
          remounted
            ? parseStorageMounts("linux", "2 0 1:1 / / rw - ext4 /dev/replacement rw")
            : mounts(),
      },
    );
    const row = result.data.repositories[0];
    if (
      ["linked common", "replaced common", "indirect common", "remounted owner"].includes(change)
    ) {
      expect(row?.coverage).toBe("changed");
      expect(result.data.bytes.uniqueFiles.files).toBe(0);
      expect(result.data.summary.linkedRegistrations).toBe(0);
      expect(result.data.summary.looseObjects.completeStores).toBe(0);
      return;
    }
    expect(row?.commonMetadataChanged).toBe(true);
    const expectedChanged = {
      "replaced worktrees": ["worktrees"],
      "replaced pack": ["packs"],
      "replaced objects": ["packs", "looseObjects"],
    }[change];
    expect(row?.changedSections).toEqual(expectedChanged);
    expect(result.status).toBe(expectedChanged ? "degraded" : "ok");
    expect(result.data.bytes.temporaryNames.uniqueIdentities.files).toBe(
      expectedChanged?.includes("packs") ? 0 : 1,
    );
    expect(result.data.summary.looseObjects.regularNames).toBe(
      change === "replaced objects" ? 0 : baseline.summary.looseObjects.regularNames,
    );
    expect(result.data.summary.missingPrunable).toBe(change === "replaced worktrees" ? 0 : 1);
    expect(result.data.bytes.missingAdminFiles.files).toBe(
      change === "replaced worktrees" ? 0 : baseline.bytes.missingAdminFiles.files,
    );
  });

  it("rechecks the object format after an in-place config write independently of the common directory", async () => {
    const { repo, options } = await setup();
    const common = join(repo, ".git");
    const config = join(common, "config");
    await writeFile(join(common, "objects", "pack", "tmp_pack_stable"), "stable");
    const inspect = () => lstat(common, { bigint: true });
    const start = await inspect();
    const sha256 = "[core]\nrepositoryFormatVersion = 1\n[extensions]\nobjectFormat = sha256\n";
    afterLooseScan(() => writeFile(config, sha256));
    const result = await inventoryGitOwners({ ...options, looseObjects: true }, { mounts });
    expect((await inspect()).mtimeNs).toBe(start.mtimeNs);
    expect(result.data.repositories[0]).toMatchObject({
      coverage: "partial",
      changedSections: ["looseObjects"],
    });
    expect(result.data.repositories[0]?.looseObjects).toBeUndefined();
    expect(result.data.bytes.temporaryNames.uniqueIdentities.files).toBe(1);
    afterLooseScan(() => writeFile(config, "[core]\nrepositoryFormatVersion = 0\n"));
    const human = await executeGitInventory({ ...options, looseObjects: true }, { mounts });
    expect(human).toContain("changed sections: looseObjects");
  });
  it("finds dot-prefixed owners and reconciles temp pack aliases, external links and sidecars", async () => {
    const { repo, parent, home, options } = await setup(),
      pack = join(repo, ".git", "objects", "pack");
    const other = join(parent, "second");
    await runFixtureGit(["init", other]);
    await mkdir(join(parent, "unrelated"));
    await mkdir(join(parent, "unrelated", "nested"));
    await runFixtureGit(["init", join(parent, "unrelated", "nested", "repo")]);
    const ordinary = "pack-" + "a".repeat(40);
    const temp = join(pack, "tmp_pack_alpha");
    await writeFile(temp, "1234567");
    await link(temp, join(other, ".git", "objects", "pack", "tmp_pack_beta"));
    await writeFile(join(pack, ordinary + ".pack"), "ordinary");
    await link(join(pack, ordinary + ".pack"), join(pack, "tmp_idx_alias"));
    await writeFile(join(pack, "tmp_x"), "unseen");
    await link(join(pack, "tmp_x"), join(home, "unobserved"));
    for (const ext of ["keep", "promisor", "mtimes", "bitmap", "rev"])
      await writeFile(join(pack, ordinary + "." + ext), ext);
    await writeFile(join(repo, ".git", "objects", "bitmap-ref-tips_example"), "hints");
    await writeFile(join(repo, ".git", "objects", "maintenance.lock"), "");
    const { data, status } = await inventoryGitOwners({ ...options, repo: [repo] }, { mounts });
    expect(status).toBe("ok");
    expect(data.summary).toMatchObject({ commonStores: 2, nonRepositories: 1 });
    expect(data.bytes.temporaryNames).toMatchObject({
      observedNames: 4,
      uniqueIdentities: { files: 3, logicalBytes: "21" },
      allLinksAccountedForAndTemporary: { files: 1, logicalBytes: "7" },
      alsoHasNonTemporaryName: { files: 1, logicalBytes: "8" },
      unobservedLinks: { files: 1, logicalBytes: "6" },
    });
    const result = data.repositories.find((r) => r.path === repo)?.packs;
    expect(result?.pairs).toEqual({ complete: true, packWithoutIndex: 1, indexWithoutPack: 0 });
    expect(result?.promisorPairs).toEqual({
      marked: 0,
      unmarked: 0,
      markersWithoutPair: 1,
      markedPacksNewerThanMidx: null,
    });
    expect(result?.maintenanceLockNamePresent).toBe(true);
    for (const kind of [
      "keep",
      "promisor",
      "cruft-mtimes",
      "bitmap",
      "reverse-index",
      "bitmap-ref-tips-name",
    ])
      expect(result?.observedNamesByKind[kind]?.files).toBe(1);
    expect(data.reclaimableBytes).toBeNull();
  });
  it("counts marked pack pairs newer than the multi-pack index without claiming duplicates", async () => {
    const { repo, options } = await setup({ disableAutoMaintenance: true });
    const pack = join(repo, ".git", "objects", "pack");
    const base = (id: string) => join(pack, "pack-" + id.repeat(40));
    const midx = join(pack, "multi-pack-index");
    const stamp = 1_700_000_000;
    await writeFile(midx, "index metadata fixture");
    await utimes(midx, stamp, stamp);
    for (const [id, delta] of [
      ["a", 1],
      ["b", -1],
      ["c", 0],
      ["d", 1],
    ] as const) {
      const path = base(id);
      await writeFile(path + ".idx", "index");
      await writeFile(path + ".pack", "payload");
      await utimes(path + ".pack", stamp + delta, stamp + delta);
      if (id !== "d") await writeFile(path + ".promisor", id === "b" ? "ref" : "");
    }
    await writeFile(base("e") + ".promisor", "");
    await writeFile(base("e") + ".idx", "index");
    const before = await snapshotTree(pack);
    const stats = await lstat(base("a") + ".pack", { bigint: true });
    const bytes = String(stats.blocks * 512n);
    const redacted = { ...options, redact: true };
    const output = await executeGitInventory({ ...redacted, json: true }, { mounts });
    const data = JSON.parse(output).data;
    const observed = data.repositories[0].packs;
    expect(observed.pairs).toEqual({ complete: true, packWithoutIndex: 0, indexWithoutPack: 1 });
    expect(observed.promisorPairs).toEqual({
      marked: 3,
      unmarked: 1,
      markersWithoutPair: 1,
      markedPacksNewerThanMidx: { files: 1, logicalBytes: "7", allocatedBytes: bytes },
    });
    expect(data.reclaimableBytes).toBeNull();
    const human = await executeGitInventory(redacted, { mounts });
    expect(human).toContain("3 marked and 1 unmarked pack pairs");
    expect(human).toContain(
      `1 marked pack newer than the multi-pack index (${bytes} allocated bytes)`,
    );
    for (const text of [output, human]) {
      expect(text).not.toContain(repo);
      expect(text).not.toContain(basename(base("a")));
    }
    expect(await snapshotTree(pack)).toEqual(before);
  });

  it("withholds promisor pair counts when a marker is a symlink", async () => {
    const { repo, options } = await setup({ disableAutoMaintenance: true });
    const base = join(repo, ".git", "objects", "pack", "pack-" + "a".repeat(64));
    await writeFile(base + ".idx", "index");
    await writeFile(base + ".pack", "pack");
    await symlink(base + ".idx", base + ".promisor");
    const { data } = await inventoryGitOwners(options, { mounts });
    expect(data.repositories[0]?.packs?.promisorPairs).toBeNull();
    expect(data.reclaimableBytes).toBeNull();
  });

  it("reports old temporary pack bytes globally and per owner in redacted output", async () => {
    const { repo, options } = await setup();
    const temporary = join(repo, ".git", "objects", "pack", "tmp_pack_private");
    await writeFile(temporary, "temporary object payload");
    const stats = await lstat(temporary, { bigint: true });
    const count = {
      files: 1,
      logicalBytes: String(stats.size),
      allocatedBytes: String(stats.blocks * 512n),
    };
    const opened = vi.spyOn(pinned, "openPinnedProviderFile");
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 49 * 3_600_000 });
    try {
      const redacted = { ...options, redact: true };
      const output = await executeGitInventory({ ...redacted, json: true }, { mounts });
      const data = JSON.parse(output).data;
      expect(data.bytes.temporaryNames.packMetadataAge).toMatchObject({
        over48h: count,
        singleLinkOver48h: count,
      });
      expect(data.repositories[0].uniqueWithinOwner.temporaryNames.packMetadataAge).toEqual(
        data.bytes.temporaryNames.packMetadataAge,
      );
      expect(data.holderStatus).toBe("not-inspected");
      expect(data.reclaimableBytes).toBeNull();
      const human = await executeGitInventory(redacted, { mounts });
      expect(human).toContain(
        `1 distinct inodes over 48 hours (${count.allocatedBytes} allocated bytes)`,
      );
      expect(human).toContain(
        `Single-link temporary packs over 48 hours: 1 inodes, ${count.allocatedBytes} allocated bytes.`,
      );
      expect(human).toContain(
        `${count.allocatedBytes} allocated bytes in single-link temporary packs over 48 hours`,
      );
      for (const text of [output, human]) {
        expect(text).not.toContain(repo);
        expect(text).not.toContain("tmp_pack_private");
      }
      expect(opened.mock.calls.some(([path]) => path === temporary)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("withholds separate object mounts and redacts explicit private roots in both output formats", async () => {
    const { repo, home, options } = await setup();
    const foreign = await realpath(
      createFixtureDirectory(join(tmpdir(), "agentrinse-external-owner-")),
    );
    const rootMount = "1 0 1:0 / / rw - ext4 /dev/fixture rw";
    const objectMount = "2 1 1:2 / " + join(repo, ".git", "objects") + " rw - ext4 /dev/other rw";
    const environment = {},
      deps = {
        environment,
        mounts: async () => parseStorageMounts("linux", rootMount + "\n" + objectMount),
      };
    const withheld = await inventoryGitOwners({ ...options, repo: [foreign] }, deps);
    expect(withheld.status).toBe("degraded");
    expect(withheld.data.repositories.find((row) => row.path === repo)?.coverage).toBe(
      "mount-boundary",
    );
    expect(withheld.data.bytes.uniqueFiles.files).toBe(0);
    for (const json of [true, false]) {
      const output = await executeGitInventory(
        { ...options, repo: [foreign], redact: true, json },
        deps,
      );
      expect(output).not.toContain(home);
      expect(output).not.toContain(foreign);
      expect(output).toContain("$PATH");
    }
    const unsupported = await inventoryGitOwners(options, {
      environment,
      mounts: async () => undefined,
    });
    expect(unsupported.status).toBe("degraded");
    expect(unsupported.data.repoRoots[0]?.coverage).toBe("unavailable");
  });
  it("counts real loose-object names without following a symlink or an alternate store", async () => {
    const { repo, home, options } = await setup(),
      objects = join(repo, ".git", "objects"),
      dir = join(objects, "aa");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "a".repeat(38)), "unopened");
    await writeFile(join(dir, "wrong-length"), "");
    await symlink(join(home, "absent-external"), join(dir, "b".repeat(38)));
    await writeFile(join(objects, "info", "alternates"), join(home, "ignored-alternate"));
    const data = (await inventoryGitOwners({ ...options, looseObjects: true }, { mounts })).data;
    expect(data.repositories[0]?.looseObjects).toMatchObject({
      coverage: "partial",
      objectFormat: "sha1",
      withheldEntries: 1,
    });
    expect(data.summary.looseObjects.regularNames).toBeGreaterThanOrEqual(1);
    expect((await inventoryGitOwners(options, { mounts })).data.summary.looseObjects).toMatchObject(
      { requested: false, regularNames: null },
    );
  });
  it("separates locked and prunable missing registrations, admin files and occupied unrelated directories", async () => {
    const { repo, home, options } = await setup(),
      missing = join(home, "missing"),
      locked = join(home, "locked"),
      occupied = join(repo, ".worktrees", "occupied");
    for (const p of [missing, locked, occupied])
      await runFixtureGit(["-C", repo, "worktree", "add", "--detach", p, "HEAD"]);
    await runFixtureGit(["-C", repo, "worktree", "lock", "--reason", "operator-retained", locked]);
    for (const p of [missing, locked, occupied]) await rm(p, { recursive: true });
    await mkdir(occupied);
    await writeFile(join(occupied, ".git"), "gitdir: ../foreign\n");
    await mkdir(join(repo, ".git", "worktrees", "inert-admin"));
    const { data } = await inventoryGitOwners(options, { mounts });
    expect(data.summary).toMatchObject({
      missing: 2,
      missingLocked: 1,
      missingPrunable: 1,
      reciprocal: 0,
    });
    expect(data.bytes.missingAdminByState["admin-locked"]?.files).toBeGreaterThan(0);
    expect(data.bytes.missingAdminByState["admin-prunable"]?.files).toBeGreaterThan(0);
    const registrations = data.repositories[0]?.worktrees;
    expect(registrations?.entries.find((r) => r.path === occupied)).toMatchObject({
      presence: "present-unverified",
      scope: "project-local",
    });
    expect(registrations?.reasons["absent-backlink"]).toBe(1);
  });
  it("reports protected admin HEAD without reading its checkout and leaves sibling inventory stable", async () => {
    const { repo, home, options } = await setup(),
      profiles = join(home, ".openclaw", "agents", "fixture-agent"),
      detached = join(profiles, "detached"),
      symbolic = join(profiles, "symbolic"),
      sibling = join(home, "ordinary-sibling"),
      detachedAdmin = join(repo, ".git", "worktrees", basename(detached)),
      symbolicAdmin = join(repo, ".git", "worktrees", basename(symbolic)),
      marker = join(detached, ".git"),
      sentinel = join(home, "unreadable-marker-sentinel");
    await mkdir(profiles, { recursive: true });
    await writeFile(join(profiles, "profile-config.json"), "FAKE_PROFILE_CONFIG_SENTINEL");
    await writeFile(join(profiles, "profile-state.json"), "FAKE_PROFILE_STATE_SENTINEL");
    await runFixtureGit(["-C", repo, "worktree", "add", "--detach", detached, "HEAD"]);
    await runFixtureGit([
      "-C",
      repo,
      "worktree",
      "add",
      "-b",
      "topic/inspection",
      symbolic,
      "HEAD",
    ]);
    await runFixtureGit(["-C", repo, "worktree", "add", "--detach", sibling, "HEAD"]);
    const unresolvedAdmin = join(repo, ".git", "worktrees", "unresolved-admin");
    await mkdir(unresolvedAdmin);
    await writeFile(join(unresolvedAdmin, "gitdir"), "not-a-gitdir\n");

    const fixtureHead = (await runFixtureGit(["-C", repo, "rev-parse", "HEAD"])).stdout.trim();
    const opened = vi.spyOn(pinned, "openPinnedProviderFile"),
      projectReads = vi.spyOn(projectFile, "readProjectFile"),
      gitCalls = vi.spyOn(gitCommand, "inventoryGit"),
      beforeTree = await snapshotTree(home);
    const inventory = async (redact = false) =>
      JSON.parse(await executeGitInventory({ ...options, json: true, redact }, { mounts })).data;
    const rowAt = (data: any, path: string) =>
      data.repositories
        .flatMap((r: any) => r.worktrees?.entries ?? [])
        .find((r: any) => r.path === path);
    const first = await inventory();
    const firstReadPaths = projectReads.mock.calls.map(([path]) => path);
    expect(firstReadPaths).toContain(join(detachedAdmin, "HEAD"));
    expect(firstReadPaths).toContain(join(symbolicAdmin, "HEAD"));
    expect(await snapshotTree(home)).toEqual(beforeTree);
    const detachedRow = rowAt(first, detached),
      symbolicRow = rowAt(first, symbolic),
      siblingRow = rowAt(first, sibling);
    expect(detachedRow).toMatchObject({
      presence: "withheld",
      source: "admin-backlink",
      nativeListed: null,
      prunable: null,
      locked: null,
      nativeReview: "retain",
      adminInspection: {
        source: "admin-slot",
        authority: "observation-only",
        identity: "unverified",
        status: "observed",
        detached: true,
      },
    });
    expect(detachedRow.adminInspection.head).toMatch(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u);
    expect(detachedRow.adminInspection.head).toBe(fixtureHead);
    expect(symbolicRow.adminInspection).toEqual({
      source: "admin-slot",
      authority: "observation-only",
      identity: "unverified",
      status: "observed",
      detached: false,
      branch: "refs/heads/topic/inspection",
    });
    expect(siblingRow).toMatchObject({
      presence: "reciprocal",
      source: "admin-backlink",
      nativeListed: null,
    });
    expect(detachedRow).not.toHaveProperty("detached");
    expect(detachedRow).not.toHaveProperty("checkoutDevice");
    expect(symbolicRow).not.toHaveProperty("checkoutDevice");
    expect(siblingRow.checkoutDevice).toBe("same-as-common");
    expect(symbolicRow).not.toHaveProperty("detached");
    expect(siblingRow).not.toHaveProperty("adminInspection");
    expect(siblingRow.detached).toBe(true);
    expect(first.summary).toMatchObject({
      detached: 1,
      attached: 0,
      unknownHeadMode: 0,
      linkedRegistrations: 3,
      nativeListedRegistrations: 0,
      adminBacklinkOnly: 3,
      reciprocal: 1,
      unresolved: 2,
      unmatchedGwtPaths: 0,
      finishedHeadAndRelease: null,
      enrolledUnpinnedMatchingLock: null,
      nativeCloseoutReview: null,
      checkoutDevices: { registrations: 3, sameAsCommon: 1, differentFromCommon: 0, unknown: 2 },
    });
    const protectedAdminPaths = [detachedAdmin, symbolicAdmin];
    const protectedReads = projectReads.mock.calls
      .map(([path]) => path)
      .filter((path) => protectedAdminPaths.some((admin) => path.startsWith(admin + "/")));
    expect(protectedReads.length).toBeGreaterThan(0);
    expect(
      protectedReads.every((path) => ["HEAD", "gitdir", "commondir"].includes(basename(path))),
    ).toBe(true);
    expect(protectedReads.some((path) => path.endsWith("/HEAD"))).toBe(true);
    expect(protectedReads.some((path) => path.endsWith("/gitdir"))).toBe(true);
    expect(protectedReads.some((path) => path.endsWith("/commondir"))).toBe(true);
    expect(JSON.stringify(first)).not.toContain("FAKE_PROFILE_CONFIG_SENTINEL");
    expect(JSON.stringify(first)).not.toContain("FAKE_PROFILE_STATE_SENTINEL");
    expect(
      first.repositories
        .flatMap((r: any) => r.worktrees?.entries ?? [])
        .some((r: any) => r.path.endsWith("not-a-gitdir")),
    ).toBe(false);

    await writeFile(sentinel, "UNREADABLE_MARKER_SENTINEL_71b2");
    await rm(marker);
    await symlink(sentinel, marker);
    const symlinked = await inventory();
    expect(rowAt(symlinked, detached).adminInspection).toEqual(detachedRow.adminInspection);
    expect(rowAt(symlinked, symbolic).adminInspection).toEqual(symbolicRow.adminInspection);
    expect(rowAt(symlinked, sibling)).toEqual(siblingRow);
    expect(JSON.stringify(symlinked)).not.toContain("UNREADABLE_MARKER_SENTINEL_71b2");

    await rm(detached, { recursive: true });
    const missing = await inventory();
    expect(rowAt(missing, detached).adminInspection).toEqual(detachedRow.adminInspection);
    expect(rowAt(missing, sibling)).toEqual(siblingRow);
    const redactedOutput = await executeGitInventory(
      { ...options, json: true, redact: true },
      { mounts },
    );
    expect(redactedOutput).not.toContain(detached);
    expect(redactedOutput).not.toContain(symbolic);
    expect(redactedOutput).not.toContain(detachedRow.adminInspection.head);
    expect(redactedOutput).not.toContain(symbolicRow.adminInspection.branch);
    const redacted = JSON.parse(redactedOutput).data;
    expect(
      redacted.repositories
        .flatMap((r: any) => r.worktrees?.entries ?? [])
        .find((r: any) => r.adminInspection?.detached === true)?.adminInspection,
    ).toMatchObject({
      source: "admin-slot",
      authority: "observation-only",
      identity: "unverified",
      status: "observed",
      detached: true,
    });
    expect(
      opened.mock.calls.filter(
        ([path]) => path.startsWith(detached) || path === marker || path === sentinel,
      ),
    ).toHaveLength(0);
    expect(
      opened.mock.calls.filter(([path]) => path.startsWith(symbolic) || path.startsWith(profiles)),
    ).toHaveLength(0);
    expect(projectReads.mock.calls.some(([path]) => path.startsWith(profiles))).toBe(false);
    expect(gitCalls.mock.calls.some(([path]) => path === detached || path === symbolic)).toBe(
      false,
    );
    expect(
      gitCalls.mock.calls.some(([, args]) => args.includes("worktree") && args.includes("list")),
    ).toBe(false);
    expect(
      gitCalls.mock.calls.some(
        ([, args]) =>
          args.includes("--git-dir") &&
          [detachedAdmin, symbolicAdmin].includes(args[args.indexOf("--git-dir") + 1] ?? ""),
      ),
    ).toBe(false);
    expect(symlinked.summary).toMatchObject({
      linkedRegistrations: first.summary.linkedRegistrations,
      adminBacklinkOnly: first.summary.adminBacklinkOnly,
      finishedHeadAndRelease: first.summary.finishedHeadAndRelease,
      enrolledUnpinnedMatchingLock: first.summary.enrolledUnpinnedMatchingLock,
      nativeCloseoutReview: first.summary.nativeCloseoutReview,
    });
    const gradeConfig = join(home, "grade-config.json");
    const adapters = Object.fromEntries(
      [
        "codex",
        "claude",
        "cursor",
        "copilot",
        "zed",
        "opencode",
        "openclaw",
        "grok",
        "runtime",
        "git",
        "docker",
      ].map((id) => [id, { enabled: false, root: join(home, "disabled", id) }]),
    );
    await writeFile(
      gradeConfig,
      JSON.stringify({ schemaVersion: 1, adapters, artifacts: { projects: [] }, pins: [] }),
    );
    let rosterReads = 0;
    const statusCommands: string[][] = [];
    const grade = JSON.parse(
      await executeWorktreeGrades(
        {
          home,
          repo: [repo],
          worktree: [symbolic],
          config: gradeConfig,
          json: true,
          redact: false,
        },
        (path, args, ...rest) => {
          if (args.includes("worktree") && args.includes("list")) rosterReads++;
          if (args.includes("status")) statusCommands.push(args);
          return gitCommand.inventoryGit(path, args, ...rest);
        },
      ),
    );
    expect(rosterReads).toBeGreaterThan(0);
    expect(grade.data.registered).toBeGreaterThan(0);
    expect(statusCommands).toEqual([]);
    expect(grade.status).toBe("degraded");
    expect(grade.data).toMatchObject({
      selected: 1,
      graded: 0,
      unknown: 1,
      rows: [{ state: "unknown", reasons: ["checkout-identity-unverified"] }],
    });
  });
  it.skipIf(process.platform !== "darwin")(
    "keeps protected registrations rowless when a volume alias cannot be resolved",
    async () => {
      // Detached Git maintenance can prune this deliberately unbound admin slot.
      const { repo, home, options } = await setup({ disableAutoMaintenance: true });
      const admin = join(repo, ".git", "worktrees", "unresolved-volume");
      await mkdir(admin, { recursive: true });
      await writeFile(join(admin, "gitdir"), "/Volumes/agentrinse-unmounted-fixture/.git\n");
      await writeFile(join(admin, "commondir"), "../..\n");
      await writeFile(join(admin, "HEAD"), "a".repeat(40) + "\n");
      const before = await snapshotTree(home);
      const result = await inventoryGitOwners(options, { mounts });
      expect(result.data.repositories[0]?.worktrees?.entries).toEqual([]);
      expect(result.data.repositories[0]?.worktrees?.reasons).toMatchObject({
        "withheld-checkout": 1,
      });
      expect(await snapshotTree(home)).toEqual(before);
    },
  );
  it("rejects malformed, linked, drifting and cross-mount admin HEAD evidence", async () => {
    const { repo, home, options } = await setup(),
      profiles = join(home, ".openclaw", "agents", "fixture-agent"),
      profile = join(profiles, "symbolic"),
      admin = join(repo, ".git", "worktrees", basename(profile)),
      headFile = join(admin, "HEAD"),
      sentinel = join(home, "head-sentinel");
    await mkdir(profiles, { recursive: true });
    await runFixtureGit(["-C", repo, "worktree", "add", "-b", "topic/valid", profile, "HEAD"]);
    const inspect = async (mountProvider = mounts) => {
      const data = JSON.parse(
        await executeGitInventory(
          { ...options, json: true, redact: false },
          { mounts: mountProvider },
        ),
      ).data;
      return {
        data,
        row: data.repositories
          .flatMap((r: any) => r.worktrees?.entries ?? [])
          .find((r: any) => r.path === profile),
      };
    };
    for (const malformed of [
      "ref: refs/heads/../sentinel\n",
      "ref: refs/heads/.hidden\n",
      "ref: refs/heads/topic.lock\n",
      "ref: refs/heads/a//b\n",
      "ref: refs/heads/a@{x}\n",
      "ref: refs/heads/has space\n",
      "ref: refs/heads/a\\b\n",
      "ref: refs/heads/" + "a".repeat(1025) + "\n",
      "A".repeat(40) + "\n",
    ]) {
      await writeFile(headFile, malformed);
      expect((await inspect()).row.adminInspection).toMatchObject({
        status: "unknown",
        reason: "head-malformed",
      });
    }
    await writeFile(sentinel, "UNREADABLE_HEAD_SENTINEL_86c1");
    const traversalSentinel = join(repo, "a".repeat(40));
    await writeFile(traversalSentinel, "HEX_TRAVERSAL_SENTINEL_NEVER_READ");
    await writeFile(headFile, "ref: refs/heads/../../../../" + "a".repeat(40) + "\n");
    const traversalReads = vi.spyOn(projectFile, "readProjectFile");
    const traversal = await inspect();
    expect(traversal.row.adminInspection).toMatchObject({
      status: "unknown",
      reason: "head-malformed",
    });
    expect(traversalReads.mock.calls.some(([path]) => path === traversalSentinel)).toBe(false);
    expect(JSON.stringify(traversal.data)).not.toContain("HEX_TRAVERSAL_SENTINEL_NEVER_READ");
    traversalReads.mockRestore();
    await rm(headFile);
    await symlink(sentinel, headFile);
    const linked = await inspect();
    expect(linked.row.adminInspection).toMatchObject({
      status: "unknown",
      reason: "head-unavailable",
    });
    expect(JSON.stringify(linked.data)).not.toContain("UNREADABLE_HEAD_SENTINEL_86c1");
    await rm(headFile);
    await link(sentinel, headFile);
    expect((await inspect()).row.adminInspection).toMatchObject({
      status: "unknown",
      reason: "head-unavailable",
    });

    await rm(headFile);
    await writeFile(headFile, "ref: refs/heads/topic/valid\n");
    const originalRead = projectFile.readProjectFile;
    let armed = false,
      changed = false;
    vi.spyOn(projectFile, "readProjectFile").mockImplementation(async (path, device, limit) => {
      const value = await originalRead(path, device, limit);
      if (path === headFile && value && !armed) armed = true;
      if (path === join(admin, "commondir") && value && armed && !changed) {
        armed = false;
        changed = true;
        await writeFile(headFile, "ref: refs/heads/topic/replaced\n");
      }
      return value;
    });
    expect((await inspect()).row.adminInspection).toMatchObject({
      status: "unknown",
      reason: "admin-changed",
    });
    expect(changed).toBe(true);

    const root = "1 0 1:0 / / rw - ext4 /dev/fixture rw",
      foreignHeadMount = `2 0 2:0 / ${headFile} rw - ext4 /dev/head rw`,
      mountsWithHeadBoundary = async () =>
        parseStorageMounts("linux", `${root}\n${foreignHeadMount}`);
    vi.restoreAllMocks();
    expect((await inspect(mountsWithHeadBoundary)).row.adminInspection).toMatchObject({
      status: "unknown",
      reason: "head-unavailable",
    });
  });
  it("clears admin inspection on duplicate and cross-owner command conflicts", async () => {
    const { repo, home, parent, options } = await setup(),
      profile = join(home, ".openclaw", "agents", "fixture-agent", "shared"),
      secondRepo = join(parent, ".second");
    await mkdir(join(home, ".openclaw", "agents", "fixture-agent"), { recursive: true });
    await runFixtureGit(["-C", repo, "worktree", "add", "--detach", profile, "HEAD"]);
    await runFixtureGit(["init", "-b", "main", secondRepo]);
    await runFixtureGit(["-C", secondRepo, "commit", "--allow-empty", "-m", "fixture"]);
    const sameOwnerDuplicate = join(repo, ".git", "worktrees", "same-owner-duplicate");
    await mkdir(sameOwnerDuplicate, { recursive: true });
    await writeFile(join(sameOwnerDuplicate, "gitdir"), join(profile, ".git") + "\n");
    await writeFile(join(sameOwnerDuplicate, "commondir"), "../..\n");
    await writeFile(join(sameOwnerDuplicate, "HEAD"), "a".repeat(40) + "\n");
    const duplicate = join(secondRepo, ".git", "worktrees", "shared-admin");
    await mkdir(duplicate, { recursive: true });
    await writeFile(join(duplicate, "gitdir"), join(profile, ".git") + "\n");
    await writeFile(join(duplicate, "commondir"), "../..\n");
    await writeFile(join(duplicate, "HEAD"), "a".repeat(40) + "\n");
    const sameOwnerDuplicateHead = join(sameOwnerDuplicate, "HEAD");
    const projectReads = vi.spyOn(projectFile, "readProjectFile");
    const output = await executeGitInventory({ ...options, json: true, redact: false }, { mounts });
    const sameOwnerDuplicateHeadReads = projectReads.mock.calls
      .map(([path]) => path)
      .filter((path) => path === sameOwnerDuplicateHead);
    expect(sameOwnerDuplicateHeadReads).toEqual([]);
    const data = JSON.parse(output).data,
      rows = data.repositories
        .flatMap((r: any) => r.worktrees?.entries ?? [])
        .filter((r: any) => r.path === profile);
    expect(rows).toHaveLength(3);
    expect(rows.map((r: any) => r.adminInspection)).toEqual([
      {
        source: "admin-slot",
        authority: "observation-only",
        identity: "unverified",
        status: "unknown",
        reason: "conflicting-registration",
      },
      {
        source: "admin-slot",
        authority: "observation-only",
        identity: "unverified",
        status: "unknown",
        reason: "conflicting-registration",
      },
      {
        source: "admin-slot",
        authority: "observation-only",
        identity: "unverified",
        status: "unknown",
        reason: "conflicting-registration",
      },
    ]);
    expect(data.summary).toMatchObject({
      conflictingRegistrations: 3,
      detached: 0,
      attached: 0,
      unknownHeadMode: 0,
    });
    expect(rows.every((r: any) => r.detached === undefined)).toBe(true);
    expect(
      rows.every(
        (r: any) => r.presence === "withheld" && r.nativeReview === "retain" && r.prunable === null,
      ),
    ).toBe(true);
  });
  it("keeps protected lifecycle joins non-authoritative without a GitWorktreeRecord", async () => {
    const { repo, home, options } = await setup(),
      profile = join(home, ".openclaw", "agents", "fixture-agent", "lifecycle"),
      admin = join(repo, ".git", "worktrees", basename(profile));
    await mkdir(join(home, ".openclaw", "agents", "fixture-agent"), { recursive: true });
    await runFixtureGit(["-C", repo, "worktree", "add", "-b", "topic/lifecycle", profile, "HEAD"]);
    const head = (await runFixtureGit(["-C", repo, "rev-parse", "HEAD"])).stdout.trim(),
      gwtRow = {
        worktree: profile,
        state: "finished",
        checkout: "retained",
        retirement_state: "enrolled",
        generation: 2,
        finish_head: head,
        cancellation_head: null,
        branch: "refs/heads/topic/lifecycle",
        lock_reason: lock,
        pin_count: 0,
        has_intent: false,
        has_result: false,
        owner_count: 1,
        completed_count: 1,
        released_count: 1,
        cancelled_count: 0,
        owner_signoff: "released",
        identity: {
          root: home,
          repo: "example/project",
          checkout: { path: profile, dev: "1", ino: "2" },
          admin: { path: admin, dev: "1", ino: "3" },
          common: { path: join(repo, ".git"), dev: "1", ino: "4" },
          owner: { path: repo, dev: "1", ino: "5" },
        },
      },
      unmatchedPath = join(home, "unmatched-lifecycle-checkout"),
      projection = {
        schema: "gwt-finish-inventory.v1",
        source: "gwt finish-status --all --read-only --inventory-json",
        records: [
          gwtRow,
          {
            ...gwtRow,
            worktree: unmatchedPath,
            identity: {
              ...gwtRow.identity,
              checkout: { ...gwtRow.identity.checkout, path: unmatchedPath },
            },
          },
        ],
      };
    const output = await executeGitInventory(
      { ...options, gwtStatusStdin: true, json: true, redact: false },
      { mounts, input: input(projection) },
    );
    const data = JSON.parse(output).data,
      row = data.repositories
        .flatMap((r: any) => r.worktrees?.entries ?? [])
        .find((r: any) => r.path === profile);
    expect(row).toMatchObject({
      presence: "withheld",
      source: "admin-backlink",
      nativeListed: null,
      prunable: null,
      locked: null,
      nativeReview: "retain",
      lifecycle: "finished",
      ownerSignoff: "released",
      finishedEvidence: { signedHead: false, enrolledLock: false },
      adminInspection: {
        authority: "observation-only",
        identity: "unverified",
        status: "observed",
      },
    });
    expect(data.summary).toMatchObject({
      linkedRegistrations: 1,
      unresolved: 1,
      unmatchedGwtPaths: 1,
      finishedHeadAndRelease: 0,
      enrolledUnpinnedMatchingLock: 0,
      nativeCloseoutReview: 0,
    });
  });
  it("qualifies only exact enrolled identities and preserves an independent sibling when native listing is withheld", async () => {
    const { repo, home, options } = await setup(),
      root = join(home, "legacy"),
      path = join(root, "topic"),
      admin = join(repo, ".git", "worktrees", "topic");
    await runFixtureGit(["-C", repo, "worktree", "add", "-b", "topic", path, "HEAD"]);
    await runFixtureGit([
      "-C",
      repo,
      "remote",
      "add",
      "origin",
      "https://github.com/example/project.git",
    ]);
    await runFixtureGit(["-C", repo, "worktree", "lock", "--reason", lock, path]);
    const head = (await runFixtureGit(["-C", repo, "rev-parse", "HEAD"])).stdout.trim();
    const identify = async (path: string) => {
      const st = await lstat(path, { bigint: true });
      return { path, dev: String(st.dev), ino: String(st.ino) };
    };
    const row = {
      worktree: path,
      state: "finished",
      checkout: "retained",
      retirement_state: "enrolled",
      generation: 2,
      finish_head: head,
      cancellation_head: null,
      branch: "refs/heads/topic",
      lock_reason: lock,
      pin_count: 0,
      has_intent: false,
      has_result: false,
      owner_count: 1,
      completed_count: 1,
      released_count: 1,
      cancelled_count: 0,
      owner_signoff: "released",
      identity: {
        root,
        repo: "example/project",
        checkout: await identify(path),
        admin: await identify(admin),
        common: await identify(join(repo, ".git")),
        owner: await identify(repo),
      },
    };
    const census = (projection: unknown) =>
      inventoryGitOwners(
        { ...options, worktreeRoot: [root], gwtStatusStdin: true, looseObjects: true },
        { mounts, input: input(projection) },
      );
    const projected = (r: unknown) => ({
      schema: "gwt-finish-inventory.v1",
      source: "gwt finish-status --all --read-only --inventory-json",
      records: [r],
    });
    await expect(census({ ...projected(row), ledger: "absent" })).rejects.toThrow(
      "gwt-finish-inventory.v1",
    );
    afterLooseScan(() => writeFile(join(repo, ".git", "FETCH_HEAD"), "unrelated update"));
    expect((await census(projected(row))).data.summary).toMatchObject({
      gwtLedger: null,
      nativeCloseoutReview: 1,
    });
    const broken = join(repo, ".git", "worktrees", "malformed");
    await mkdir(broken);
    await writeFile(join(broken, "gitdir"), "invalid");
    const fallback = (await census(projected(row))).data;
    expect(fallback.summary).toMatchObject({
      linkedRegistrations: 1,
      nativeListedRegistrations: 0,
      adminBacklinkOnly: 1,
      reciprocal: 1,
    });
    const healthy = fallback.repositories[0]?.worktrees;
    expect(healthy?.entries.find((r) => r.path === path)).toMatchObject({
      presence: "reciprocal",
      source: "admin-backlink",
      nativeReview: "review-native-closeout",
      checkoutDevice: "same-as-common",
    });
    afterLooseScan(async () => {
      await writeFile(join(admin, "locked"), "replacement");
      await writeFile(join(repo, ".git", "ORIG_HEAD"), head);
    });
    const changed = (await census(projected(row))).data;
    expect(changed.summary.nativeCloseoutReview).toBe(0);
    expect(changed.repositories[0]?.worktrees?.entries[0]).not.toHaveProperty("checkoutDevice");
    await writeFile(join(admin, "locked"), lock + "\n");
    const marker = await readFile(join(path, ".git"));
    afterLooseScan(() => writeFile(join(path, ".git"), "gitdir: ../foreign\n"));
    const rebound = (await census(projected(row))).data.repositories[0]?.worktrees?.entries[0];
    expect(rebound?.nativeReview).toBe("binding-mismatch");
    expect(rebound).not.toHaveProperty("checkoutDevice");
    await writeFile(join(path, ".git"), marker);
    for (const replacement of [
      { ...row, finish_head: "0".repeat(40) },
      { ...row, has_intent: true },
      { ...row, lock_reason: lock + "x" },
      { ...row, released_count: 0 },
      {
        ...row,
        identity: {
          ...row.identity,
          checkout: { ...row.identity.checkout, ino: "9007199254740993" },
        },
      },
    ]) {
      const stale = (await census(projected(replacement))).data;
      expect(stale.summary.nativeCloseoutReview).toBe(0);
      expect(stale.repositories[0]?.worktrees?.entries[0]?.checkoutDevice).toBe("same-as-common");
    }
    expect(
      (
        await census([
          {
            worktree: path,
            state: "finished",
            checkout: "retained",
            retirement_state: "enrolled",
            pins: [],
            owners: [{ owner: "fixture", completed: 1 }],
            released_owners: ["fixture"],
          },
        ])
      ).data.summary,
    ).toMatchObject({
      gwtEvidence: "legacy-signoff-only",
      gwtLedger: null,
      nativeCloseoutReview: null,
    });
  });
  it("preserves known owners and withholds pair conclusions when the shared file budget ends", async () => {
    const { repo, parent, options } = await setup();
    for (let i = 0; i < 70; i++) {
      const bare = join(parent, "bare-" + i);
      await mkdir(join(bare, "objects", "pack"), { recursive: true });
      await mkdir(join(bare, "refs", "heads"), { recursive: true });
      await writeFile(join(bare, "HEAD"), "ref: refs/heads/main\n");
      await writeFile(join(bare, "config"), "[core]\n\tbare = true\n");
    }
    await writeFile(join(repo, ".git", "objects", "pack", "tmp_pack_first"), "bytes");
    await symlink(repo, join(parent, "alias"));
    const { data, status } = await inventoryGitOwners({ ...options, maxEntries: "1" }, { mounts });
    expect(data.summary.commonStores).toBe(71);
    expect(data.summary.partialOwners).toBeGreaterThan(0);
    expect(status).toBe("degraded");
    expect(data.bounds.entriesObserved).toBe(1);
    expect(data.repoRoots[0]?.excluded).toBe(1);
    expect(
      data.repositories.find((r) => r.path === repo)?.packs?.pairs.packWithoutIndex,
    ).toBeNull();
    expect(data.repositories.find((r) => r.path === repo)?.packs?.promisorPairs).toBeNull();
    for (const bad of ["0", "-1", "1e6", "5000001"])
      await expect(inventoryGitOwners({ ...options, maxEntries: bad }, { mounts })).rejects.toThrow(
        "--max-entries",
      );
  });
});
