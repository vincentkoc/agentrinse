import "../helpers/native-process-diagnostics.js";
import { execFile } from "node:child_process";
import { access, mkdir, readFile, realpath, utimes, writeFile } from "node:fs/promises";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, it, vi } from "vitest";

import {
  cleanCommandExitCode,
  cleanCommandStatus,
  executeCleanCommand,
  type FleetSummary,
} from "../../src/commands/clean.js";
import { DEFAULT_CONFIG } from "../../src/config/defaults.js";
import { commandEnvelopeSchema } from "../../src/contracts/output.js";
import { writeJsonAtomic } from "../../src/state/json-file.js";
import { runFixtureGit } from "../helpers/git.js";

const execFileAsync = promisify(execFile);
const NOW = new Date("2026-07-24T12:00:00.000Z");

async function run(
  command: string,
  args: string[],
  timeoutMs?: number,
): Promise<{ stdout: string; stderr: string }> {
  if (command === "git") {
    return await runFixtureGit(args);
  }
  const result = await execFileAsync(command, args, {
    encoding: "utf8",
    timeout: timeoutMs,
  });
  return { stdout: result.stdout, stderr: result.stderr };
}

async function gitFixture(): Promise<{
  home: string;
  main: string;
  linked: string;
  configPath: string;
  stateDir: string;
}> {
  const home = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-clean-")));
  const main = join(home, "repo");
  const linked = join(home, "task");
  const configPath = join(home, "config.json");
  const stateDir = join(home, "state");
  await runFixtureGit(["init", "-b", "main", main], { home });
  await writeFile(join(main, "README.md"), "fixture\n");
  await runFixtureGit(["-C", main, "add", "README.md"], { home });
  await runFixtureGit(
    [
      "-C",
      main,
      "-c",
      "user.name=AgentRinse",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "-m",
      "fixture",
    ],
    { home },
  );
  await runFixtureGit(["-C", main, "worktree", "add", "-b", "task", linked], { home });
  return { home, main, linked, configPath, stateDir };
}

async function pushedGitFixture(): Promise<{
  home: string;
  main: string;
  linked: string;
  configPath: string;
  stateDir: string;
}> {
  const value = await gitFixture();
  const remote = join(value.home, "remote.git");
  await runFixtureGit(["init", "--bare", remote], { home: value.home });
  await runFixtureGit(["-C", value.main, "remote", "add", "origin", remote], { home: value.home });
  await runFixtureGit(["-C", value.main, "push", "-u", "origin", "main"], { home: value.home });
  await runFixtureGit(["-C", value.main, "push", "-u", "origin", "task"], { home: value.home });
  await runFixtureGit(["-C", value.linked, "branch", "--set-upstream-to", "origin/task"], {
    home: value.home,
  });
  return value;
}

function fixtureConfig(projects: { root: string; names: ["node_modules"] }[]) {
  return {
    ...structuredClone(DEFAULT_CONFIG),
    adapters: {
      ...structuredClone(DEFAULT_CONFIG.adapters),
      codex: { enabled: false },
      claude: { enabled: false },
    },
    audit: {
      maxEntries: 100,
      measureBytes: true,
      gitTimeoutMs: 30_000,
      processOwnershipTimeoutMs: 30_000,
      deadlineMs: 180_000,
      phaseTimeoutMs: 30_000,
    },
    artifacts: {
      projects,
      minAgeMinutes: 0,
      minBytes: 0,
      processCheck: "required" as const,
    },
  };
}

describe("clean closeout profile", () => {
  it("returns a nonzero automation status for degraded safety evidence", () => {
    expect(cleanCommandExitCode({ status: "degraded" })).toBe(1);
    expect(cleanCommandExitCode({ status: "ok" })).toBeUndefined();
    expect(cleanCommandStatus({ probes: [], diagnostics: [] }, { status: "interrupted" })).toBe(
      "failed",
    );
  });

  it("scopes a compact dry run to one repository and protects the current worktree", async () => {
    const value = await gitFixture();
    const currentArtifact = join(value.linked, "node_modules");
    const unrelated = join(value.home, "unrelated");
    await mkdir(currentArtifact);
    await mkdir(join(unrelated, "node_modules"), { recursive: true });
    await writeFile(join(currentArtifact, "cache.bin"), "current");
    await writeFile(join(unrelated, "node_modules", "cache.bin"), "unrelated");
    await writeJsonAtomic(
      value.configPath,
      fixtureConfig([
        { root: value.linked, names: ["node_modules"] },
        { root: unrelated, names: ["node_modules"] },
      ]),
    );

    const result = await executeCleanCommand({
      home: value.home,
      config: value.configPath,
      stateDir: value.stateDir,
      profile: "closeout",
      cwd: value.linked,
      apply: false,
      yes: false,
      json: true,
      dependencies: {
        platform: "darwin",
        now: () => NOW,
        runCommand: async (command, args) =>
          command === "mo" ? { stdout: "Mole fixture\n", stderr: "" } : run(command, args),
      },
    });
    const envelope = commandEnvelopeSchema.parse(JSON.parse(result.output));
    const artifactFindings = result.audit.findings.filter(
      (finding) => finding.resource.kind === "build-artifact",
    );

    expect(result.summary.repositoryRoot).toBe(value.main);
    expect(result.summary.currentWorktree).toBe(value.linked);
    expect(result.summary.worktrees).toBe(2);
    expect(result.summary.protectedWorktrees).toBe(2);
    expect(result.summary.eligibleActions).toBe(0);
    expect(result.summary.gitInventory).toEqual({ status: "not-run", command: "git-inventory" });
    expect(result.summary.auditIncomplete).toBe(false);
    expect(result.summary.auditDeadlineExceeded).toBe(false);
    expect(result.summary.selectedUnprovenTargets).toBe(0);
    expect(result.summary.mole).toEqual({
      status: "available",
      suggestions: ["mo purge --dry-run", "mo clean --dry-run"],
    });
    expect(artifactFindings).toHaveLength(1);
    expect(artifactFindings[0]?.roots.map((root) => root.code)).toContain("current-worktree");
    // Sandboxes may fail-closed as blocked (e.g. mount inspection); never eligible.
    expect(artifactFindings[0]?.state).not.toBe("eligible");
    expect(["protected", "blocked"]).toContain(artifactFindings[0]?.state);
    expect(result.audit.probes.map((probe) => probe.adapter)).not.toContain("cursor");
    expect(envelope.command).toBe("clean");
    expect(result.status).toBe("ok");
    await Promise.all([
      access(result.summary.auditPath),
      access(result.summary.planPath),
      access(result.summary.configPath),
    ]);
    const scopedConfig = JSON.parse(await readFile(result.summary.configPath, "utf8"));
    expect(scopedConfig.adapters).not.toHaveProperty("openclaw");
    expect(
      Object.keys(scopedConfig.adapters).filter((id) => scopedConfig.adapters[id].enabled),
    ).toEqual(["git"]);
    expect(scopedConfig.artifacts.projects).toEqual([
      { root: value.linked, names: ["node_modules"] },
    ]);
  }, 30_000);

  it.each([true, false])(
    "reports incomplete provider reachability in closeout (json=%s)",
    async (json) => {
      const value = await gitFixture();
      const codexRoot = join(value.home, ".codex");
      await mkdir(codexRoot);
      const config = fixtureConfig([]);
      config.adapters.codex = { enabled: true };
      await writeJsonAtomic(value.configPath, config);

      const result = await executeCleanCommand({
        home: value.home,
        config: value.configPath,
        stateDir: value.stateDir,
        profile: "closeout",
        cwd: value.linked,
        apply: false,
        yes: false,
        json,
        dependencies: {
          platform: "linux",
          now: () => NOW,
          runCommand: run,
        },
      });

      expect(result.status).toBe("degraded");
      expect(cleanCommandExitCode(result)).toBe(1);
      if (json) {
        expect(commandEnvelopeSchema.parse(JSON.parse(result.output)).status).toBe("degraded");
      } else {
        const diagnostic = result.audit.diagnostics.find(
          (item) => item.code === "CODEX_WORKSPACE_METADATA_MISSING",
        )!;
        expect(result.output).toContain("Diagnostics:");
        expect(result.output).toContain(`${diagnostic.code}: ${diagnostic.message}`);
      }
      expect(result.audit.diagnostics.map((item) => item.code)).toContain(
        "CODEX_WORKSPACE_METADATA_MISSING",
      );
    },
    30_000,
  );

  it("applies only an existing safe artifact action from a fresh closeout plan", async () => {
    const value = await gitFixture();
    const artifact = join(value.main, "node_modules");
    const artifactFile = join(artifact, "cache.bin");
    await mkdir(artifact);
    await writeFile(artifactFile, "remove");
    await utimes(artifactFile, new Date(0), new Date(0));
    await utimes(artifact, new Date(0), new Date(0));
    await writeJsonAtomic(
      value.configPath,
      fixtureConfig([{ root: value.main, names: ["node_modules"] }]),
    );

    const result = await executeCleanCommand({
      home: value.home,
      config: value.configPath,
      stateDir: value.stateDir,
      profile: "closeout",
      cwd: value.linked,
      apply: true,
      yes: true,
      json: false,
      dependencies: {
        platform: process.platform,
        now: () => NOW,
        runCommand: run,
      },
    });

    expect(result.plan.actions).toHaveLength(1);
    expect(result.run?.status).toBe("completed");
    expect(
      result.run?.actions[0],
      `apply action should be applied; got ${JSON.stringify(result.run?.actions[0])}`,
    ).toMatchObject({ status: "applied" });
    await expect(access(artifact)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(join(value.main, "README.md"), "utf8")).resolves.toBe("fixture\n");
  }, 30_000);
});

describe("clean fleet profile", () => {
  it("requires explicit repositories and a bounded risk ceiling", async () => {
    const value = await gitFixture();
    const base = {
      home: value.home,
      config: value.configPath,
      stateDir: value.stateDir,
      profile: "fleet" as const,
      apply: false,
      yes: false,
      json: true,
    };

    await expect(executeCleanCommand({ ...base, repos: [] })).rejects.toThrow(
      "requires at least one --repo",
    );
    await expect(executeCleanCommand({ ...base, repos: [value.main] })).rejects.toThrow(
      "requires --max-risk safe or recoverable",
    );
    await expect(
      executeCleanCommand({
        ...base,
        repos: [value.main],
        maxRisk: "destructive",
      }),
    ).rejects.toThrow("supports only --max-risk safe or recoverable");
    await expect(
      executeCleanCommand({
        ...base,
        repos: ["relative/repo"],
        maxRisk: "safe",
      }),
    ).rejects.toThrow("requires absolute --repo paths");
  });

  it("deduplicates linked roots by common directory and skips empty apply state", async () => {
    const value = await gitFixture();
    const config = fixtureConfig([]);
    config.audit.measureBytes = false;
    await writeJsonAtomic(value.configPath, config);

    let worktreeListCalls = 0;
    const result = await executeCleanCommand({
      home: value.home,
      config: value.configPath,
      stateDir: value.stateDir,
      profile: "fleet",
      repos: [value.linked, value.main, value.linked],
      maxRisk: "safe",
      apply: true,
      yes: true,
      json: true,
      dependencies: {
        platform: "linux",
        now: () => new Date(),
        runCommand: async (command, args) => {
          if (command === "git" && args.includes("worktree") && args.includes("list")) {
            worktreeListCalls += 1;
          }
          return run(command, args);
        },
      },
    });
    const envelope = commandEnvelopeSchema.parse(JSON.parse(result.output));
    const summary = envelope.data as FleetSummary;

    expect(result.summary).toMatchObject({
      profile: "fleet",
      repositoryCount: 1,
      riskCeiling: "safe",
      candidateActions: 0,
      selectedActions: 0,
      gitInventory: { status: "not-run", command: "git-inventory" },
      excludedByRisk: 0,
      candidateQuarantineBytes: 0,
      selectedQuarantineBytes: 0,
    });
    expect(summary.candidatesByRisk).toEqual({
      safe: 0,
      recoverable: 0,
      destructive: 0,
      experimental: 0,
    });
    expect(result.run).toBeUndefined();
    expect(worktreeListCalls).toBe(1);
    await expect(access(join(value.stateDir, "locks"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(access(join(value.stateDir, "runs"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  }, 30_000);

  it("passes the configured bounded Git budget to fleet discovery", async () => {
    const value = await gitFixture();
    const config = fixtureConfig([]);
    config.audit.gitTimeoutMs = 12_345;
    await writeJsonAtomic(value.configPath, config);
    const timeouts: number[] = [];

    await executeCleanCommand({
      home: value.home,
      config: value.configPath,
      stateDir: value.stateDir,
      profile: "fleet",
      repos: [value.linked, value.main],
      maxRisk: "safe",
      apply: false,
      yes: false,
      json: true,
      dependencies: {
        platform: "linux",
        now: () => new Date(),
        runCommand: async (command, args, timeoutMs) => {
          if (command === "git") {
            timeouts.push(timeoutMs ?? 0);
          }
          return run(command, args);
        },
      },
    });

    expect(timeouts.length).toBeGreaterThan(0);
    expect(timeouts.every((timeoutMs) => timeoutMs === 12_345)).toBe(true);
  }, 30_000);

  it("removes only finished worktrees, including a squash whose exact PR head is absent from remote history", async () => {
    const { home, main, linked, configPath, stateDir } = await pushedGitFixture();
    const git = async (...args: string[]) =>
      (await runFixtureGit(["-C", linked, ...args], { home })).stdout.trim();
    await git("remote", "set-url", "origin", "https://github.com/owner/project.git");
    await git("commit", "--allow-empty", "-m", "topic");
    const head = await git("rev-parse", "HEAD");
    const artifact = join(main, "node_modules");
    await mkdir(artifact);
    await writeFile(join(artifact, "stay"), "keep");
    const config = fixtureConfig([{ root: main, names: ["node_modules"] }]);
    config.worktrees.minAgeMinutes = 0;
    await writeJsonAtomic(configPath, config);
    const options = {
      home,
      config: configPath,
      stateDir,
      profile: "fleet" as const,
      repos: [main],
      removeFinishedWorktrees: true,
      apply: false,
      yes: true,
      json: false,
    };
    const repo = { full_name: "owner/project", fork: false };
    const pr = {
      number: 1,
      state: "closed",
      merged_at: NOW.toISOString(),
      base: { repo },
      head: { repo, ref: "task", sha: head },
    };
    const api = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url) =>
        Response.json(String(url).includes("/pulls?") ? [pr] : repo),
      );
    try {
      pr.head.sha = "a".repeat(40);
      expect((await executeCleanCommand(options)).plan.actions).toEqual([]);
      pr.head.sha = head;
      const preview = await executeCleanCommand(options);
      expect(preview.output).toContain("Merged pull request");
      expect(preview.plan.actions.map((a) => a.target.path)).toEqual([linked]);
      const applied = await executeCleanCommand({ ...options, apply: true });
      expect(applied.summary.riskCeiling).toBe("destructive");
      expect(applied.summary.removal?.removed).toEqual([linked]);
      await expect(access(linked)).rejects.toMatchObject({ code: "ENOENT" });
      expect((await runFixtureGit(["-C", main, "rev-parse", "task"], { home })).stdout.trim()).toBe(
        head,
      );
      expect(await readFile(join(artifact, "stay"), "utf8")).toBe("keep");
    } finally {
      api.mockRestore();
    }
  }, 30000);

  it("keeps pushed branches without a verified merge and stops when an open PR appears", async () => {
    const { home, main, linked, configPath, stateDir } = await pushedGitFixture();
    await runFixtureGit(
      ["-C", main, "remote", "set-url", "origin", "git@github.com:owner/project.git"],
      { home },
    );
    await runFixtureGit(["-C", linked, "branch", "-m", "renamed"], { home });
    const config = fixtureConfig([]);
    config.worktrees.minAgeMinutes = 0;
    await writeJsonAtomic(configPath, config);
    const options = {
      home,
      config: configPath,
      stateDir,
      profile: "fleet" as const,
      repos: [main],
      removeFinishedWorktrees: true,
      apply: false,
      yes: true,
      json: false,
    };
    const repo = { full_name: "owner/project", fork: false };
    const sha = (await runFixtureGit(["-C", linked, "rev-parse", "HEAD"], { home })).stdout.trim();
    const pr = {
      number: 1,
      state: "open",
      merged_at: null as string | null,
      head: { repo, ref: "task", sha },
      base: { repo },
    };
    const api = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockImplementation(async (url) => {
        if (!String(url).includes("/pulls?")) return Response.json(repo);
        if (!String(url).includes("owner%3Atask")) return Response.json([]);
        const result = Response.json([pr]);
        pr.state = "open";
        return result;
      });
    try {
      expect((await executeCleanCommand(options)).plan.actions).toEqual([]);
      expect((await executeCleanCommand(options)).output).toContain("Open pull request");
      pr.state = "closed";
      expect((await executeCleanCommand(options)).plan.actions).toEqual([]);
      pr.state = "closed";
      pr.merged_at = NOW.toISOString();
      const result = await executeCleanCommand({ ...options, apply: true });
      expect(result.run?.actions[0]?.status).toBe("skipped-stale");
      await access(linked);
    } finally {
      api.mockRestore();
    }
  }, 30000);

  it("keeps a pushed branch when only a different remote has a merged PR for the same tip", async () => {
    const { home, main, linked, configPath, stateDir } = await pushedGitFixture();
    const git = async (...args: string[]) =>
      (await runFixtureGit(["-C", linked, ...args], { home })).stdout.trim();
    await git("remote", "set-url", "origin", "https://github.com/owner/project.git");
    await git("remote", "add", "other", "https://github.com/other/project.git");
    const config = fixtureConfig([]);
    config.worktrees.minAgeMinutes = 0;
    await writeJsonAtomic(configPath, config);
    const sha = await git("rev-parse", "HEAD");
    const options = {
      home,
      config: configPath,
      stateDir,
      profile: "fleet" as const,
      repos: [main],
      removeFinishedWorktrees: true,
      apply: false,
      yes: true,
      json: true,
    };
    let mode: "none" | "other" | "drift" = "none";
    const api = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const other = String(url).includes("/repos/other/");
      const repo = { full_name: other ? "other/project" : "owner/project", fork: false };
      if (!String(url).includes("/pulls?")) return Response.json(repo);
      if (mode === "none" || (mode === "other") !== other) return Response.json([]);
      if (mode === "drift")
        await git("remote", "set-url", "origin", "https://github.com/new/project.git");
      return Response.json([
        {
          number: 1,
          state: "closed",
          merged_at: NOW.toISOString(),
          head: { repo, ref: "task", sha },
          base: { repo },
        },
      ]);
    });
    try {
      expect((await executeCleanCommand(options)).plan.actions).toEqual([]);
      mode = "other";
      expect((await executeCleanCommand(options)).plan.actions).toEqual([]);
      mode = "drift";
      const drift = await executeCleanCommand(options);
      expect(drift.plan.actions).toEqual([]);
      expect(await git("remote", "get-url", "origin")).toBe("https://github.com/new/project.git");
      await access(linked);
    } finally {
      api.mockRestore();
    }
  }, 30000);

  it("applies safe artifacts and recoverable worktrees only at that ceiling", async () => {
    const safe = await gitFixture();
    const artifact = join(safe.main, "node_modules");
    await mkdir(artifact);
    await writeFile(join(artifact, "cache.bin"), "remove");
    await writeJsonAtomic(
      safe.configPath,
      fixtureConfig([{ root: safe.main, names: ["node_modules"] }]),
    );
    const safeResult = await executeCleanCommand({
      home: safe.home,
      config: safe.configPath,
      stateDir: safe.stateDir,
      profile: "fleet",
      repos: [safe.main],
      maxRisk: "safe",
      apply: true,
      yes: true,
      json: true,
      dependencies: {
        platform: process.platform,
        now: () => new Date(),
        runCommand: run,
      },
    });
    expect(safeResult.run?.actions[0]?.status).toBe("applied");
    await expect(access(artifact)).rejects.toMatchObject({ code: "ENOENT" });

    const recoverable = await pushedGitFixture();
    await writeFile(join(recoverable.main, "KEEP.md"), "keep\n");
    await runFixtureGit(["-C", recoverable.main, "add", "KEEP.md"], { home: recoverable.home });
    await runFixtureGit(
      [
        "-C",
        recoverable.main,
        "-c",
        "user.name=AgentRinse",
        "-c",
        "user.email=fixture@example.invalid",
        "commit",
        "-m",
        "pin main",
      ],
      { home: recoverable.home },
    );
    await runFixtureGit(["-C", recoverable.main, "tag", "--no-sign", "keep"], {
      home: recoverable.home,
    });
    const config = fixtureConfig([]);
    config.worktrees.minAgeMinutes = 0;
    config.pins = [{ gitRef: "refs/tags/keep" }];
    await writeJsonAtomic(recoverable.configPath, config);
    const recoverableResult = await executeCleanCommand({
      home: recoverable.home,
      config: recoverable.configPath,
      stateDir: recoverable.stateDir,
      profile: "fleet",
      repos: [join(recoverable.home, "missing"), recoverable.main],
      maxRisk: "recoverable",
      apply: true,
      yes: true,
      json: false,
      dependencies: {
        platform: process.platform === "linux" ? "linux" : "darwin",
        now: () => new Date(),
        runCommand: run,
      },
    });

    expect(recoverableResult.summary.candidatesByRisk.recoverable).toBe(1);
    expect(recoverableResult.run?.actions).toEqual([
      expect.objectContaining({
        type: "worktree.quarantine",
        status: "applied",
      }),
    ]);
    expect(recoverableResult.audit.diagnostics.map((diagnostic) => diagnostic.code)).toContain(
      "GIT_PROBE_FAILED",
    );
    expect(recoverableResult.output).toContain("GIT_PROBE_FAILED:");
    await expect(access(recoverable.linked)).rejects.toMatchObject({ code: "ENOENT" });
  }, 120_000);
});

describe("clean audit budget and JSON progress", () => {
  it("writes JSON progress to stderr without polluting stdout", async () => {
    const value = await gitFixture();
    await writeJsonAtomic(value.configPath, fixtureConfig([]));
    const writes: string[] = [];
    const originalWrite = process.stderr.write.bind(process.stderr);
    const spy = vi.spyOn(process.stderr, "write").mockImplementation(((
      chunk: unknown,
      ...rest: unknown[]
    ) => {
      writes.push(String(chunk));
      return originalWrite(chunk as never, ...(rest as never[]));
    }) as typeof process.stderr.write);

    try {
      const result = await executeCleanCommand({
        home: value.home,
        config: value.configPath,
        stateDir: value.stateDir,
        profile: "closeout",
        cwd: value.linked,
        apply: false,
        yes: false,
        json: true,
        dependencies: {
          platform: "linux",
          now: () => NOW,
          runCommand: run,
        },
      });

      expect(result.output.trim().startsWith("{")).toBe(true);
      expect(JSON.parse(result.output)).toMatchObject({ command: "clean" });
      const progress = writes
        .map((chunk) => chunk.trim())
        .filter((chunk) => chunk.startsWith("{"))
        .map((chunk) => JSON.parse(chunk));
      expect(progress.length).toBeGreaterThan(0);
      expect(progress.every((event) => event.source === "agentrinse.clean")).toBe(true);
      expect(progress.some((event) => event.type === "phase.started")).toBe(true);
    } finally {
      spy.mockRestore();
    }
  }, 30_000);

  it("marks the summary when the total audit deadline is exceeded", async () => {
    const value = await gitFixture();
    const config = fixtureConfig([]);
    config.audit.deadlineMs = 1;
    config.audit.phaseTimeoutMs = 30_000;
    await writeJsonAtomic(value.configPath, config);

    const result = await executeCleanCommand({
      home: value.home,
      config: value.configPath,
      stateDir: value.stateDir,
      profile: "closeout",
      cwd: value.linked,
      apply: false,
      yes: false,
      json: true,
      dependencies: {
        platform: "linux",
        now: () => NOW,
        runCommand: run,
      },
    });

    expect(result.summary.auditDeadlineExceeded).toBe(true);
    expect(result.summary.auditIncomplete).toBe(true);
    expect(
      result.audit.diagnostics.some(
        (diagnostic) => diagnostic.code === "AUDIT_PHASE_DEADLINE_EXCEEDED",
      ),
    ).toBe(true);
  }, 30_000);
}, 30_000);
