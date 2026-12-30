import { lstat, mkdir, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as gitCommand from "../../src/adapters/git/inventory-command.js";
import { executeGitInventory } from "../../src/commands/git-inventory.js";
import { executeWorktreesCommand } from "../../src/commands/worktrees.js";
import { parseStorageMounts } from "../../src/core/storage-mounts.js";
import {
  gitLifecycleInput,
  gwtHolderContracts,
  gwtHolderContractsText,
} from "../../src/rules/git/inventory-lifecycle.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";
import { runFixtureGit } from "../helpers/git.js";

const lock = "gwt-finish.v2:11223344-1234-1234-1234-123456789abc";
const row = (worktree: string) => ({
  worktree,
  state: "finished",
  checkout: "retained",
  retirement_state: "enrolled",
  generation: 1,
  finish_head: "a".repeat(40),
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
  identity: null,
});
const payload = (records: unknown[], ledger: string | undefined = "present") => ({
  schema: "gwt-finish-inventory.v1",
  source: "gwt finish-status --all --read-only --inventory-json",
  ledger,
  records,
});
const input = (value: unknown) => Readable.from([Buffer.from(JSON.stringify(value))]);
const counts = async (value?: unknown) =>
  gwtHolderContracts(await gitLifecycleInput(value === undefined ? undefined : input(value)));
const zero = { enrolledRecords: 0, matching: 0, nonmatching: 0, unknown: 0 };
afterEach(() => vi.restoreAllMocks());

describe("supplied GWT holder contracts", () => {
  it("distinguishes unavailable evidence from an empty present ledger", async () => {
    for (const value of [
      undefined,
      [],
      [{ ...row("/fixture/legacy"), pins: [], automatic_removal_supported: true }],
      payload([], "absent"),
      { ...payload([]), ledger: undefined },
    ])
      expect(await counts(value)).toBeNull();
    expect(await counts(payload([]))).toEqual(zero);
    expect(
      await counts(
        payload([
          {
            ...row("/fixture/report-only"),
            retirement_state: "report-only",
            automatic_removal_supported: true,
          },
        ]),
      ),
    ).toEqual(zero);
    expect(await counts(payload([row("/fixture/old")]))).toEqual({
      ...zero,
      enrolledRecords: 1,
      unknown: 1,
    });
    expect(gwtHolderContractsText(null)).toEqual([]);
    expect(gwtHolderContractsText(zero)).toEqual([]);
  });

  it("counts every enrolled row independently of lifecycle, signoff and selection", async () => {
    expect(
      await counts(
        payload([
          { ...row("/fixture/finished"), automatic_removal_supported: true },
          { ...row("/fixture/active"), state: "active", automatic_removal_supported: false },
          { ...row("/outside/cancelled"), state: "cancelled", owner_signoff: "pending" },
          {
            ...row("/fixture/report-only"),
            retirement_state: "report-only",
            automatic_removal_supported: true,
          },
          {
            ...row("/fixture/removed"),
            retirement_state: "removed",
            automatic_removal_supported: true,
          },
          {
            ...row("/fixture/unknown"),
            retirement_state: "unknown",
            automatic_removal_supported: true,
          },
        ]),
      ),
    ).toEqual({ enrolledRecords: 3, matching: 1, nonmatching: 1, unknown: 1 });
  });

  it.each(["enrolled", "removed", "report-only"])(
    "withholds all enrolled stamps in duplicate groups containing %s",
    async (retirement_state) => {
      const result = await counts(
        payload([
          { ...row("/fixture/duplicate"), automatic_removal_supported: true },
          {
            ...row("/fixture/duplicate"),
            retirement_state,
            state: "active",
            automatic_removal_supported: false,
          },
        ]),
      );
      const enrolledRecords = retirement_state === "enrolled" ? 2 : 1;
      expect(result).toEqual({ ...zero, enrolledRecords, unknown: enrolledRecords });
    },
  );

  it.each([null, 0, 1, "private-value", [], {}].map((value) => ({ value })))(
    "rejects malformed booleans with a generic error ($value)",
    async ({ value: automatic_removal_supported }) => {
      await expect(
        counts(payload([{ ...row("/fixture/task"), automatic_removal_supported }])),
      ).rejects.toThrow(
        /^Expected a gwt-finish-inventory\.v1 envelope or a native finish-status array$/u,
      );
    },
  );
});

describe.each(["worktrees", "git-inventory"])("holder contract output in %s", (command) => {
  it("preserves decisions and native probes while reporting all supplied records", async () => {
    const home = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-contracts-")));
    const owner = join(home, "owner"),
      root = join(home, "managed"),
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
    await runFixtureGit([
      "-C",
      owner,
      "worktree",
      "add",
      "--lock",
      "--reason",
      lock,
      "-b",
      "topic",
      checkout,
    ]);
    const head = (await runFixtureGit(["-C", checkout, "rev-parse", "HEAD"])).stdout.trim();
    const admin = (
      await runFixtureGit(["-C", checkout, "rev-parse", "--absolute-git-dir"])
    ).stdout.trim();
    const identify = async (path: string) => {
      const stats = await lstat(path, { bigint: true });
      return { path, dev: String(stats.dev), ino: String(stats.ino) };
    };
    const current = {
      ...row(checkout),
      finish_head: head,
      identity: {
        root,
        repo: "example/project",
        checkout: await identify(checkout),
        admin: await identify(admin),
        common: await identify(join(owner, ".git")),
        owner: await identify(owner),
      },
    };
    const outside = join(home, "outside");
    const records = [current, row(join(outside, "false")), row(join(outside, "old"))];
    const stamped = records.map((record, i) => ({
      ...record,
      automatic_removal_supported: i === 0 ? true : i === 1 ? false : undefined,
    }));
    const report = (value: unknown, json = true, redact = false) => {
      const deps = { ...(value === undefined ? {} : { input: input(value) }), environment: {} };
      return command === "worktrees"
        ? executeWorktreesCommand(
            { home, root: [root], repo: [], gwtStatusStdin: value !== undefined, json, redact },
            deps,
          )
        : executeGitInventory(
            {
              home,
              repo: [owner],
              repoRoot: [],
              worktreeRoot: [root],
              gwtStatusStdin: value !== undefined,
              json,
              redact,
            },
            {
              ...deps,
              mounts: async () =>
                parseStorageMounts("linux", "1 0 1:0 / / rw - ext4 /dev/fixture rw"),
            },
          );
    };
    const probes = vi.spyOn(gitCommand, "inventoryGit");
    const baseline = JSON.parse(await report(payload(records)));
    const nativeCalls = () =>
      probes.mock.calls.map(([path, args, , limits]) => [path, args, limits]);
    const calls = structuredClone(nativeCalls());
    probes.mockClear();
    const result = JSON.parse(await report(payload(stamped)));
    expect(nativeCalls()).toEqual(calls);
    const expected = { enrolledRecords: 3, matching: 1, nonmatching: 1, unknown: 1 };
    expect(result.data.summary.gwtHolderContracts).toEqual(expected);
    expect(baseline.data.summary.gwtHolderContracts).toEqual({
      ...zero,
      enrolledRecords: 3,
      unknown: 3,
    });
    baseline.data.summary.gwtHolderContracts = expected;
    expect(result.status).toBe(baseline.status);
    expect(result.data).toEqual(baseline.data);
    if (command === "git-inventory") expect(result.data.reclaimableBytes).toBeNull();
    expect(await lstat(outside).catch(() => undefined)).toBeUndefined();
    const nonmatching = JSON.parse(
      await report(
        payload([{ ...current, automatic_removal_supported: false }, ...records.slice(1)]),
      ),
    );
    expect(nonmatching.data.summary.gwtHolderContracts).toEqual({
      enrolledRecords: 3,
      matching: 0,
      nonmatching: 1,
      unknown: 2,
    });
    nonmatching.data.summary.gwtHolderContracts = expected;
    expect(nonmatching.status).toBe(baseline.status);
    expect(nonmatching.data).toEqual(baseline.data);
    const line =
      "Across the supplied GWT ledger, 3 enrolled records have 1 matching, 1 nonmatching and 1 unknown holder contracts. Removal requires separate checks.";
    for (const redact of [false, true]) {
      const human = await report(payload(stamped), false, redact);
      expect(
        human.split("\n").filter((text) => text.startsWith("Across the supplied GWT ledger")),
      ).toEqual([line]);
      const json = await report(payload(stamped), true, redact);
      expect(JSON.parse(json).data.summary.gwtHolderContracts).toEqual(expected);
      expect(json).not.toContain("automatic_removal_supported");
      if (redact) {
        expect(json).not.toContain(home);
        expect(human).not.toContain(home);
      }
    }
    for (const value of [
      undefined,
      [],
      payload([], "absent"),
      { ...payload([]), ledger: undefined },
    ]) {
      expect(JSON.parse(await report(value)).data.summary.gwtHolderContracts).toBeNull();
      expect(await report(value, false)).not.toContain("Across the supplied GWT ledger");
    }
    expect(JSON.parse(await report(payload([]))).data.summary.gwtHolderContracts).toEqual(zero);
    expect(await report(payload([]), false)).not.toContain("Across the supplied GWT ledger");
    for (const retirement_state of ["enrolled", "removed", "report-only"]) {
      const duplicate = JSON.parse(
        await report(
          payload([
            { ...current, automatic_removal_supported: true },
            { ...current, retirement_state, state: "active", automatic_removal_supported: false },
          ]),
          true,
          true,
        ),
      );
      const enrolledRecords = retirement_state === "enrolled" ? 2 : 1;
      expect(duplicate.data.summary.gwtHolderContracts).toEqual({
        ...zero,
        enrolledRecords,
        unknown: enrolledRecords,
      });
    }
    await expect(
      report(payload([{ ...current, automatic_removal_supported: "private-value" }])),
    ).rejects.toThrow(
      /^Expected a gwt-finish-inventory\.v1 envelope or a native finish-status array$/u,
    );
  });
});
