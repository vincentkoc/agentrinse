import { link, mkdir, realpath, rename, utimes, writeFile } from "node:fs/promises";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { resolveProviderRoot } from "../../src/adapters/provider-root.js";
import { DEFAULT_CONFIG } from "../../src/config/defaults.js";
import { authorizeProviderFileAction } from "../../src/core/provider-file-policy.js";
import { fileRuleDefinitions } from "../../src/rules/builtin.generated.js";
import { providerFileRuleSchema } from "../../src/rules/schema.js";
import { ProviderAuditAdapter } from "../../src/adapters/provider-adapter.js";
import { PROVIDER_SPECS } from "../../src/adapters/provider-specs.js";
import type { AuditContext } from "../../src/contracts/adapter.js";

async function fixtureContext(): Promise<AuditContext> {
  return {
    home: createFixtureDirectory(join(tmpdir(), "agentrinse-opencode-maintenance-")),
    now: new Date("2026-07-29T00:00:00.000Z"),
    auditId: "audit-opencode-maintenance",
  };
}

describe("OpenCode native maintenance reporting", () => {
  it("keeps the ten newest real dated logs and rechecks the set after planning", async () => {
    const context = await fixtureContext();
    const root = join(context.home, "profile");
    const logs = join(root, "log");
    await mkdir(join(logs, "nested"), { recursive: true });
    const files = Array.from({ length: 11 }, (_, i) =>
      join(logs, `2025-01-${String(i + 1).padStart(2, "0")}T061530.log`),
    );
    for (const file of [
      ...files,
      join(logs, "opencode.log"),
      join(logs, "dev.log"),
      join(logs, "nested", "2024-01-01T010101.log"),
      join(logs, "2026-02-30T121212.log"),
      join(logs, "2099-01-01T010203.log"),
    ]) {
      await writeFile(file, "log");
      await utimes(file, new Date(0), new Date(0));
    }
    const inspect = async (maxEntries = 100) => {
      const adapter = new ProviderAuditAdapter(PROVIDER_SPECS.opencode, {
        root,
        measureBytes: false,
        maxEntries,
      });
      const result = await adapter.collect(context, await adapter.probe(context));
      const findings = await Promise.all(result.resources.map((r) => adapter.classify(context, r)));
      return {
        actions: findings.flatMap((f) => f.candidateActions),
        diagnostics: result.diagnostics,
      };
    };
    expect(await inspect(5)).toMatchObject({
      actions: [],
      diagnostics: [{ code: "OPENCODE_LOG_ENUMERATION_TRUNCATED" }],
    });
    const { actions } = await inspect();
    expect(actions).toMatchObject([
      { policyId: "opencode.dated-log", target: { path: await realpath(files[0]!) } },
    ]);
    const action = actions[0]!;
    if (action.type !== "provider.file-quarantine") throw new Error("Expected dated log");
    const config = {
      ...DEFAULT_CONFIG,
      adapters: { ...DEFAULT_CONFIG.adapters, opencode: { enabled: true, root } },
    };
    const check = () =>
      authorizeProviderFileAction(action, context.home, config, process.platform, {}, context.now);
    await check();
    await utimes(files[0]!, context.now, context.now);
    expect((await inspect()).actions).toEqual([]);
    await utimes(files[0]!, new Date(0), new Date(0));
    await rename(files[10]!, join(logs, "retained.log"));
    await expect(check()).rejects.toThrow(/ten newer/);
    expect((await inspect()).actions).toEqual([]);
    await link(files[9]!, files[10]!);
    expect((await inspect()).actions).toEqual([]);
    await expect(check()).rejects.toThrow(/ten newer/);
  });

  it("uses the OpenCode data home and rejects invalid overrides", () => {
    const spec = PROVIDER_SPECS.opencode;
    const home = join(tmpdir(), "fixture");
    const environment = { XDG_DATA_HOME: join(home, "data") };
    expect(resolveProviderRoot(spec, home, { environment })).toBe(join(home, "data", "opencode"));
    expect(resolveProviderRoot(spec, home, { environment, root: join(home, "override") })).toBe(
      join(home, "override"),
    );
    expect(() =>
      resolveProviderRoot(spec, home, { environment: { XDG_DATA_HOME: "relative" } }),
    ).toThrow(/absolute/);
    const rule = fileRuleDefinitions.find((r) => r.id === "opencode.dated-log")!;
    for (const patch of [
      { match: { suffix: ".log" } },
      { directory: ["snapshot"] },
      { match: { copilotProcessLog: true } },
    ]) {
      expect(providerFileRuleSchema.safeParse({ ...rule, ...patch }).success).toBe(false);
    }
  });

  it("reports owner snapshot GC and server-log retention without creating actions", async () => {
    const context = await fixtureContext();
    const root = join(context.home, "opencode-data");
    await mkdir(join(root, "log"), { recursive: true });
    await mkdir(join(root, "snapshot", "project", "worktree"), { recursive: true });
    await writeFile(join(root, "opencode.db"), "synthetic\n");
    await writeFile(join(root, "log", "opencode.log"), "synthetic\n");
    await writeFile(join(root, "snapshot", "project", "worktree", "HEAD"), "synthetic\n");
    const adapter = new ProviderAuditAdapter(PROVIDER_SPECS.opencode, {
      root,
      measureBytes: true,
      maxEntries: 100,
    });

    const probe = await adapter.probe(context);
    const collection = await adapter.collect(context, probe);
    const database = collection.resources.find(
      (resource) => resource.resource.displayName === "OpenCode database",
    );
    const logs = collection.resources.find(
      (resource) => resource.resource.displayName === "OpenCode logs",
    );
    const snapshots = collection.resources.find(
      (resource) => resource.resource.displayName === "OpenCode snapshots",
    );
    const findings = await Promise.all(
      collection.resources.map((resource) => adapter.classify(context, resource)),
    );

    expect(database?.facts.nativeMaintenance).toBeUndefined();
    expect(logs?.facts.nativeMaintenance).toEqual({
      provider: "opencode",
      kind: "server-log-retention",
      sourceVersion: "1.18.9",
      fileName: "opencode.log",
      writeMode: "append",
      automaticRetention: false,
      desktopRetentionIsSeparate: true,
      installedSupportKnown: false,
    });
    expect(snapshots?.facts.nativeMaintenance).toEqual({
      provider: "opencode",
      kind: "snapshot-gc",
      sourceVersion: "1.18.9",
      pruneAgeDays: 7,
      startupDelayMinutes: 1,
      intervalHours: 1,
      snapshotsMustBeEnabled: true,
      installedSupportKnown: false,
    });
    expect(findings).toHaveLength(3);
    expect(
      findings.every(
        (finding) =>
          finding.state === "protected" &&
          finding.candidateActions.length === 0 &&
          finding.roots.some((rootEvidence) => rootEvidence.code === "provider-owned-report-only"),
      ),
    ).toBe(true);
    expect(
      findings.find((finding) => finding.resource.displayName === "OpenCode logs")?.roots[0]?.code,
    ).toBe("opencode-server-log-retention-version-unverified");
    expect(
      findings.find((finding) => finding.resource.displayName === "OpenCode snapshots")?.roots[0]
        ?.code,
    ).toBe("opencode-native-snapshot-gc-version-unverified");
  });
});
