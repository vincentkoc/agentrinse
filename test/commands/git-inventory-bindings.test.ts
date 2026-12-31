import type { BigIntStats } from "node:fs";
import { lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inventoryGitOwners, executeGitInventory } from "../../src/commands/git-inventory.js";
import { commandEnvelopeSchema } from "../../src/contracts/output.js";
import { parseStorageMounts } from "../../src/core/storage-mounts.js";
import {
  gwtDirectoryBindings,
  gitLifecycleInput,
  type CurrentRegistration,
} from "../../src/rules/git/inventory-lifecycle.js";
import * as observations from "../../src/core/storage-observation.js";
import * as loose from "../../src/rules/git/inventory-loose.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";
import { runFixtureGit } from "../helpers/git.js";

const input = (value: unknown) =>
  (async function* () {
    yield Buffer.from(JSON.stringify(value));
  })();
const projected = (records: unknown[]) => ({
  schema: "gwt-finish-inventory.v1",
  source: "gwt finish-status --all --read-only --inventory-json",
  ledger: "present",
  records,
});
const keys = ["checkout", "admin", "common", "owner"] as const;
const mounts = async () => parseStorageMounts("linux", "1 0 1:0 / / rw - ext4 /dev/fixture rw");
async function snapshot(root: string): Promise<string[]> {
  const entries: string[] = [];
  async function visit(path: string) {
    const stats = await lstat(path, { bigint: true });
    entries.push(
      `${path}\0${stats.dev}:${stats.ino}:${stats.mode}:${stats.size}:${stats.mtimeNs}:${stats.ctimeNs}`,
    );
    if (stats.isDirectory()) {
      for (const name of (await readdir(path)).sort()) await visit(join(path, name));
    } else if (stats.isFile()) entries.push((await readFile(path)).toString("base64"));
  }
  await visit(root);
  return entries;
}
async function setup() {
  const home = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-bindings-")));
  const owner = join(home, "owner"),
    root = join(home, "linked"),
    checkout = join(root, "topic");
  await mkdir(root);
  await runFixtureGit(["init", "-b", "main", owner]);
  await runFixtureGit(["-C", owner, "commit", "--allow-empty", "-m", "fixture"]);
  await runFixtureGit([
    "-C",
    owner,
    "remote",
    "add",
    "origin",
    "https://github.com/example/project.git",
  ]);
  await runFixtureGit(["-C", owner, "worktree", "add", "-b", "topic", checkout, "HEAD"]);
  const lock = "gwt-finish.v2:11223344-1234-1234-1234-123456789abc";
  await runFixtureGit(["-C", owner, "worktree", "lock", "--reason", lock, checkout]);
  const head = (await runFixtureGit(["-C", owner, "rev-parse", "HEAD"])).stdout.trim();
  const common = join(owner, ".git"),
    admin = join(common, "worktrees", "topic");
  const identify = async (path: string) => {
    const stats = await lstat(path, { bigint: true });
    return { path, dev: String(stats.dev), ino: String(stats.ino) };
  };
  const row = {
    worktree: checkout,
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
      checkout: await identify(checkout),
      admin: await identify(admin),
      common: await identify(common),
      owner: await identify(owner),
    },
  };
  const current: CurrentRegistration = {
    owner,
    common,
    admin,
    repo: "example/project",
    roots: [root],
    record: {
      path: checkout,
      head,
      branch: row.branch,
      locked: lock,
      detached: false,
      bare: false,
    },
    checkoutStats: await lstat(checkout, { bigint: true }),
    adminStats: await lstat(admin, { bigint: true }),
    commonStats: await lstat(common, { bigint: true }),
    ownerStats: await lstat(owner, { bigint: true }),
  };
  const options = {
    home,
    repo: [owner],
    repoRoot: [],
    worktreeRoot: [root],
    gwtStatusStdin: true,
    looseObjects: true,
  };
  const census = (value: unknown) => inventoryGitOwners(options, { mounts, input: input(value) });
  const deviceOnly = structuredClone(row);
  for (const key of keys) deviceOnly.identity[key].dev = String(BigInt(row.identity[key].dev) + 1n);
  return { home, owner, checkout, admin, row, current, deviceOnly, options, census };
}

describe("GWT directory binding observations", () => {
  afterEach(() => vi.restoreAllMocks());

  it("requires complete unambiguous evidence and a bijection within each registration", async () => {
    const { row, deviceOnly, checkout, current } = await setup();
    const compare = async (saved: unknown, now = current) =>
      gwtDirectoryBindings(await gitLifecycleInput(input(projected([saved]))), checkout, now);
    expect(await compare(row)).toBe("same");
    expect(await compare(deviceOnly)).toBe("device-only-difference");
    for (const key of keys) {
      for (const field of ["path", "ino"] as const) {
        const changed = structuredClone(deviceOnly);
        changed.identity[key][field] =
          field === "path"
            ? join(row.identity[key].path, "other")
            : String(BigInt(row.identity[key].ino) + 1n);
        expect(await compare(changed)).toBe("other-mismatch");
      }
      for (const value of [
        null,
        {},
        { ...row.identity[key], ino: "0" },
        { ...row.identity[key], ino: "01" },
        { ...row.identity[key], dev: "01" },
        { ...row.identity[key], path: row.identity[key].path + "/.." },
        { ...row.identity[key], path: row.identity[key].path + "\0" },
      ])
        expect(await compare({ ...row, identity: { ...row.identity, [key]: value } })).toBe(
          "unknown",
        );
    }
    for (const value of [
      { ...projected([row]), ledger: undefined },
      projected([row, row]),
      projected([]),
      [],
    ])
      expect(gwtDirectoryBindings(await gitLifecycleInput(input(value)), checkout, current)).toBe(
        "unknown",
      );
    expect(gwtDirectoryBindings(await gitLifecycleInput(), checkout, current)).toBe("unknown");
    const differentSaved = structuredClone(row);
    differentSaved.identity.admin.dev = String(BigInt(row.identity.admin.dev) + 2n);
    expect(await compare(differentSaved)).toBe("unknown");
    const withDevice = (stats: BigIntStats, dev: bigint): BigIntStats =>
      Object.assign(Object.create(stats), { dev });
    const splitCurrent = {
      ...current,
      adminStats: withDevice(current.adminStats, current.adminStats.dev + 3n),
    };
    expect(await compare(row, splitCurrent)).toBe("unknown");
    expect(await compare(differentSaved, splitCurrent)).toBe("device-only-difference");
    const anotherMapping = structuredClone(deviceOnly);
    for (const key of keys)
      anotherMapping.identity[key].dev = String(BigInt(row.identity[key].dev) + 4n);
    expect(await compare(anotherMapping)).toBe("device-only-difference");
  });

  it("reports counts and the existing v1 envelope without changing native decisions or disclosing identities", async () => {
    const { home, row, deviceOnly, options, census } = await setup();
    const before = await snapshot(home);
    const changed = structuredClone(row);
    changed.identity.checkout.ino = String(BigInt(changed.identity.checkout.ino) + 1n);
    for (const [saved, comparison, grade] of [
      [row, "same", "review-native-closeout"],
      [deviceOnly, "device-only-difference", "identity-mismatch"],
      [changed, "other-mismatch", "identity-mismatch"],
      [{ ...deviceOnly, has_intent: true }, "device-only-difference", "retain"],
      [
        { ...deviceOnly, finish_head: "0".repeat(40) },
        "device-only-difference",
        "finish-head-mismatch",
      ],
    ] as const) {
      const report = await census(projected([saved]));
      expect(report.status).toBe("ok");
      expect(report.data.repositories[0]?.worktrees?.entries[0]).toMatchObject({
        gwtDirectoryBindings: comparison,
        nativeReview: grade,
        checkoutDevice: "same-as-common",
      });
      expect(report.data.summary.gwtDirectoryBindings.registrations).toBe(1);
      expect(
        Object.values(report.data.summary.gwtDirectoryBindings)
          .slice(1)
          .reduce((a, b) => a + b, 0),
      ).toBe(1);
      expect(report.data.reclaimableBytes).toBeNull();
      expect(report.data.holderStatus).toBe("not-inspected");
    }
    const report = async (json: boolean) =>
      executeGitInventory(
        { ...options, json, redact: true },
        { mounts, input: input(projected([deviceOnly])) },
      );
    const redacted = await report(true),
      parsed = JSON.parse(redacted);
    expect(commandEnvelopeSchema.safeParse(parsed).success).toBe(true);
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.data.summary.gwtDirectoryBindings).toEqual({
      registrations: 1,
      same: 0,
      deviceOnlyDifference: 1,
      otherMismatch: 0,
      unknown: 0,
    });
    expect(redacted).not.toContain(home);
    expect(redacted).not.toMatch(/"(?:dev|ino)"\s*:/u);
    expect(await report(false)).toContain(
      "1 device-only difference, 0 other mismatch, 0 unknown. These observations do not establish device continuity or authorize cleanup.",
    );
    for (const value of [
      { ...projected([row]), ledger: undefined },
      projected([row, row]),
      projected([]),
      [],
    ]) {
      const result = await census(value);
      expect(result.data.summary.gwtDirectoryBindings).toEqual({
        registrations: 1,
        same: 0,
        deviceOnlyDifference: 0,
        otherMismatch: 0,
        unknown: 1,
      });
    }
    expect(await snapshot(home)).toEqual(before);
    expect(
      await executeGitInventory({ ...options, gwtStatusStdin: false }, { mounts }),
    ).not.toContain("Compared GWT directory bindings");
  });

  it("retains an observed transient drift after the directory binding recovers", async () => {
    const { row, current, census } = await setup();
    const same = observations.sameDirectoryBinding;
    let injected = false;
    vi.spyOn(observations, "sameDirectoryBinding").mockImplementation((first, second) => {
      if (
        !injected &&
        first.dev === current.checkoutStats.dev &&
        first.ino === current.checkoutStats.ino
      ) {
        injected = true;
        return false;
      }
      return same(first, second);
    });
    const report = await census(projected([row]));
    expect(injected).toBe(true);
    expect(report.data.repositories[0]?.worktrees?.entries[0]).toMatchObject({
      gwtDirectoryBindings: "unknown",
      nativeReview: "review-native-closeout",
    });
    expect(report.data.repositories[0]?.worktrees?.entries[0]).not.toHaveProperty("checkoutDevice");
  });

  it.each(["missing", "withheld", "duplicate"])(
    "keeps %s directory evidence unknown",
    async (kind) => {
      const { checkout, owner, row, census } = await setup();
      if (kind === "missing") await rm(checkout, { recursive: true });
      else if (kind === "withheld") await writeFile(join(checkout, ".git"), "gitdir: ../foreign\n");
      else {
        const duplicate = join(owner, ".git", "worktrees", "duplicate");
        await mkdir(duplicate);
        await writeFile(join(duplicate, "gitdir"), join(checkout, ".git") + "\n");
        await writeFile(join(duplicate, "commondir"), "../..\n");
        await writeFile(join(duplicate, "HEAD"), row.finish_head + "\n");
      }
      const { data } = await census(projected([row]));
      expect(data.summary.gwtDirectoryBindings.unknown).toBe(
        data.summary.gwtDirectoryBindings.registrations,
      );
      expect(data.summary.gwtDirectoryBindings.unknown).toBeGreaterThan(0);
    },
  );

  it.each(["locked", "marker"])(
    "withholds a changed %s without changing earlier native grades or device observations",
    async (kind) => {
      const { row, deviceOnly, checkout, admin, census } = await setup();
      const path = kind === "locked" ? join(admin, "locked") : join(checkout, ".git");
      const bytes = await readFile(path);
      for (const saved of [
        deviceOnly,
        { ...row, has_intent: true },
        { ...row, finish_head: "0".repeat(40) },
      ]) {
        const original = await census(projected([saved]));
        const scan = loose.inventoryLooseObjects;
        const spy = vi
          .spyOn(loose, "inventoryLooseObjects")
          .mockImplementationOnce(async (...args) => {
            const observed = await scan(...args);
            await writeFile(path, "changed-binding\n");
            return observed;
          });
        const changed = await census(projected([saved]));
        spy.mockRestore();
        expect(changed.status).toBe(original.status);
        expect(changed.data.repositories[0]?.worktrees?.entries[0]).toMatchObject({
          gwtDirectoryBindings: "unknown",
          nativeReview: original.data.repositories[0]?.worktrees?.entries[0]?.nativeReview,
          checkoutDevice: "same-as-common",
        });
        await writeFile(path, bytes);
      }
    },
  );
});
