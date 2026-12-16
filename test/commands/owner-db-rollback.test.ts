import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { executeShowRunCommand } from "../../src/commands/show.js";
import { executeUndoCommand } from "../../src/commands/undo.js";
import type { CleanupRun } from "../../src/contracts/run.js";
import { ensurePrivateDirectories, writeJsonAtomic } from "../../src/state/json-file.js";
import { stateLayout } from "../../src/state/layout.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";

const RUN: CleanupRun = {
  schemaVersion: 1,
  runId: "run-owner",
  planId: "plan-owner",
  startedAt: "2026-07-24T00:00:00.000Z",
  completedAt: "2026-07-24T00:01:00.000Z",
  status: "completed",
  actions: [
    {
      actionId: "database.owner-maintenance:fixture",
      type: "database.owner-maintenance",
      status: "applied",
      reclaimedBytes: 4096,
      hookId: "gwt",
      owner: "gwt",
      ownerStatus: "complete",
      originalBytes: 8192,
      compactedBytes: 4096,
      rollback: ["/fixture/bin/owner", "maintenance", "--restore", "snapshot one"],
    },
  ],
  reclaimedBytes: 4096,
  diagnostics: [],
};

async function stateWithRun(): Promise<string> {
  const stateRoot = createFixtureDirectory(join(tmpdir(), "agentrinse-owner-rollback-"));
  const layout = stateLayout(stateRoot);
  await ensurePrivateDirectories([
    layout.runs,
    layout.quarantine,
    layout.providerQuarantine,
    layout.databaseBackups,
  ]);
  await writeJsonAtomic(join(layout.runs, "run-owner.json"), RUN);
  return stateRoot;
}

describe("owner database maintenance rollback guidance", () => {
  it("shows the owner rollback argv as manual guidance", async () => {
    const stateRoot = await stateWithRun();
    const result = await executeShowRunCommand("run-owner", {
      home: "/unused",
      stateDir: stateRoot,
      json: false,
    });
    expect(result.output).toContain("owner hook: gwt");
    expect(result.output).toContain("owner status: gwt complete");
    expect(result.output).toContain("database bytes: 8192 -> 4096");
    expect(result.output).toContain(
      'owner rollback (manual, not run by AgentRinse): "/fixture/bin/owner" "maintenance" "--restore" "snapshot one"',
    );
  });

  it("refuses undo and reports the owner rollback without executing it", async () => {
    const stateRoot = await stateWithRun();
    await expect(
      executeUndoCommand({
        runId: "run-owner",
        home: "/unused",
        stateDir: stateRoot,
        yes: true,
        json: false,
      }),
    ).rejects.toThrow(
      /no live quarantine entries found for run run-owner; owner database maintenance is not undone by AgentRinse[\s\S]*run manually if needed: "\/fixture\/bin\/owner"/u,
    );
  });
});
