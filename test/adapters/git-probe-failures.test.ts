import { mkdir, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { GitWorktreeAuditAdapter, type GitRunner } from "../../src/adapters/git/adapter.js";
import { worktreeGit } from "../../src/adapters/git/inventory-command.js";
import type { AuditContext } from "../../src/contracts/adapter.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";
import { runFixtureGit } from "../helpers/git.js";

const OPTIONS = {
  maxEntries: 10_000,
  measureBytes: true,
  minAgeMinutes: 0,
  quarantineTtlMinutes: 60,
  platform: process.platform === "linux" ? "linux" : "darwin",
} as const;

async function eligibleFixture() {
  // Git reports physical paths; match them when injecting failures.
  const home = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-git-probe-")));
  const main = join(home, "repo");
  const linked = join(home, "task");
  const remote = join(home, "remote.git");
  await runFixtureGit(["init", "--bare", remote], { home });
  await runFixtureGit(["init", "-b", "main", main], { home });
  await writeFile(join(main, "README.md"), "fixture\n");
  await writeFile(join(main, ".gitignore"), "ignored-*/\n");
  await runFixtureGit(["-C", main, "add", "README.md", ".gitignore"], { home });
  await runFixtureGit(["-C", main, "commit", "-m", "fixture"], { home });
  await runFixtureGit(["-C", main, "remote", "add", "origin", remote], { home });
  await runFixtureGit(["-C", main, "push", "-u", "origin", "main"], { home });
  await runFixtureGit(["-C", main, "branch", "task"], { home });
  await runFixtureGit(["-C", main, "push", "-u", "origin", "task"], { home });
  await runFixtureGit(["-C", main, "worktree", "add", linked, "task"], { home });
  const runGit: GitRunner = async (args) =>
    (await runFixtureGit(args, { home, maxBuffer: 4 * 1024 * 1024 })).stdout;
  const context: AuditContext = { home, now: new Date(), auditId: "audit-git-probe" };
  const linkedFinding = async (runner: GitRunner = runGit) => {
    const adapter = new GitWorktreeAuditAdapter(
      main,
      runner,
      undefined,
      async () => ({ status: "idle", matches: [] }),
      undefined,
      OPTIONS,
      { mountProbe: async () => ({ status: "clear", paths: [] }) },
    );
    const collection = await adapter.collect(context, await adapter.probe(context));
    const resource = collection.resources.find((candidate) => candidate.facts.isMain === false);
    return {
      collection,
      resource,
      finding: await adapter.classify(context, resource!),
    };
  };
  return { home, main, linked, runGit, linkedFinding };
}

// A probe that cannot finish must never look like a clean, idle checkout.
function failStatusFor(path: string, runGit: GitRunner, failure: () => Promise<string>) {
  return (async (args, signal) =>
    args[1] === path && args[2] === "status" ? failure() : runGit(args, signal)) as GitRunner;
}

function commandFailure(message: string, fields: Record<string, unknown>): Error {
  return Object.assign(new Error(message), fields);
}

describe("Git worktree probes fail closed", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("protects a linked worktree when its status probe fails or returns nothing", async () => {
    const fixture = await eligibleFixture();
    expect((await fixture.linkedFinding()).finding.state).toBe("eligible");

    for (const failure of [
      () =>
        Promise.reject(
          commandFailure("Command failed: git status\nfatal: index file corrupt", {
            code: 128,
            stdout: "",
          }),
        ),
      () =>
        Promise.reject(
          commandFailure("Command failed: git status", {
            killed: true,
            signal: "SIGTERM",
            stdout: "",
          }),
        ),
      () => Promise.resolve(""),
    ]) {
      const { collection, resource, finding } = await fixture.linkedFinding(
        failStatusFor(fixture.linked, fixture.runGit, failure),
      );

      expect(resource?.facts).toMatchObject({ inspectionComplete: false, statusComplete: false });
      expect(collection.diagnostics).toEqual([
        expect.objectContaining({ code: "GIT_WORKTREE_INSPECTION_FAILED" }),
      ]);
      expect(finding).toMatchObject({
        state: "unknown",
        roots: expect.arrayContaining([
          expect.objectContaining({ code: "git-inspection-incomplete" }),
        ]),
        candidateActions: [],
      });
    }
  }, 60_000);

  it("protects a linked worktree whose repository metadata is unreadable", async () => {
    const fixture = await eligibleFixture();
    await writeFile(join(fixture.linked, ".git"), "gitdir: missing-admin-directory\n");

    const { collection, finding } = await fixture.linkedFinding();

    expect(collection.diagnostics).toEqual([
      expect.objectContaining({ code: "GIT_WORKTREE_INSPECTION_FAILED" }),
    ]);
    expect(finding).toMatchObject({ state: "unknown", candidateActions: [] });
  }, 60_000);

  it.each([
    ["untracked", "nested", "dirty-worktree"],
    ["ignored", "ignored-nested", "ignored-worktree-content"],
  ] as const)(
    "protects a linked worktree holding an %s nested repository",
    async (_label, name, code) => {
      const fixture = await eligibleFixture();
      const nested = join(fixture.linked, name);
      await runFixtureGit(["init", "-b", "main", nested], { home: fixture.home });
      await writeFile(join(nested, "work.txt"), "uncommitted nested work\n");

      const { finding } = await fixture.linkedFinding();

      expect(finding).toMatchObject({
        state: "protected",
        roots: expect.arrayContaining([expect.objectContaining({ code })]),
        candidateActions: [],
      });
    },
    60_000,
  );

  it("protects worktrees when the default Git runner times out", async () => {
    const home = createFixtureDirectory(join(tmpdir(), "agentrinse-git-timeout-"));
    const bin = join(home, "bin");
    const main = join(home, "repo");
    const linked = join(home, "task");
    await mkdir(bin);
    await mkdir(main);
    await mkdir(linked);
    // `exec` replaces the shell so the timeout signal reaches the sleeping process.
    await writeFile(
      join(bin, "git"),
      '#!/bin/sh\ncase " $* " in *" status "*) exec sleep 5 ;; esac\nexit 0\n',
      { mode: 0o755 },
    );
    vi.stubEnv("PATH", `${bin}:${process.env.PATH ?? ""}`);
    const head = "a".repeat(40);
    const adapter = new GitWorktreeAuditAdapter(
      main,
      undefined,
      undefined,
      async () => ({ status: "idle", matches: [] }),
      undefined,
      { ...OPTIONS, gitTimeoutMs: 250 },
      {
        isolateRepositoryFailure: true,
        discovery: {
          records: [
            { path: main, head, branch: "refs/heads/main", detached: false, bare: false },
            { path: linked, head, branch: "refs/heads/task", detached: false, bare: false },
          ],
        },
        mountProbe: async () => ({ status: "clear", paths: [] }),
      },
    );
    const context: AuditContext = { home, now: new Date(), auditId: "audit-git-timeout" };

    const collection = await adapter.collect(context, await adapter.probe(context));
    const findings = await Promise.all(
      collection.resources.map((resource) => adapter.classify(context, resource)),
    );

    expect(collection.diagnostics).toHaveLength(2);
    for (const diagnostic of collection.diagnostics) {
      expect(diagnostic.code).toBe("GIT_WORKTREE_INSPECTION_FAILED");
    }
    expect(findings.map((finding) => finding.candidateActions)).toEqual([[], []]);
    expect(findings.map((finding) => finding.state)).not.toContain("eligible");
  }, 15_000);

  it.each([
    ["exits non-zero without output", "exit 128"],
    ["is killed by a signal", "kill -TERM $$"],
    ["exceeds its timeout", "exec sleep 5"],
  ] as const)(
    "rejects instead of returning empty output when Git %s",
    async (_label, body) => {
      const home = createFixtureDirectory(join(tmpdir(), "agentrinse-git-runner-"));
      const bin = join(home, "bin");
      await mkdir(bin);
      await writeFile(join(bin, "git"), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
      vi.stubEnv("PATH", `${bin}:${process.env.PATH ?? ""}`);

      await expect(worktreeGit(["-C", home, "rev-parse", "HEAD"], 250)).rejects.toThrow();
    },
    15_000,
  );
});
