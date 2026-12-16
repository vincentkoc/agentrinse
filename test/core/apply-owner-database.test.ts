import { truncate } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { DEFAULT_CONFIG } from "../../src/config/defaults.js";
import type { AgentRinseConfig } from "../../src/config/schema.js";
import type { OwnerDatabaseMaintenanceAction } from "../../src/contracts/action.js";
import { OWNER_DB_MAINTENANCE_SCHEMA } from "../../src/contracts/owner-db-maintenance.js";
import type { CleanupPlan } from "../../src/contracts/plan.js";
import { applyCleanupPlan } from "../../src/core/apply.js";
import { sha256Json } from "../../src/core/digest.js";
import { assessOwnerDatabaseHook } from "../../src/core/owner-db-maintenance.js";
import { cleanupPlanId } from "../../src/core/plan.js";
import { assertDestructiveFixtureRoot } from "../../src/core/safety.js";
import { ownerDatabaseMaintenanceAction } from "../../src/rules/owner-db/maintenance.js";
import {
  createOwnerFixture,
  exited,
  fakeOwnerRunner,
  OWNER_FINGERPRINT,
  ownerReport,
  PLENTY_OF_SPACE,
  type OwnerFixture,
} from "../helpers/owner-db.js";

const CLOCK = () => new Date("2026-07-23T00:15:00.000Z");

async function ownerPlan(fixture: OwnerFixture): Promise<{
  action: OwnerDatabaseMaintenanceAction;
  config: AgentRinseConfig;
  plan: CleanupPlan;
  stateRoot: string;
}> {
  await assertDestructiveFixtureRoot(fixture.root);
  const report = await ownerReport(fixture);
  const action = ownerDatabaseMaintenanceAction(
    await assessOwnerDatabaseHook(fixture.hook, {
      runner: fakeOwnerRunner({ report: () => exited(report) }),
      availableBytes: PLENTY_OF_SPACE,
    }),
    "owner-db:agent-database:fixture",
  );
  if (action === undefined) throw new Error("fixture action was not eligible");
  const config: AgentRinseConfig = {
    ...structuredClone(DEFAULT_CONFIG),
    ownerDatabaseHooks: [fixture.hook],
    plan: { ...structuredClone(DEFAULT_CONFIG.plan), maxRisk: "experimental" },
  };
  const content: Omit<CleanupPlan, "planId"> = {
    schemaVersion: 1,
    auditId: "audit-owner-db",
    home: fixture.home,
    createdAt: "2026-07-23T00:00:00.000Z",
    expiresAt: "2026-07-23T00:30:00.000Z",
    policyVersion: 1,
    riskCeiling: "experimental",
    configDigest: sha256Json(config),
    auditDigest: "audit",
    actions: [action],
    expectedReclaimBytes: action.expectedReclaimBytes,
  };
  return {
    action,
    config,
    plan: { ...content, planId: cleanupPlanId(content) },
    stateRoot: join(fixture.root, "state"),
  };
}

function applyResult(fixture: OwnerFixture, before: number, after: number) {
  return {
    schema: OWNER_DB_MAINTENANCE_SCHEMA,
    owner: "gwt",
    database: {
      path: fixture.database,
      device: 1,
      inode: 2,
      bytes: after,
      fingerprint: "c".repeat(64),
    },
    status: "complete",
    fileBytesBefore: before,
    fileBytesAfter: after,
    steps: { vacuum: { pagesFreed: 1 } },
  };
}

describe("applyCleanupPlan owner database maintenance", () => {
  it("revalidates, runs apply with the planned fingerprint, and journals rollback guidance", async () => {
    const fixture = await createOwnerFixture();
    const value = await ownerPlan(fixture);
    const runner = fakeOwnerRunner({
      report: async () => exited(await ownerReport(fixture)),
      apply: async () => {
        await truncate(fixture.database, 4096);
        return exited(applyResult(fixture, 8192, 4096), 0, "vacuumed\n");
      },
    });

    const result = await applyCleanupPlan({
      input: value.plan,
      config: value.config,
      stateRoot: value.stateRoot,
      dependencies: {
        clock: CLOCK,
        ownerDatabase: { runner, availableBytes: PLENTY_OF_SPACE, environment: {} },
      },
    });

    expect(runner.calls.map(({ args }) => args)).toEqual([
      ["maintenance", "--report"],
      ["maintenance", "--apply", "--expect", OWNER_FINGERPRINT],
    ]);
    expect(result.run.status).toBe("completed");
    expect(result.run.reclaimedBytes).toBe(4096);
    expect(result.run.actions).toEqual([
      expect.objectContaining({
        type: "database.owner-maintenance",
        status: "applied",
        hookId: "gwt",
        owner: "gwt",
        ownerStatus: "complete",
        originalBytes: 8192,
        compactedBytes: 4096,
        ownerFileBytesBefore: 8192,
        ownerFileBytesAfter: 4096,
        ownerSteps: { vacuum: { pagesFreed: 1 } },
        ownerStderr: "vacuumed\n",
        rollback: value.action.target.rollback,
        reclaimedBytes: 4096,
      }),
    ]);
  });

  it("records an owner refusal as a failed action with bounded stderr", async () => {
    const fixture = await createOwnerFixture();
    const value = await ownerPlan(fixture);
    const runner = fakeOwnerRunner({
      report: async () => exited(await ownerReport(fixture)),
      apply: () => exited("", 3, `fingerprint mismatch\n${"z".repeat(5000)}`),
    });
    const result = await applyCleanupPlan({
      input: value.plan,
      config: value.config,
      stateRoot: value.stateRoot,
      dependencies: {
        clock: CLOCK,
        ownerDatabase: { runner, availableBytes: PLENTY_OF_SPACE, environment: {} },
      },
    });
    expect(result.run.status).toBe("failed");
    const [action] = result.run.actions;
    expect(action).toMatchObject({
      status: "failed",
      rollback: value.action.target.rollback,
      diagnostic: { severity: "error", code: "OWNER_DB_OWNER_REFUSED" },
    });
    expect(action?.type === "database.owner-maintenance" && action.ownerStderr).toMatch(
      /^fingerprint mismatch/u,
    );
    expect(
      Buffer.byteLength(
        (action?.type === "database.owner-maintenance" && action.ownerStderr) || "",
      ),
    ).toBeLessThanOrEqual(2048);
  });

  it("records an invalid owner apply result as failed", async () => {
    const fixture = await createOwnerFixture();
    const value = await ownerPlan(fixture);
    const runner = fakeOwnerRunner({
      report: async () => exited(await ownerReport(fixture)),
      apply: () => exited({ ...applyResult(fixture, 8192, 8192), status: "maybe" }),
    });
    const result = await applyCleanupPlan({
      input: value.plan,
      config: value.config,
      stateRoot: value.stateRoot,
      dependencies: {
        clock: CLOCK,
        ownerDatabase: { runner, availableBytes: PLENTY_OF_SPACE, environment: {} },
      },
    });
    expect(result.run.actions[0]).toMatchObject({
      status: "failed",
      diagnostic: { code: "OWNER_DB_RESULT_INVALID" },
    });
  });

  it("skips as stale when the current hook registration changes before apply", async () => {
    const fixture = await createOwnerFixture();
    const value = await ownerPlan(fixture);
    const runner = fakeOwnerRunner({
      report: async () => exited(await ownerReport(fixture)),
      apply: () => exited(applyResult(fixture, 8192, 4096)),
    });
    const result = await applyCleanupPlan({
      input: value.plan,
      config: value.config,
      stateRoot: value.stateRoot,
      dependencies: {
        clock: CLOCK,
        loadCurrentConfig: async () => ({
          ...value.config,
          ownerDatabaseHooks: [{ ...fixture.hook, command: [fixture.executable, "other"] }],
        }),
        ownerDatabase: { runner, availableBytes: PLENTY_OF_SPACE, environment: {} },
      },
    });
    expect(result.run.actions[0]).toMatchObject({
      status: "skipped-stale",
      diagnostic: { code: "OWNER_DB_HOOK_CHANGED" },
    });
    expect(runner.calls).toEqual([]);
  });

  it("skips as stale when unrelated policy drifts after revalidation", async () => {
    const fixture = await createOwnerFixture();
    const value = await ownerPlan(fixture);
    const runner = fakeOwnerRunner({
      report: async () => exited(await ownerReport(fixture)),
      apply: () => exited(applyResult(fixture, 8192, 4096)),
    });
    const result = await applyCleanupPlan({
      input: value.plan,
      config: value.config,
      stateRoot: value.stateRoot,
      dependencies: {
        clock: CLOCK,
        loadCurrentConfig: async () => ({
          ...value.config,
          pins: [{ path: fixture.database }],
        }),
        ownerDatabase: { runner, availableBytes: PLENTY_OF_SPACE, environment: {} },
      },
    });
    expect(result.run.actions[0]).toMatchObject({
      status: "skipped-stale",
      diagnostic: { code: "OWNER_DB_POLICY_CHANGED" },
    });
    expect(runner.calls.map(({ args }) => args[1])).toEqual(["--report"]);
  });

  it("skips as stale when the database identity changes before apply", async () => {
    const fixture = await createOwnerFixture();
    const value = await ownerPlan(fixture);
    const runner = fakeOwnerRunner({
      report: async () => {
        const report = await ownerReport(fixture);
        return exited({ ...report, database: { ...report.database, fingerprint: "d".repeat(64) } });
      },
      apply: () => exited(applyResult(fixture, 8192, 4096)),
    });
    const result = await applyCleanupPlan({
      input: value.plan,
      config: value.config,
      stateRoot: value.stateRoot,
      dependencies: {
        clock: CLOCK,
        ownerDatabase: { runner, availableBytes: PLENTY_OF_SPACE, environment: {} },
      },
    });
    expect(result.run.actions[0]).toMatchObject({
      status: "skipped-stale",
      diagnostic: { code: "OWNER_DB_IDENTITY_CHANGED" },
    });
    expect(runner.calls.map(({ args }) => args[1])).toEqual(["--report"]);
  });
});
