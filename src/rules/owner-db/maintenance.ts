import type { AuditContext } from "../../contracts/adapter.js";
import type { OwnerDatabaseMaintenanceAction } from "../../contracts/action.js";
import type { Finding, RootEvidence } from "../../contracts/finding.js";
import type { ResourceSnapshot } from "../../contracts/resource.js";
import { sha256 } from "../../core/digest.js";
import type { OwnerDatabaseAssessment } from "../../core/owner-db-maintenance.js";

export const OWNER_DB_ADAPTER_ID = "owner-db";
export const OWNER_DB_AUTHORIZATION_FLAG = "--allow-owner-db-maintenance";

export function ownerDatabaseMaintenanceAction(
  assessment: OwnerDatabaseAssessment,
  resourceId: string,
): OwnerDatabaseMaintenanceAction | undefined {
  const { identity, report } = assessment;
  if (identity === undefined || report === undefined || assessment.roots.length > 0)
    return undefined;
  const target = {
    hookId: assessment.hookId,
    hookDigest: assessment.hookDigest,
    path: identity.path,
    device: identity.device,
    inode: identity.inode,
    bytes: identity.bytes,
    fingerprint: report.database.fingerprint,
    rollback: report.rollback,
  };
  return {
    actionId: `database.owner-maintenance:${sha256(JSON.stringify(target))}`,
    type: "database.owner-maintenance",
    adapter: OWNER_DB_ADAPTER_ID,
    resourceId,
    risk: "experimental",
    description: `Run owner-native ${report.owner} maintenance (${report.steps.join(", ") || "no steps"}) for hook ${assessment.hookId}`,
    expectedReclaimBytes: report.reclaimableBytes,
    target,
  };
}

export function classifyOwnerDatabase(context: AuditContext, resource: ResourceSnapshot): Finding {
  const observedAt = context.now.toISOString();
  const assessment = resource.facts["assessment"] as OwnerDatabaseAssessment;
  const authorized = resource.facts["maintenanceAuthorized"] === true;
  const roots: RootEvidence[] = assessment.roots.map(({ code, detail }) => ({
    code,
    source: OWNER_DB_ADAPTER_ID,
    observedAt,
    detail,
  }));
  if (!authorized)
    roots.push({
      code: "owner-db-maintenance-not-authorized",
      source: OWNER_DB_ADAPTER_ID,
      observedAt,
      detail: `Re-run the audit with ${OWNER_DB_AUTHORIZATION_FLAG} to propose this action.`,
    });
  const action =
    roots.length === 0
      ? ownerDatabaseMaintenanceAction(assessment, resource.resource.id)
      : undefined;
  return {
    schemaVersion: 1,
    findingId: `${resource.resource.id}:${sha256(context.auditId)}`,
    auditId: context.auditId,
    observedAt,
    resource: resource.resource,
    state: action === undefined ? "protected" : "eligible",
    confidence: assessment.confidence,
    roots,
    facts: resource.facts,
    candidateActions: action === undefined ? [] : [action],
    ...(assessment.identity === undefined ? {} : { measuredBytes: assessment.identity.bytes }),
    ...(assessment.report === undefined
      ? {}
      : { estimatedReclaimBytes: assessment.report.reclaimableBytes }),
    warnings: [],
  };
}
