import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

import { quarantineEntrySchema, type QuarantineEntry } from "../contracts/quarantine.js";
import {
  databaseBackupEntrySchema,
  type DatabaseBackupEntry,
} from "../contracts/database-backup.js";
import {
  providerFileQuarantineEntrySchema,
  type ProviderFileQuarantineEntry,
} from "../contracts/provider-file-quarantine.js";
import { undoDatabaseVacuum, type DatabaseRecoveryOptions } from "../core/database-recovery.js";
import {
  undoProviderFileQuarantine,
  type ProviderFileRecoveryOptions,
} from "../core/provider-file-recovery.js";
import type { WorktreeRecoveryOptions } from "../core/worktree-recovery.js";
import { undoWorktreeQuarantine } from "../core/worktree-undo.js";
import { ensurePrivateDirectory } from "../state/json-file.js";
import { resolveStateRoot, stateLayout } from "../state/layout.js";
import { acquireApplyLock } from "../state/lock.js";
import { listJsonRecordFiles, readJsonRecord } from "../state/records.js";
import { cleanupRunSchema } from "../contracts/run.js";
import { ownerRollbackGuidance } from "./show.js";
import { confirmMutation, type ConfirmationDependencies } from "./confirmation.js";

export type UndoCommandOptions = {
  runId: string;
  actionId?: string;
  home: string;
  config?: string;
  stateDir?: string;
  yes: boolean;
  json: boolean;
  dependencies?: ConfirmationDependencies & {
    undo?: (entry: QuarantineEntry, options: WorktreeRecoveryOptions) => Promise<QuarantineEntry>;
    undoDatabase?: (
      entry: DatabaseBackupEntry,
      options: DatabaseRecoveryOptions,
    ) => Promise<DatabaseBackupEntry>;
    undoProviderFile?: (
      entry: ProviderFileQuarantineEntry,
      options: ProviderFileRecoveryOptions,
    ) => Promise<ProviderFileQuarantineEntry>;
  };
};

export type UndoCommandResult = {
  entries: Array<QuarantineEntry | DatabaseBackupEntry | ProviderFileQuarantineEntry>;
  output: string;
};

// Owner database maintenance has no AgentRinse recovery entry. Report the
// owner's recorded rollback argv as manual guidance and never execute it.
async function ownerRollbackLines(
  runsDirectory: string,
  runId: string,
  actionId: string | undefined,
): Promise<string[]> {
  let run;
  try {
    run = await readJsonRecord(runsDirectory, runId, cleanupRunSchema);
  } catch {
    return [];
  }
  return run.actions.flatMap((action) => {
    if (
      action.type !== "database.owner-maintenance" ||
      (actionId !== undefined && action.actionId !== actionId) ||
      !["applied", "failed"].includes(action.status)
    )
      return [];
    const rollback = ownerRollbackGuidance(action);
    return [
      `${action.actionId}: ${
        rollback === undefined
          ? "the owner recorded no rollback command"
          : `run manually if needed: ${rollback}`
      }`,
    ];
  });
}

export async function executeUndoCommand(options: UndoCommandOptions): Promise<UndoCommandResult> {
  if (options.json && !options.yes) {
    throw new Error("undo --json requires --yes");
  }
  const home = resolve(options.home);
  const layout = stateLayout(resolveStateRoot(home, options.stateDir));
  const records = await listJsonRecordFiles(layout.quarantine, quarantineEntrySchema);
  for (const record of records) {
    if (record.name !== `${record.value.entryId}.json`) {
      throw new Error(`quarantine manifest entry ID does not match filename: ${record.name}`);
    }
  }
  const entries = records.filter(
    ({ value }) =>
      [
        "preparing",
        "recovery-ref-created",
        "moved",
        "quarantined",
        "restoring",
        "partial",
      ].includes(value.status) &&
      value.runId === options.runId &&
      (options.actionId === undefined || value.actionId === options.actionId),
  );
  const databaseRecords = await listJsonRecordFiles(
    layout.databaseBackups,
    databaseBackupEntrySchema,
  );
  for (const record of databaseRecords) {
    if (record.name !== `${record.value.entryId}.json`) {
      throw new Error(`database backup manifest entry ID does not match filename: ${record.name}`);
    }
  }
  const databaseEntries = databaseRecords.filter(
    ({ value }) =>
      ["preparing", "vacuumed", "installing", "installed", "restoring", "partial"].includes(
        value.status,
      ) &&
      value.runId === options.runId &&
      (options.actionId === undefined || value.actionId === options.actionId),
  );
  const providerFileRecords = await listJsonRecordFiles(
    layout.providerQuarantine,
    providerFileQuarantineEntrySchema,
  );
  for (const record of providerFileRecords) {
    if (record.name !== `${record.value.entryId}.json`) {
      throw new Error(`provider-file manifest entry ID does not match filename: ${record.name}`);
    }
  }
  const providerFileEntries = providerFileRecords.filter(
    ({ value }) =>
      ["preparing", "quarantined", "restoring", "partial"].includes(value.status) &&
      value.runId === options.runId &&
      (options.actionId === undefined || value.actionId === options.actionId),
  );
  const entryCount = entries.length + databaseEntries.length + providerFileEntries.length;
  const ownerRollback = await ownerRollbackLines(layout.runs, options.runId, options.actionId);
  const ownerGuidance =
    ownerRollback.length === 0
      ? ""
      : [
          "owner database maintenance is not undone by AgentRinse; the database owner owns rollback:",
          ...ownerRollback.map((line) => `  ${line}`),
          "",
        ].join("\n");
  if (entryCount === 0) {
    throw new Error(
      ownerGuidance === ""
        ? `no live quarantine entries found for run ${options.runId}`
        : `no live quarantine entries found for run ${options.runId}; ${ownerGuidance.trimEnd()}`,
    );
  }
  if (
    !options.yes &&
    !(await confirmMutation(
      `Restore ${entryCount} recoverable action(s) from run ${options.runId}? [y/N] `,
      options.dependencies,
    ))
  ) {
    throw new Error("undo cancelled");
  }

  await ensurePrivateDirectory(layout.locks);
  const operationId = randomUUID();
  const lock = await acquireApplyLock(layout.locks, {
    planId: `undo:${options.runId}`,
    runId: operationId,
    command: "agentrinse undo",
  });
  const restored: Array<QuarantineEntry | DatabaseBackupEntry | ProviderFileQuarantineEntry> = [];
  try {
    for (const record of entries) {
      const entry = record.value;
      restored.push(
        await (options.dependencies?.undo ?? undoWorktreeQuarantine)(entry, {
          manifestPath: record.path,
          quarantineDirectory: layout.quarantine,
        }),
      );
    }
    for (const record of databaseEntries) {
      restored.push(
        await (options.dependencies?.undoDatabase ?? undoDatabaseVacuum)(record.value, {
          manifestPath: record.path,
          backupDirectory: layout.databaseBackups,
        }),
      );
    }
    for (const record of providerFileEntries) {
      restored.push(
        await (options.dependencies?.undoProviderFile ?? undoProviderFileQuarantine)(record.value, {
          manifestPath: record.path,
          quarantineDirectory: layout.providerQuarantine,
        }),
      );
    }
  } finally {
    await lock.release();
  }

  return {
    entries: restored,
    output: options.json
      ? `${JSON.stringify(restored, null, 2)}\n`
      : `restored ${restored.length} recoverable action(s) from run ${options.runId}\n${ownerGuidance}`,
  };
}
