import type { AgentRinseConfig } from "../config/schema.js";
import type { AuditAdapter } from "../contracts/adapter.js";
import { sha256 } from "../core/digest.js";
import {
  createProcessOwnershipProbe,
  type ProcessOwnershipResult,
} from "../core/process-ownership.js";
import { ReachabilityIndex, type ReachabilityRoot } from "../core/reachability.js";
import { ArtifactAuditAdapter } from "./artifacts/adapter.js";
import { DockerAuditAdapter } from "./docker/adapter.js";
import { GitWorktreeAuditAdapter, type GitWorktreeDependencies } from "./git/adapter.js";
import { OwnerDatabaseAuditAdapter } from "./owner-db.js";
import { ProviderAuditAdapter } from "./provider-adapter.js";
import {
  isProviderEnabled,
  PROVIDER_IDS,
  PROVIDER_SPECS,
  type ProviderAdapterId,
} from "./provider-specs.js";
import { RuntimeAuditAdapter } from "./runtime/adapter.js";
import type { OwnerDatabaseDependencies } from "../core/owner-db-maintenance.js";

const PROVIDER_ID_SET = new Set<string>(PROVIDER_IDS);

export type AuditAdapterRegistryOptions = {
  providers?: readonly ProviderAdapterId[];
  providerInventory?: boolean;
  providerQuickInventory?: boolean;
  roots?: ReachabilityRoot[];
  finish?: GitWorktreeDependencies["finish"];
  gitRepositories?: readonly {
    root: string | undefined;
    discovery?: GitWorktreeDependencies["discovery"];
    revalidatePath?: string;
  }[];
  environment?: NodeJS.ProcessEnv;
  reachability?: ReachabilityIndex;
  allowOfflineVacuum?: boolean;
  allowOwnerDbMaintenance?: boolean;
  ownerDatabaseDependencies?: OwnerDatabaseDependencies;
  processProbe?: (path: string) => Promise<ProcessOwnershipResult>;
};

function validateProviderSelection(providers: readonly ProviderAdapterId[]): ProviderAdapterId[] {
  if (providers.length === 0) {
    throw new Error("provider selection must not be empty");
  }
  const selected: ProviderAdapterId[] = [];
  const seen = new Set<string>();
  for (const id of providers) {
    if (!PROVIDER_ID_SET.has(id)) {
      throw new Error(`unknown provider ID: ${String(id)}`);
    }
    if (seen.has(id)) {
      throw new Error(`duplicate provider ID: ${id}`);
    }
    seen.add(id);
    selected.push(id);
  }
  return selected;
}

export function createAuditAdapters(
  config: AgentRinseConfig,
  platform: NodeJS.Platform = process.platform,
  options: AuditAdapterRegistryOptions = {},
): AuditAdapter[] {
  const reachability = options.reachability ?? new ReachabilityIndex();
  const processProbe =
    options.processProbe ??
    createProcessOwnershipProbe({
      platform,
      timeoutMs: config.audit.processOwnershipTimeoutMs,
    });
  const providerSelection =
    options.providers === undefined ? undefined : validateProviderSelection(options.providers);
  const exclusiveProviders = providerSelection !== undefined;
  const gitEnabled = !exclusiveProviders && config.adapters.git?.enabled === true;
  for (const root of options.roots ?? []) {
    reachability.add(root);
  }
  for (const pin of config.pins) {
    const root = {
      code: "user-pin",
      source: "config",
      detail: "User configuration pins this resource.",
      evidenceRef: sha256(JSON.stringify(pin)),
      ...(pin.expiresAt === undefined ? {} : { expiresAt: pin.expiresAt }),
    };
    if ("path" in pin) {
      reachability.add({ ...root, path: pin.path });
    } else if ("resourceId" in pin) {
      reachability.addResource(pin.resourceId, root);
    } else if (gitEnabled) {
      reachability.addGitRef(pin.gitRef, root);
    } else {
      reachability.addGlobal({
        ...root,
        detail: "Git ref pin resolution requires the Git adapter.",
      });
    }
  }
  const providerIds =
    providerSelection ?? PROVIDER_IDS.filter((id) => isProviderEnabled(config, id));
  const needsOwnership =
    options.reachability !== undefined ||
    (!exclusiveProviders && (gitEnabled || config.artifacts.projects.length > 0));
  const adapters: AuditAdapter[] = providerIds.map(
    (id) =>
      new ProviderAuditAdapter(PROVIDER_SPECS[id], {
        ...(config.adapters[id]?.root === undefined ? {} : { root: config.adapters[id].root }),
        platform,
        ...(config.providerRules === undefined ? {} : { providerRules: config.providerRules }),
        measureBytes: config.audit.measureBytes,
        maxEntries: config.audit.maxEntries,
        ...(id !== "openclaw" || needsOwnership ? { reachability } : {}),
        inventoryResources: options.providerInventory ?? true,
        quickInventory: options.providerQuickInventory ?? false,
        allowOfflineVacuum:
          config.codexVacuum?.enabled !== false && (options.allowOfflineVacuum ?? false),
        vacuumRuleEnabled: config.codexVacuum?.enabled !== false,
        environment: options.environment ?? process.env,
      }),
  );

  if (exclusiveProviders) {
    return adapters;
  }

  if (gitEnabled) {
    const gitRepositories = options.gitRepositories ?? [{ root: config.adapters.git?.root }];
    for (const repository of gitRepositories) {
      adapters.push(
        new GitWorktreeAuditAdapter(
          repository.root,
          undefined,
          undefined,
          processProbe,
          reachability,
          {
            ...config.audit,
            ...config.worktrees,
            platform,
          },
          {
            finish: options.finish,
            ...(repository.revalidatePath ? { revalidatePath: repository.revalidatePath } : {}),
            isolateRepositoryFailure: options.gitRepositories !== undefined,
            ...(repository.discovery === undefined ? {} : { discovery: repository.discovery }),
          },
        ),
      );
    }
  }

  if (config.artifacts.projects.length > 0) {
    adapters.push(
      new ArtifactAuditAdapter(
        {
          ...config.artifacts,
          ...config.audit,
        },
        processProbe,
        undefined,
        reachability,
      ),
    );
  }

  if (config.adapters.runtime?.enabled !== false) {
    adapters.push(
      new RuntimeAuditAdapter({
        platform,
        includeOpenClaw: isProviderEnabled(config, "openclaw"),
        ...(options.environment === undefined ? {} : { environment: options.environment }),
      }),
    );
  }

  if (config.adapters.docker?.enabled === true) {
    const environment = options.environment ?? process.env;
    const builderOverride = environment["BUILDX_BUILDER"]?.trim() || undefined;
    adapters.push(
      new DockerAuditAdapter(undefined, {
        builderOverride,
        environment,
      }),
    );
  }

  const ownerHooks = (config.ownerDatabaseHooks ?? []).filter((hook) => hook.enabled !== false);
  if (ownerHooks.length > 0) {
    adapters.push(
      new OwnerDatabaseAuditAdapter({
        hooks: ownerHooks,
        maintenanceAuthorized: options.allowOwnerDbMaintenance ?? false,
        dependencies: {
          environment: options.environment ?? process.env,
          ...options.ownerDatabaseDependencies,
        },
      }),
    );
  }

  return adapters;
}
