import { mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { GitWorktreeAuditAdapter } from "../../src/adapters/git/adapter.js";
import type { AuditContext } from "../../src/contracts/adapter.js";
import { ReachabilityIndex } from "../../src/core/reachability.js";
import { runFixtureGit, spawnFixtureGit } from "../helpers/git.js";

describe("GitWorktreeAuditAdapter", () => {
  it("requires an explicit repository root", async () => {
    const context: AuditContext = {
      home: createFixtureDirectory(join(tmpdir(), "agentrinse-git-")),
      now: new Date("2026-07-23T00:00:00.000Z"),
      auditId: "audit-git",
    };
    const adapter = new GitWorktreeAuditAdapter(undefined);

    expect((await adapter.probe(context)).status).toBe("degraded");
  });

  it("contains repository collection failures as diagnostics", async () => {
    const home = createFixtureDirectory(join(tmpdir(), "agentrinse-git-"));
    const context: AuditContext = {
      home,
      now: new Date("2026-07-23T00:00:00.000Z"),
      auditId: "audit-git-failure",
    };
    const adapter = new GitWorktreeAuditAdapter(home, async (args) => {
      if (args.includes("--show-toplevel")) {
        return `${home}\n`;
      }
      throw new Error("repository changed during collection");
    });

    const collection = await adapter.collect(context, await adapter.probe(context));

    expect(collection.resources).toEqual([]);
    expect(collection.diagnostics).toEqual([
      expect.objectContaining({
        code: "GIT_REPOSITORY_INSPECTION_FAILED",
        message: "repository changed during collection",
      }),
    ]);
  });

  it("contains malformed fleet discovery without returning partial resources", async () => {
    const home = createFixtureDirectory(join(tmpdir(), "agentrinse-git-"));
    const context: AuditContext = {
      home,
      now: new Date("2026-07-23T00:00:00.000Z"),
      auditId: "audit-git-parse-failure",
    };
    const adapter = new GitWorktreeAuditAdapter(
      home,
      async (args) => {
        if (args.includes("--show-toplevel")) {
          return `${home}\n`;
        }
        return "HEAD before-worktree\0";
      },
      undefined,
      undefined,
      undefined,
      undefined,
      { isolateRepositoryFailure: true },
    );

    const collection = await adapter.collect(context, await adapter.probe(context));

    expect(collection.resources).toEqual([]);
    expect(collection.diagnostics).toEqual([
      expect.objectContaining({ code: "GIT_REPOSITORY_INSPECTION_FAILED" }),
    ]);
  });

  it("protects a fleet worktree when its path inspection fails", async () => {
    const home = createFixtureDirectory(join(tmpdir(), "agentrinse-git-"));
    const context: AuditContext = {
      home,
      now: new Date("2026-07-23T00:00:00.000Z"),
      auditId: "audit-git-path-failure",
    };
    const adapter = new GitWorktreeAuditAdapter(
      home,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      {
        isolateRepositoryFailure: true,
        discovery: {
          records: [{ path: home, detached: false, bare: false }],
        },
        inspect: async () => {
          throw new Error("path inspection failed");
        },
      },
    );

    const collection = await adapter.collect(context, await adapter.probe(context));

    expect(collection.resources).toHaveLength(1);
    expect(collection.resources[0]?.facts.inspectionComplete).toBe(false);
    expect(await adapter.classify(context, collection.resources[0]!)).toMatchObject({
      state: "unknown",
      candidateActions: [],
      roots: expect.arrayContaining([
        expect.objectContaining({ code: "git-inspection-incomplete" }),
      ]),
    });
    expect(collection.diagnostics).toEqual([
      expect.objectContaining({
        code: "GIT_WORKTREE_INSPECTION_FAILED",
        message: "path inspection failed",
      }),
    ]);
  });

  it("inventories worktrees as protected using a fake Git runner", async () => {
    const home = createFixtureDirectory(join(tmpdir(), "agentrinse-git-"));
    const main = join(home, "repo");
    const linked = join(home, "task");
    await mkdir(main);
    await mkdir(linked);
    const context: AuditContext = {
      home,
      now: new Date("2026-07-23T00:00:00.000Z"),
      auditId: "audit-git",
    };
    const runner = async (args: string[]) => {
      if (args.includes("--show-toplevel")) {
        return `${main}\n`;
      }
      const worktree = args[1];
      const command = args[2];
      if (command === "worktree") {
        return [
          `worktree ${main}`,
          "HEAD aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "branch refs/heads/main",
          "",
          `worktree ${linked}`,
          "HEAD bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          "branch refs/heads/task",
          "",
        ].join("\0");
      }
      if (command === "reflog") return "HEAD@{1}";
      if (command === "status") {
        return worktree === linked
          ? [
              "# branch.oid bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
              "# branch.head task",
              "# branch.upstream origin/task",
              "# branch.ab +1 -0",
              "1 M. N... 100644 100644 100644 a a staged.ts",
              "",
            ].join("\0")
          : [
              "# branch.oid aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
              "# branch.head main",
              "# branch.upstream origin/main",
              "# branch.ab +0 -0",
              "",
            ].join("\0");
      }
      if (command === "remote") {
        return "origin\n";
      }
      if (command === "ls-files") {
        return "";
      }
      if (command === "rev-list") {
        const gitRef = args.at(-1);
        if (
          (worktree === main && gitRef === "refs/remotes/origin/main") ||
          (worktree === linked &&
            ["refs/heads/task", "refs/remotes/origin/task"].includes(gitRef ?? ""))
        ) {
          return "";
        }
        return `${args[3]}\n`;
      }
      if (args.includes("--is-shallow-repository")) return "false";
      if (command === "rev-parse" && args.at(-1) === "refs/tags/v0.2.0^{commit}") {
        return "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\n";
      }
      if (command === "for-each-ref") {
        const refs =
          worktree === linked
            ? ["refs/heads/task", "refs/remotes/origin/task", "refs/tags/v0.2.0"]
            : ["refs/heads/main", "refs/remotes/origin/main"];
        const requested = args.at(-1);
        return requested !== undefined && refs.includes(requested) ? `${requested}\n` : "";
      }
      if (command === "rev-parse" && args.includes("--git-path")) {
        return `.git/${args.at(-1)!}`;
      }
      if (command === "rev-parse" && args.includes("--git-common-dir")) {
        return `${join(main, ".git")}\n`;
      }
      if (command === "stash") return "";
      throw new Error(`unexpected Git command: ${args.join(" ")}`);
    };
    const reachability = new ReachabilityIndex();
    reachability.add({
      path: linked,
      code: "recent-session",
      source: "codex",
      detail: "Codex metadata references this workspace.",
    });
    reachability.addGitRef("refs/heads/task", {
      code: "user-pin",
      source: "config",
      detail: "User configuration pins this resource.",
      evidenceRef: "pin:branch",
    });
    reachability.addGitRef("refs/tags/v0.2.0", {
      code: "user-pin",
      source: "config",
      detail: "User configuration pins this resource.",
      evidenceRef: "pin:tag",
    });
    reachability.addGitRef("refs/remotes/origin/task", {
      code: "user-pin",
      source: "config",
      detail: "User configuration pins this resource.",
      evidenceRef: "pin:remote",
    });
    const adapter = new GitWorktreeAuditAdapter(
      main,
      runner,
      async (path) => path === join(linked, ".git", "MERGE_HEAD"),
      async (path) =>
        path === linked
          ? { status: "busy", matches: [{ pid: 42, source: "cwd", path: linked }] }
          : { status: "idle", matches: [] },
      reachability,
    );

    const probe = await adapter.probe(context);
    const collection = await adapter.collect(context, probe);
    const findings = await Promise.all(
      collection.resources.map((resource) => adapter.classify(context, resource)),
    );
    expect(collection.resources).toHaveLength(2);
    expect(findings.map((finding) => finding.state)).toEqual(["protected", "protected"]);
    expect(findings[0]?.roots.map((root) => root.code)).toContain("main-worktree");
    expect(findings[1]?.roots.map((root) => root.code)).toEqual(
      expect.arrayContaining([
        "dirty-worktree",
        "git-operation-in-progress",
        "recent-session",
        "unpushed-commit",
        "user-pin",
      ]),
    );
    expect(findings[1]?.roots.map((root) => root.code)).not.toContain("live-process-worktree");
    expect(collection.resources[1]?.facts).toMatchObject({
      staged: 1,
      dirty: true,
      ahead: 1,
      localReachable: true,
      remoteReachable: false,
      unpushed: true,
      operations: ["merge"],
      processOwnership: "idle",
      processOwnershipDeferred: true,
      processMatches: [],
      inspectionComplete: true,
    });
    expect(
      reachability
        .rootsFor(join(linked, "node_modules"), context.now.toISOString())
        .filter((root) => root.code === "user-pin"),
    ).toHaveLength(3);
  });

  it("keeps the primary worktree identity when auditing from a linked worktree", async () => {
    const home = createFixtureDirectory(join(tmpdir(), "agentrinse-git-"));
    const main = join(home, "repo");
    const linked = join(home, "task");
    await mkdir(main);
    await mkdir(linked);
    const context: AuditContext = {
      home,
      now: new Date("2026-07-23T00:00:00.000Z"),
      auditId: "audit-linked-root",
    };
    const runner = async (args: string[]) => {
      if (args.includes("--show-toplevel")) {
        return `${linked}\n`;
      }
      const worktree = args[1];
      const command = args[2];
      if (command === "worktree") {
        return [
          `worktree ${main}`,
          "HEAD aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "branch refs/heads/main",
          "",
          `worktree ${linked}`,
          "HEAD bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          "branch refs/heads/task",
          "",
        ].join("\0");
      }
      if (command === "reflog") return "HEAD@{1}";
      if (command === "status") {
        const branch = worktree === main ? "main" : "task";
        const head =
          worktree === main
            ? "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
            : "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
        return [`# branch.oid ${head}`, `# branch.head ${branch}`, ""].join("\0");
      }
      if (command === "remote" || command === "for-each-ref") {
        return "";
      }
      if (command === "ls-files") {
        return "";
      }
      if (command === "rev-list") {
        return "";
      }
      if (command === "rev-parse" && args.includes("--git-path")) {
        return `.git/${args.at(-1)!}`;
      }
      if (command === "rev-parse" && args.includes("--git-common-dir")) {
        return `${join(main, ".git")}\n`;
      }
      if (command === "stash") return "";
      throw new Error(`unexpected Git command: ${args.join(" ")}`);
    };
    const adapter = new GitWorktreeAuditAdapter(
      linked,
      runner,
      async () => false,
      async () => ({ status: "idle", matches: [] }),
    );

    const collection = await adapter.collect(context, await adapter.probe(context));

    expect(collection.resources.map((resource) => resource.resource.displayName)).toEqual([
      "Main worktree",
      "Linked worktree",
    ]);
    expect(collection.resources.map((resource) => resource.facts.isMain)).toEqual([true, false]);
  });

  it("offers quarantine only for a fully proven inactive linked worktree", async () => {
    const home = createFixtureDirectory(join(tmpdir(), "agentrinse-git-"));
    const main = join(home, "repo");
    const linked = join(home, "task");
    await mkdir(main);
    await mkdir(linked);
    const context: AuditContext = {
      home,
      now: new Date("2026-07-24T00:00:00.000Z"),
      auditId: "audit-eligible",
    };
    const runner = async (args: string[]) => {
      if (args.includes("--show-toplevel")) {
        return `${main}\n`;
      }
      const worktree = args[1];
      const command = args[2];
      if (command === "worktree") {
        return [
          `worktree ${main}`,
          "HEAD aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "branch refs/heads/main",
          "",
          `worktree ${linked}`,
          "HEAD bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          "branch refs/heads/task",
          "",
        ].join("\0");
      }
      if (command === "status") {
        const branch = worktree === main ? "main" : "task";
        const head =
          worktree === main
            ? "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
            : "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
        return [
          `# branch.oid ${head}`,
          `# branch.head ${branch}`,
          `# branch.upstream origin/${branch}`,
          "# branch.ab +0 -0",
          "",
        ].join("\0");
      }
      if (command === "remote") {
        return "origin\n";
      }
      if (command === "ls-files") {
        return "";
      }
      if (command === "rev-list") {
        return "";
      }
      if (command === "for-each-ref") {
        if (args.includes("--points-at")) {
          return "";
        }
        const branch = worktree === main ? "main" : "task";
        return `refs/heads/${branch}\nrefs/remotes/origin/${branch}\n`;
      }
      if (command === "rev-parse" && args.includes("--git-path")) {
        return `.git/${args.at(-1)!}`;
      }
      if (command === "rev-parse" && args.includes("--git-common-dir")) {
        return `${join(main, ".git")}\n`;
      }
      if (command === "stash") return "";
      throw new Error(`unexpected Git command: ${args.join(" ")}`);
    };
    const reachability = new ReachabilityIndex();
    reachability.addGitRef("refs/tags/missing", {
      code: "user-pin",
      source: "config",
      detail: "User configuration pins this resource.",
    });
    let activity = "HEAD@{1}";
    const adapter = new GitWorktreeAuditAdapter(
      main,
      (args) => (args[2] === "reflog" ? Promise.resolve(activity) : runner(args)),
      async () => false,
      async () => ({ status: "idle", matches: [] }),
      reachability,
      {
        maxEntries: 100,
        measureBytes: true,
        minAgeMinutes: 14 * 24 * 60,
        quarantineTtlMinutes: 7 * 24 * 60,
        platform: "darwin",
      },
      {
        measure: async () => ({
          bytes: 4096,
          entries: 3,
          symlinksSkipped: 0,
          specialEntries: 0,
          vcsMetadataEntries: 0,
          truncated: false,
          newestMtimeMs: Date.parse("2026-07-01T00:00:00.000Z"),
          fingerprint: "c".repeat(64),
          mountBoundaries: 0,
        }),
        mountProbe: async () => ({ status: "clear", paths: [] }),
      },
    );

    const collection = await adapter.collect(context, await adapter.probe(context));
    const findings = await Promise.all(
      collection.resources.map((resource) => adapter.classify(context, resource)),
    );
    expect(findings[0]?.state).toBe("protected");
    expect(findings[1]?.state).toBe("eligible");
    expect(findings[1]?.candidateActions).toEqual([
      expect.objectContaining({
        type: "worktree.quarantine",
        risk: "recoverable",
        expectedReclaimBytes: 0,
        pendingQuarantineBytes: 4096,
        quarantineTtlMinutes: 7 * 24 * 60,
        target: expect.objectContaining({
          path: linked,
          repositoryCommonDir: join(main, ".git"),
          branch: "refs/heads/task",
          head: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          measuredBytes: 4096,
          fingerprint: "c".repeat(64),
        }),
      }),
    ]);
    activity = `HEAD@{${context.now.getTime() / 1000}}`;
    const recent = await adapter.collect(context, await adapter.probe(context));
    expect(await adapter.classify(context, recent.resources[1]!)).toMatchObject({
      state: "protected",
      candidateActions: [],
      roots: [expect.objectContaining({ code: "recent-resource" })],
    });
  });

  it("classifies literal branch names and impossible stash labels from real Git", async () => {
    const home = createFixtureDirectory(join(tmpdir(), "agentrinse-git-stash-"));
    const main = join(home, "repo");
    const linked = join(home, "linked");
    const git = async (...args: string[]) => (await runFixtureGit(args, { home })).stdout;
    await git("init", "-b", "task", main);
    await writeFile(join(main, "README.md"), "fixture\n");
    await git("-C", main, "add", "README.md");
    await git("-C", main, "commit", "-m", "fixture");
    await git("-C", main, "worktree", "add", "-b", "refs/heads/task", linked);
    expect((await git("-C", linked, "symbolic-ref", "HEAD")).trim()).toBe(
      "refs/heads/refs/heads/task",
    );
    // --short disambiguates refs; porcelain and stash subjects retain the literal branch name.
    expect((await git("-C", linked, "symbolic-ref", "--short", "HEAD")).trim()).toBe(
      "heads/refs/heads/task",
    );
    const context: AuditContext = { home, now: new Date(), auditId: "audit-stash-labels" };
    const adapter = new GitWorktreeAuditAdapter(
      main,
      (args) => git(...args),
      undefined,
      async () => ({ status: "idle", matches: [] }),
      undefined,
      undefined,
      { mountProbe: async () => ({ status: "clear", paths: [] }) },
    );
    const collect = async () => {
      const result = await adapter.collect(context, await adapter.probe(context));
      expect(result.diagnostics).toEqual([]);
      return result.resources;
    };
    await writeFile(join(main, "README.md"), "parked on task\n");
    await git("-C", main, "stash", "push", "-m", "parked");
    expect((await git("-C", main, "stash", "list", "-1", "--format=%gs")).trim()).toBe(
      "On task: parked",
    );
    const otherBranch = (await collect()).find((resource) => resource.facts.isMain === false)!;
    expect(otherBranch.facts).toMatchObject({
      branch: "refs/heads/task",
      stashedEntries: 0,
      otherBranchStashedEntries: 1,
      unclassifiedStashedEntries: 0,
    });
    expect(
      (await adapter.classify(context, otherBranch)).roots.map((root) => root.code),
    ).not.toContain("stashed-worktree");
    await writeFile(join(linked, "README.md"), "parked on refs/heads/task\n");
    await git("-C", linked, "stash", "push", "-m", "parked");
    expect((await git("-C", main, "stash", "list", "-1", "--format=%gs")).trim()).toBe(
      "On refs/heads/task: parked",
    );
    for (const resource of await collect()) {
      expect(resource.facts).toMatchObject({
        stashedEntries: 1,
        otherBranchStashedEntries: 1,
        unclassifiedStashedEntries: 0,
      });
      expect((await adapter.classify(context, resource)).roots.map((root) => root.code)).toContain(
        "stashed-worktree",
      );
    }
    await expect(git("-C", main, "check-ref-format", "--branch", "task..backup")).rejects.toThrow();
    await writeFile(join(main, "README.md"), "custom parked work\n");
    const stash = (await git("-C", main, "stash", "create")).trim();
    await git("-C", main, "restore", "README.md");
    await git("-C", main, "stash", "store", "-m", "On task..backup: parked", stash);
    expect((await git("-C", main, "stash", "list", "-1", "--format=%gs")).trim()).toBe(
      "On task..backup: parked",
    );
    for (const resource of await collect()) {
      expect(resource.facts).toMatchObject({
        stashedEntries: 1,
        otherBranchStashedEntries: 1,
        unclassifiedStashedEntries: 1,
      });
      expect((await adapter.classify(context, resource)).roots.map((root) => root.code)).toContain(
        "stash-ownership-unknown",
      );
    }
  });

  it("discovers an eligible linked worktree from real Git porcelain", async () => {
    const home = createFixtureDirectory(join(tmpdir(), "agentrinse-git-real-"));
    const main = join(home, "repo");
    const linked = join(home, "task");
    const remote = join(home, "remote.git");
    await runFixtureGit(["init", "--bare", remote], { home });
    await runFixtureGit(["init", "-b", "main", main], { home });
    await writeFile(join(main, "README.md"), "fixture\n");
    await writeFile(join(main, ".gitignore"), ".env\nnode_modules/\n");
    await runFixtureGit(["-C", main, "add", "README.md", ".gitignore"], { home });
    await runFixtureGit(["-C", main, "commit", "-m", "fixture"], { home });
    await runFixtureGit(["-C", main, "remote", "add", "origin", remote], { home });
    await runFixtureGit(["-C", main, "push", "-u", "origin", "main"], { home });
    await runFixtureGit(["-C", main, "branch", "task"], { home });
    await runFixtureGit(["-C", main, "push", "-u", "origin", "task"], { home });
    await runFixtureGit(["-C", main, "worktree", "add", linked, "task"], { home });
    const runGit = async (args: string[]) =>
      (await runFixtureGit(args, { home, maxBuffer: 4 * 1024 * 1024 })).stdout;
    const adapter = new GitWorktreeAuditAdapter(
      main,
      runGit,
      undefined,
      async () => ({ status: "idle", matches: [] }),
      undefined,
      {
        maxEntries: 10_000,
        measureBytes: true,
        minAgeMinutes: 0,
        quarantineTtlMinutes: 60,
        platform: process.platform === "linux" ? "linux" : "darwin",
      },
      {
        mountProbe: async () => ({ status: "clear", paths: [] }),
      },
    );
    const context: AuditContext = {
      home,
      now: new Date(),
      auditId: "audit-real-git",
    };

    const collection = await adapter.collect(context, await adapter.probe(context));
    const physicalMain = await realpath(main);
    const physicalLinked = await realpath(linked);
    const linkedResource = collection.resources.find((resource) => resource.facts.isMain === false);
    expect(linkedResource).toBeDefined();

    const finding = await adapter.classify(context, linkedResource!);

    expect(collection.diagnostics).toEqual([]);
    expect(finding.state).toBe("eligible");
    expect(finding.candidateActions[0]).toMatchObject({
      type: "worktree.quarantine",
      expectedReclaimBytes: 0,
      target: {
        path: physicalLinked,
        repositoryCommonDir: join(physicalMain, ".git"),
        branch: "refs/heads/task",
      },
    });
    await runFixtureGit(["-C", linked, "branch", "--unset-upstream"], { home });
    const noUpstreamCollection = await adapter.collect(context, await adapter.probe(context));
    const noUpstreamResource = noUpstreamCollection.resources.find(
      (resource) => resource.facts.isMain === false,
    );
    expect(noUpstreamResource?.facts).toMatchObject({
      upstream: undefined,
      remoteConfigured: true,
      remoteReachable: true,
      unpushed: false,
    });
    expect(await adapter.classify(context, noUpstreamResource!)).toMatchObject({
      state: "eligible",
    });
    expect(
      await adapter.classify(context, {
        ...noUpstreamResource!,
        facts: { ...noUpstreamResource!.facts, detached: true },
      }),
    ).toMatchObject({
      state: "protected",
      roots: expect.arrayContaining([expect.objectContaining({ code: "detached-worktree" })]),
    });
    const reservedFinding = await adapter.classify(context, {
      ...linkedResource!,
      resource: {
        ...linkedResource!.resource,
        path: join(home, ".agentrinse-quarantine"),
      },
    });
    expect(reservedFinding).toMatchObject({
      state: "protected",
      roots: expect.arrayContaining([
        expect.objectContaining({ code: "worktree-quarantine-path-reserved" }),
      ]),
      candidateActions: [],
    });

    await writeFile(join(linked, ".env"), "local-only\n");
    const ignoredCollection = await adapter.collect(context, await adapter.probe(context));
    const ignoredResource = ignoredCollection.resources.find(
      (resource) => resource.facts.isMain === false,
    );
    const ignoredFinding = await adapter.classify(context, ignoredResource!);
    expect(ignoredFinding).toMatchObject({
      state: "protected",
      roots: expect.arrayContaining([
        expect.objectContaining({ code: "ignored-worktree-content" }),
      ]),
    });

    await mkdir(join(linked, "node_modules", "left-pad"), { recursive: true });
    await writeFile(join(linked, "node_modules", "left-pad", "index.js"), "module.exports = 0;\n");
    const mixedCollection = await adapter.collect(context, await adapter.probe(context));
    const mixedResource = mixedCollection.resources.find(
      (resource) => resource.facts.isMain === false,
    );
    const mixedFinding = await adapter.classify(context, mixedResource!);
    expect(mixedFinding.roots.map((root) => root.code)).toContain("ignored-worktree-content");
    expect(mixedFinding.roots.map((root) => root.code)).not.toContain("ignored-dependency-install");

    await rm(join(linked, ".env"));
    const installCollection = await adapter.collect(context, await adapter.probe(context));
    const installResource = installCollection.resources.find(
      (resource) => resource.facts.isMain === false,
    );
    expect(installResource?.facts).toMatchObject({ ignored: 1, ignoredDependencyInstalls: 1 });
    const installFinding = await adapter.classify(context, installResource!);
    expect(installFinding).toMatchObject({
      state: "protected",
      candidateActions: [],
      roots: expect.arrayContaining([
        expect.objectContaining({ code: "ignored-dependency-install" }),
      ]),
    });
    expect(installFinding.roots.map((root) => root.code)).not.toContain("ignored-worktree-content");

    await rm(join(linked, "node_modules"), { recursive: true });
    await runFixtureGit(["-C", linked, "update-index", "--assume-unchanged", "README.md"], {
      home,
    });
    const suppressedCollection = await adapter.collect(context, await adapter.probe(context));
    const suppressedResource = suppressedCollection.resources.find(
      (resource) => resource.facts.isMain === false,
    );
    const suppressedFinding = await adapter.classify(context, suppressedResource!);
    expect(suppressedFinding).toMatchObject({
      state: "protected",
      roots: expect.arrayContaining([expect.objectContaining({ code: "git-status-suppressed" })]),
    });
    await runFixtureGit(["-C", linked, "update-index", "--no-assume-unchanged", "README.md"], {
      home,
    });

    const linkedFinding = async () => {
      const collected = await adapter.collect(context, await adapter.probe(context));
      return adapter.classify(
        context,
        collected.resources.find((resource) => resource.facts.isMain === false)!,
      );
    };
    await writeFile(join(main, "README.md"), "parked on main\n");
    await runFixtureGit(["-C", main, "stash", "push", "-m", "main work"], { home });
    expect((await linkedFinding()).state).toBe("eligible");

    await writeFile(join(main, "README.md"), "custom parked work\n");
    const stashHead = (await runGit(["-C", main, "stash", "create"])).trim();
    await runGit(["-C", main, "restore", "README.md"]);
    await runGit(["-C", main, "stash", "store", "-m", "custom parked work", stashHead]);
    expect(await linkedFinding()).toMatchObject({
      state: "protected",
      roots: expect.arrayContaining([expect.objectContaining({ code: "stash-ownership-unknown" })]),
      candidateActions: [],
    });
    await runFixtureGit(["-C", main, "stash", "drop"], { home });

    await writeFile(join(linked, "README.md"), "parked on task\n");
    await runFixtureGit(["-C", linked, "stash", "push", "-m", "task work"], { home });
    const stashedFinding = await linkedFinding();
    expect(stashedFinding).toMatchObject({
      state: "protected",
      roots: expect.arrayContaining([expect.objectContaining({ code: "stashed-worktree" })]),
      candidateActions: [],
    });
    await runFixtureGit(["-C", linked, "stash", "drop"], { home });
    await runFixtureGit(["-C", main, "stash", "drop"], { home });

    const failingMeasurementAdapter = new GitWorktreeAuditAdapter(
      main,
      runGit,
      undefined,
      async () => ({ status: "idle", matches: [] }),
      undefined,
      {
        maxEntries: 10_000,
        measureBytes: true,
        minAgeMinutes: 0,
        quarantineTtlMinutes: 60,
        platform: process.platform === "linux" ? "linux" : "darwin",
      },
      {
        measure: async () => {
          throw new Error("injected measurement failure");
        },
        mountProbe: async () => ({ status: "clear", paths: [] }),
      },
    );
    const failedCollection = await failingMeasurementAdapter.collect(
      context,
      await failingMeasurementAdapter.probe(context),
    );
    const failedResource = failedCollection.resources.find(
      (resource) => resource.facts.isMain === false,
    );
    const failedFinding = await failingMeasurementAdapter.classify(context, failedResource!);
    expect(failedResource?.facts.inspectionComplete).toBe(false);
    expect(failedCollection.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "GIT_WORKTREE_INSPECTION_FAILED",
          message: "injected measurement failure",
        }),
      ]),
    );
    expect(failedFinding).toMatchObject({
      state: "unknown",
      roots: expect.arrayContaining([
        expect.objectContaining({ code: "git-inspection-incomplete" }),
      ]),
      candidateActions: [],
    });
  });
  it("inspects a repository whose index listing exceeds 4 MiB with the default Git runner", async () => {
    const home = createFixtureDirectory(join(tmpdir(), "agentrinse-git-large-index-"));
    const main = join(home, "repo");
    await runFixtureGit(["init", "-b", "main", main], { home });
    await writeFile(join(main, "README.md"), "fixture\n");
    await runFixtureGit(["-C", main, "add", "README.md"], { home });
    await runFixtureGit(["-C", main, "commit", "-m", "fixture"], { home });
    const blob = (
      await runFixtureGit(["-C", main, "rev-parse", "HEAD:README.md"], { home })
    ).stdout.trim();
    // Index-only entries: `ls-files -z --stage` prints about 110 bytes each, over 5 MiB in
    // total, without writing 50k files to disk.
    const prefix = "d".repeat(48);
    const entries = Array.from(
      { length: 50_000 },
      (_, index) => `100644 ${blob}\t${prefix}/${String(index).padStart(8, "0")}.txt\n`,
    ).join("");
    await new Promise<void>((resolve, reject) => {
      const child = spawnFixtureGit(["-C", main, "update-index", "--index-info"], { home });
      child.on("error", reject);
      child.on("exit", (code, signal) => {
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`git update-index failed: code=${code} signal=${signal}`));
        }
      });
      child.stdin?.end(entries);
    });
    const listing = (
      await runFixtureGit(["-C", main, "ls-files", "-z", "--stage"], {
        home,
        maxBuffer: 64 * 1024 * 1024,
      })
    ).stdout;
    expect(Buffer.byteLength(listing)).toBeGreaterThan(4 * 1024 * 1024);
    const adapter = new GitWorktreeAuditAdapter(
      main,
      undefined,
      undefined,
      async () => ({ status: "idle", matches: [] }),
      undefined,
      {
        maxEntries: 10_000,
        measureBytes: false,
        minAgeMinutes: 0,
        quarantineTtlMinutes: 60,
        platform: process.platform === "linux" ? "linux" : "darwin",
      },
      {
        mountProbe: async () => ({ status: "clear", paths: [] }),
      },
    );
    const context: AuditContext = {
      home,
      now: new Date(),
      auditId: "audit-large-index",
    };

    const collection = await adapter.collect(context, await adapter.probe(context));

    expect(collection.diagnostics).toEqual([]);
    expect(collection.resources).toEqual([
      expect.objectContaining({
        facts: expect.objectContaining({ isMain: true, hasSubmodules: false }),
      }),
    ]);
    await rm(home, { force: true, recursive: true });
  }, 30_000);
}, 30_000);
