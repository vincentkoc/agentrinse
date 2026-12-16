import { mkdir, readFile, realpath, utimes, writeFile } from "node:fs/promises";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { createAuditAdapters } from "../../src/adapters/registry.js";
import { executeUndoCommand } from "../../src/commands/undo.js";
import { executePurgeCommand } from "../../src/commands/purge.js";
import { runFullAudit } from "../../src/core/audit.js";
import { applyCleanupPlan } from "../../src/core/apply.js";
import { createCleanupPlan } from "../../src/core/plan.js";
import * as processes from "../../src/core/provider-processes.js";
import * as ownership from "../../src/core/process-ownership.js";
import { renderAdapters } from "../../src/commands/adapters.js";
import { DEFAULT_CONFIG } from "../../src/config/defaults.js";
import {
  revalidateProviderFileQuarantine,
  type ProviderFileRevalidationDependencies,
} from "../../src/core/provider-file-revalidation.js";
import { fileRuleDefinitions } from "../../src/rules/builtin.generated.js";
import { providerFileRuleSchema } from "../../src/rules/schema.js";
import {
  ProviderAuditAdapter,
  type ProviderAdapterOptions,
} from "../../src/adapters/provider-adapter.js";
import { PROVIDER_SPECS } from "../../src/adapters/provider-specs.js";
import type { AuditContext } from "../../src/contracts/adapter.js";

async function fixtureContext(): Promise<AuditContext> {
  return {
    home: createFixtureDirectory(join(tmpdir(), "agentrinse-copilot-maintenance-")),
    now: new Date("2026-07-27T00:00:00.000Z"),
    auditId: "audit-copilot-maintenance",
  };
}

describe("Copilot native maintenance reporting", () => {
  it("selects only direct process logs when both timestamps meet the retention floor", async () => {
    const context = await fixtureContext();
    const root = join(context.home, "copilot-state");
    const logs = join(root, "logs");
    await mkdir(join(logs, "extensions"), { recursive: true });
    const old = new Date("2026-01-01T00:00:00Z");
    const name = "process-1767225600000-4123.log";
    const target = join(logs, name);
    for (const file of [
      target,
      join(logs, "extensions", name),
      join(logs, "process-notes.log"),
      join(logs, `process-${context.now.getTime()}-23.log`),
    ]) {
      await writeFile(file, "fixture");
      await utimes(file, old, old);
    }
    const recent = join(logs, "process-1767225600000-42.log");
    await writeFile(recent, "recent");
    await utimes(recent, context.now, context.now);
    const options = { root, measureBytes: false, maxEntries: 100 };
    async function inspect(overrides: Partial<ProviderAdapterOptions> = {}) {
      const adapter = new ProviderAuditAdapter(PROVIDER_SPECS.copilot, {
        ...options,
        ...overrides,
      });
      const result = await adapter.collect(context, await adapter.probe(context));
      const findings = await Promise.all(result.resources.map((r) => adapter.classify(context, r)));
      return {
        actions: findings.flatMap((f) => f.candidateActions),
        diagnostics: result.diagnostics,
      };
    }
    expect((await inspect({ quickInventory: true })).actions).toEqual([]);
    expect(await inspect({ maxEntries: 1 })).toMatchObject({
      actions: [],
      diagnostics: expect.arrayContaining([
        expect.objectContaining({ code: "COPILOT_LOG_ENUMERATION_TRUNCATED" }),
      ]),
    });
    const { actions } = await inspect();
    expect(actions).toMatchObject([
      {
        adapter: "copilot",
        policyId: "copilot.process-log",
        target: { path: await realpath(target) },
      },
    ]);
    const action = actions[0]!;
    if (action.type !== "provider.file-quarantine") throw new Error("unexpected action");
    const config = {
      ...DEFAULT_CONFIG,
      adapters: { ...DEFAULT_CONFIG.adapters, copilot: { enabled: true, root } },
    };
    const check = (options: ProviderFileRevalidationDependencies = {}) =>
      revalidateProviderFileQuarantine(action, context.home, config, {
        clock: () => context.now,
        ...options,
      });
    expect(
      await check({ inspectProcesses: async () => ({ status: "busy", pids: [42] }) }),
    ).toMatchObject({ status: "stale", diagnostic: { code: "PROVIDER_ACTIVE" } });
    expect(
      await check({
        inspectProcesses: async () => ({ status: "idle", pids: [] }),
        inspectOpenHandles: async () => ({ status: "unknown", matches: [], reason: "unavailable" }),
      }),
    ).toMatchObject({ status: "stale" });
    await writeFile(target, "changed");
    expect(await check()).toMatchObject({
      status: "stale",
      diagnostic: { code: "PROVIDER_FILE_IDENTITY_CHANGED" },
    });
  });

  it.skipIf(process.platform === "win32")(
    "journals an idle log, restores it, then purges only the new run",
    async () => {
      const home = await realpath((await fixtureContext()).home);
      const root = join(home, ".copilot");
      const stateRoot = join(home, "state");
      const logs = join(root, "logs");
      const file = join(logs, "process-1767225600000-123.log");
      const neighbor = join(logs, "extensions", "process-1767225600000-123.log");
      await mkdir(join(logs, "extensions"), { recursive: true });
      await writeFile(file, "old log");
      await writeFile(neighbor, "keep");
      const old = new Date("2026-01-01T00:00:00Z");
      await utimes(file, old, old);
      await utimes(neighbor, old, old);
      const config = {
        ...DEFAULT_CONFIG,
        adapters: { ...DEFAULT_CONFIG.adapters, copilot: { enabled: true, root } },
        plan: { ...DEFAULT_CONFIG.plan, maxRisk: "recoverable" as const },
      };
      const idle = vi
        .spyOn(processes, "inspectProviderProcesses")
        .mockResolvedValue({ status: "idle", pids: [] });
      const handles = vi
        .spyOn(ownership, "findProcessesUsingFile")
        .mockResolvedValue({ status: "idle", matches: [] });
      try {
        for (const mode of ["undo", "purge"]) {
          const audit = await runFullAudit({
            home,
            config,
            adapters: createAuditAdapters(config, process.platform, { providers: ["copilot"] }),
          });
          const plan = createCleanupPlan(audit, config);
          expect(plan.actions).toMatchObject([
            { policyId: "copilot.process-log", target: { path: file } },
          ]);
          const { run, journalPath } = await applyCleanupPlan({ input: plan, config, stateRoot });
          expect(JSON.parse(await readFile(journalPath, "utf8"))).toMatchObject({
            status: "completed",
            actions: [{ status: "applied", quarantinedBytes: 7, reclaimedBytes: 0 }],
          });
          await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" });
          const options = { home, stateDir: stateRoot, runId: run.runId, json: true, yes: true };
          if (mode === "undo") {
            await executeUndoCommand(options);
            expect(await readFile(file, "utf8")).toBe("old log");
          } else {
            const result = await executePurgeCommand({ ...options, expired: false, apply: true });
            expect(result.reclaimedBytes).toBe(7);
            await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" });
          }
          expect(await readFile(neighbor, "utf8")).toBe("keep");
        }
      } finally {
        idle.mockRestore();
        handles.mockRestore();
      }
    },
  );

  it("rejects a broader filename or a different directory for Copilot", () => {
    expect(renderAdapters()).toMatch(/copilot +recoverable .*copilot\.process-log/u);
    const rule = fileRuleDefinitions.find((rule) => rule.id === "copilot.process-log")!;
    expect(providerFileRuleSchema.safeParse(rule).success).toBe(true);
    for (const override of [
      { directory: ["session-state"] },
      { match: { suffix: ".log" } },
      { id: "claude.process-log", provider: "claude" },
    ]) {
      expect(providerFileRuleSchema.safeParse({ ...rule, ...override }).success).toBe(false);
    }
  });

  it("reports native session and process-log maintenance without creating actions", async () => {
    const context = await fixtureContext();
    const root = join(context.home, "copilot-state");
    await mkdir(join(root, "session-state"), { recursive: true });
    await mkdir(join(root, "logs", "extensions"), { recursive: true });
    await writeFile(join(root, "session-state", "session.jsonl"), "synthetic\n");
    await writeFile(join(root, "logs", "process-1-2.log"), "synthetic\n");
    await writeFile(join(root, "logs", "extensions", "extension.log"), "synthetic\n");
    const adapter = new ProviderAuditAdapter(PROVIDER_SPECS.copilot, {
      environment: { COPILOT_HOME: root },
      measureBytes: true,
      maxEntries: 100,
    });

    const probe = await adapter.probe(context);
    const collection = await adapter.collect(context, probe);
    const sessions = collection.resources.find(
      (resource) => resource.resource.displayName === "Copilot CLI session state",
    );
    const logs = collection.resources.find(
      (resource) => resource.resource.displayName === "Copilot CLI logs",
    );
    const findings = await Promise.all(
      collection.resources.map((resource) => adapter.classify(context, resource)),
    );

    expect(sessions?.facts.nativeMaintenance).toEqual({
      provider: "copilot",
      kind: "session-prune",
      command: "/session prune --older-than <days> [--dry-run] [--include-named]",
      localOnly: true,
      dryRunSupported: true,
      currentSessionExcluded: true,
      namedSessionsExcludedByDefault: true,
      installedSupportKnown: false,
    });
    expect(logs?.facts.nativeMaintenance).toEqual({
      provider: "copilot",
      kind: "process-log-retention",
      introducedVersion: "1.0.52",
      filePattern: "process-*.log",
      maxAgeDays: 7,
      maxFiles: 50,
      extensionLogsExcluded: true,
      installedSupportKnown: false,
    });
    expect(findings).toHaveLength(2);
    expect(
      findings.every(
        (finding) =>
          finding.state === "protected" &&
          finding.confidence === "unknown" &&
          finding.candidateActions.length === 0,
      ),
    ).toBe(true);
    expect(
      findings.every(
        (finding) => finding.roots[0]?.code === "copilot-native-maintenance-version-unverified",
      ),
    ).toBe(true);
  });
});
