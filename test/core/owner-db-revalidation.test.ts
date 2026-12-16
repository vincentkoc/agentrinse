import { writeFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import { DEFAULT_CONFIG } from "../../src/config/defaults.js";
import type { AgentRinseConfig } from "../../src/config/schema.js";
import type { OwnerDatabaseMaintenanceAction } from "../../src/contracts/action.js";
import {
  assessOwnerDatabaseHook,
  type OwnerDatabaseDependencies,
} from "../../src/core/owner-db-maintenance.js";
import { revalidateOwnerDatabaseMaintenance } from "../../src/core/owner-db-revalidation.js";
import { ownerDatabaseMaintenanceAction } from "../../src/rules/owner-db/maintenance.js";
import {
  createOwnerFixture,
  exited,
  fakeOwnerRunner,
  ownerReport,
  PLENTY_OF_SPACE,
  type OwnerFixture,
} from "../helpers/owner-db.js";

async function planned(fixture: OwnerFixture): Promise<{
  action: OwnerDatabaseMaintenanceAction;
  config: AgentRinseConfig;
  dependencies: OwnerDatabaseDependencies;
}> {
  const report = await ownerReport(fixture);
  const dependencies = {
    runner: fakeOwnerRunner({ report: () => exited(report) }),
    availableBytes: PLENTY_OF_SPACE,
    environment: { HOME: fixture.home },
  };
  const action = ownerDatabaseMaintenanceAction(
    await assessOwnerDatabaseHook(fixture.hook, dependencies),
    "owner-db:agent-database:fixture",
  );
  if (action === undefined) throw new Error("fixture action was not eligible");
  return {
    action,
    config: { ...structuredClone(DEFAULT_CONFIG), ownerDatabaseHooks: [fixture.hook] },
    dependencies,
  };
}

describe("revalidateOwnerDatabaseMaintenance", () => {
  it("accepts an unchanged registration and database", async () => {
    const fixture = await createOwnerFixture();
    const { action, config, dependencies } = await planned(fixture);
    await expect(
      revalidateOwnerDatabaseMaintenance(action, config, dependencies),
    ).resolves.toMatchObject({ status: "eligible", hook: fixture.hook });
  });

  it("is stale when the hook registration digest changes or the hook disappears", async () => {
    const fixture = await createOwnerFixture();
    const { action, config, dependencies } = await planned(fixture);
    const changed = await revalidateOwnerDatabaseMaintenance(
      action,
      { ...config, ownerDatabaseHooks: [{ ...fixture.hook, timeoutMs: 1000 }] },
      dependencies,
    );
    expect(changed).toMatchObject({
      status: "stale",
      diagnostic: { code: "OWNER_DB_HOOK_CHANGED" },
    });
    const removed = await revalidateOwnerDatabaseMaintenance(
      action,
      { ...config, ownerDatabaseHooks: [] },
      dependencies,
    );
    expect(removed).toMatchObject({ diagnostic: { code: "OWNER_DB_HOOK_REMOVED" } });
    const disabled = await revalidateOwnerDatabaseMaintenance(
      action,
      { ...config, ownerDatabaseHooks: [{ ...fixture.hook, enabled: false }] },
      dependencies,
    );
    expect(disabled).toMatchObject({ diagnostic: { code: "OWNER_DB_HOOK_DISABLED" } });
  });

  it("is stale when the file identity or owner fingerprint changes", async () => {
    const fixture = await createOwnerFixture();
    const { action, config, dependencies } = await planned(fixture);
    const fingerprint = await revalidateOwnerDatabaseMaintenance(action, config, {
      ...dependencies,
      runner: fakeOwnerRunner({
        report: async () => {
          const report = await ownerReport(fixture);
          return exited({
            ...report,
            database: { ...report.database, fingerprint: "b".repeat(64) },
          });
        },
      }),
    });
    expect(fingerprint).toMatchObject({ diagnostic: { code: "OWNER_DB_IDENTITY_CHANGED" } });

    // The owner rewrote the file after planning; it reports the new identity truthfully.
    await writeFile(fixture.database, Buffer.alloc(12_288, 1));
    const rewritten = await revalidateOwnerDatabaseMaintenance(action, config, {
      ...dependencies,
      runner: fakeOwnerRunner({ report: async () => exited(await ownerReport(fixture)) }),
    });
    expect(rewritten).toMatchObject({ diagnostic: { code: "OWNER_DB_IDENTITY_CHANGED" } });
  });

  it("re-runs the independent checks and free-space measurement", async () => {
    const fixture = await createOwnerFixture();
    const { action, config, dependencies } = await planned(fixture);
    const space = await revalidateOwnerDatabaseMaintenance(action, config, {
      ...dependencies,
      availableBytes: async () => 1,
    });
    expect(space).toMatchObject({ diagnostic: { code: "OWNER_DB_SPACE_INSUFFICIENT" } });

    await writeFile(`${fixture.database}-journal`, "hot");
    const journal = await revalidateOwnerDatabaseMaintenance(action, config, dependencies);
    expect(journal).toMatchObject({ diagnostic: { code: "OWNER_DB_PROTECTED" } });
    expect(journal.status === "stale" && journal.diagnostic.message).toContain(
      "database-hot-journal",
    );
  });

  it("reports a failing owner report as unknown state", async () => {
    const fixture = await createOwnerFixture();
    const { action, config, dependencies } = await planned(fixture);
    const result = await revalidateOwnerDatabaseMaintenance(action, config, {
      ...dependencies,
      runner: fakeOwnerRunner({ report: () => exited("", 1, "busy") }),
    });
    expect(result).toMatchObject({ diagnostic: { code: "OWNER_DB_STATE_UNKNOWN" } });
  });
});
