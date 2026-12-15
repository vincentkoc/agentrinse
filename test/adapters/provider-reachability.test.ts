import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, open, symlink, truncate, writeFile } from "node:fs/promises";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { ProviderAuditAdapter } from "../../src/adapters/provider-adapter.js";
import { collectProviderReachability } from "../../src/adapters/provider-reachability.js";
import { PROVIDER_SPECS } from "../../src/adapters/provider-specs.js";
import type { AuditContext } from "../../src/contracts/adapter.js";
import { ReachabilityIndex } from "../../src/core/reachability.js";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, open: vi.fn(actual.open) };
});

async function fixtureContext(): Promise<AuditContext> {
  return {
    home: createFixtureDirectory(join(tmpdir(), "agentrinse-reachability-")),
    now: new Date("2026-07-24T00:00:00.000Z"),
    auditId: "audit-reachability",
  };
}

describe("provider reachability metadata", () => {
  it("links Codex workspaces without reading transcript files", async () => {
    const context = await fixtureContext();
    const root = join(context.home, ".codex");
    const active = join(context.home, "src", "active");
    const recent = join(context.home, "src", "recent");
    const managed = join(root, "worktrees", "repo", "task");
    await mkdir(join(root, "sessions"), { recursive: true });
    await mkdir(managed, { recursive: true });
    await writeFile(join(root, "sessions", "secret.jsonl"), "never emit this transcript");
    await writeFile(
      join(root, ".codex-global-state.json"),
      JSON.stringify({
        "active-workspace-roots": [active],
        "electron-saved-workspace-roots": [],
        "thread-workspace-root-hints": { "private-thread-id": recent },
      }),
    );
    const reachability = new ReachabilityIndex();
    const adapter = new ProviderAuditAdapter(PROVIDER_SPECS.codex, {
      root,
      measureBytes: false,
      maxEntries: 100,
      reachability,
    });

    const probe = await adapter.probe(context);
    const collection = await adapter.collect(context, probe);
    const roots = [
      ...reachability.rootsFor(active, context.now.toISOString()),
      ...reachability.rootsFor(recent, context.now.toISOString()),
      ...reachability.rootsFor(managed, context.now.toISOString()),
    ];

    expect(collection.diagnostics).toEqual([]);
    expect(roots.map((root) => root.code)).toEqual([
      "active-session",
      "recent-session",
      "provider-managed-worktree",
    ]);
    expect(JSON.stringify(roots)).not.toContain("private-thread-id");
    expect(JSON.stringify(roots)).not.toContain("never emit this transcript");
  });

  it.each(["valid", "dangling", "unknown-kind", "relative", "mismatched-id", "mixed"])(
    "validates local project roots and assignment references (%s)",
    async (shape) => {
      const context = await fixtureContext();
      const root = join(context.home, ".codex");
      const saved = join(context.home, "project");
      await mkdir(root);
      await writeFile(
        join(root, ".codex-global-state.json"),
        JSON.stringify({
          "local-projects": {
            project: {
              id: shape === "mismatched-id" ? "foreign" : "project",
              rootPaths: [shape === "relative" ? "relative" : saved],
            },
          },
          "thread-project-assignments": {
            thread: {
              projectKind: shape === "unknown-kind" ? "new-kind" : "local",
              projectId: shape === "dangling" ? "missing" : "project",
            },
          },
          ...(shape === "mixed" ? { "active-workspace-roots": 42 } : {}),
        }),
      );
      const reachability = new ReachabilityIndex();
      const adapter = new ProviderAuditAdapter(PROVIDER_SPECS.codex, {
        root,
        measureBytes: false,
        maxEntries: 100,
        reachability,
      });
      const result = await adapter.collect(context, await adapter.probe(context));
      const codes = reachability.rootsFor(saved, context.now.toISOString()).map((e) => e.code);
      if (shape === "valid") {
        expect(result.diagnostics).toEqual([]);
        expect(codes).toEqual(["recent-session"]);
      } else {
        expect(codes).toContain("unknown-provider-state");
        expect(result.diagnostics.map((e) => e.code)).toContain(
          "CODEX_WORKSPACE_METADATA_UNSUPPORTED",
        );
      }
    },
  );

  it("links Claude project keys without reading session bodies", async () => {
    const context = await fixtureContext();
    const root = join(context.home, ".claude");
    const project = join(context.home, "src", "project");
    await mkdir(join(root, "projects", "encoded-project"), { recursive: true });
    await writeFile(
      join(root, "projects", "encoded-project", "secret.jsonl"),
      "never emit this transcript",
    );
    await writeFile(
      join(context.home, ".claude.json"),
      JSON.stringify({
        projects: {
          [project]: {
            lastSessionId: "private-session-id",
          },
        },
      }),
    );
    const reachability = new ReachabilityIndex();
    const adapter = new ProviderAuditAdapter(PROVIDER_SPECS.claude, {
      root,
      measureBytes: false,
      maxEntries: 100,
      reachability,
    });

    const probe = await adapter.probe(context);
    const collection = await adapter.collect(context, probe);
    const roots = reachability.rootsFor(project, context.now.toISOString());

    expect(collection.diagnostics).toEqual([]);
    expect(roots).toMatchObject([{ code: "registered-project", source: "claude" }]);
    const within = reachability.rootsFor(join(project, "worktree"), context.now.toISOString());
    const containing = reachability.rootsFor(join(context.home, "src"), context.now.toISOString());
    expect(within).toMatchObject([
      { code: "registered-project-ancestor", evidenceRef: roots[0]?.evidenceRef },
    ]);
    expect(containing).toMatchObject([
      { code: "registered-project-descendant", evidenceRef: roots[0]?.evidenceRef },
    ]);
    expect(
      reachability.rootsFor(join(context.home, "src", "project-other"), context.now.toISOString()),
    ).toEqual([]);
    expect(JSON.stringify([...roots, ...within, ...containing])).not.toContain(context.home);
    expect(JSON.stringify(roots)).not.toContain("private-session-id");
    expect(JSON.stringify(roots)).not.toContain("never emit this transcript");
  });

  it.each(["codex", "claude"] as const)(
    "protects cleanup when %s metadata exceeds the read limit",
    async (provider) => {
      const context = await fixtureContext();
      const root = join(context.home, `.${provider}`);
      await mkdir(root);
      const path =
        provider === "codex"
          ? join(root, ".codex-global-state.json")
          : join(context.home, ".claude.json");
      await writeFile(path, "{}");
      await truncate(path, 4 * 1024 * 1024 + 1);

      const reachability = new ReachabilityIndex();
      const diagnostics = await collectProviderReachability(provider, context, root, reachability);

      expect(diagnostics).toEqual([
        expect.objectContaining({
          adapter: provider,
          message: "Metadata exceeds the 4 MiB read limit.",
        }),
      ]);
      expect(
        reachability.rootsFor(join(context.home, "unrelated"), context.now.toISOString()),
      ).toMatchObject([{ code: "unknown-provider-state", source: provider }]);
    },
  );

  it("reads valid metadata of exactly the supported size", async () => {
    const context = await fixtureContext();
    const root = join(context.home, ".codex");
    const project = join(context.home, "project");
    await mkdir(root);
    const metadata = JSON.stringify({ "active-workspace-roots": [project] });
    await writeFile(
      join(root, ".codex-global-state.json"),
      metadata + " ".repeat(4 * 1024 * 1024 - Buffer.byteLength(metadata)),
    );

    const reachability = new ReachabilityIndex();
    expect(await collectProviderReachability("codex", context, root, reachability)).toEqual([]);
    expect(reachability.rootsFor(project, context.now.toISOString())).toMatchObject([
      { code: "active-session", source: "codex" },
    ]);
  });

  it("propagates cancellation before publishing a managed root", async () => {
    const context = await fixtureContext();
    const root = join(context.home, ".claude");
    const managed = join(root, "worktrees");
    await mkdir(managed, { recursive: true });

    const reachability = new ReachabilityIndex();
    const controller = new AbortController();
    const reason = new Error("audit phase cancelled");
    const pending = collectProviderReachability(
      "claude",
      { ...context, signal: controller.signal },
      root,
      reachability,
    );
    controller.abort(reason);

    await expect(pending).rejects.toBe(reason);
    expect(reachability.rootsFor(managed, context.now.toISOString())).toEqual([]);
  });

  it("closes the metadata handle when cancellation arrives during reading", async () => {
    const context = await fixtureContext();
    const root = join(context.home, ".claude");
    const project = join(context.home, "project");
    await mkdir(root);
    const path = join(context.home, ".claude.json");
    await writeFile(path, JSON.stringify({ projects: { [project]: {} } }));

    const realFs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    const handle = await realFs.open(path, "r");
    vi.mocked(open).mockResolvedValueOnce(handle);
    const close = vi.spyOn(handle, "close");
    const controller = new AbortController();
    const reason = new Error("audit phase cancelled");
    const read = handle.read.bind(handle);
    const readSpy = vi.spyOn(handle, "read").mockImplementationOnce(async () => {
      const result = await read({ buffer: Buffer.alloc(1), position: 0, length: 1 });
      controller.abort(reason);
      return result;
    });

    const reachability = new ReachabilityIndex();
    await expect(
      collectProviderReachability(
        "claude",
        { ...context, signal: controller.signal },
        root,
        reachability,
      ),
    ).rejects.toBe(reason);
    expect(readSpy).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(reachability.rootsFor(project, context.now.toISOString())).toEqual([]);
  });

  it("hides private paths from metadata read errors", async () => {
    const context = await fixtureContext();
    const root = join(context.home, ".claude");
    const path = join(context.home, ".claude.json");
    await mkdir(root);
    await writeFile(path, "{}");
    vi.mocked(open).mockRejectedValueOnce(
      Object.assign(new Error(`permission denied: ${path}`), {
        code: "EACCES",
      }),
    );

    const reachability = new ReachabilityIndex();
    const diagnostics = await collectProviderReachability("claude", context, root, reachability);
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: "CLAUDE_PROJECT_METADATA_INVALID",
        message: "Metadata file could not be safely read.",
      }),
    );
    expect(JSON.stringify(diagnostics)).not.toContain(context.home);
  });

  it.runIf(spawnSync("sqlite3", ["-version"]).status === 0)(
    "uses native project roots and keeps unpinned threads as hints when the desktop file is absent",
    async () => {
      const context = await fixtureContext();
      const root = join(context.home, ".codex");
      const project = join(context.home, "project");
      const task = join(context.home, "task");
      await mkdir(root);
      const index = new ReachabilityIndex();
      const db = join(root, "state_5.sqlite");
      const sql = (query: string) =>
        execFileSync("sqlite3", [
          "-init",
          process.platform === "win32" ? "NUL" : "/dev/null",
          db,
          query,
        ]);
      const text = (value: string) => "'" + value.replaceAll("'", "''") + "'";
      sql(`CREATE TABLE projects(id);
         CREATE TABLE project_roots(project_id,path);
         CREATE TABLE threads(project_id,cwd,archived,is_pinned);
         INSERT INTO threads VALUES(NULL,${text(task)},0,0),(NULL,${text(project)},0,1);`);
      expect(await collectProviderReachability("codex", context, root, index)).toEqual([]);
      expect(
        index.rootsForResource(
          {
            id: "artifact",
            kind: "build-artifact",
            adapter: "artifacts",
            canonicalKey: "a",
            displayName: "a",
            path: task,
          },
          {},
          context.now.toISOString(),
        ),
      ).toMatchObject([{ code: "unknown-provider-state" }]);
      expect(index.rootsFor(task, context.now.toISOString())).toEqual([]);
      expect(index.rootsFor(join(project, "child"), context.now.toISOString())).toMatchObject([
        { code: "registered-project" },
      ]);
      await writeFile(
        join(root, ".codex-global-state.json"),
        JSON.stringify({ "thread-workspace-root-hints": { pinned: project, idle: task } }),
      );
      const desktop = new ReachabilityIndex();
      await collectProviderReachability("codex", context, root, desktop);
      expect(desktop.rootsFor(project, context.now.toISOString())).toMatchObject([
        { code: "registered-project" },
      ]);
      expect(desktop.rootsFor(task, context.now.toISOString())).toEqual([]);
      await writeFile(
        join(root, ".codex-global-state.json"),
        JSON.stringify({ "active-workspace-roots": [] }),
      );
      sql("UPDATE threads SET archived=NULL WHERE is_pinned=0");
      const malformed = new ReachabilityIndex();
      await collectProviderReachability("codex", context, root, malformed);
      expect(malformed.rootsFor(project, context.now.toISOString())).toMatchObject([
        { code: "unknown-provider-state" },
      ]);
    },
  );

  it("limits Claude directory evidence to matching checkouts and refuses incomplete session evidence", async () => {
    const context = await fixtureContext();
    const root = join(context.home, ".claude");
    const project = join(context.home, "project");
    await mkdir(join(root, "projects", project.replace(/[^a-zA-Z0-9]/gu, "-")), {
      recursive: true,
    });
    await mkdir(join(root, "sessions"));
    await writeFile(join(context.home, ".claude.json"), "{}");
    const index = new ReachabilityIndex();
    expect(await collectProviderReachability("claude", context, root, index)).toEqual([]);
    expect(index.rootsFor(project, context.now.toISOString())).toMatchObject([
      { code: "registered-project" },
    ]);
    expect(index.rootsFor(project + "-other", context.now.toISOString())).toEqual([]);
    await writeFile(join(root, "sessions", "unknown"), "{}");
    expect(await collectProviderReachability("claude", context, root, index)).toMatchObject([
      { code: "CLAUDE_PROJECT_METADATA_INVALID" },
    ]);
  });

  it("fails closed when supported provider metadata is malformed", async () => {
    const context = await fixtureContext();
    const root = join(context.home, ".codex");
    await mkdir(root);
    await writeFile(join(root, ".codex-global-state.json"), "!secret");
    const reachability = new ReachabilityIndex();
    const adapter = new ProviderAuditAdapter(PROVIDER_SPECS.codex, {
      root,
      measureBytes: false,
      maxEntries: 100,
      reachability,
    });

    const probe = await adapter.probe(context);
    const collection = await adapter.collect(context, probe);
    const roots = reachability.rootsFor(
      join(context.home, "any-worktree"),
      context.now.toISOString(),
    );

    expect(collection.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "CODEX_WORKSPACE_METADATA_INVALID",
        message: "Metadata is not valid JSON.",
      }),
    );
    expect(JSON.stringify(collection.diagnostics)).not.toContain("secret");
    expect(roots.map((root) => root.code)).toContain("unknown-provider-state");
  });

  it("fails closed when a provider root cannot be inspected", async () => {
    const context = await fixtureContext();
    const root = join(context.home, ".claude");
    const target = createFixtureDirectory(join(tmpdir(), "agentrinse-claude-target-"));
    await symlink(target, root);
    const reachability = new ReachabilityIndex();
    const adapter = new ProviderAuditAdapter(PROVIDER_SPECS.claude, {
      root,
      measureBytes: false,
      maxEntries: 100,
      reachability,
    });

    const probe = await adapter.probe(context);
    await adapter.collect(context, probe);

    expect(probe.status).toBe("degraded");
    expect(
      reachability
        .rootsFor(join(context.home, "any-worktree"), context.now.toISOString())
        .map((root) => root.code),
    ).toContain("unknown-provider-state");
  });
});
