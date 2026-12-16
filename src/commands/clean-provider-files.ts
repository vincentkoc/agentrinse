import { randomUUID } from "node:crypto";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { isProviderEnabled } from "../adapters/provider-specs.js";
import { createAuditAdapters } from "../adapters/registry.js";
import { loadConfigForHome } from "../config/load.js";
import type { AgentRinseConfig } from "../config/schema.js";
import type { ProviderFileQuarantineAction } from "../contracts/action.js";
import type { CleanupPlan } from "../contracts/plan.js";
import { providerFileQuarantineEntrySchema } from "../contracts/provider-file-quarantine.js";
import { quarantineEntryIdSchema } from "../contracts/quarantine.js";
import type { CleanupRun } from "../contracts/run.js";
import { applyCleanupPlan } from "../core/apply.js";
import { runFullAudit } from "../core/audit.js";
import { sha256Json } from "../core/digest.js";
import { createCleanupPlan } from "../core/plan.js";
import { authorizeProviderFileAction } from "../core/provider-file-policy.js";
import { purgeProviderFileQuarantine } from "../core/provider-file-recovery.js";
import { isPathInside, resolvePhysicalPath } from "../core/safety.js";
import { createCommandEnvelope, jsonDocument } from "../machine-output.js";
import { fileRules } from "../rules/file-rule.js";
import { readJsonFile, writeJsonAtomic } from "../state/json-file.js";
import { resolveStateRoot, stateLayout, type StateLayout } from "../state/layout.js";
import { acquireApplyLock } from "../state/lock.js";
import { cleanCommandStatus } from "./clean.js";
import { confirmMutation } from "./confirmation.js";

type Options = {
  provider: string;
  home: string;
  config?: string;
  stateDir?: string;
  apply: boolean;
  yes: boolean;
  json: boolean;
  signal?: AbortSignal;
};

async function checkPins(actions: ProviderFileQuarantineAction[], config: AgentRinseConfig) {
  for (const pin of config.pins) {
    if (pin.expiresAt && Date.parse(pin.expiresAt) <= Date.now()) continue;
    if ("gitRef" in pin) continue;
    const path = "path" in pin ? await resolvePhysicalPath(pin.path) : undefined;
    if (
      actions.some((action) =>
        path !== undefined
          ? isPathInside(path, action.target.path)
          : "resourceId" in pin && action.resourceId === pin.resourceId,
      )
    )
      throw new Error("Removal refused because a selected provider file is pinned");
  }
}

// A fresh run can only authorize its own exact moves. Never scan or purge a
// previous run, even if another manifest happens to declare the same run ID.
async function removeAppliedFiles(
  layout: StateLayout,
  plan: CleanupPlan,
  actions: ProviderFileQuarantineAction[],
  run: CleanupRun,
  loadCurrentConfig: () => Promise<AgentRinseConfig>,
  signal?: AbortSignal,
) {
  const lock = await acquireApplyLock(layout.locks, {
    planId: plan.planId,
    runId: randomUUID(),
    command: "agentrinse clean --remove-provider-files",
  });
  let reclaimedBytes = 0;
  const removed: string[] = [];
  try {
    const selected = new Map(actions.map((action) => [action.actionId, action]));
    const records = [];
    for (const execution of run.actions) {
      const action = selected.get(execution.actionId);
      if (
        !action ||
        execution.type !== "provider.file-quarantine" ||
        execution.status !== "applied"
      )
        throw new Error("Run differs from removal preview");
      selected.delete(execution.actionId);
      const entryId = quarantineEntryIdSchema.parse(execution.quarantineEntryId);
      const manifestPath = join(layout.providerQuarantine, `${entryId}.json`);
      const entry = providerFileQuarantineEntrySchema.parse(await readJsonFile(manifestPath));
      if (
        entry.entryId !== entryId ||
        entry.runId !== run.runId ||
        entry.status !== "quarantined" ||
        entry.actionId !== action.actionId ||
        entry.resourceId !== action.resourceId ||
        entry.policyId !== action.policyId ||
        entry.originalPath !== action.target.path ||
        entry.quarantinePath !== execution.quarantinePath ||
        !isDeepStrictEqual(entry.target, action.target)
      )
        throw new Error("Quarantine differs from removal preview");
      records.push({ action, entry, manifestPath });
    }
    if (selected.size) throw new Error("Missing removal actions");
    for (const { action, entry, manifestPath } of records) {
      const result = await purgeProviderFileQuarantine(entry, {
        manifestPath,
        quarantineDirectory: layout.providerQuarantine,
        allowUnexpired: true,
        authorizePurge: async () => {
          const config = await loadCurrentConfig();
          if (sha256Json(config) !== plan.configDigest)
            throw new Error("Provider policy changed after preview");
          await checkPins([action], config);
          await authorizeProviderFileAction(action, plan.home, config);
          signal?.throwIfAborted();
          if (Date.now() >= Date.parse(plan.expiresAt)) throw new Error("Removal plan expired");
        },
      });
      removed.push(entry.originalPath);
      reclaimedBytes += result.reclaimedBytes;
    }
    return { removed, reclaimedBytes };
  } catch (error) {
    signal?.throwIfAborted();
    throw new Error(
      `Removed ${removed.length} file(s). Inspect run ${run.runId} before retrying. ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  } finally {
    await lock.release();
  }
}

export async function cleanProviderFiles(options: Options) {
  const provider = fileRules.find((rule) => rule.provider === options.provider)?.provider;
  if (!provider)
    throw new Error("Choose one provider with a file cleanup rule. See agentrinse adapters.");
  if (options.yes && !options.apply) throw new Error("--yes requires --apply");
  if (options.apply && options.json && !options.yes)
    throw new Error("--apply --json requires --yes");
  if (options.apply && !["linux", "darwin"].includes(process.platform))
    throw new Error("Provider file removal requires macOS or Linux");
  const loadCurrentConfig = async () => {
    const { config } = await loadConfigForHome(options.home, options.config);
    // Only the reversible staging step uses this ceiling. The separate
    // confirmation never changes a saved plan's meaning.
    return { ...config, plan: { ...config.plan, maxRisk: "recoverable" as const } };
  };
  const config = await loadCurrentConfig();
  if (!isProviderEnabled(config, provider)) throw new Error(`${provider} is disabled`);
  const root = config.adapters[provider]?.root;
  if (root !== undefined && !isAbsolute(root)) throw new Error("Provider root must be absolute");
  const signal = options.signal ? { signal: options.signal } : {};
  const audit = await runFullAudit({
    home: options.home,
    config,
    ...signal,
    adapters: createAuditAdapters(config, process.platform, { providers: [provider] }),
  });
  const plan = createCleanupPlan(audit, config);
  const actions = plan.actions.filter((action) => action.type === "provider.file-quarantine");
  if (
    actions.length !== plan.actions.length ||
    actions.some((action) => action.adapter !== provider)
  )
    throw new Error("Plan includes actions outside the selected provider");
  await checkPins(actions, config);
  const preview = actions.map(({ target, policyId }) => ({
    path: target.path,
    bytes: target.measuredBytes,
    policyId,
  }));
  const lines = [
    `Permanent removal for ${provider}. ${preview.length} file(s), ${plan.pendingQuarantineBytes} bytes.`,
    ...preview.map((row) => `${JSON.stringify(row.path)}  ${row.bytes} bytes  ${row.policyId}`),
  ];
  let run: CleanupRun | undefined;
  let result = { removed: [] as string[], reclaimedBytes: 0 };
  if (options.apply && actions.length && cleanCommandStatus(audit) === "ok") {
    options.signal?.throwIfAborted();
    process.stderr.write(
      options.json
        ? JSON.stringify({ type: "provider-removal.preview", permanent: true, provider, preview }) +
            "\n"
        : lines.join("\n") + "\n",
    );
    if (
      !options.yes &&
      !(await confirmMutation("Permanently remove these files? This cannot be undone. [y/N] "))
    )
      throw new Error("Removal cancelled");
    options.signal?.throwIfAborted();
    const layout = stateLayout(resolveStateRoot(audit.home, options.stateDir));
    await writeJsonAtomic(join(layout.audits, `${audit.auditId}.json`), audit, {
      privateDirectories: [layout.root, layout.audits],
    });
    await writeJsonAtomic(join(layout.plans, `${plan.planId}.json`), plan, {
      privateDirectories: [layout.root, layout.plans],
    });
    ({ run } = await applyCleanupPlan({
      input: plan,
      config,
      stateRoot: layout.root,
      ...signal,
      dependencies: { loadCurrentConfig },
    }));
    if (run.status === "completed" && run.actions.every((action) => action.status === "applied"))
      result = await removeAppliedFiles(
        layout,
        plan,
        actions,
        run,
        loadCurrentConfig,
        options.signal,
      );
  }
  const status =
    run?.status === "completed" && result.removed.length !== actions.length
      ? "degraded"
      : cleanCommandStatus(audit, run);
  const diagnostics = [
    ...audit.diagnostics,
    ...(run?.actions.flatMap((a) => (a.diagnostic ? [a.diagnostic] : [])) ?? []),
  ];
  const data = { provider, risk: "destructive", preview, runId: run?.runId, ...result };
  const message = run
    ? [
        `Run ${run.runId}. Removed ${result.removed.length} file(s), reclaimed ${result.reclaimedBytes} bytes.`,
        ...(status !== "ok"
          ? [`Inspect remaining quarantines with agentrinse show run ${run.runId}.`]
          : []),
      ]
    : lines;
  return {
    status,
    ...(run ? { run } : {}),
    output: options.json
      ? jsonDocument(
          createCommandEnvelope({
            command: "clean",
            startedAt: audit.startedAt,
            completedAt: new Date().toISOString(),
            status,
            data,
            diagnostics,
          }),
        )
      : [...message, ...diagnostics.map((d) => d.message), ""].join("\n"),
  };
}
