import { randomUUID } from "node:crypto";
import type { FinishCheck } from "../adapters/git/finished.js";
import { openClawPathProtection } from "../adapters/openclaw-ownership.js";

import { agentRinseConfigSchema, type AgentRinseConfig } from "../config/schema.js";
import type {
  ArtifactRemoveAction,
  DatabaseVacuumAction,
  OwnerDatabaseMaintenanceAction,
  ProviderFileQuarantineAction,
  WorktreeQuarantineAction,
} from "../contracts/action.js";
import type { CleanupPlan } from "../contracts/plan.js";
import type { CleanupRun } from "../contracts/run.js";
import { acquireApplyLock } from "../state/lock.js";
import { stateLayout } from "../state/layout.js";
import { ensurePrivateDirectories } from "../state/json-file.js";
import { createRunJournal } from "../state/run-journal.js";
import {
  ArtifactExecutionError,
  artifactIsolationPath,
  executeArtifactRemove,
  type ArtifactExecutionResult,
} from "./artifact-executor.js";
import { currentArtifactProtectionRoots } from "./artifact-protection.js";
import {
  revalidateArtifactRemove,
  type ArtifactRevalidationResult,
} from "./artifact-revalidation.js";
import { sha256, sha256Json } from "./digest.js";
import {
  DatabaseExecutionError,
  executeDatabaseVacuum,
  type DatabaseExecutionResult,
  type ExecuteDatabaseVacuumOptions,
} from "./database-executor.js";
import {
  revalidateDatabaseVacuum,
  type DatabaseRevalidationResult,
} from "./database-revalidation.js";
import { CommandInterruptedError } from "./interruption.js";
import {
  executeOwnerDatabaseMaintenance,
  OwnerDatabaseExecutionError,
  type ExecuteOwnerDatabaseMaintenanceOptions,
  type OwnerDatabaseExecutionResult,
} from "./owner-db-executor.js";
import type { OwnerDatabaseDependencies } from "./owner-db-maintenance.js";
import {
  revalidateOwnerDatabaseMaintenance,
  type OwnerDatabaseRevalidationResult,
} from "./owner-db-revalidation.js";
import { verifyCleanupPlan } from "./plan-verification.js";
import { findProcessesUsingPath, type ProcessOwnershipResult } from "./process-ownership.js";
import {
  executeProviderFileQuarantine,
  ProviderFileExecutionError,
  providerFileQuarantinePath,
  type ExecuteProviderFileQuarantineOptions,
  type ProviderFileExecutionResult,
} from "./provider-file-executor.js";
import {
  revalidateProviderFileQuarantine,
  type ProviderFileRevalidationResult,
} from "./provider-file-revalidation.js";
import { authorizeProviderFileAction } from "./provider-file-policy.js";
import { isPathInside, resolvePhysicalPath } from "./safety.js";
import {
  executeWorktreeQuarantine,
  WorktreeExecutionError,
  worktreeQuarantinePath,
  worktreeRecoveryRef,
  type ExecuteWorktreeQuarantineOptions,
  type WorktreeExecutionResult,
} from "./worktree-executor.js";
import {
  currentWorktreeProtectionRoots,
  revalidateWorktreeQuarantine,
  type WorktreeRevalidationResult,
} from "./worktree-revalidation.js";
import type { RootEvidence } from "../contracts/finding.js";

export class ApplySafetyError extends Error {
  override readonly name = "ApplySafetyError";
}

export type ApplyResult = {
  plan: CleanupPlan;
  run: CleanupRun;
  journalPath: string;
};

export type ApplyDependencies = {
  finish?: FinishCheck | undefined;
  clock?: () => Date;
  /** Closeout/process cwd used for ARTIFACT_OWNS_CWD revalidation. */
  cwd?: string;
  createJournal?: typeof createRunJournal;
  loadCurrentConfig?: () => Promise<AgentRinseConfig>;
  revalidate?: (
    action: ArtifactRemoveAction,
    home: string,
    config: AgentRinseConfig,
  ) => Promise<ArtifactRevalidationResult>;
  execute?: (action: ArtifactRemoveAction, isolationId: string) => Promise<ArtifactExecutionResult>;
  revalidateWorktree?: (
    action: WorktreeQuarantineAction,
    home: string,
    config: AgentRinseConfig,
  ) => Promise<WorktreeRevalidationResult>;
  executeWorktree?: (
    action: WorktreeQuarantineAction,
    options: ExecuteWorktreeQuarantineOptions,
  ) => Promise<WorktreeExecutionResult>;
  revalidateDatabase?: (
    action: DatabaseVacuumAction,
    home: string,
    config: AgentRinseConfig,
  ) => Promise<DatabaseRevalidationResult>;
  executeDatabase?: (
    action: DatabaseVacuumAction,
    options: ExecuteDatabaseVacuumOptions,
  ) => Promise<DatabaseExecutionResult>;
  /** Runner, filesystem, and free-space probes for owner database hooks. */
  ownerDatabase?: OwnerDatabaseDependencies;
  revalidateOwnerDatabase?: (
    action: OwnerDatabaseMaintenanceAction,
    config: AgentRinseConfig,
  ) => Promise<OwnerDatabaseRevalidationResult>;
  executeOwnerDatabase?: (
    action: OwnerDatabaseMaintenanceAction,
    options: ExecuteOwnerDatabaseMaintenanceOptions,
  ) => Promise<OwnerDatabaseExecutionResult>;
  revalidateProviderFile?: (
    action: ProviderFileQuarantineAction,
  ) => Promise<ProviderFileRevalidationResult>;
  executeProviderFile?: (
    action: ProviderFileQuarantineAction,
    options: ExecuteProviderFileQuarantineOptions,
  ) => Promise<ProviderFileExecutionResult>;
  worktreeProtectionRoots?: (
    action: WorktreeQuarantineAction,
    home: string,
    config: AgentRinseConfig,
    now: Date,
  ) => Promise<RootEvidence[]>;
};

export type ApplyCleanupPlanOptions = {
  input: unknown;
  config: AgentRinseConfig;
  stateRoot: string;
  signal?: AbortSignal;
  dependencies?: ApplyDependencies;
};

function throwIfInterrupted(signal?: AbortSignal): void {
  if (signal?.aborted !== true) {
    return;
  }
  throw signal.reason instanceof CommandInterruptedError
    ? signal.reason
    : new CommandInterruptedError("apply interrupted");
}

export async function applyCleanupPlan(options: ApplyCleanupPlanOptions): Promise<ApplyResult> {
  throwIfInterrupted(options.signal);
  const clock = options.dependencies?.clock ?? (() => new Date());
  const config = agentRinseConfigSchema.parse(options.config);
  // Mutation-time ownership probes use the same budget as the audit. A timeout
  // still leaves ownership unknown, which skips or rolls back the action.
  const processProbe = (path: string): Promise<ProcessOwnershipResult> =>
    findProcessesUsingPath(path, { timeoutMs: config.audit.processOwnershipTimeoutMs });
  const plan = verifyCleanupPlan(options.input, config, clock());
  async function currentPolicy() {
    return options.dependencies?.loadCurrentConfig
      ? agentRinseConfigSchema.parse(await options.dependencies.loadCurrentConfig())
      : config;
  }
  const layout = stateLayout(options.stateRoot);
  const physicalStateRoot = await resolvePhysicalPath(layout.root);
  for (const action of plan.actions) {
    const physicalTarget = await resolvePhysicalPath(action.target.path);
    if (
      isPathInside(action.target.path, layout.root) ||
      isPathInside(physicalTarget, physicalStateRoot)
    ) {
      throw new ApplySafetyError(
        `state directory ${layout.root} must not be inside cleanup target ${action.target.path}`,
      );
    }
  }
  const runId = randomUUID();
  await ensurePrivateDirectories([
    layout.root,
    layout.locks,
    layout.runs,
    layout.quarantine,
    layout.providerQuarantine,
    layout.databaseBackups,
  ]);
  const lock = await acquireApplyLock(layout.locks, {
    planId: plan.planId,
    runId,
    command: "agentrinse apply",
  });

  let journal: Awaited<ReturnType<typeof createRunJournal>> | undefined;
  try {
    journal = await (options.dependencies?.createJournal ?? createRunJournal)(
      layout.runs,
      plan,
      clock(),
      runId,
    );
    throwIfInterrupted(options.signal);

    for (const action of plan.actions) {
      throwIfInterrupted(options.signal);
      const startedAt = clock().toISOString();
      await journal.updateAction(action.actionId, {
        status: "revalidating",
        startedAt,
      });
      throwIfInterrupted(options.signal);

      const revalidation =
        action.type === "artifacts.remove"
          ? options.dependencies?.revalidate === undefined
            ? await revalidateArtifactRemove(action, plan.home, config, {
                now: clock,
                processProbe,
                ...(options.dependencies?.cwd === undefined
                  ? {}
                  : { cwd: options.dependencies.cwd }),
              })
            : await options.dependencies.revalidate(action, plan.home, config)
          : action.type === "worktree.quarantine"
            ? options.dependencies?.revalidateWorktree === undefined
              ? await revalidateWorktreeQuarantine(action, plan.home, config, {
                  now: clock,
                  finish: options.dependencies?.finish,
                })
              : await options.dependencies.revalidateWorktree(action, plan.home, config)
            : action.type === "provider.file-quarantine"
              ? options.dependencies?.revalidateProviderFile === undefined
                ? await revalidateProviderFileQuarantine(action, plan.home, config, { clock })
                : await options.dependencies.revalidateProviderFile(action)
              : action.type === "database.owner-maintenance"
                ? await (
                    options.dependencies?.revalidateOwnerDatabase ??
                    ((selectedAction, selectedConfig) =>
                      revalidateOwnerDatabaseMaintenance(
                        selectedAction,
                        selectedConfig,
                        options.dependencies?.ownerDatabase,
                      ))
                  )(action, await currentPolicy())
                : options.dependencies?.revalidateDatabase === undefined
                  ? await revalidateDatabaseVacuum(action, plan.home, config)
                  : await options.dependencies.revalidateDatabase(action, plan.home, config);
      if (revalidation.status === "stale") {
        await journal.updateAction(action.actionId, {
          status: "skipped-stale",
          completedAt: clock().toISOString(),
          diagnostic: revalidation.diagnostic,
        });
        throwIfInterrupted(options.signal);
        continue;
      }
      throwIfInterrupted(options.signal);

      const authorizationCheckedAt = clock();
      if (authorizationCheckedAt.getTime() >= Date.parse(plan.expiresAt)) {
        await journal.updateAction(action.actionId, {
          status: "skipped-stale",
          completedAt: authorizationCheckedAt.toISOString(),
          diagnostic: {
            severity: "warning",
            code: "PLAN_EXPIRED_DURING_APPLY",
            message: `cleanup plan authorization expired at ${plan.expiresAt}`,
            adapter: action.adapter,
            resourceId: action.resourceId,
          },
        });
        throwIfInterrupted(options.signal);
        continue;
      }

      const isolationId = `${runId}-${sha256(action.actionId).slice(0, 12)}`;
      if (action.type === "artifacts.remove") {
        const isolationPath = artifactIsolationPath(action, isolationId);
        await journal.updateAction(action.actionId, {
          status: "applying",
          isolationPath,
        });
        throwIfInterrupted(options.signal);

        const refreshProtection = async (isolatedPath?: string) => {
          const currentConfig =
            options.dependencies?.loadCurrentConfig === undefined
              ? undefined
              : agentRinseConfigSchema.parse(await options.dependencies.loadCurrentConfig());
          const currentDigest = currentConfig && sha256Json(currentConfig);
          const configs = [config];
          if (currentConfig && currentDigest !== plan.configDigest) {
            // Pins may only add protection. Any other config drift requires a fresh plan.
            if (sha256Json({ ...currentConfig, pins: config.pins }) !== plan.configDigest) {
              throw new ArtifactExecutionError(
                "artifact cleanup policy changed after planning",
                "skipped-stale",
                isolationPath,
                { diagnosticCode: "ARTIFACT_POLICY_CHANGED" },
              );
            }
            configs.push(currentConfig);
          }
          for (const protectionConfig of configs) {
            const roots = await currentArtifactProtectionRoots(
              action,
              plan.home,
              protectionConfig,
              clock(),
              isolatedPath,
            );
            if (roots.length > 0) {
              const codes = [...new Set(roots.map((root) => root.code))].sort();
              throw new ArtifactExecutionError(
                `artifact is protected at the current authorization check: ${codes.join(", ")}`,
                "skipped-stale",
                isolationPath,
                {
                  diagnosticCode: codes.includes("unknown-provider-state")
                    ? "ARTIFACT_PROTECTION_UNKNOWN"
                    : "ARTIFACT_PROTECTION_CHANGED",
                },
              );
            }
          }
          // Provider and Git inspection may outlast the first configuration read.
          if (
            options.dependencies?.loadCurrentConfig &&
            sha256Json(
              agentRinseConfigSchema.parse(await options.dependencies.loadCurrentConfig()),
            ) !== currentDigest
          ) {
            throw new ArtifactExecutionError(
              "artifact protection configuration changed during inspection",
              "skipped-stale",
              isolationPath,
              { diagnosticCode: "ARTIFACT_PROTECTION_CHANGED" },
            );
          }
        };

        let result: ArtifactExecutionResult;
        try {
          result = await (
            options.dependencies?.execute ??
            ((selectedAction, selectedIsolationId) =>
              executeArtifactRemove(selectedAction, {
                id: () => selectedIsolationId,
                revalidateProtection: async (isolated) => {
                  if (config.adapters.openclaw?.enabled) {
                    const reason = await openClawPathProtection(
                      plan.home,
                      config,
                      [selectedAction.target.path, isolated],
                      clock(),
                    );
                    if (reason) throw new Error(reason);
                  }
                  await refreshProtection(isolated);
                },
                maxEntries: config.audit.maxEntries,
                processProbe,
                authorization: {
                  expiresAtMs: Date.parse(plan.expiresAt),
                  now: clock,
                },
                revalidateBeforeIsolation: () => refreshProtection(),
              }))
          )(action, isolationId);
        } catch (error) {
          const executionError = error instanceof ArtifactExecutionError ? error : undefined;
          await journal.updateAction(action.actionId, {
            status: executionError?.outcome ?? "failed",
            completedAt: clock().toISOString(),
            isolationPath: executionError?.isolationPath ?? isolationPath,
            diagnostic: {
              severity: executionError?.outcome === "skipped-stale" ? "warning" : "error",
              code:
                executionError?.diagnosticCode ??
                (executionError?.outcome === "skipped-stale"
                  ? "ARTIFACT_IDENTITY_CHANGED"
                  : executionError?.outcome === "partially-applied"
                    ? "ARTIFACT_PARTIALLY_APPLIED"
                    : executionError?.outcome === "rolled-back"
                      ? "ARTIFACT_ROLLED_BACK"
                      : "ARTIFACT_APPLY_FAILED"),
              message: error instanceof Error ? error.message : String(error),
              adapter: action.adapter,
              resourceId: action.resourceId,
            },
          });
          if (executionError?.outcome === "skipped-stale") {
            throwIfInterrupted(options.signal);
            continue;
          }
          break;
        }

        await journal.updateAction(action.actionId, {
          status: "applied",
          completedAt: clock().toISOString(),
          reclaimedBytes: result.reclaimedBytes,
          isolationPath: result.isolationPath,
        });
      } else if (action.type === "worktree.quarantine") {
        const quarantinePath = worktreeQuarantinePath(action, isolationId);
        const recoveryRef = worktreeRecoveryRef(action, runId);
        await journal.updateAction(action.actionId, {
          status: "applying",
          quarantineEntryId: isolationId,
          quarantinePath,
          recoveryRef,
        });
        throwIfInterrupted(options.signal);

        let result: WorktreeExecutionResult;
        try {
          result = await (
            options.dependencies?.executeWorktree ??
            ((selectedAction, selectedOptions) =>
              executeWorktreeQuarantine(selectedAction, selectedOptions))
          )(action, {
            runId,
            entryId: isolationId,
            quarantineDirectory: layout.quarantine,
            dependencies: {
              clock,
              finish: options.dependencies?.finish,
              maxEntries: config.audit.maxEntries,
              processProbe,
              authorization: {
                expiresAtMs: Date.parse(plan.expiresAt),
                now: clock,
              },
              revalidateProtection: async () => {
                const currentConfig =
                  options.dependencies?.loadCurrentConfig === undefined
                    ? undefined
                    : agentRinseConfigSchema.parse(await options.dependencies.loadCurrentConfig());
                if (
                  currentConfig &&
                  sha256Json({ ...currentConfig, pins: config.pins }) !== plan.configDigest
                ) {
                  throw new ApplySafetyError("worktree cleanup policy changed after planning");
                }
                const protectionConfigs =
                  currentConfig === undefined ? [config] : [config, currentConfig];
                const roots = (
                  await Promise.all(
                    protectionConfigs.map((protectionConfig) =>
                      (
                        options.dependencies?.worktreeProtectionRoots ??
                        currentWorktreeProtectionRoots
                      )(action, plan.home, protectionConfig, clock()),
                    ),
                  )
                ).flat();
                if (roots.length > 0) {
                  const codes = [...new Set(roots.map((root) => root.code))].sort();
                  throw new ApplySafetyError(
                    `worktree is protected at quarantine boundary: ${codes.join(", ")}`,
                  );
                }
              },
            },
          });
        } catch (error) {
          const executionError = error instanceof WorktreeExecutionError ? error : undefined;
          await journal.updateAction(action.actionId, {
            status: executionError?.outcome ?? "failed",
            completedAt: clock().toISOString(),
            quarantineEntryId: executionError?.entry?.entryId ?? isolationId,
            quarantinePath: executionError?.entry?.quarantinePath ?? quarantinePath,
            recoveryRef: executionError?.entry?.recoveryRef ?? recoveryRef,
            quarantinedBytes:
              executionError?.outcome === "partially-applied"
                ? (executionError.quarantinedBytes ?? 0)
                : 0,
            diagnostic: {
              severity: executionError?.outcome === "skipped-stale" ? "warning" : "error",
              code:
                executionError?.diagnosticCode ??
                (executionError?.outcome === "skipped-stale"
                  ? "WORKTREE_IDENTITY_CHANGED"
                  : executionError?.outcome === "partially-applied"
                    ? "WORKTREE_QUARANTINE_PARTIAL"
                    : executionError?.outcome === "rolled-back"
                      ? "WORKTREE_QUARANTINE_ROLLED_BACK"
                      : "WORKTREE_QUARANTINE_FAILED"),
              message: error instanceof Error ? error.message : String(error),
              adapter: action.adapter,
              resourceId: action.resourceId,
            },
          });
          if (executionError?.outcome === "skipped-stale") {
            throwIfInterrupted(options.signal);
            continue;
          }
          break;
        }

        await journal.updateAction(action.actionId, {
          status: "applied",
          completedAt: clock().toISOString(),
          reclaimedBytes: 0,
          quarantinedBytes: result.quarantinedBytes,
          quarantineEntryId: result.quarantineEntryId,
          quarantinePath: result.quarantinePath,
          recoveryRef: result.recoveryRef,
        });
      } else if (action.type === "provider.file-quarantine") {
        const quarantinePath = providerFileQuarantinePath(layout.providerQuarantine, isolationId);
        await journal.updateAction(action.actionId, {
          status: "applying",
          quarantineEntryId: isolationId,
          quarantinePath,
        });
        throwIfInterrupted(options.signal);

        let result: ProviderFileExecutionResult;
        try {
          result = await (
            options.dependencies?.executeProviderFile ??
            ((selectedAction, selectedOptions) =>
              executeProviderFileQuarantine(selectedAction, selectedOptions))
          )(action, {
            runId,
            entryId: isolationId,
            quarantineDirectory: layout.providerQuarantine,
            dependencies: {
              clock,
              authorizeTarget: async (selectedAction) => {
                const current = await currentPolicy();
                if (sha256Json(current) !== plan.configDigest)
                  throw new ApplySafetyError("provider file cleanup policy changed after planning");
                await authorizeProviderFileAction(
                  selectedAction,
                  plan.home,
                  current,
                  process.platform,
                  process.env,
                  clock(),
                );
              },
              authorization: {
                expiresAtMs: Date.parse(plan.expiresAt),
                now: clock,
              },
            },
          });
        } catch (error) {
          const executionError = error instanceof ProviderFileExecutionError ? error : undefined;
          await journal.updateAction(action.actionId, {
            status: executionError?.outcome ?? "failed",
            completedAt: clock().toISOString(),
            quarantineEntryId: executionError?.entry?.entryId ?? isolationId,
            quarantinePath: executionError?.entry?.quarantinePath ?? quarantinePath,
            quarantinedBytes: executionError?.quarantinedBytes ?? 0,
            diagnostic: {
              severity: executionError?.outcome === "skipped-stale" ? "warning" : "error",
              code:
                executionError?.diagnosticCode ??
                (executionError?.outcome === "partially-applied"
                  ? "PROVIDER_FILE_QUARANTINE_PARTIAL"
                  : executionError?.outcome === "rolled-back"
                    ? "PROVIDER_FILE_QUARANTINE_ROLLED_BACK"
                    : executionError?.outcome === "skipped-stale"
                      ? "PROVIDER_FILE_IDENTITY_CHANGED"
                      : "PROVIDER_FILE_QUARANTINE_FAILED"),
              message: error instanceof Error ? error.message : String(error),
              adapter: action.adapter,
              resourceId: action.resourceId,
            },
          });
          if (executionError?.outcome === "skipped-stale") {
            throwIfInterrupted(options.signal);
            continue;
          }
          break;
        }

        await journal.updateAction(action.actionId, {
          status: "applied",
          completedAt: clock().toISOString(),
          reclaimedBytes: 0,
          quarantinedBytes: result.quarantinedBytes,
          quarantineEntryId: result.quarantineEntryId,
          quarantinePath: result.quarantinePath,
        });
      } else if (action.type === "database.owner-maintenance") {
        const recorded = {
          hookId: action.target.hookId,
          rollback: action.target.rollback,
        };
        await journal.updateAction(action.actionId, { status: "applying", ...recorded });
        throwIfInterrupted(options.signal);

        let result: OwnerDatabaseExecutionResult;
        try {
          // This action type was revalidated by the owner revalidator above.
          const ownerRevalidation = revalidation as OwnerDatabaseRevalidationResult;
          if (ownerRevalidation.status !== "eligible")
            throw new OwnerDatabaseExecutionError(
              "owner database hook was not revalidated",
              "skipped-stale",
              "OWNER_DB_HOOK_CHANGED",
            );
          result = await (
            options.dependencies?.executeOwnerDatabase ?? executeOwnerDatabaseMaintenance
          )(action, {
            hook: ownerRevalidation.hook,
            dependencies: {
              ...options.dependencies?.ownerDatabase,
              recheckPolicy: async () => {
                if (sha256Json(await currentPolicy()) !== plan.configDigest)
                  throw new OwnerDatabaseExecutionError(
                    "owner database maintenance policy changed after planning",
                    "skipped-stale",
                    "OWNER_DB_POLICY_CHANGED",
                  );
              },
              authorization: {
                expiresAtMs: Date.parse(plan.expiresAt),
                now: clock,
              },
            },
          });
        } catch (error) {
          if (error instanceof CommandInterruptedError) {
            throw error;
          }
          const executionError = error instanceof OwnerDatabaseExecutionError ? error : undefined;
          await journal.updateAction(action.actionId, {
            status: executionError?.outcome ?? "failed",
            completedAt: clock().toISOString(),
            ...recorded,
            ...(executionError?.ownerStderr === undefined
              ? {}
              : { ownerStderr: executionError.ownerStderr }),
            diagnostic: {
              severity: executionError?.outcome === "skipped-stale" ? "warning" : "error",
              code: executionError?.diagnosticCode ?? "OWNER_DB_MAINTENANCE_FAILED",
              message: error instanceof Error ? error.message : String(error),
              adapter: action.adapter,
              resourceId: action.resourceId,
            },
          });
          if (executionError?.outcome === "skipped-stale") {
            throwIfInterrupted(options.signal);
            continue;
          }
          break;
        }

        await journal.updateAction(action.actionId, {
          status: "applied",
          completedAt: clock().toISOString(),
          ...recorded,
          reclaimedBytes: result.reclaimedBytes,
          owner: result.owner,
          ownerStatus: result.ownerStatus,
          originalBytes: result.originalBytes,
          compactedBytes: result.compactedBytes,
          ownerFileBytesBefore: result.ownerFileBytesBefore,
          ownerFileBytesAfter: result.ownerFileBytesAfter,
          ownerSteps: result.ownerSteps,
          ...(result.ownerStderr === undefined ? {} : { ownerStderr: result.ownerStderr }),
          ...(result.ownerStatus === "stopped"
            ? {
                diagnostic: {
                  severity: "warning" as const,
                  code: "OWNER_DB_MAINTENANCE_STOPPED",
                  message:
                    "The owner stopped maintenance before completing every step; run a fresh audit to continue.",
                  adapter: action.adapter,
                  resourceId: action.resourceId,
                },
              }
            : {}),
        });
      } else {
        await journal.updateAction(action.actionId, {
          status: "applying",
          backupEntryId: isolationId,
        });
        throwIfInterrupted(options.signal);

        let result: DatabaseExecutionResult;
        try {
          result = await (
            options.dependencies?.executeDatabase ??
            ((selectedAction, selectedOptions) =>
              executeDatabaseVacuum(selectedAction, selectedOptions))
          )(action, {
            runId,
            entryId: isolationId,
            backupDirectory: layout.databaseBackups,
            ...(options.signal === undefined ? {} : { signal: options.signal }),
            dependencies: {
              clock,
              recheckPolicy: async () => {
                if (sha256Json(await currentPolicy()) !== plan.configDigest)
                  throw new DatabaseExecutionError(
                    "database cleanup policy changed after planning",
                    "skipped-stale",
                    "DATABASE_POLICY_CHANGED",
                  );
              },
              authorization: {
                expiresAtMs: Date.parse(plan.expiresAt),
                now: clock,
              },
            },
          });
        } catch (error) {
          if (error instanceof CommandInterruptedError) {
            throw error;
          }
          const executionError = error instanceof DatabaseExecutionError ? error : undefined;
          await journal.updateAction(action.actionId, {
            status: executionError?.outcome ?? "failed",
            completedAt: clock().toISOString(),
            backupEntryId: executionError?.entry?.entryId ?? isolationId,
            backupPath: executionError?.entry?.backupPath,
            diagnostic: {
              severity: executionError?.outcome === "skipped-stale" ? "warning" : "error",
              code:
                executionError?.diagnosticCode ??
                (executionError?.outcome === "partially-applied"
                  ? "DATABASE_VACUUM_PARTIAL"
                  : executionError?.outcome === "rolled-back"
                    ? "DATABASE_VACUUM_ROLLED_BACK"
                    : executionError?.outcome === "skipped-stale"
                      ? "DATABASE_IDENTITY_CHANGED"
                      : "DATABASE_VACUUM_FAILED"),
              message: error instanceof Error ? error.message : String(error),
              adapter: action.adapter,
              resourceId: action.resourceId,
            },
          });
          if (executionError?.outcome === "skipped-stale") {
            throwIfInterrupted(options.signal);
            continue;
          }
          break;
        }

        await journal.updateAction(action.actionId, {
          status: "applied",
          completedAt: clock().toISOString(),
          reclaimedBytes: result.reclaimedBytes,
          backupEntryId: result.backupEntryId,
          backupPath: result.backupPath,
          originalBytes: result.originalBytes,
          compactedBytes: result.compactedBytes,
          retainedBackupBytes: result.retainedBackupBytes,
        });
      }
      throwIfInterrupted(options.signal);
    }

    const run = await journal.complete(clock());
    if (run.status === "completed") {
      throwIfInterrupted(options.signal);
    }
    return { plan, run, journalPath: journal.path };
  } catch (error) {
    if (error instanceof CommandInterruptedError && journal !== undefined) {
      const run = await journal.interrupt(
        {
          severity: "warning",
          code: "COMMAND_INTERRUPTED",
          message:
            "Apply was interrupted at a safe checkpoint. Inspect the journal before creating a fresh audit and plan.",
        },
        clock(),
      );
      return { plan, run, journalPath: journal.path };
    }
    throw error;
  } finally {
    await lock.release();
  }
}
