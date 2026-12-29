import { once } from "node:events";
import { mkdir, realpath, symlink, utimes, writeFile } from "node:fs/promises";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { artifactInspectionBlocker } from "../../src/rules/build/inspection.js";
import { collectProviderReachability } from "../../src/adapters/provider-reachability.js";
import { ArtifactAuditAdapter } from "../../src/adapters/artifacts/adapter.js";
import type { AuditContext } from "../../src/contracts/adapter.js";
import type { MountBoundaryResult } from "../../src/core/mount-boundaries.js";
import type { ProcessOwnershipResult } from "../../src/core/process-ownership.js";
import { ReachabilityIndex } from "../../src/core/reachability.js";
import { runFixtureGit } from "../helpers/git.js";

const NOW = new Date("2026-07-23T12:00:00.000Z");

async function fixture(
  ownership: ProcessOwnershipResult = {
    status: "idle",
    matches: [],
  },
  mounts: MountBoundaryResult = { status: "clear", paths: [] },
) {
  const temporaryRoot = process.platform === "darwin" ? "/tmp" : tmpdir();
  const home = await realpath(createFixtureDirectory(join(temporaryRoot, "agentrinse-artifact-")));
  const projectRoot = join(home, "project");
  const artifact = join(projectRoot, "node_modules");
  const artifactFile = join(artifact, "package.json");
  await mkdir(artifact, { recursive: true });
  await writeFile(artifactFile, "synthetic");
  await utimes(artifactFile, new Date(0), new Date(0));
  await utimes(artifact, new Date(0), new Date(0));

  const context: AuditContext = {
    home,
    now: NOW,
    auditId: "audit-artifact",
  };
  const adapter = new ArtifactAuditAdapter(
    {
      projects: [{ root: projectRoot, names: ["node_modules"] }],
      minAgeMinutes: 60,
      minBytes: 1,
      processCheck: "required",
      measureBytes: true,
      maxEntries: 100,
    },
    async () => ownership,
    async () => mounts,
  );
  return { home, projectRoot, artifact, artifactFile, context, adapter };
}

describe("ArtifactAuditAdapter", () => {
  it("preserves structural blocker priority when observations overlap", () => {
    const facts = {
      isSymlink: true,
      isDirectory: false,
      measurementTruncated: true,
      specialEntries: 1,
      vcsMetadataEntries: 1,
      isMountRoot: true,
      mountBoundaryStatus: "unknown",
    };
    for (const [field, value, code, confidence] of [
      ["isSymlink", false, "ARTIFACT_SYMLINK_BLOCKED", "certain"],
      ["isDirectory", true, "ARTIFACT_NOT_DIRECTORY", "certain"],
      ["measurementTruncated", false, "ARTIFACT_MEASUREMENT_TRUNCATED", "unknown"],
      ["specialEntries", 0, "ARTIFACT_SPECIAL_ENTRY", "certain"],
      ["vcsMetadataEntries", 0, "ARTIFACT_NESTED_VCS", "certain"],
      ["isMountRoot", false, "ARTIFACT_MOUNT_BOUNDARY", "certain"],
      ["mountBoundaryStatus", "clear", "ARTIFACT_MOUNT_INSPECTION_UNKNOWN", "unknown"],
    ] as const) {
      expect(artifactInspectionBlocker(facts)).toMatchObject({ code, confidence });
      Object.assign(facts, { [field]: value });
    }
    expect(artifactInspectionBlocker(facts)).toBeUndefined();
  });

  it("probes holders only after the same structural, retention and Git checks used by classification", async () => {
    const { context, projectRoot } = await fixture();
    const names = ["dist", "build", ".venv", "node_modules"] as const;
    for (const name of names.slice(0, 3)) {
      const dir = join(projectRoot, name);
      await mkdir(dir);
      const file = join(dir, "data");
      await writeFile(file, name === "dist" ? "" : "synthetic");
      if (name !== "build") {
        await utimes(file, new Date(0), new Date(0));
        await utimes(dir, new Date(0), new Date(0));
      }
    }
    await runFixtureGit(["-C", projectRoot, "init", "--quiet"], { home: projectRoot });
    await runFixtureGit(["-C", projectRoot, "add", ".venv/data"], { home: projectRoot });
    const calls: string[] = [];
    const adapter = new ArtifactAuditAdapter(
      {
        projects: [{ root: projectRoot, names: [...names] }],
        minAgeMinutes: 60,
        minBytes: 1,
        processCheck: "required",
        measureBytes: true,
        maxEntries: 100,
      },
      async (path) => {
        calls.push(path);
        return { status: "unknown", matches: [], reason: "probe unavailable" };
      },
      async () => ({ status: "clear", paths: [] }),
    );
    const { resources } = await adapter.collect(context, await adapter.probe(context));
    expect(calls).toEqual([join(projectRoot, "node_modules")]);
    for (const [i, code] of [
      "artifact-below-size-threshold",
      "recent-resource",
      "git-tracked-artifact",
    ].entries()) {
      const resource = resources[i]!;
      expect(resource.facts.processOwnership).toEqual({ status: "not-probed", reason: code });
      const finding = await adapter.classify(context, resource);
      expect(finding.roots).toContainEqual(expect.objectContaining({ code }));
      expect(finding.candidateActions).toEqual([]);
    }
    for (const ownership of [resources[3]!.facts.processOwnership, { status: "not-probed" }]) {
      const resource = resources[3]!;
      const finding = await adapter.classify(context, {
        ...resource,
        facts: { ...resource.facts, processOwnership: ownership },
      });
      expect(finding.warnings[0]?.code).toBe("PROCESS_OWNERSHIP_UNKNOWN");
      expect(finding.candidateActions).toEqual([]);
    }
  });

  it("protects tracked files inside a configured artifact", async () => {
    const { context, adapter, projectRoot, artifact, artifactFile } = await fixture();
    await runFixtureGit(["-C", projectRoot, "init", "--quiet"], { home: projectRoot });
    await runFixtureGit(["-C", projectRoot, "add", "node_modules/package.json"], {
      home: projectRoot,
    });
    await utimes(artifactFile, new Date(0), new Date(0));
    await utimes(artifact, new Date(0), new Date(0));

    const probe = await adapter.probe(context);
    const collection = await adapter.collect(context, probe);
    const finding = await adapter.classify(context, collection.resources[0]!);

    expect(finding.state).toBe("protected");
    expect(finding.candidateActions).toEqual([]);
  });

  it("retains nested agent storage and excludes it from measured bytes", async () => {
    const { context, adapter, artifact } = await fixture();
    await mkdir(join(artifact, "snapshot", ".Claude"), { recursive: true });
    await writeFile(join(artifact, "snapshot", ".Claude", "transcript.jsonl"), "keep");
    const { resources } = await adapter.collect(context, await adapter.probe(context));
    expect(await adapter.classify(context, resources[0]!)).toMatchObject({
      state: "blocked",
      measuredBytes: 9,
      estimatedReclaimBytes: 0,
      candidateActions: [],
      warnings: [{ code: "ARTIFACT_NESTED_AGENT_STATE" }],
    });
  });

  it.each([
    [".openclaw-dev", true],
    [".openclaw-a_b-2", true],
    [".openclaw-~", false],
    [".openclaw-" + "x".repeat(65), false],
  ] as const)("recognizes bounded profile root %s", async (name, protectedRoot) => {
    const { context, adapter, artifact } = await fixture();
    await mkdir(join(artifact, name));
    const { resources } = await adapter.collect(context, await adapter.probe(context));
    expect(resources[0]?.facts.protectedAgentEntries).toBe(protectedRoot ? 1 : 0);
  });

  it("blocks an artifact containing a nested repository", async () => {
    const { context, adapter, artifact } = await fixture();
    const gitDirectory = join(artifact, ".git");
    const gitConfig = join(gitDirectory, "config");
    await mkdir(gitDirectory);
    await writeFile(gitConfig, "synthetic repository metadata");
    await utimes(gitConfig, new Date(0), new Date(0));
    await utimes(gitDirectory, new Date(0), new Date(0));
    await utimes(artifact, new Date(0), new Date(0));

    const probe = await adapter.probe(context);
    const collection = await adapter.collect(context, probe);
    const finding = await adapter.classify(context, collection.resources[0]!);

    expect(finding.state).toBe("blocked");
    expect(finding.facts.processOwnership).toEqual({
      status: "not-probed",
      reason: "ARTIFACT_NESTED_VCS",
    });
    expect(finding.warnings[0]?.code).toBe("ARTIFACT_NESTED_VCS");
    expect(finding.candidateActions).toEqual([]);
  });

  it("blocks an artifact when the entry budget ends before a nested repository is reached", async () => {
    const { context, adapter, artifact } = await fixture();
    // The walk visits names in ascending order, so these files exhaust the budget first.
    for (let index = 0; index < 150; index += 1) {
      await writeFile(join(artifact, `a${String(index).padStart(3, "0")}`), "synthetic");
    }
    const gitDirectory = join(artifact, "zz-nested", ".git");
    await mkdir(gitDirectory, { recursive: true });
    await writeFile(join(gitDirectory, "config"), "synthetic repository metadata");
    await utimes(artifact, new Date(0), new Date(0));

    const collection = await adapter.collect(context, await adapter.probe(context));
    const finding = await adapter.classify(context, collection.resources[0]!);

    expect(collection.resources[0]?.facts.measurementTruncated).toBe(true);
    expect(finding.state).not.toBe("eligible");
    expect(finding.warnings[0]?.code).toBe("ARTIFACT_MEASUREMENT_TRUNCATED");
    expect(finding.candidateActions).toEqual([]);
  });

  it("blocks cleanup when Git metadata cannot be read", async () => {
    const { context, adapter, projectRoot } = await fixture();
    await writeFile(join(projectRoot, ".git"), "invalid worktree pointer");

    const probe = await adapter.probe(context);
    const collection = await adapter.collect(context, probe);
    const finding = await adapter.classify(context, collection.resources[0]!);

    expect(finding.state).toBe("blocked");
    expect(finding.warnings[0]?.code).toBe("ARTIFACT_GIT_STATUS_UNKNOWN");
    expect(finding.candidateActions).toEqual([]);
  });

  it("proposes an exact safe action for an idle old artifact", async () => {
    const { context, adapter } = await fixture();
    const probe = await adapter.probe(context);
    const collection = await adapter.collect(context, probe);
    const finding = await adapter.classify(context, collection.resources[0]!);

    expect(finding.state).toBe("eligible");
    expect(finding.candidateActions[0]).toMatchObject({
      type: "artifacts.remove",
      risk: "safe",
      expectedReclaimBytes: 9,
      description: expect.stringContaining("9 logical artifact bytes"),
    });
  });

  it.each(["cwd", "exe"] as const)(
    "protects an artifact held through process %s",
    async (source) => {
      const { context, adapter, artifact } = await fixture({
        status: "busy",
        matches: [{ pid: 42, source, path: "/fixture" }],
      });
      const probe = await adapter.probe(context);
      const collection = await adapter.collect(context, probe);
      const finding = await adapter.classify(context, collection.resources[0]!);

      expect(artifact).toContain("node_modules");
      expect(finding.state).toBe("protected");
      expect(finding.roots[0]?.code).toBe("live-process");
      expect(finding.candidateActions).toEqual([]);
      expect(finding.facts.processOwnership).toEqual({
        status: "busy",
        matches: [{ pid: 42, source, path: "/fixture" }],
      });
    },
  );

  it("suppresses actions inside a rooted worktree", async () => {
    const { context, projectRoot } = await fixture();
    const reachability = new ReachabilityIndex();
    reachability.add({
      path: projectRoot,
      code: "active-session",
      source: "codex",
      detail: "Codex marks this workspace as active.",
    });
    const adapter = new ArtifactAuditAdapter(
      {
        projects: [{ root: projectRoot, names: ["node_modules"] }],
        minAgeMinutes: 60,
        minBytes: 1,
        processCheck: "required",
        measureBytes: true,
        maxEntries: 100,
      },
      async () => ({ status: "idle", matches: [] }),
      async () => ({ status: "clear", paths: [] }),
      reachability,
    );

    const probe = await adapter.probe(context);
    const collection = await adapter.collect(context, probe);
    const finding = await adapter.classify(context, collection.resources[0]!);

    expect(finding.state).toBe("protected");
    expect(finding.roots.map((root) => root.code)).toContain("active-session");
    expect(finding.candidateActions).toEqual([]);
  });

  it.each(["exact", "ancestor", "inside-cache", "sibling"] as const)(
    "attributes a Claude %s registration to the configured project",
    async (relation) => {
      const { context, projectRoot, artifact } = await fixture();
      const registered =
        relation === "exact"
          ? projectRoot
          : relation === "ancestor"
            ? context.home
            : relation === "inside-cache"
              ? join(artifact, "registered-subproject")
              : join(projectRoot, "separate-directory");
      await writeFile(
        join(context.home, ".claude.json"),
        JSON.stringify({ projects: { [registered]: {} } }),
      );
      const index = new ReachabilityIndex();
      expect(
        await collectProviderReachability("claude", context, join(context.home, ".claude"), index),
      ).toEqual([]);
      const adapter = new ArtifactAuditAdapter(
        {
          projects: [{ root: projectRoot, names: ["node_modules"] }],
          minAgeMinutes: 60,
          minBytes: 1,
          processCheck: "required",
          measureBytes: true,
          maxEntries: 100,
        },
        async () => ({ status: "idle", matches: [] }),
        async () => ({ status: "clear", paths: [] }),
        index,
      );
      const collection = await adapter.collect(context, await adapter.probe(context));
      const finding = await adapter.classify(context, collection.resources[0]!);
      const roots = finding.roots.filter((r) => r.source === "claude");
      if (relation === "sibling") {
        expect(roots).toEqual([]);
        expect(finding.state).toBe("eligible");
      } else {
        const code =
          relation === "exact"
            ? "registered-project"
            : relation === "ancestor"
              ? "registered-project-ancestor"
              : "registered-project-descendant";
        expect(roots).toMatchObject([{ code }]);
        expect(JSON.stringify(roots)).not.toContain(context.home);
        expect(finding.state).toBe("protected");
        expect(finding.candidateActions).toEqual([]);
      }
    },
  );

  it("does not treat global unknown provider state as artifact ownership", async () => {
    const { context, projectRoot } = await fixture();
    const reachability = new ReachabilityIndex();
    reachability.addGlobal({
      code: "unknown-provider-state",
      source: "codex",
      detail: "Codex workspace metadata could not be proven.",
    });
    const adapter = new ArtifactAuditAdapter(
      {
        projects: [{ root: projectRoot, names: ["node_modules"] }],
        minAgeMinutes: 60,
        minBytes: 1,
        processCheck: "required",
        measureBytes: true,
        maxEntries: 100,
      },
      async () => ({ status: "idle", matches: [] }),
      async () => ({ status: "clear", paths: [] }),
      reachability,
    );

    const probe = await adapter.probe(context);
    const collection = await adapter.collect(context, probe);
    const finding = await adapter.classify(context, collection.resources[0]!);

    expect(finding.state).toBe("eligible");
    expect(finding.candidateActions).toHaveLength(1);
  });

  it("uses the newest descendant for the age threshold", async () => {
    const { context, adapter, artifactFile } = await fixture();
    await utimes(artifactFile, NOW, NOW);
    const probe = await adapter.probe(context);
    const collection = await adapter.collect(context, probe);
    const finding = await adapter.classify(context, collection.resources[0]!);

    expect(finding.state).toBe("protected");
    expect(finding.roots[0]?.code).toBe("recent-resource");
  });

  it("blocks artifacts containing a mount boundary", async () => {
    const { context, adapter, artifact } = await fixture(
      { status: "idle", matches: [] },
      {
        status: "blocked",
        paths: ["/fixture/mounted"],
      },
    );
    const probe = await adapter.probe(context);
    const collection = await adapter.collect(context, probe);
    const finding = await adapter.classify(context, collection.resources[0]!);

    expect(artifact).toContain("node_modules");
    expect(finding.state).toBe("blocked");
    expect(finding.warnings[0]?.code).toBe("ARTIFACT_MOUNT_BOUNDARY");
  });

  it.runIf(process.platform !== "win32")(
    "blocks artifacts containing an active Unix socket",
    async () => {
      const { context, adapter, artifact } = await fixture();
      const server = createServer();
      server.listen(join(artifact, "active.sock"));
      await once(server, "listening");

      try {
        const probe = await adapter.probe(context);
        const collection = await adapter.collect(context, probe);
        const finding = await adapter.classify(context, collection.resources[0]!);

        expect(finding.state).toBe("blocked");
        expect(finding.warnings[0]?.code).toBe("ARTIFACT_SPECIAL_ENTRY");
        expect(finding.candidateActions).toEqual([]);
      } finally {
        server.close();
        await once(server, "close");
      }
    },
  );

  it("blocks symlinked artifacts", async () => {
    const home = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-artifact-")));
    const projectRoot = join(home, "project");
    const target = join(home, "outside");
    await mkdir(projectRoot, { recursive: true });
    await mkdir(target);
    await symlink(target, join(projectRoot, "dist"));
    const context: AuditContext = {
      home,
      now: NOW,
      auditId: "audit-artifact",
    };
    const adapter = new ArtifactAuditAdapter(
      {
        projects: [{ root: projectRoot, names: ["dist"] }],
        minAgeMinutes: 0,
        minBytes: 0,
        processCheck: "required",
        measureBytes: true,
        maxEntries: 100,
      },
      async () => ({ status: "idle", matches: [] }),
    );

    const probe = await adapter.probe(context);
    const collection = await adapter.collect(context, probe);
    const finding = await adapter.classify(context, collection.resources[0]!);

    expect(finding.state).toBe("blocked");
    expect(finding.warnings[0]?.code).toBe("ARTIFACT_SYMLINK_BLOCKED");
  });

  it("rejects project roots outside the audited home", async () => {
    const home = await realpath(
      createFixtureDirectory(join(tmpdir(), "agentrinse-artifact-home-")),
    );
    const outside = await realpath(
      createFixtureDirectory(join(tmpdir(), "agentrinse-artifact-outside-")),
    );
    const context: AuditContext = {
      home,
      now: NOW,
      auditId: "audit-artifact",
    };
    const adapter = new ArtifactAuditAdapter({
      projects: [{ root: outside, names: ["dist"] }],
      minAgeMinutes: 0,
      minBytes: 0,
      processCheck: "required",
      measureBytes: true,
      maxEntries: 100,
    });

    const probe = await adapter.probe(context);

    expect(probe.status).toBe("degraded");
    expect(probe.diagnostics[0]?.code).toBe("ARTIFACT_PROJECT_OUTSIDE_HOME");
  });

  it("rejects project roots reached through a symlink alias", async () => {
    const home = await realpath(
      createFixtureDirectory(join(tmpdir(), "agentrinse-artifact-home-")),
    );
    const physicalParent = join(home, "physical");
    const aliasParent = join(home, "alias");
    const physicalProject = join(physicalParent, "project");
    const aliasProject = join(aliasParent, "project");
    await mkdir(physicalProject, { recursive: true });
    await symlink(physicalParent, aliasParent, "dir");
    const context: AuditContext = {
      home,
      now: NOW,
      auditId: "audit-artifact",
    };
    const adapter = new ArtifactAuditAdapter({
      projects: [{ root: aliasProject, names: ["dist"] }],
      minAgeMinutes: 0,
      minBytes: 0,
      processCheck: "required",
      measureBytes: true,
      maxEntries: 100,
    });

    const probe = await adapter.probe(context);

    expect(probe.status).toBe("degraded");
    expect(probe.diagnostics[0]?.code).toBe("ARTIFACT_PROJECT_NONCANONICAL");
  });
});
