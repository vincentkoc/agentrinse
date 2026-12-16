import { resolve } from "node:path";

import type { AgentRinseConfig, OwnerDatabaseHook } from "../config/schema.js";
import type { OwnerDatabaseMaintenanceAction } from "../contracts/action.js";
import type { Diagnostic } from "../contracts/diagnostic.js";
import {
  assessOwnerDatabaseHook,
  ownerHookDigest,
  type OwnerDatabaseDependencies,
} from "./owner-db-maintenance.js";

export type OwnerDatabaseRevalidationResult =
  | { status: "eligible"; hook: OwnerDatabaseHook }
  | { status: "stale"; diagnostic: Diagnostic };

function stale(
  action: OwnerDatabaseMaintenanceAction,
  code: string,
  message: string,
): OwnerDatabaseRevalidationResult {
  return {
    status: "stale",
    diagnostic: {
      severity: "warning",
      code,
      message,
      adapter: action.adapter,
      resourceId: action.resourceId,
    },
  };
}

export function registeredOwnerHook(
  action: OwnerDatabaseMaintenanceAction,
  config: AgentRinseConfig,
): OwnerDatabaseHook | undefined {
  return config.ownerDatabaseHooks?.find(({ id }) => id === action.target.hookId);
}

/**
 * Repeats every independent check and the owner report immediately before
 * apply. Any drift from the planned registration or file identity is stale.
 */
export async function revalidateOwnerDatabaseMaintenance(
  action: OwnerDatabaseMaintenanceAction,
  config: AgentRinseConfig,
  dependencies: OwnerDatabaseDependencies = {},
): Promise<OwnerDatabaseRevalidationResult> {
  const hook = registeredOwnerHook(action, config);
  if (hook === undefined)
    return stale(
      action,
      "OWNER_DB_HOOK_REMOVED",
      "The owner database hook is no longer registered.",
    );
  if (hook.enabled === false)
    return stale(action, "OWNER_DB_HOOK_DISABLED", "The owner database hook is disabled.");
  if (ownerHookDigest(hook) !== action.target.hookDigest)
    return stale(
      action,
      "OWNER_DB_HOOK_CHANGED",
      "The owner database hook registration changed after planning.",
    );
  if (resolve(hook.database) !== resolve(action.target.path))
    return stale(
      action,
      "OWNER_DB_PATH_CHANGED",
      "The planned database is not the registered hook database.",
    );

  const assessment = await assessOwnerDatabaseHook(hook, dependencies);
  const { identity, report } = assessment;
  if (
    assessment.roots.some(({ code }) => code === "owner-db-identity-mismatch") ||
    (identity !== undefined &&
      (identity.device !== action.target.device ||
        identity.inode !== action.target.inode ||
        identity.bytes !== action.target.bytes)) ||
    (report !== undefined && report.database.fingerprint !== action.target.fingerprint)
  )
    return stale(
      action,
      "OWNER_DB_IDENTITY_CHANGED",
      "The database identity or owner fingerprint changed after planning.",
    );
  if (assessment.roots.length > 0) {
    const codes = [...new Set(assessment.roots.map(({ code }) => code))].sort();
    return stale(
      action,
      codes.includes("owner-db-free-space-insufficient")
        ? "OWNER_DB_SPACE_INSUFFICIENT"
        : assessment.confidence === "unknown"
          ? "OWNER_DB_STATE_UNKNOWN"
          : "OWNER_DB_PROTECTED",
      `owner database maintenance is protected at revalidation: ${codes.join(", ")}`,
    );
  }
  return { status: "eligible", hook };
}
