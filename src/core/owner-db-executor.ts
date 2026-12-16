import { lstat as fsLstat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";

import type { OwnerDatabaseHook } from "../config/schema.js";
import type { OwnerDatabaseMaintenanceAction } from "../contracts/action.js";
import { ownerDatabaseApplyResultSchema } from "../contracts/owner-db-maintenance.js";
import {
  boundOwnerText,
  execFileOwnerHookRunner,
  OWNER_HOOK_MAX_STDOUT_BYTES,
  ownerHookEnvironment,
  parseOwnerJson,
  type OwnerDatabaseDependencies,
} from "./owner-db-maintenance.js";

export type OwnerDatabaseExecutionOutcome = "failed" | "skipped-stale";

export class OwnerDatabaseExecutionError extends Error {
  override readonly name = "OwnerDatabaseExecutionError";

  constructor(
    message: string,
    readonly outcome: OwnerDatabaseExecutionOutcome,
    readonly diagnosticCode: string,
    readonly ownerStderr?: string,
  ) {
    super(message);
  }
}

export type OwnerDatabaseExecutionResult = {
  owner: string;
  ownerStatus: "complete" | "stopped";
  originalBytes: number;
  compactedBytes: number;
  reclaimedBytes: number;
  ownerFileBytesBefore: number;
  ownerFileBytesAfter: number;
  ownerSteps: Record<string, Record<string, unknown>>;
  ownerStderr?: string;
};

export type ExecuteOwnerDatabaseMaintenanceOptions = {
  hook: OwnerDatabaseHook;
  dependencies?: OwnerDatabaseDependencies & {
    /** Throws when AgentRinse policy drifted after revalidation. */
    recheckPolicy?: () => Promise<void>;
    authorization?: { expiresAtMs: number; now: () => Date };
  };
};

/**
 * Asks the owner to apply its own maintenance with the planned fingerprint.
 * AgentRinse never opens the database; it only measures the file afterwards.
 */
export async function executeOwnerDatabaseMaintenance(
  action: OwnerDatabaseMaintenanceAction,
  options: ExecuteOwnerDatabaseMaintenanceOptions,
): Promise<OwnerDatabaseExecutionResult> {
  const { hook, dependencies = {} } = options;
  if (hook.id !== action.target.hookId || resolve(hook.database) !== resolve(action.target.path))
    throw new OwnerDatabaseExecutionError(
      "owner database hook does not match the planned action",
      "skipped-stale",
      "OWNER_DB_HOOK_CHANGED",
    );
  await dependencies.recheckPolicy?.();
  if (
    dependencies.authorization !== undefined &&
    dependencies.authorization.now().getTime() >= dependencies.authorization.expiresAtMs
  )
    throw new OwnerDatabaseExecutionError(
      "cleanup plan authorization expired before owner maintenance",
      "skipped-stale",
      "PLAN_EXPIRED_DURING_APPLY",
    );

  const run = await (dependencies.runner ?? execFileOwnerHookRunner)(
    hook.command[0]!,
    [...hook.command.slice(1), "--apply", "--expect", action.target.fingerprint],
    {
      timeoutMs: hook.timeoutMs,
      maxOutputBytes: OWNER_HOOK_MAX_STDOUT_BYTES,
      env: ownerHookEnvironment(dependencies.environment ?? process.env),
    },
  ).catch((error: unknown) => ({
    kind: "spawn-failed" as const,
    message: error instanceof Error ? error.message : String(error),
  }));
  const ownerStderr = "stderr" in run && run.stderr !== "" ? boundOwnerText(run.stderr) : undefined;
  if (run.kind === "timeout")
    throw new OwnerDatabaseExecutionError(
      `owner maintenance did not finish within ${hook.timeoutMs}ms; inspect the database owner's state`,
      "failed",
      "OWNER_DB_HOOK_TIMEOUT",
      ownerStderr,
    );
  if (run.kind !== "exited")
    throw new OwnerDatabaseExecutionError(
      run.kind === "spawn-failed"
        ? `owner maintenance could not start: ${boundOwnerText(run.message, 256)}`
        : run.kind === "signaled"
          ? `owner maintenance ended with signal ${run.signal}`
          : run.kind === "aborted"
            ? "owner maintenance was cancelled"
            : "owner maintenance exceeded the 1 MiB output limit",
      "failed",
      "OWNER_DB_HOOK_FAILED",
      ownerStderr,
    );
  if (run.exitCode !== 0)
    throw new OwnerDatabaseExecutionError(
      `owner refused maintenance with status ${run.exitCode}${
        ownerStderr === undefined ? "" : `: ${boundOwnerText(ownerStderr.trim(), 512)}`
      }`,
      "failed",
      "OWNER_DB_OWNER_REFUSED",
      ownerStderr,
    );

  const result = parseOwnerJson(run.stdout, (value) =>
    ownerDatabaseApplyResultSchema.safeParse(value),
  );
  if (result === undefined)
    throw new OwnerDatabaseExecutionError(
      "owner maintenance result is not one valid agentrinse-db-maintenance.v1 JSON object",
      "failed",
      "OWNER_DB_RESULT_INVALID",
      ownerStderr,
    );
  if (
    !isAbsolute(result.database.path) ||
    resolve(result.database.path) !== resolve(action.target.path)
  )
    throw new OwnerDatabaseExecutionError(
      "owner maintenance result describes a different database",
      "failed",
      "OWNER_DB_RESULT_MISMATCH",
      ownerStderr,
    );

  // Measure the outcome independently instead of trusting the owner's byte counts.
  let compactedBytes: number;
  try {
    const stats = await (dependencies.lstat ?? fsLstat)(action.target.path);
    if (stats.isSymbolicLink() || !stats.isFile()) throw new Error("not a regular file");
    compactedBytes = stats.size;
  } catch (error) {
    throw new OwnerDatabaseExecutionError(
      `database could not be measured after owner maintenance: ${
        error instanceof Error ? error.message : String(error)
      }`,
      "failed",
      "OWNER_DB_POST_APPLY_UNKNOWN",
      ownerStderr,
    );
  }
  return {
    owner: result.owner,
    ownerStatus: result.status,
    originalBytes: action.target.bytes,
    compactedBytes,
    reclaimedBytes: Math.max(0, action.target.bytes - compactedBytes),
    ownerFileBytesBefore: result.fileBytesBefore,
    ownerFileBytesAfter: result.fileBytesAfter,
    ownerSteps: result.steps,
    ...(ownerStderr === undefined ? {} : { ownerStderr }),
  };
}
