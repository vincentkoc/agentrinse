import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

import type { FinishCheck } from "../adapters/git/finished.js";
import type { WorktreeQuarantineAction } from "../contracts/action.js";

import { worktreeGit } from "../adapters/git/inventory-command.js";
import { matchingGitRefPins } from "../adapters/git/refs.js";
import { createAuditAdapters } from "../adapters/registry.js";
import { PROVIDER_SPECS } from "../adapters/provider-specs.js";
import { loadConfigForHome } from "../config/load.js";
import type { AgentRinseConfig } from "../config/schema.js";
import type { AuditContext } from "../contracts/adapter.js";
import type { RootEvidence } from "../contracts/finding.js";
import { quarantineEntrySchema, type QuarantineEntry } from "../contracts/quarantine.js";
import {
  databaseBackupEntrySchema,
  type DatabaseBackupEntry,
} from "../contracts/database-backup.js";
import {
  providerFileQuarantineEntrySchema,
  type ProviderFileQuarantineEntry,
} from "../contracts/provider-file-quarantine.js";
import type { ResourceRef } from "../contracts/resource.js";
import { ReachabilityIndex } from "../core/reachability.js";
import { purgeDatabaseBackup, type DatabaseRecoveryOptions } from "../core/database-recovery.js";
import {
  purgeProviderFileQuarantine,
  type ProviderFileRecoveryOptions,
} from "../core/provider-file-recovery.js";
import { purgeWorktreeQuarantine } from "../core/worktree-purge.js";
import {
  worktreePurgeIsolationPath,
  type PurgeWorktreeOptions,
} from "../core/worktree-recovery.js";
import { ensurePrivateDirectory } from "../state/json-file.js";
import { resolveStateRoot, stateLayout } from "../state/layout.js";
import { acquireApplyLock } from "../state/lock.js";
import { listJsonRecordFiles } from "../state/records.js";
import { confirmMutation, type ConfirmationDependencies } from "./confirmation.js";

export type PurgeCommandOptions = {
  home: string;
  config?: string;
  stateDir?: string;
  finished?: {
    check: FinishCheck;
    actions: readonly WorktreeQuarantineAction[];
    worktrees: AgentRinseConfig["worktrees"];
    expiresAt: string;
    signal?: AbortSignal | undefined;
  };
  expired: boolean;
  runId?: string;
  apply: boolean;
  yes: boolean;
  json: boolean;
  now?: Date;
  dependencies?: ConfirmationDependencies & {
    purge?: (
      entry: QuarantineEntry,
      options: PurgeWorktreeOptions,
    ) => Promise<{ entry: QuarantineEntry; reclaimedBytes: number }>;
    purgeDatabase?: (
      entry: DatabaseBackupEntry,
      options: DatabaseRecoveryOptions,
    ) => Promise<{ entry: DatabaseBackupEntry; reclaimedBytes: number }>;
    purgeProviderFile?: (
      entry: ProviderFileQuarantineEntry,
      options: ProviderFileRecoveryOptions,
    ) => Promise<{ entry: ProviderFileQuarantineEntry; reclaimedBytes: number }>;
    runGit?: (args: string[]) => Promise<string>;
  };
};

export type PurgeCommandResult = {
  entries: Array<QuarantineEntry | DatabaseBackupEntry | ProviderFileQuarantineEntry>;
  applied: boolean;
  reclaimedBytes: number;
  output: string;
};

async function currentProtectionRoots(
  entry: QuarantineEntry,
  home: string,
  config: AgentRinseConfig,
  now: Date,
  runGit: (args: string[]) => Promise<string>,
): Promise<RootEvidence[]> {
  const reachability = new ReachabilityIndex();
  const adapters = createAuditAdapters(config, process.platform, {
    providerInventory: false,
    reachability,
  }).filter((adapter) => Object.hasOwn(PROVIDER_SPECS, adapter.id));
  const context: AuditContext = {
    home,
    now,
    auditId: `purge-${entry.entryId}`,
  };
  for (const adapter of adapters) {
    const probe = await adapter.probe(context);
    await adapter.collect(context, probe);
  }

  const resource: ResourceRef = {
    id: entry.resourceId,
    adapter: "git",
    kind: "git-worktree",
    canonicalKey: `git:git-worktree:${entry.originalPath}`,
    displayName: "Quarantined linked worktree",
    path: entry.originalPath,
  };
  const observedAt = now.toISOString();
  const configuredRefs = reachability.activeGitRefs(observedAt);
  let matchingRefs: string[] = [];
  let refInspectionComplete = true;
  try {
    matchingRefs = await matchingGitRefPins(
      (args) => runGit(["--git-dir", entry.target.repositoryCommonDir, ...args]),
      entry.target.head,
      configuredRefs,
    );
  } catch {
    refInspectionComplete = false;
  }
  reachability.bindGitRefsToPath(
    entry.originalPath,
    matchingRefs,
    observedAt,
    refInspectionComplete,
  );
  const facts = {
    ...(entry.target.branch === undefined ? {} : { branch: entry.target.branch }),
    gitRefs: [...(entry.target.branch === undefined ? [] : [entry.target.branch]), ...matchingRefs],
  };
  const roots = [
    ...reachability.rootsForResource(resource, facts, observedAt),
    ...reachability.rootsFor(entry.quarantinePath, observedAt),
    ...reachability.rootsFor(worktreePurgeIsolationPath(entry), observedAt),
  ];
  const unique = new Map(
    roots.map((root) => [
      `${root.code}\0${root.source}\0${root.evidenceRef ?? ""}\0${root.detail}`,
      root,
    ]),
  );
  return [...unique.values()];
}

function renderPreview(
  entries: Array<QuarantineEntry | DatabaseBackupEntry | ProviderFileQuarantineEntry>,
  now: Date,
): string {
  if (entries.length === 0) {
    return "No matching quarantine entries.\n";
  }
  const lines = ["AgentRinse quarantine purge preview", ""];
  for (const entry of entries) {
    lines.push(
      `${entry.entryId}  run=${entry.runId}  bytes=${entry.target.measuredBytes}  ${
        Date.parse(entry.expiresAt) <= now.getTime() ? "expired" : `expires=${entry.expiresAt}`
      }`,
    );
  }
  lines.push("", "Preview only. Add --apply and --yes to purge.");
  return `${lines.join("\n")}\n`;
}

export async function executePurgeCommand(
  options: PurgeCommandOptions,
): Promise<PurgeCommandResult> {
  if (options.expired && options.runId !== undefined) {
    throw new Error("purge accepts only one of --expired or --run");
  }
  if (options.apply && !options.expired && options.runId === undefined) {
    throw new Error("purge --apply requires --expired or --run");
  }
  if (options.json && options.apply && !options.yes) {
    throw new Error("purge --json --apply requires --yes");
  }
  const now = options.now ?? new Date();
  const home = resolve(options.home);
  const layout = stateLayout(resolveStateRoot(home, options.stateDir));
  const records = await listJsonRecordFiles(layout.quarantine, quarantineEntrySchema);
  for (const record of records) {
    if (record.name !== `${record.value.entryId}.json`) {
      throw new Error(`quarantine manifest entry ID does not match filename: ${record.name}`);
    }
  }
  const live = records.filter(({ value }) => ["quarantined", "purging"].includes(value.status));
  const entries = live.filter(({ value: entry }) =>
    options.expired
      ? entry.status === "purging" || Date.parse(entry.expiresAt) <= now.getTime()
      : options.runId === undefined || entry.runId === options.runId,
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
  const liveDatabaseRecords = databaseRecords.filter(({ value }) =>
    ["installed", "purging"].includes(value.status),
  );
  const databaseEntries = liveDatabaseRecords.filter(
    ({ value: entry }) =>
      (entry.status === "purging" || Date.parse(entry.expiresAt) <= now.getTime()) &&
      (options.runId === undefined || entry.runId === options.runId),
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
    ({ value: entry }) =>
      ["quarantined", "purging", "partial"].includes(entry.status) &&
      (options.runId === undefined || entry.runId === options.runId) &&
      (!options.expired ||
        entry.status === "purging" ||
        Date.parse(entry.expiresAt) <= now.getTime()),
  );
  const selected = [
    ...entries.map((record) => record.value),
    ...databaseEntries.map((record) => record.value),
    ...providerFileEntries.map((record) => record.value),
  ];

  if (options.finished) {
    const confirmed = new Map(options.finished.actions.map((action) => [action.actionId, action]));
    if (!options.runId || selected.length !== entries.length || entries.length !== confirmed.size)
      throw new Error("Purge selection differs from the worktree preview");
    for (const { value } of entries) {
      const action = confirmed.get(value.actionId);
      if (
        !action ||
        action.resourceId !== value.resourceId ||
        action.target.path !== value.originalPath ||
        value.status !== "quarantined" ||
        !isDeepStrictEqual(action.target, value.target)
      )
        throw new Error("Quarantine no longer matches the confirmed worktrees");
      confirmed.delete(value.actionId);
    }
  }
  if (!options.apply) {
    return {
      entries: selected,
      applied: false,
      reclaimedBytes: 0,
      output: options.json
        ? `${JSON.stringify({ applied: false, entries: selected }, null, 2)}\n`
        : renderPreview(selected, now),
    };
  }
  if (selected.length === 0) {
    throw new Error("no matching live quarantine entries to purge");
  }
  if (
    !options.yes &&
    !(await confirmMutation(
      `Permanently purge ${selected.length} selected recovery backup(s)? [y/N] `,
      options.dependencies,
    ))
  ) {
    throw new Error("purge cancelled");
  }

  await ensurePrivateDirectory(layout.locks);
  const operationId = randomUUID();
  const lock = await acquireApplyLock(layout.locks, {
    planId: `purge:${options.runId ?? "expired"}`,
    runId: operationId,
    command: "agentrinse purge",
  });
  const purged: Array<QuarantineEntry | DatabaseBackupEntry | ProviderFileQuarantineEntry> = [];
  let reclaimedBytes = 0;
  const assertAuthorized = () => {
    options.finished?.signal?.throwIfAborted();
    if (options.finished && !(Date.now() < Date.parse(options.finished.expiresAt)))
      throw new Error("Removal plan expired");
  };
  const runGit = options.dependencies?.runGit ?? worktreeGit;
  try {
    for (const record of entries) {
      const entry = record.value;
      const revalidateProtection = async (candidate: QuarantineEntry): Promise<void> => {
        assertAuthorized();
        const { config } = await loadConfigForHome(home, options.config);
        if (options.finished && !isDeepStrictEqual(options.finished.worktrees, config.worktrees))
          throw new Error("Removal plan expired or worktree policy changed");
        const protectionRoots = await currentProtectionRoots(candidate, home, config, now, runGit);
        if (protectionRoots.length > 0) {
          const codes = [...new Set(protectionRoots.map((root) => root.code))].sort();
          throw new Error(
            `purge refused protected quarantine entry ${candidate.entryId}: ${codes.join(", ")}`,
          );
        }
      };
      if (entry.status !== "purging") {
        await revalidateProtection(entry);
      }
      const result = await (options.dependencies?.purge ?? purgeWorktreeQuarantine)(entry, {
        manifestPath: record.path,
        quarantineDirectory: layout.quarantine,
        finish: options.finished?.check,
        assertAuthorized,
        allowUnexpired: entry.status === "purging" || options.runId !== undefined,
        revalidateProtection,
      });
      purged.push(result.entry);
      reclaimedBytes += result.reclaimedBytes;
    }
    for (const record of databaseEntries) {
      const result = await (options.dependencies?.purgeDatabase ?? purgeDatabaseBackup)(
        record.value,
        {
          manifestPath: record.path,
          backupDirectory: layout.databaseBackups,
        },
      );
      purged.push(result.entry);
      reclaimedBytes += result.reclaimedBytes;
    }
    for (const record of providerFileEntries) {
      const result = await (options.dependencies?.purgeProviderFile ?? purgeProviderFileQuarantine)(
        record.value,
        {
          manifestPath: record.path,
          quarantineDirectory: layout.providerQuarantine,
          allowUnexpired: record.value.status === "purging" || options.runId !== undefined,
        },
      );
      purged.push(result.entry);
      reclaimedBytes += result.reclaimedBytes;
    }
  } finally {
    await lock.release();
  }

  return {
    entries: purged,
    applied: true,
    reclaimedBytes,
    output: options.json
      ? `${JSON.stringify({ applied: true, reclaimedBytes, entries: purged }, null, 2)}\n`
      : `purged ${purged.length} recovery backup(s); reclaimed ${reclaimedBytes} bytes\n`,
  };
}
