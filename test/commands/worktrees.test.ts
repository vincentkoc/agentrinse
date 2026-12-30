import fs, {
  copyFile,
  lstat,
  mkdir,
  realpath,
  rename,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import { afterEach, describe, expect, it, vi } from "vitest";

import * as gitCommand from "../../src/adapters/git/inventory-command.js";
import * as worktreeAdmin from "../../src/adapters/git/worktree-admin-size.js";
import * as projectFile from "../../src/core/project-file.js";
import { executeWorktreesCommand, inventoryWorktrees } from "../../src/commands/worktrees.js";
import {
  readGwtStatus,
  lifecycleFor,
  ownerSignoffFor,
} from "../../src/commands/worktree-lifecycle.js";
import {
  checkoutAge,
  linkedCheckoutEvidence,
  linkedCheckoutSummary,
} from "../../src/rules/git/checkout-age.js";
import { executeGitInventory } from "../../src/commands/git-inventory.js";
import { runFixtureGit } from "../helpers/git.js";

const homes: string[] = [];
async function fixture() {
  const home = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-worktrees-")));
  homes.push(home);
  return home;
}
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await Promise.all(homes.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

const input = (rows: unknown) => Readable.from([Buffer.from(JSON.stringify(rows))]);
const projection = {
  schema: "gwt-finish-inventory.v1",
  source: "gwt finish-status --all --read-only --inventory-json",
};
const compactGwt = (...records: unknown[]) => input({ ...projection, ledger: "present", records });
const status = (worktree: string, state = "finished") => ({
  worktree,
  state,
  checkout: "retained",
  retirement_state: "enrolled",
  pins: [],
  owners: [{ owner: "test-owner", completed: 1 }],
  released_owners: ["test-owner"],
});

describe("worktree inventory", () => {
  it("accepts an empty compact GWT inventory through worktrees stdin", async () => {
    const home = await fixture();
    const root = join(home, "managed");
    await mkdir(root);
    const options = { home, root: [root], repo: [], json: true, gwtStatusStdin: true };
    const json = await executeWorktreesCommand(options, { input: compactGwt() });
    expect(JSON.parse(json)).toMatchObject({
      status: "ok",
      data: {
        entries: [],
        roots: [{ path: root, status: "available" }],
        summary: {
          gwtEvidence: "inventory-v1",
          gwtLedger: "present",
          gwtPathCoverage: {
            suppliedPaths: 0,
            representedPaths: 0,
            unrepresentedSelectedPaths: 0,
            outsideSelectedPaths: 0,
          },
          nativeCloseoutReviewBasis: "inventory-v1-display-only",
          nativeCloseoutReview: 0,
        },
      },
    });
    const legacy = await inventoryWorktrees(options, { input: input([]) });
    expect(legacy.summary.gwtLedger).toBeNull();
    expect(legacy.summary.gwtPathCoverage).toEqual(JSON.parse(json).data.summary.gwtPathCoverage);
    const notSupplied = await inventoryWorktrees({ ...options, gwtStatusStdin: false });
    expect(notSupplied.summary.gwtLedger).toBeNull();
    expect(notSupplied.summary.gwtPathCoverage).toBeNull();
  });

  it("distinguishes an absent GWT ledger from zero paths without discarding the scan", async () => {
    const home = await fixture();
    const root = join(home, "managed");
    await mkdir(root);
    const options = { home, root: [root], repo: [], redact: true, gwtStatusStdin: true };
    const report = (ledger: unknown, json = true) =>
      executeWorktreesCommand(
        { ...options, json },
        { input: input({ ...projection, ledger, records: [] }) },
      );
    const absent = JSON.parse(await report("absent"));
    expect(absent.status).toBe("degraded");
    expect(absent.data.roots[0].status).toBe("available");
    expect(absent.data.summary).toMatchObject({
      gwtEvidence: "inventory-v1",
      gwtLedger: "absent",
      gwtPathCoverage: { suppliedPaths: 0 },
    });
    expect(await report("absent", false)).toContain("Ledger absent");
    expect(JSON.parse(await report(undefined)).data.summary.gwtLedger).toBeNull();
    for (const invalid of [null, false, "unknown"]) {
      await expect(report(invalid)).rejects.toThrow("gwt-finish-inventory.v1");
    }
  });

  it.each(["legacy", "compact"])(
    "accounts for every unique %s GWT path without expanding selection or exposing omitted paths",
    async (mode) => {
      const home = await fixture();
      const root = join(home, "managed");
      const group = join(root, "group");
      const present = join(group, "present");
      const missing = join(group, "missing");
      const historical = join(group, "historical");
      const deep = join(group, "deeper", "still-deeper", "task");
      const absent = join(home, "absent");
      const linked = join(home, "linked");
      const foreign = join(home, "foreign");
      const outside = join(home, "managed-other", "task");
      await mkdir(present, { recursive: true });
      await mkdir(foreign);
      await symlink(foreign, linked, "dir");
      const rows = [
        status(present, "active"),
        status(present, "active"),
        status(missing),
        { ...status(historical), checkout: "removed", retirement_state: "removed" },
        ...[root, deep, join(absent, "task"), join(linked, "task"), outside].map((path) =>
          status(path),
        ),
      ];
      const readInput = () =>
        mode === "legacy"
          ? input(rows)
          : compactGwt(
              ...rows.map((row) => ({
                ...row,
                generation: null,
                finish_head: null,
                cancellation_head: null,
                branch: null,
                lock_reason: null,
                pin_count: 0,
                has_intent: null,
                has_result: null,
                owner_count: null,
                completed_count: null,
                released_count: null,
                cancelled_count: null,
                owner_signoff: "unknown",
                identity: null,
              })),
            );
      const options = {
        home,
        root: [root, group, absent, linked, root],
        repo: [],
        gwtStatusStdin: true,
      };
      const baseline = await inventoryWorktrees({ ...options, gwtStatusStdin: false });
      const report = await inventoryWorktrees(options, { input: readInput() });
      const coverage = {
        suppliedPaths: 8,
        representedPaths: 3,
        unrepresentedSelectedPaths: 4,
        outsideSelectedPaths: 1,
      };
      expect(report.summary.gwtPathCoverage).toEqual(coverage);
      expect(report.roots).toEqual(baseline.roots);
      expect(report.entries.map((entry) => entry.path)).toEqual([historical, missing, present]);
      expect(report.entries.find((entry) => entry.path === present)?.lifecycle).toBe("unresolved");
      expect(report.entries.find((entry) => entry.path === historical)?.disposition).toBe(
        "recorded-removed",
      );
      expect(report.entries.find((entry) => entry.path === missing)?.kind).toBe("missing");
      for (const redact of [false, true]) {
        for (const json of [false, true]) {
          const output = await executeWorktreesCommand(
            { ...options, json, redact },
            { input: readInput() },
          );
          expect(output).not.toContain(outside);
          expect(output).not.toContain(deep);
          expect(output).not.toContain(foreign);
          if (redact) expect(output).not.toContain(home);
          if (json) {
            expect(JSON.parse(output).status).toBe("degraded");
            expect(JSON.parse(output).data.summary.gwtPathCoverage).toEqual(coverage);
          } else {
            expect(output).toContain(
              "GWT path coverage: 8 supplied, 3 represented, 4 unrepresented under selected roots, 1 outside selected roots.",
            );
          }
        }
      }
    },
  );

  it("keeps an intentionally scoped empty scan ok while accounting for outside GWT input", async () => {
    const home = await fixture();
    const root = join(home, "selected");
    await mkdir(root);
    const outside = join(home, "other", "task");
    const result = JSON.parse(
      await executeWorktreesCommand(
        { home, root: [root], repo: [], json: true, gwtStatusStdin: true },
        { input: input([status(outside)]) },
      ),
    );
    expect(result.status).toBe("ok");
    expect(result.data.entries).toEqual([]);
    expect(result.data.summary.gwtPathCoverage).toEqual({
      suppliedPaths: 1,
      representedPaths: 0,
      unrepresentedSelectedPaths: 0,
      outsideSelectedPaths: 1,
    });
    expect(JSON.stringify(result)).not.toContain(outside);
  });

  it("reports compact GWT evidence for a rechecked linked checkout within scope", async () => {
    const home = await fixture();
    const root = join(home, ".codex", "worktrees");
    const project = join(root, "group");
    const checkout = join(project, "task");
    const owner = join(home, "owner");
    const common = join(owner, ".git");
    const lock = "gwt-finish.v2:00000000-0000-0000-0000-000000000000";
    await runFixtureGit(["init", "-b", "main", owner]);
    await runFixtureGit(["-C", owner, "commit", "--allow-empty", "-m", "initial"]);
    await runFixtureGit([
      "-C",
      owner,
      "worktree",
      "add",
      "--lock",
      "--reason",
      lock,
      "-b",
      "task",
      checkout,
    ]);
    const head = (await runFixtureGit(["-C", checkout, "rev-parse", "HEAD"])).stdout.trim();
    const admin = (
      await runFixtureGit(["-C", checkout, "rev-parse", "--absolute-git-dir"])
    ).stdout.trim();
    const directoryId = async (path: string) => {
      const { dev, ino } = await lstat(path, { bigint: true });
      return { path, dev: dev.toString(), ino: ino.toString() };
    };
    const row = {
      worktree: checkout,
      state: "finished",
      checkout: "retained",
      retirement_state: "enrolled",
      generation: 2,
      finish_head: head,
      cancellation_head: null,
      branch: "refs/heads/task",
      lock_reason: lock,
      pin_count: 0,
      has_intent: false,
      has_result: false,
      owner_count: 2,
      completed_count: 2,
      released_count: 2,
      cancelled_count: 0,
      owner_signoff: "released",
      identity: {
        root,
        repo: "fixture/private-identity",
        checkout: await directoryId(checkout),
        admin: await directoryId(admin),
        common: await directoryId(common),
        owner: await directoryId(owner),
      },
    };
    const historical = join(project, "gone");
    const outOfScope = join(home, "other", "task");
    const options = { home, root: [root], repo: [], json: true, gwtStatusStdin: true };
    const report = (...records: unknown[]) =>
      executeWorktreesCommand(options, { input: compactGwt(...records) });
    const json = await report(
      row,
      { ...row, worktree: historical, checkout: "removed", retirement_state: "removed" },
      { ...row, worktree: outOfScope },
    );
    const { data } = JSON.parse(json);
    expect(data.entries).toHaveLength(2);
    expect(data.entries).toContainEqual(
      expect.objectContaining({
        path: checkout,
        kind: "registered-linked",
        detached: false,
        lifecycle: "finished",
        ownerSignoff: "released",
        projectedOwners: { owners: 2, completed: 2, released: 2, cancelled: 0 },
        finishedEvidence: { signedHead: true, enrolledLock: true },
        disposition: "retain",
      }),
    );
    expect(data.entries).toContainEqual(
      expect.objectContaining({
        path: historical,
        kind: "missing",
        disposition: "recorded-removed",
      }),
    );
    expect(data.summary).toMatchObject({
      gwtEvidence: "inventory-v1",
      nativeCloseoutReview: 0,
      unreportedGwtLocks: 0,
      historicalMissing: 1,
      gwtPathCoverage: {
        suppliedPaths: 3,
        representedPaths: 2,
        unrepresentedSelectedPaths: 0,
        outsideSelectedPaths: 1,
      },
    });
    expect(json).not.toContain("private-identity");
    expect(json).not.toContain(outOfScope);

    const unreported = JSON.parse(await report());
    expect(unreported.status).toBe("ok");
    expect(unreported.data.summary).toMatchObject({
      unreportedGwtLocks: 1,
      gwtPathCoverage: {
        suppliedPaths: 0,
        representedPaths: 0,
        unrepresentedSelectedPaths: 0,
        outsideSelectedPaths: 0,
      },
    });
    expect(unreported.data.entries[0]).toMatchObject({
      kind: "registered-linked",
      gwtLock: true,
      lifecycle: "unreported",
      disposition: "retain",
    });
    for (const redact of [false, true]) {
      const absent = JSON.parse(
        await executeWorktreesCommand(
          { ...options, redact },
          { input: input({ ...projection, ledger: "absent", records: [] }) },
        ),
      );
      expect(absent.status).toBe("degraded");
      expect(absent.data.summary).toMatchObject({ gwtLedger: "absent", unreportedGwtLocks: 1 });
      expect(absent.data.entries[0]).toMatchObject({
        kind: "registered-linked",
        lifecycle: "unreported",
        gwtLock: true,
        disposition: "retain",
      });
    }
    for (const gwtStatusStdin of [false, true]) {
      const provisional = await inventoryWorktrees(
        { ...options, gwtStatusStdin },
        { input: input([]) },
      );
      expect(provisional.summary.unreportedGwtLocks).toBeNull();
    }
    for (const json of [false, true]) {
      const output = await executeWorktreesCommand(
        { ...options, json, redact: true },
        { input: compactGwt() },
      );
      expect(output).not.toContain(home);
      expect(output).not.toContain(lock);
      if (json) expect(JSON.parse(output).data.summary.unreportedGwtLocks).toBe(1);
      else expect(output).toContain("Unreported GWT locks 1. Concurrent creation can cause this.");
    }

    const duplicate = JSON.parse(await report(row, row)).data;
    expect(duplicate.summary.unreportedGwtLocks).toBe(0);
    expect(duplicate.summary.gwtPathCoverage).toEqual({
      suppliedPaths: 1,
      representedPaths: 1,
      unrepresentedSelectedPaths: 0,
      outsideSelectedPaths: 0,
    });
    const ambiguous = duplicate.entries[0];
    expect(ambiguous).toMatchObject({
      lifecycle: "unresolved",
      ownerSignoff: "unknown",
      finishedEvidence: { signedHead: false, enrolledLock: false },
      disposition: "retain",
    });
    expect(ambiguous).not.toHaveProperty("projectedOwners");

    const git = gitCommand.inventoryGit;
    const headProbe = vi.spyOn(gitCommand, "inventoryGit").mockImplementation(async (...args) => {
      if (args[0] === checkout && args[1].includes("--symbolic-full-name")) {
        return `${"0".repeat(40)}\nrefs/heads/task\n`;
      }
      return git(...args);
    });
    const uncertain = JSON.parse(await report(row)).data.entries[0];
    expect(uncertain).not.toHaveProperty("finishedEvidence");
    expect(uncertain.disposition).toBe("retain");

    for (const invalid of [
      { ...row, worktree: checkout + "/." },
      { ...row, owner_count: -1 },
    ]) {
      await expect(report(invalid)).rejects.toThrow("gwt-finish-inventory.v1");
    }
    headProbe.mockRestore();
    await runFixtureGit(["-C", owner, "worktree", "unlock", checkout]);
    for (const unrelatedLock of [false, true]) {
      if (unrelatedLock)
        await runFixtureGit([
          "-C",
          owner,
          "worktree",
          "lock",
          "--reason",
          "fixture-other-owner",
          checkout,
        ]);
      const ordinary = JSON.parse(await report()).data;
      expect(ordinary.entries[0]).toMatchObject({
        kind: "registered-linked",
        locked: unrelatedLock,
        gwtLock: false,
        lifecycle: "unreported",
        disposition: "retain",
      });
      expect(ordinary.summary.unreportedGwtLocks).toBe(0);
    }
  });

  it("leaves an external checkout unresolved when its parent lookup outlasts discovery", async () => {
    const home = await fixture();
    const owner = join(home, "owner");
    const root = join(home, "managed");
    const parent = join(home, "external");
    const checkout = join(parent, "checkout");
    await mkdir(root);
    await mkdir(parent);
    await runFixtureGit(["init", "-b", "main", owner]);
    await runFixtureGit(["-C", owner, "commit", "--allow-empty", "-m", "initial"]);
    await runFixtureGit(["-C", owner, "worktree", "add", "--detach", checkout]);

    const deadline = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(deadline.signal);
    const resolvePath = fs.realpath;
    const lookup = vi.spyOn(fs, "realpath").mockImplementation((...args) => {
      const pending = resolvePath(...args);
      if (args[0] === parent) deadline.abort();
      return pending;
    });
    const stat = vi.spyOn(fs, "lstat");
    syncBuiltinESMExports();
    try {
      const report = await inventoryWorktrees(
        { home, root: [root], repo: [owner] },
        { environment: {} },
      );
      expect(deadline.signal.aborted).toBe(true);
      expect(stat.mock.calls.map(([path]) => path)).not.toContain(checkout);
      expect(report.externalRegistrations).toEqual([
        { path: checkout, ownerRepository: owner, presence: "unresolved" },
      ]);
    } finally {
      stat.mockRestore();
      lookup.mockRestore();
      syncBuiltinESMExports();
    }
  });

  it("retains partial results when the worktree discovery deadline expires", async () => {
    const home = await fixture();
    const repo = join(home, "repo");
    const root = join(home, "a-managed");
    const later = join(home, "z-managed");
    const checked = join(root, "checked");
    const unverified = join(root, "unverified");
    await runFixtureGit(["init", "-b", "main", repo]);
    await runFixtureGit(["-C", repo, "commit", "--allow-empty", "-m", "initial"]);
    await runFixtureGit(["-C", repo, "worktree", "add", "--detach", checked]);
    await runFixtureGit(["-C", repo, "worktree", "add", "--detach", unverified]);
    await rename(unverified, join(home, "previous"));
    await mkdir(later);

    const deadline = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(deadline.signal);
    const run = gitCommand.inventoryGit;
    vi.spyOn(gitCommand, "inventoryGit").mockImplementation(async (...args) => {
      const result = await run(...args);
      if (args[0] === checked && args[1].includes("--symbolic-full-name")) deadline.abort();
      return result;
    });

    const result = JSON.parse(
      await executeWorktreesCommand({ home, root: [later, root], repo: [], json: true }),
    );
    expect(deadline.signal.aborted).toBe(true);
    expect(result.status).toBe("degraded");
    expect(result.data.roots).toEqual([
      { path: root, status: "available" },
      { path: later, status: "incomplete" },
    ]);
    expect(result.data.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: checked, kind: "registered-linked", detached: true }),
        expect.objectContaining({
          path: unverified,
          kind: "unresolved",
          unresolvedReason: "inspection-incomplete",
          disposition: "retain",
        }),
      ]),
    );
    expect(result.data.problems).toEqual(
      expect.arrayContaining([
        { path: later, code: "WORKTREE_ROOT_INCOMPLETE" },
        { path: unverified, code: "WORKTREE_INSPECTION_INCOMPLETE" },
      ]),
    );
  });

  it.each([
    ["worktrees", "replacement"],
    ["worktrees", "symlink"],
    ["worktrees", "missing"],
    ["git-inventory", "replacement"],
    ["git-inventory", "symlink"],
    ["git-inventory", "missing"],
  ] as const)("keeps %s age unknown after leaf %s during verification", async (command, change) => {
    const home = await fixture();
    const repo = join(home, "repo");
    const root = join(home, "managed");
    const checkout = join(root, "task");
    const previous = join(home, "previous");
    await runFixtureGit(["init", "-b", "main", repo]);
    await runFixtureGit(["-C", repo, "commit", "--allow-empty", "-m", "initial"]);
    await runFixtureGit(["-C", repo, "worktree", "add", "--detach", checkout]);
    const before = await lstat(checkout, { bigint: true });
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 49 * 3_600_000 });
    let changed = false;
    const replace = async () => {
      if (changed) return;
      changed = true;
      await rename(checkout, previous);
      if (change === "replacement") {
        await mkdir(checkout);
        await copyFile(join(previous, ".git"), join(checkout, ".git"));
        const after = await lstat(checkout, { bigint: true });
        expect(after.dev).toBe(before.dev);
        expect(after.ino).not.toBe(before.ino);
      } else if (change === "symlink") {
        await symlink(previous, checkout, "dir");
      }
    };
    if (command === "worktrees") {
      const original = worktreeAdmin.registeredCheckoutPath;
      vi.spyOn(worktreeAdmin, "registeredCheckoutPath").mockImplementation(async (...args) => {
        const path = await original(...args);
        if (path === checkout) await replace();
        return path;
      });
    } else {
      const original = projectFile.readProjectFile;
      vi.spyOn(projectFile, "readProjectFile").mockImplementation(async (...args) => {
        const contents = await original(...args);
        if (args[0] === join(checkout, ".git")) await replace();
        return contents;
      });
    }
    const entries =
      command === "worktrees"
        ? (await inventoryWorktrees({ home, root: [root], repo: [] })).entries
        : JSON.parse(
            await executeGitInventory({
              home,
              repo: [repo],
              repoRoot: [],
              worktreeRoot: [root],
              json: true,
            }),
          ).data.repositories[0].worktrees.entries;
    expect(changed).toBe(true);
    const item = entries.find((row: { path: string }) => row.path === checkout);
    expect(item).toMatchObject(
      command === "worktrees"
        ? { kind: "registered-linked", disposition: "retain" }
        : { presence: "reciprocal" },
    );
    expect(item.checkoutAge).toBe("unknown");
    expect(item).not.toHaveProperty("detached");
    expect(item).not.toHaveProperty("checkoutDevice");
  });

  it.each([
    ["worktrees", true],
    ["worktrees", false],
    ["git-inventory", true],
    ["git-inventory", false],
  ] as const)(
    "withholds %s HEAD mode after a same-commit switch to detached=%s",
    async (command, detach) => {
      const home = await fixture();
      const repo = join(home, "repo");
      const root = join(home, "managed");
      const checkout = join(root, "task");
      await runFixtureGit(["init", "-b", "main", repo]);
      await runFixtureGit(["-C", repo, "commit", "--allow-empty", "-m", "initial"]);
      await runFixtureGit(["-C", repo, "worktree", "add", "-b", "topic", checkout]);
      if (!detach) await runFixtureGit(["-C", checkout, "switch", "--detach", "HEAD"]);
      const head = (await runFixtureGit(["-C", checkout, "rev-parse", "HEAD"])).stdout;
      const before = await lstat(checkout, { bigint: true });
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 49 * 3_600_000 });

      let switched = false;
      const switchHead = async () => {
        if (switched) return;
        switched = true;
        await runFixtureGit([
          "-C",
          checkout,
          "switch",
          ...(detach ? ["--detach", "HEAD"] : ["topic"]),
        ]);
      };
      if (command === "worktrees") {
        const original = worktreeAdmin.registeredCheckoutPath;
        vi.spyOn(worktreeAdmin, "registeredCheckoutPath").mockImplementation(async (...args) => {
          const path = await original(...args);
          if (path === checkout) await switchHead();
          return path;
        });
      } else {
        const original = projectFile.readProjectFile;
        vi.spyOn(projectFile, "readProjectFile").mockImplementation(async (...args) => {
          const contents = await original(...args);
          if (args[0] === join(checkout, ".git")) await switchHead();
          return contents;
        });
      }

      const report =
        command === "worktrees"
          ? await inventoryWorktrees({ home, root: [root], repo: [] })
          : JSON.parse(
              await executeGitInventory({
                home,
                repo: [repo],
                repoRoot: [],
                worktreeRoot: [root],
                json: true,
              }),
            ).data;
      const entries =
        command === "worktrees" ? report.entries : report.repositories[0].worktrees.entries;
      const item = entries.find((row: { path: string }) => row.path === checkout);
      expect(switched).toBe(true);
      expect((await runFixtureGit(["-C", checkout, "rev-parse", "HEAD"])).stdout).toBe(head);
      expect(await lstat(checkout, { bigint: true })).toMatchObject({
        dev: before.dev,
        ino: before.ino,
        birthtimeNs: before.birthtimeNs,
      });
      expect(item).toMatchObject({
        checkoutAge: before.birthtimeNs > 0n ? "over-48h" : "unknown",
      });
      expect(item).not.toHaveProperty("detached");
      expect(report.summary).toMatchObject({ detached: 0, attached: 0, unknownHeadMode: 1 });
    },
  );

  it("screens strictly beyond 48 hours without interpreting invalid birth times", () => {
    const start = new Date("2026-01-01T00:00:00Z");
    const now = BigInt(start.getTime()) * 1_000_000n;
    const cutoff = now - 48n * 3600n * 1_000_000_000n;
    expect(checkoutAge(cutoff - 1n, start)).toBe("over-48h");
    expect(checkoutAge(cutoff, start)).toBe("within-48h");
    expect(checkoutAge(cutoff + 1n, start)).toBe("within-48h");
    for (const invalid of [0n, -1n, now + 1n]) expect(checkoutAge(invalid, start)).toBe("unknown");
  });

  it("keeps ambiguous native HEAD mode independent of age", () => {
    const started = new Date("2026-01-04T00:00:00Z");
    const birthtime = BigInt(Date.parse("2026-01-01T00:00:00Z")) * 1_000_000n;
    const record = { path: "/fixture", head: "ab".repeat(20), bare: false, detached: false };
    const unclear = [
      record,
      { ...record, branch: "refs/heads/topic", detached: true },
      { ...record, head: "ab".repeat(19), detached: true },
      { ...record, head: "0".repeat(40), detached: true },
      { ...record, head: "ab".repeat(32), bare: true, detached: true },
    ].map((item) => linkedCheckoutEvidence(item, birthtime, started));
    expect(unclear).toEqual(Array.from({ length: 5 }, () => ({ checkoutAge: "over-48h" })));

    const detached = linkedCheckoutEvidence(
      { ...record, head: "ab".repeat(32), detached: true },
      0n,
      started,
    );
    const attached = linkedCheckoutEvidence(
      { ...record, branch: "refs/heads/topic" },
      birthtime,
      started,
    );
    expect(detached).toEqual({ checkoutAge: "unknown", detached: true });
    expect(attached).toEqual({ checkoutAge: "over-48h", detached: false });
    expect(linkedCheckoutSummary([...unclear, detached, attached, {}])).toEqual({
      detached: 1,
      attached: 1,
      unknownHeadMode: 5,
      checkoutAge: { over48h: 6, within48h: 0, unknown: 1 },
    });
  });

  it("keeps grouped checkouts visible under overlapping default and selected roots", async () => {
    const home = await fixture();
    const repo = join(home, "repo");
    const legacy = join(home, "GIT", "_Worktrees");
    const nested = join(legacy, "custom");
    const codex = join(home, ".codex", "worktrees");
    const environment = { DOTFILES_WORKTREES_ROOT: nested, CODEX_HOME: join(legacy, "provider") };
    const provider = join(environment.CODEX_HOME, "worktrees");
    const checkouts = [
      join(nested, "project", "task"),
      join(nested, "direct"),
      join(codex, "other", "task"),
      join(provider, "project", "task"),
    ];
    const unrelated = join(legacy, "unselected", "group");
    await runFixtureGit(["init", "-b", "main", repo]);
    await runFixtureGit(["-C", repo, "commit", "--allow-empty", "-m", "initial"]);
    for (const path of checkouts)
      await runFixtureGit(["-C", repo, "worktree", "add", "--detach", path]);
    await runFixtureGit(["init", join(unrelated, "too-deep")]);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 49 * 3_600_000 });
    const report = await inventoryWorktrees({ home, root: [], repo: [] }, { environment });
    expect(report.entries.map((item) => item.path).sort()).toEqual(
      [...checkouts, unrelated].sort(),
    );
    expect(report.entries.find((item) => item.path === unrelated)?.unresolvedReason).toBe(
      "no-git-marker",
    );
    const roots = [nested, legacy, nested, provider, codex];
    const explicit = JSON.parse(
      await executeWorktreesCommand({ home, root: roots, repo: [], json: true }),
    );
    expect(explicit.data.entries).toEqual(report.entries);
    expect(explicit.data.roots).toHaveLength(4);
    const inventory = JSON.parse(
      await executeGitInventory(
        { home, repo: [repo], repoRoot: [], worktreeRoot: roots, maxEntries: "1", json: true },
        { environment },
      ),
    ).data;
    for (const path of checkouts) {
      const birth = (await lstat(path, { bigint: true })).birthtimeNs;
      const item = { path, detached: true, checkoutAge: birth > 0n ? "over-48h" : "unknown" };
      expect(report.entries.find((row) => row.path === path)).toMatchObject({
        ...item,
        kind: "registered-linked",
        disposition: "retain",
      });
      expect(inventory.repositories[0].worktrees.entries).toContainEqual(
        expect.objectContaining(item),
      );
    }
  });

  it("preserves empty groups, unsafe roots and checkout boundaries under overlapping roots", async () => {
    const home = await fixture();
    const root = join(home, "worktrees");
    const empty = join(root, "empty");
    const files = join(root, "files");
    const standalone = join(root, "standalone");
    const alias = join(root, "alias");
    await mkdir(empty, { recursive: true });
    await mkdir(files);
    await writeFile(join(files, ".retained"), "data");
    await runFixtureGit(["init", standalone]);
    await mkdir(join(standalone, "ignored"));
    await symlink(standalone, alias, "dir");
    const result = await inventoryWorktrees({
      home,
      root: [root, empty, files, standalone, alias],
      repo: [],
    });
    expect(result.entries.map((row) => [row.path, row.kind, row.unresolvedReason])).toEqual([
      [alias, "unresolved", "unverified-checkout"],
      [empty, "unresolved", "empty-group"],
      [files, "unresolved", "group-with-nondirectory-entries"],
      [standalone, "standalone", undefined],
    ]);
    expect(result.problems).toEqual(
      [alias, standalone].map((path) => ({ path, code: "WORKTREE_ROOT_INCOMPLETE" })),
    );
  });

  it("withholds a selected group replaced between the ancestor and child scans", async () => {
    const home = await fixture();
    const root = join(home, "managed");
    const first = join(root, "first");
    const next = join(root, "next");
    await runFixtureGit(["init", join(first, "checkout")]);
    await mkdir(next);
    const original = gitCommand.inventoryGit;
    vi.spyOn(gitCommand, "inventoryGit").mockImplementationOnce(async (...args) => {
      await rename(next, join(home, "former"));
      await mkdir(join(next, "unexpected"), { recursive: true });
      return original(...args);
    });
    const report = await inventoryWorktrees({ home, repo: [], root: [root, first, next] });
    expect(report.entries.map((item) => item.path)).toEqual([join(first, "checkout"), next]);
    expect(report.entries[1]).toMatchObject({
      kind: "unresolved",
      unresolvedReason: "inspection-incomplete",
      disposition: "retain",
    });
    expect(report.problems).toEqual([
      { path: next, code: "WORKTREE_INSPECTION_INCOMPLETE" },
      { path: next, code: "WORKTREE_ROOT_INCOMPLETE" },
    ]);
  });

  it("screens nested Codex worktrees alongside legacy, configured and project roots", async () => {
    const home = await fixture();
    const repo = join(home, "repo");
    const group = join(home, ".codex", "worktrees", "project");
    const configured = join(home, "managed");
    const environment = { DOTFILES_WORKTREES_ROOT: configured, CODEX_HOME: join(home, "provider") };
    const checkouts = [
      join(group, "task"),
      join(home, "GIT", "_Worktrees", "project", "legacy"),
      join(configured, "direct"),
      join(environment.CODEX_HOME, "worktrees", "custom", "other"),
      join(repo, ".worktrees", "local"),
    ];
    await runFixtureGit(["init", "-b", "main", repo]);
    await runFixtureGit(["-C", repo, "commit", "--allow-empty", "-m", "initial"]);
    for (const path of checkouts)
      await runFixtureGit(["-C", repo, "worktree", "add", "--detach", path]);
    await runFixtureGit(["-C", repo, "worktree", "lock", "--reason", "held", checkouts[0]!]);
    await symlink(checkouts[0]!, join(group, "alias"), "dir");
    await mkdir(join(group, "too", "deep"), { recursive: true });
    await runFixtureGit(["init", join(group, "standalone")]);

    // Exercise real registrations with a later clock, even when mtime is recent.
    const started = Date.now() + 49 * 3_600_000;
    await utimes(checkouts[0]!, new Date(started), new Date(started));
    const birthTimes = await Promise.all(
      checkouts.map(async (path) => (await lstat(path, { bigint: true })).birthtimeNs),
    );
    const old = checkouts.filter((_, index) => birthTimes[index]! > 0n).sort();
    vi.useFakeTimers({ toFake: ["Date"], now: started });
    const options = { home, root: [], repo: [repo], projectRoots: true };
    const report = await inventoryWorktrees(options, { environment });
    expect(report.summary.checkoutAge).toEqual({
      over48h: old.length,
      within48h: 0,
      unknown: checkouts.length - old.length,
    });
    expect(
      report.entries
        .filter((item) => item.checkoutAge === "over-48h")
        .map((item) => item.path)
        .sort(),
    ).toEqual(old);
    expect(
      report.entries
        .filter((item) => item.checkoutAge)
        .map((item) => item.path)
        .sort(),
    ).toEqual([...checkouts].sort());
    expect(report.entries.find((item) => item.path === checkouts[0])).toMatchObject({
      disposition: "retain",
      locked: true,
      directoryAgeDays: 0,
    });
    const explicit = await inventoryWorktrees(
      { home, root: [configured], repo: [] },
      { environment },
    );
    expect(explicit.entries.map((item) => item.path)).toEqual([checkouts[2]]);
    const human = await executeWorktreesCommand(options, { environment });
    for (const path of old) expect(human).toContain(path + "  (age: over-48h)");
    const data = JSON.parse(
      await executeGitInventory(
        { home, repo: [repo], repoRoot: [], worktreeRoot: [], json: true },
        { environment },
      ),
    ).data;
    expect(data.summary.checkoutAge).toEqual(report.summary.checkoutAge);
    for (const { summary } of [report, data]) {
      expect(summary).toMatchObject({
        detached: checkouts.length,
        attached: 0,
        unknownHeadMode: 0,
      });
    }
    expect(data.repositories[0].worktrees.entries).toEqual(
      expect.arrayContaining(
        checkouts.map((path, index) =>
          expect.objectContaining({
            path,
            scope: index === 4 ? "project-local" : "managed-container",
            detached: true,
            checkoutAge: old.includes(path) ? "over-48h" : "unknown",
          }),
        ),
      ),
    );
  });

  it("correlates native Git registrations, owner status, missing administrative files and bounded bytes", async () => {
    const home = await fixture();
    const root = join(home, ".codex", "worktrees");
    const group = join(root, "project");
    const owner = join(home, "owner");
    const checkout = join(group, "task");
    const gone = join(group, "gone");
    const historical = join(group, "historical");
    await mkdir(group, { recursive: true });
    await runFixtureGit(["init", "-b", "main", owner]);
    await runFixtureGit(["-C", owner, "commit", "--allow-empty", "-m", "initial"]);
    await runFixtureGit([
      "-C",
      owner,
      "worktree",
      "add",
      "--lock",
      "--reason",
      "gwt-finish.v2:00000000-0000-0000-0000-000000000000",
      checkout,
      "-b",
      "task",
    ]);
    await runFixtureGit(["-C", owner, "worktree", "add", gone, "-b", "gone"]);
    await rm(gone, { recursive: true });
    const outside = join(home, "external");
    await runFixtureGit(["-C", owner, "worktree", "add", outside, "-b", "external"]);
    await writeFile(join(checkout, "data.txt"), "retained source");
    await runFixtureGit(["init", join(group, "standalone")]);
    await mkdir(join(group, "unregistered"));
    await writeFile(join(group, "unregistered", ".git"), "gitdir: missing\n");
    const rows = [
      status(checkout),
      { ...status(historical), checkout: "removed", retirement_state: "removed" },
      status(outside),
    ];
    const opts = {
      home,
      root: [root, group, root],
      repo: [owner],
      measure: true,
      maxEntries: "1",
      gwtStatusStdin: true,
    };
    const report = await inventoryWorktrees(opts, { environment: {}, input: input(rows) });
    expect(report.summary).toMatchObject({
      registeredLinked: 1,
      standalone: 1,
      missing: 2,
      unresolved: 1,
      historicalMissing: 1,
      detached: 0,
      attached: 1,
      unknownHeadMode: 0,
      nativeCloseoutReview: 1,
      partialMeasurements: 2,
      gwtPathCoverage: {
        suppliedPaths: 3,
        representedPaths: 2,
        unrepresentedSelectedPaths: 0,
        outsideSelectedPaths: 1,
      },
    });
    expect(report.entries.find((e) => e.path === checkout)).toMatchObject({
      kind: "registered-linked",
      detached: false,
      ownerRepository: owner,
      locked: true,
      gwtLock: true,
      lifecycle: "finished",
      disposition: "review-native-closeout",
      size: { status: "lower-bound" },
    });
    expect(report.externalRegistrations).toEqual([
      { path: outside, ownerRepository: owner, presence: "directory" },
    ]);
    expect(report.entries.find((e) => e.path === gone)?.adminDirectFileBytes).toBeGreaterThan(0);
    expect(report.entries.find((e) => e.path === historical)?.disposition).toBe("recorded-removed");
    for (const missing of report.entries.filter((item) => item.kind === "missing")) {
      expect(missing).not.toHaveProperty("detached");
      expect(missing).not.toHaveProperty("checkoutAge");
    }
    await runFixtureGit(["-C", owner, "worktree", "unlock", checkout]);
    const again = await inventoryWorktrees(
      { ...opts, measure: false },
      { environment: {}, input: input(rows) },
    );
    expect(again.summary.nativeCloseoutReview).toBe(0);
    expect(again.entries.find((e) => e.path === checkout)?.disposition).toBe("retain");
  });

  it("inventories local project containers only for explicitly selected primary checkouts", async () => {
    const home = await fixture();
    const owner = join(home, "project");
    await runFixtureGit(["init", "-b", "main", owner]);
    await runFixtureGit(["-C", owner, "commit", "--allow-empty", "-m", "initial"]);
    const roots = [join(owner, ".worktrees"), join(owner, ".claude", "worktrees")];
    const checkouts = roots.map((root) => join(root, "task"));
    for (const checkout of checkouts)
      await runFixtureGit(["-C", owner, "worktree", "add", "--detach", checkout]);
    const opts = { home, root: [], repo: [owner], measure: true };
    const before = await inventoryWorktrees(opts, { environment: {} });
    expect(before.summary.externalRegisteredDirectories).toBe(2);
    const result = await inventoryWorktrees({ ...opts, projectRoots: true }, { environment: {} });
    expect(result.entries.map((entry) => entry.path).sort()).toEqual(checkouts.sort());
    expect(result.summary).toMatchObject({ registeredLinked: 2, externalRegisteredDirectories: 0 });
    expect(result.entries.every((entry) => entry.size?.status === "complete")).toBe(true);
    expect(result.problems).toEqual([]);
    const linked = await inventoryWorktrees(
      { ...opts, repo: [checkouts[0]!], projectRoots: true },
      { environment: {} },
    );
    expect(linked.problems).toContainEqual({
      path: checkouts[0],
      code: "WORKTREE_PROJECT_OWNER_REQUIRED",
    });
    await expect(inventoryWorktrees({ ...opts, repo: [], projectRoots: true })).rejects.toThrow(
      "--repo",
    );
  });

  it("keeps linked project containers opaque and tolerates absent optional containers", async () => {
    const home = await fixture();
    const owner = join(home, "project");
    await runFixtureGit(["init", "-b", "main", owner]);
    const outside = join(home, "other");
    await mkdir(join(outside, "worktrees", "private"), { recursive: true });
    await symlink(outside, join(owner, ".claude"), "dir");
    const rows = [
      status(join(owner, ".claude", "worktrees", "private")),
      status(join(owner, ".worktrees", "missing")),
    ];
    const options = { home, root: [], repo: [owner], projectRoots: true, gwtStatusStdin: true };
    const result = await inventoryWorktrees(options, { environment: {}, input: input(rows) });
    expect(result.entries).toEqual([]);
    expect(result.problems).toEqual([
      { path: join(owner, ".claude"), code: "WORKTREE_PROJECT_ROOT_INCOMPLETE" },
    ]);
    expect(result.roots.map((root) => root.path)).toEqual([
      join(home, ".codex", "worktrees"),
      join(home, "GIT", "_Worktrees"),
    ]);
    expect(result.summary.gwtPathCoverage).toEqual({
      suppliedPaths: 2,
      representedPaths: 0,
      unrepresentedSelectedPaths: 2,
      outsideSelectedPaths: 0,
    });
    const unavailable = await inventoryWorktrees(options, {
      environment: {},
      input: input(rows),
      readMounts: async () => undefined,
    });
    expect(unavailable.entries).toEqual([]);
    expect(unavailable.summary.gwtPathCoverage).toEqual(result.summary.gwtPathCoverage);
    expect(unavailable.problems).toEqual([
      { path: owner, code: "WORKTREE_PROJECT_MOUNTS_UNAVAILABLE" },
    ]);
  });

  it("reports conflicting external Git ownership independently of repository order", async () => {
    const home = await fixture();
    const root = join(home, "selected");
    await mkdir(root);
    const owners = [join(home, "one"), join(home, "two")];
    const paths = [join(home, "shared"), join(home, "other")];
    for (const [i, owner] of owners.entries()) {
      await runFixtureGit(["init", "-b", "main", owner]);
      await runFixtureGit(["-C", owner, "commit", "--allow-empty", "-m", "initial"]);
      await runFixtureGit(["-C", owner, "worktree", "add", "--detach", paths[i]!]);
    }
    const { stdout } = await runFixtureGit(["-C", paths[1]!, "rev-parse", "--absolute-git-dir"]);
    await writeFile(join(stdout.trimEnd(), "gitdir"), join(paths[0]!, ".git") + "\n");
    for (const repo of [owners, [...owners].reverse()]) {
      const result = await inventoryWorktrees({ home, root: [root], repo }, { environment: {} });
      expect(result.externalRegistrations).toEqual([
        { path: paths[0], ownerRepositories: owners, presence: "unresolved" },
      ]);
      expect(result.problems).toEqual([{ path: paths[0], code: "WORKTREE_REGISTRATION_CONFLICT" }]);
      expect(result.summary).toMatchObject({
        externalUnresolved: 1,
        externalRegisteredDirectories: 0,
      });
    }
  });

  it("distinguishes a stable empty group from files, a missing marker, and a failed inspection", async () => {
    const home = await fixture();
    const root = join(home, "worktrees");
    const empty = join(root, "empty");
    const files = join(root, "files");
    const unmarked = join(root, "group", "unmarked");
    const broken = join(root, "broken");
    for (const dir of [empty, files, unmarked, broken]) await mkdir(dir, { recursive: true });
    await writeFile(join(files, ".retained"), "user data");
    await writeFile(join(broken, ".git"), "invalid gitfile");
    const result = await inventoryWorktrees({ home, root: [root], repo: [] });
    expect(result.summary.unresolved).toBe(4);
    expect(
      result.entries.map((item) => [item.path, item.kind, item.unresolvedReason, item.disposition]),
    ).toEqual([
      [broken, "unresolved", "inspection-incomplete", "retain"],
      [empty, "unresolved", "empty-group", "retain"],
      [files, "unresolved", "group-with-nondirectory-entries", "retain"],
      [unmarked, "unresolved", "no-git-marker", "retain"],
    ]);
    expect(result.problems).toEqual([{ path: broken, code: "WORKTREE_INSPECTION_INCOMPLETE" }]);
    const human = await executeWorktreesCommand({ home, root: [root], repo: [] });
    expect(human).toContain("(empty-group)");
    expect(human).toContain("(inspection-incomplete)");
  });

  it("isolates configured containers and refuses unsafe paths or malformed input", async () => {
    const home = await fixture();
    const root = join(home, "worktrees");
    await mkdir(root);
    expect(
      (
        await inventoryWorktrees(
          { home, root: [], repo: [] },
          { environment: { CODEX_HOME: join(home, "custom"), DOTFILES_WORKTREES_ROOT: root } },
        )
      ).roots,
    ).toHaveLength(4);
    const external = join(home, "outside");
    await mkdir(external);
    await symlink(external, join(root, "linked"), "dir");
    await mkdir(join(external, "private"));
    const report = await inventoryWorktrees({ home, root: [root], repo: [] }, { environment: {} });
    expect(report.entries.map((e) => [e.path, e.kind])).toEqual([
      [join(root, "linked"), "unresolved"],
    ]);
    await expect(
      inventoryWorktrees({ home, root: [home], repo: [] }, { environment: {} }),
    ).rejects.toThrow("Refusing");
    await expect(readGwtStatus(input([{ state: "finished" }]))).rejects.toThrow("Expected");
    const file = join(root, "one");
    const rows = await readGwtStatus(input([status(file), status(file)]));
    expect(lifecycleFor(rows.get(file))).toBe("unresolved");
  });

  it("redacts paths outside the home in JSON and human reports and marks a requested missing root incomplete", async () => {
    const parent = await fixture();
    const home = join(parent, "fake-home");
    const owner = join(parent, "sensitive-owner");
    const root = join(parent, "sensitive-root");
    await mkdir(home);
    await mkdir(root);
    await runFixtureGit(["init", "-b", "main", owner]);
    await runFixtureGit(["-C", owner, "commit", "--allow-empty", "-m", "initial"]);
    await runFixtureGit([
      "-C",
      owner,
      "worktree",
      "add",
      join(root, "sensitive-checkout"),
      "-b",
      "task",
    ]);
    const opts = { home, root: [root, join(parent, "missing")], repo: [owner], redact: true };
    for (const json of [false, true]) {
      const output = await executeWorktreesCommand({ ...opts, json });
      expect(output).not.toContain(parent);
      expect(output).not.toContain("sensitive-");
      expect(output).toContain("degraded");
      expect(output).toContain("$PATH");
    }
  });

  it("requires an enrolled terminal record and complete owner evidence for a closeout review", async () => {
    const home = await fixture();
    const record = status(home);
    for (const [overrides, expected] of [
      [{}, "released"],
      [{ released_owners: [] }, "pending"],
      [{ retirement_state: "report-only" }, "report-only"],
      [
        { state: "cancelled", cancelled_owners: [{ owner: "test-owner", head: "same" }] },
        "cancelled",
      ],
      [
        { state: "cancelled", cancelled_owners: [{ owner: "test-owner", head: "other" }] },
        "pending",
      ],
    ] as const) {
      const rows = await readGwtStatus(input([{ ...record, ...overrides }]));
      expect(ownerSignoffFor(rows.get(home), "same")).toBe(expected);
    }
  });

  it("keeps pinned, interrupted and active records out of native closeout review", async () => {
    const home = await fixture();
    const records = [
      status(join(home, "active"), "active"),
      { ...status(join(home, "pinned")), pins: [{}] },
      { ...status(join(home, "uncertain")), checkout: "unknown" },
      status(join(home, "cancelled"), "cancelled"),
    ];
    const mapped = await readGwtStatus(input(records));
    expect([...mapped.values()].map((rows) => lifecycleFor(rows))).toEqual([
      "active",
      "pinned",
      "unresolved",
      "cancelled",
    ]);
  });
});
