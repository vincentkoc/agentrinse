import { lstat, mkdir, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";
import { runFixtureGit } from "../helpers/git.js";
import { executeWorktreesCommand } from "../../src/commands/worktrees.js";
import { executeGitInventory } from "../../src/commands/git-inventory.js";
import { lastRetentionText } from "../../src/commands/worktree-lifecycle.js";
import { gitLifecycleInput, lastRetentionFor } from "../../src/rules/git/inventory-lifecycle.js";
import * as gitCommand from "../../src/adapters/git/inventory-command.js";
import { parseStorageMounts } from "../../src/core/storage-mounts.js";

const timestamp = 1_800_000_000;
const retention = { reason: "pr-not-merged", checked_at: timestamp };
const lock = "gwt-finish.v2:11223344-1234-1234-1234-123456789abc";
const legacy = (worktree: string) => ({
  worktree,
  state: "finished",
  checkout: "retained",
  retirement_state: "enrolled",
  pins: [],
  owners: [{ owner: "fixture", completed: 1 }],
  released_owners: ["fixture"],
  reason: retention.reason,
  last_retention: retention,
});
const compact = (worktree: string) => ({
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
  last_retention: retention,
});
const payload = (mode: string, rows: unknown[]) =>
  mode === "legacy"
    ? rows
    : {
        schema: "gwt-finish-inventory.v1",
        source: "gwt finish-status --all --read-only --inventory-json",
        ledger: "present",
        records: rows,
      };
const input = (value: unknown) => Readable.from([Buffer.from(JSON.stringify(value))]);
afterEach(() => vi.restoreAllMocks());

describe.each(["legacy", "compact"])("recorded GWT retention (%s)", (mode) => {
  const row = (path: string) => (mode === "legacy" ? legacy(path) : compact(path));
  const project = async (...rows: unknown[]) =>
    lastRetentionFor(await gitLifecycleInput(input(payload(mode, rows))), "/fixture/task");

  it("projects only allowlisted reasons and positive JSON-safe Unix seconds", async () => {
    for (const reason of ["pr-not-merged", "admission-deadline"]) {
      for (const checked_at of [1, timestamp, Number.MAX_SAFE_INTEGER]) {
        expect(
          await project({
            ...row("/fixture/task"),
            reason,
            last_retention: { reason, checked_at },
          }),
        ).toEqual(mode === "compact" ? { reason, checkedAt: checked_at } : undefined);
      }
    }
    const { last_retention: _omitted, ...old } = row("/fixture/task");
    expect(await project(old)).toBeUndefined();
    expect(await project()).toBeUndefined();
    expect(await project(row("/fixture/task"), row("/fixture/task"))).toBeUndefined();
    expect(await project(row("/fixture/outside"))).toBeUndefined();
  });

  it("rejects malformed metadata without reflecting its contents", async () => {
    for (const last_retention of [
      null,
      [],
      "private-value",
      {},
      { ...retention, reason: "private-value" },
      { ...retention, checked_at: 0 },
      { ...retention, checked_at: -1 },
      { ...retention, checked_at: 0.5 },
      { ...retention, checked_at: "1" },
      { ...retention, checked_at: Number.MAX_SAFE_INTEGER + 1 },
      { ...retention, checked_at: null },
      { ...retention, extra: "private-value" },
    ]) {
      if (mode === "legacy") {
        await expect(project({ ...row("/fixture/task"), last_retention })).resolves.toBeUndefined();
        continue;
      }
      await expect(project({ ...row("/fixture/task"), last_retention })).rejects.toThrow(
        /^Expected /u,
      );
      try {
        await project({ ...row("/fixture/task"), last_retention });
      } catch (error) {
        expect(String(error)).not.toContain("private-value");
      }
    }
  });

  it("withholds contradictory, unknown, non-retained and blocked records", async () => {
    const common = [
      { state: "active" },
      { state: "cancelled" },
      { state: "unknown" },
      { checkout: "removed" },
      { checkout: "unknown" },
      { retirement_state: "report-only" },
      { retirement_state: "unknown" },
    ];
    const specific =
      mode === "compact"
        ? [
            { pin_count: 1 },
            { pin_count: null },
            { has_intent: true },
            { has_result: true },
            { has_intent: null },
            { owner_count: 0 },
            { completed_count: 0 },
            { released_count: 0 },
            { cancelled_count: 1 },
            { owner_signoff: "unknown" },
            { generation: 0 },
            { generation: null },
            { cancellation_head: "b".repeat(40) },
          ]
        : [
            { pins: [{}] },
            { owners: [] },
            { released_owners: [] },
            { released_owners: ["fixture", "fixture"] },
            { reason: "unknown" },
            { owners: [{ owner: "fixture", completed: 0 }] },
            { cancelled_owners: [{ owner: "fixture", head: "a".repeat(40) }] },
            { missing_recovery: {} },
            { reconciliation: {} },
            { failed_creation_recoveries: [{}] },
            { automatic_handoff: { blocker: "published-stack-requires-foreground-closeout" } },
          ];
    for (const override of [...common, ...specific])
      expect(await project({ ...row("/fixture/task"), ...override })).toBeUndefined();
    expect(
      await project(row("/fixture/task"), { ...row("/fixture/task"), state: "active" }),
    ).toBeUndefined();
    if (mode === "compact") {
      for (const ledger of [undefined, "absent"]) {
        const value = {
          ...(payload(mode, []) as object),
          ledger,
          records: ledger === "absent" ? [] : [row("/fixture/task")],
        };
        expect(
          lastRetentionFor(await gitLifecycleInput(input(value)), "/fixture/task"),
        ).toBeUndefined();
      }
    }
  });

  it("presents history in both commands without changing grades, counts or selection", async () => {
    const home = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-retention-")));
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
    const record = {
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
    const mounts = async () => parseStorageMounts("linux", "1 0 1:0 / / rw - ext4 /dev/fixture rw");
    for (const command of ["worktrees", "git-inventory"]) {
      const report = (records: unknown[], json = true, redact = false) =>
        command === "worktrees"
          ? executeWorktreesCommand(
              { home, root: [root], repo: [], gwtStatusStdin: true, json, redact },
              { input: input(payload(mode, records)), environment: {} },
            )
          : executeGitInventory(
              {
                home,
                repo: [owner],
                repoRoot: [],
                worktreeRoot: [root],
                gwtStatusStdin: true,
                json,
                redact,
              },
              { input: input(payload(mode, records)), mounts, environment: {} },
            );
      const entries = (data: ReturnType<typeof JSON.parse>) =>
        command === "worktrees"
          ? data.entries
          : data.repositories.flatMap(
              (r: { worktrees?: { entries: unknown[] } }) => r.worktrees?.entries ?? [],
            );
      const { last_retention: _omitted, ...old } = record;
      const baseline = JSON.parse(await report([old]));
      for (const reason of ["pr-not-merged", "admission-deadline"]) {
        const current = { ...record, reason, last_retention: { reason, checked_at: timestamp } };
        const result = JSON.parse(await report([current]));
        expect(result.status).toBe(baseline.status);
        expect(result.data.summary).toEqual(baseline.data.summary);
        const [entry] = entries(result.data),
          [previous] = entries(baseline.data);
        expect(entry.lastRetention).toEqual(
          mode === "compact" ? { reason, checkedAt: timestamp } : undefined,
        );
        const { lastRetention: _history, ...unchanged } = entry;
        expect(unchanged).toEqual(previous);
        const human = await report([current], false);
        if (mode === "compact") {
          const history = human
            .split("\n")
            .filter((line) => line.startsWith("Last recorded retention"));
          expect(history).toEqual([
            "Last recorded retention (historical): " +
              reason +
              ", 1 checkout, latest UNIX " +
              timestamp +
              ". Current status unverified. Check with the native owner.",
          ]);
          expect(history.join("\n")).not.toContain(checkout);
        } else expect(human).not.toContain("Last recorded retention");
        for (const json of [false, true]) {
          const redacted = await report([current], json, true);
          expect(redacted).not.toContain(home);
          expect(redacted).not.toContain("lastRetention");
          expect(redacted).not.toContain("Last recorded retention");
          expect(redacted).not.toContain(String(timestamp));
        }
      }
      for (const records of [
        [record, record],
        [{ ...record, checkout: "removed" }],
        [{ ...record, state: "unknown" }],
        [{ ...record, worktree: join(home, "outside") }],
      ])
        expect(JSON.stringify(entries(JSON.parse(await report(records)).data))).not.toContain(
          "lastRetention",
        );
      if (mode === "compact") {
        for (const override of [
          { finish_head: "0".repeat(40) },
          { branch: "refs/heads/different" },
          { lock_reason: lock + "x" },
          { identity: { ...record.identity, root: join(home, "unselected") } },
          {
            identity: {
              ...record.identity,
              checkout: { ...record.identity.checkout, ino: "9007199254740993" },
            },
          },
        ]) {
          expect(
            JSON.stringify(entries(JSON.parse(await report([{ ...record, ...override }])).data)),
          ).not.toContain("lastRetention");
        }
      }
      // Changing a verified HEAD during its existing recheck must also withhold history.
      const original = gitCommand.inventoryGit;
      const probe = vi.spyOn(gitCommand, "inventoryGit").mockImplementation(async (...args) => {
        if (args[1].includes("--symbolic-full-name"))
          return "0".repeat(40) + "\nrefs/heads/topic\n";
        return original(...args);
      });
      expect(JSON.stringify(entries(JSON.parse(await report([record])).data))).not.toContain(
        "lastRetention",
      );
      probe.mockRestore();
    }
    await writeFile(join(checkout, "source-preserved"), "fixture\n");
    expect((await lstat(checkout)).isDirectory()).toBe(true);
  });
});

it("bounds human history to two reason counts and latest recorded timestamps", () => {
  expect(
    lastRetentionText([
      { reason: "pr-not-merged", checkedAt: 1 },
      undefined,
      { reason: "pr-not-merged", checkedAt: 3 },
      { reason: "admission-deadline", checkedAt: 2 },
    ]),
  ).toEqual([
    "Last recorded retention (historical): pr-not-merged, 2 checkouts, latest UNIX 3. Current status unverified. Check with the native owner.",
    "Last recorded retention (historical): admission-deadline, 1 checkout, latest UNIX 2. Current status unverified. Check with the native owner.",
  ]);
  expect(lastRetentionText([])).toEqual([]);
});
