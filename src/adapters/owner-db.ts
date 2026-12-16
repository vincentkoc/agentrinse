import type { OwnerDatabaseHook } from "../config/schema.js";
import type { AuditAdapter, AuditContext, CollectionResult } from "../contracts/adapter.js";
import type { Finding } from "../contracts/finding.js";
import type { AdapterProbe } from "../contracts/report.js";
import type { ResourceSnapshot } from "../contracts/resource.js";
import { sha256 } from "../core/digest.js";
import {
  assessOwnerDatabaseHook,
  type OwnerDatabaseDependencies,
} from "../core/owner-db-maintenance.js";
import { classifyOwnerDatabase, OWNER_DB_ADAPTER_ID } from "../rules/owner-db/maintenance.js";

export type OwnerDatabaseAuditAdapterOptions = {
  hooks: readonly OwnerDatabaseHook[];
  maintenanceAuthorized: boolean;
  dependencies?: OwnerDatabaseDependencies;
};

/**
 * Read-only collector for registered owner-native database maintenance hooks.
 * It runs only each owner's `--report` mode after AgentRinse's own file checks.
 */
export class OwnerDatabaseAuditAdapter implements AuditAdapter {
  readonly id = OWNER_DB_ADAPTER_ID;

  constructor(private readonly options: OwnerDatabaseAuditAdapterOptions) {}

  private enabledHooks(): OwnerDatabaseHook[] {
    return this.options.hooks.filter((hook) => hook.enabled !== false);
  }

  async probe(_context: AuditContext): Promise<AdapterProbe> {
    const hooks = this.enabledHooks();
    return {
      adapter: this.id,
      status: hooks.length === 0 ? "disabled" : "available",
      detail:
        hooks.length === 0
          ? "No enabled owner database maintenance hooks are registered"
          : `${hooks.length} registered owner database maintenance hook(s)`,
      diagnostics: [],
    };
  }

  async collect(context: AuditContext, probe: AdapterProbe): Promise<CollectionResult> {
    if (probe.status !== "available") return { resources: [], diagnostics: [] };
    const resources: ResourceSnapshot[] = [];
    for (const hook of this.enabledHooks()) {
      if (context.signal?.aborted === true) break;
      const assessment = await assessOwnerDatabaseHook(hook, {
        ...this.options.dependencies,
        signal: context.signal,
      });
      resources.push({
        resource: {
          id: `${this.id}:agent-database:${sha256(`${hook.id}\0${assessment.database}`).slice(0, 16)}`,
          adapter: this.id,
          kind: "agent-database",
          canonicalKey: `${hook.id}:${assessment.database}`,
          displayName: `${hook.id} database`,
          path: assessment.database,
        },
        observedAt: context.now.toISOString(),
        exists: assessment.identity !== undefined,
        ...(assessment.identity === undefined ? {} : { measuredBytes: assessment.identity.bytes }),
        facts: {
          maintenanceAction: "database.owner-maintenance",
          hookId: hook.id,
          maintenanceAuthorized: this.options.maintenanceAuthorized,
          assessment,
        },
      });
    }
    return { resources, diagnostics: [] };
  }

  async classify(context: AuditContext, resource: ResourceSnapshot): Promise<Finding> {
    return classifyOwnerDatabase(context, resource);
  }
}
