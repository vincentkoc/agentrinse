import { chmod, lutimes, mkdir, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  classifyClaudeTempSession,
  collectClaudeTempSessions,
} from "../../src/adapters/claude-temp-sessions.js";
import { collectProviderFiles } from "../../src/adapters/provider-file-discovery.js";
import { DEFAULT_CONFIG } from "../../src/config/defaults.js";
import type { ProviderFileQuarantineAction } from "../../src/contracts/action.js";
import { inspectProviderFile } from "../../src/core/provider-file-identity.js";
import { authorizeProviderFileAction } from "../../src/core/provider-file-policy.js";
import { claudeTempRoot } from "../../src/rules/claude/temp-root.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";

const now = new Date("2026-07-01T00:00:00.000Z");
const old = new Date("2026-06-01T00:00:00.000Z");
const recent = new Date("2026-06-30T00:00:00.000Z");
const idleSession = "0f8fad5b-d9cb-469f-a165-70867728950e";
const liveSession = "ff378d01-b51c-46d7-93b1-20701b794e0c";
const slug = "-Users-me-project";

async function file(path: string, mtime: Date, body = "output\n") {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, body);
  await utimes(path, mtime, mtime);
}

async function touchDirectories(root: string, mtime: Date, ...paths: string[]) {
  for (const path of paths) await utimes(join(root, path), mtime, mtime);
}

async function fixture() {
  const base = createFixtureDirectory(join(tmpdir(), "agentrinse-claude-temp-"));
  const environment = { CLAUDE_CODE_TMPDIR: base };
  const root = claudeTempRoot(environment, process.platform as NodeJS.Platform)!;
  await mkdir(root, { mode: 0o700 });
  await file(join(root, slug, idleSession, "tasks", "b9t4e84pf.output"), old);
  await file(join(root, slug, idleSession, "tasks", "bnotes.txt"), old);
  const transcript = join(base, "agent.jsonl");
  await file(transcript, old);
  const agentOutput = join(root, slug, idleSession, "tasks", "a33a441214d057e09.output");
  await symlink(transcript, agentOutput);
  await lutimes(agentOutput, old, old);
  await file(join(root, slug, liveSession, "tasks", "bmvez2db3.output"), old);
  await file(join(root, slug, liveSession, "tasks", "bq0tr8t1e.output"), recent);
  await file(join(root, "s", "380815762185", "scratchpad", "notes.md"), old);
  await file(join(root, "probe-folder", "b9t4e84pf.output"), old);
  await touchDirectories(
    root,
    old,
    join(slug, idleSession, "tasks"),
    join(slug, idleSession),
    join(slug, liveSession),
    join("s", "380815762185", "scratchpad"),
    join("s", "380815762185"),
  );
  await chmod(root, 0o700);
  return { base, root, environment };
}

const platform = process.platform as NodeJS.Platform;
const context = (home: string) => ({ home, now, auditId: "claude-temp-root" });

describe.runIf(platform === "darwin" || platform === "linux")("Claude temp root", () => {
  it("resolves the documented root and its override", () => {
    expect(claudeTempRoot({}, "darwin", 501)).toBe("/tmp/claude-501");
    expect(claudeTempRoot({ TMPDIR: "/var/tmp" }, "linux", 1000)).toBe("/var/tmp/claude-1000");
    expect(claudeTempRoot({ CLAUDE_CODE_TMPDIR: "/scratch" }, "darwin", 501)).toBe(
      "/scratch/claude-501",
    );
    expect(claudeTempRoot({ CLAUDE_CODE_TMPDIR: "relative" }, "linux", 1000)).toBeUndefined();
    expect(claudeTempRoot({}, "win32", 1)).toBeUndefined();
  });

  it("offers only regular task output from an idle session", async () => {
    const { base, environment } = await fixture();
    const found = await collectProviderFiles("claude", context(base), {
      maxEntries: 1000,
      environment,
      platform,
    });
    expect(found.diagnostics).toEqual([]);
    expect(found.resources.map((resource) => resource.facts.policyId)).toEqual([
      "claude.task-output",
    ]);
    expect(found.resources[0]!.resource.path).toMatch(
      new RegExp(join(slug, idleSession, "tasks", "b9t4e84pf.output") + "$", "u"),
    );
  });

  it("skips the temp root under an explicit Claude root", async () => {
    const { base, environment } = await fixture();
    const found = await collectProviderFiles(
      "claude",
      context(base),
      { maxEntries: 1000, environment, platform, root: join(base, "claude-config") },
      join(base, "claude-config"),
    );
    expect(found.resources.filter((r) => r.facts.policyId === "claude.task-output")).toEqual([]);
  });

  it("refuses a temp root that other users can read", async () => {
    const { base, root, environment } = await fixture();
    await chmod(root, 0o755);
    const found = await collectProviderFiles("claude", context(base), {
      maxEntries: 1000,
      environment,
      platform,
    });
    expect(found.resources).toEqual([]);
    expect(found.diagnostics).toMatchObject([{ code: "CLAUDE_TASK_OUTPUT_ENUMERATION_FAILED" }]);
  });

  it("stops at a truncated session listing", async () => {
    const { base, environment } = await fixture();
    const found = await collectProviderFiles("claude", context(base), {
      maxEntries: 4,
      environment,
      platform,
    });
    expect(found.resources).toEqual([]);
    expect(found.diagnostics).toMatchObject([{ code: "CLAUDE_TASK_OUTPUT_ENUMERATION_TRUNCATED" }]);
  });

  it("revalidates the session folder at apply time", async () => {
    const { base, root, environment } = await fixture();
    const relativePath = join(slug, idleSession, "tasks", "b9t4e84pf.output");
    const target = await inspectProviderFile(join(root, relativePath), root, "claude");
    const action: Extract<ProviderFileQuarantineAction, { adapter: "claude" }> = {
      actionId: "provider.file-quarantine:claude-task-output",
      type: "provider.file-quarantine",
      adapter: "claude",
      resourceId: "claude:agent-log-store:task-output",
      policyId: "claude.task-output",
      risk: "recoverable",
      description: "quarantine synthetic Claude task output",
      expectedReclaimBytes: 0,
      pendingQuarantineBytes: target.measuredBytes,
      quarantineTtlMinutes: 7 * 24 * 60,
      target,
    };
    await expect(
      authorizeProviderFileAction(action, base, DEFAULT_CONFIG, platform, environment, now),
    ).resolves.toBeUndefined();
    await expect(
      authorizeProviderFileAction(
        action,
        base,
        { ...DEFAULT_CONFIG, adapters: { ...DEFAULT_CONFIG.adapters, claude: { root: base } } },
        platform,
        environment,
        now,
      ),
    ).rejects.toThrow(/default Claude root/u);
    await file(join(root, slug, idleSession, "tasks", "bnew00001.output"), recent);
    await expect(
      authorizeProviderFileAction(action, base, DEFAULT_CONFIG, platform, environment, now),
    ).rejects.toThrow(/idle/u);
  });

  it("reports session folders with size, idle time and liveness", async () => {
    const { base, environment } = await fixture();
    for (const status of ["idle", "busy", "unknown"] as const) {
      const collected = await collectClaudeTempSessions(context(base), {
        maxEntries: 1000,
        idleThresholdMinutes: 7 * 1440,
        environment,
        platform,
        inspectProcesses: async () =>
          status === "busy"
            ? { status, pids: [42] }
            : status === "unknown"
              ? { status, pids: [], reason: "synthetic" }
              : { status, pids: [] },
      });
      expect(collected.diagnostics).toEqual([]);
      const kinds = collected.resources.map((resource) => [
        resource.resource.path?.slice(base.length),
        resource.measuredBytes! > 0,
      ]);
      expect(kinds.map(([path]) => path).sort()).toEqual(
        [join(slug, idleSession), join(slug, liveSession), join("s", "380815762185")].map((path) =>
          join("/", "claude-" + process.getuid!(), path),
        ),
      );
      const codes: Record<string, string[]> = Object.fromEntries(
        collected.resources.map((resource) => {
          const finding = classifyClaudeTempSession(context(base), resource)!;
          expect(finding.state).toBe("protected");
          expect(finding.candidateActions).toEqual([]);
          return [resource.resource.path!.split("/").at(-1), finding.roots.map((r) => r.code)];
        }),
      );
      if (status === "idle") {
        expect(codes[idleSession]).toEqual([
          "claude-temp-session-idle",
          "claude-task-output-file-policy",
        ]);
        expect(codes[liveSession]![0]).toBe("claude-temp-session-recent");
        expect(codes["380815762185"]).toEqual([
          "claude-temp-session-idle",
          "claude-scratchpad-native-cleanup",
        ]);
      } else {
        for (const value of Object.values(codes))
          expect(value[0]).toBe(
            status === "busy" ? "claude-temp-session-live" : "claude-temp-session-uncertain",
          );
      }
    }
  });
});
