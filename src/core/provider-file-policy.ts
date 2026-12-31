import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

import { inspectGrokOwnerContract } from "../adapters/grok-maintenance.js";
import { grokLogPathOverridden } from "../rules/grok/instrumentation-log.js";
import { newestCursorLaunch } from "../rules/cursor/main-log.js";
import { latestQwenLog } from "../rules/qwen/debug-log.js";
import {
  claudeSessionActivity,
  claudeTaskOutputSession,
  claudeTempRoot,
  inspectClaudeTempRoot,
} from "../rules/claude/temp-root.js";
import { providerFilePolicy } from "../config/rule-options.js";
import { resolveProviderRoot } from "../adapters/provider-root.js";
import { hasOpenClawJournal } from "../adapters/openclaw-database.js";
import { isProviderEnabled, PROVIDER_SPECS } from "../adapters/provider-specs.js";
import { validateRecoveryWindow } from "../config/action-policy.js";
import type { AgentRinseConfig } from "../config/schema.js";
import type { ProviderFileQuarantineAction } from "../contracts/action.js";
import { readNames, processLogInactive, openCodeLogFloor } from "./provider-file-names.js";
import {
  usesDatedLogFloor,
  matchProviderFilePolicy,
  type ProviderFileRule,
} from "../rules/file-rule.js";

export type ProviderFileOwnerRootOptions = {
  root?: string;
  platform?: NodeJS.Platform;
  environment?: NodeJS.ProcessEnv;
};

export function resolveProviderFileOwnerRoot(
  policy: ProviderFileRule,
  home: string,
  options: ProviderFileOwnerRootOptions = {},
): string {
  const platform = options.platform ?? process.platform;
  const providerRoot = resolveProviderRoot(PROVIDER_SPECS[policy.provider], resolve(home), {
    ...(options.root === undefined ? {} : { root: options.root }),
    platform,
    environment: options.environment ?? process.env,
  });
  if (policy.ownerRoot === "provider-root") {
    return providerRoot;
  }
  if (policy.ownerRoot === "claude-temp-root") {
    const root =
      options.root === undefined
        ? claudeTempRoot(options.environment ?? process.env, platform)
        : undefined;
    if (root === undefined)
      throw new Error("Claude temp root requires the default Claude root on macOS or Linux");
    return root;
  }
  if (policy.provider !== "zed") {
    throw new Error(`unsupported provider-file owner-root contract: ${policy.provider}`);
  }
  return options.root === undefined && platform === "darwin"
    ? resolve(home, "Library", "Logs", "Zed")
    : join(providerRoot, "logs");
}

export async function authorizeProviderFileAction(
  action: ProviderFileQuarantineAction,
  home: string,
  config: AgentRinseConfig,
  platform: NodeJS.Platform = process.platform,
  environment: NodeJS.ProcessEnv = process.env,
  now: Date = new Date(),
): Promise<void> {
  const explicitRoot = config.adapters[action.adapter]?.root;
  if (action.adapter === "openclaw" && config.adapters.openclaw?.enabled !== true) {
    throw new Error("OpenClaw snapshot quarantine requires the OpenClaw adapter to be enabled");
  }
  if (!isProviderEnabled(config, action.adapter)) {
    throw new Error(
      "Provider-file quarantine requires the " + action.adapter + " adapter to be enabled",
    );
  }
  const policy = matchProviderFilePolicy(
    action.adapter,
    action.policyId,
    action.target.relativePath,
  );
  if (policy === undefined) {
    throw new Error(
      `provider-file target is not approved by policy ${action.adapter}:${action.policyId}`,
    );
  }
  if (policy.provider === "cline" && environment.CLINE_LOG_PATH?.trim()) {
    throw new Error("Cline CLI uses a custom log file");
  }
  if (policy.provider === "t3" && environment.T3CODE_TRACE_FILE?.trim()) {
    throw new Error("T3 Code uses a custom trace file");
  }
  const configuredRoot = resolveProviderFileOwnerRoot(policy, home, {
    ...(explicitRoot === undefined ? {} : { root: explicitRoot }),
    platform,
    environment,
  });
  const physicalRoot = await realpath(configuredRoot);
  if (
    action.adapter === "openclaw" &&
    (!(await lstat(configuredRoot)).isDirectory() ||
      (await hasOpenClawJournal(join(physicalRoot, "state", "openclaw.sqlite"))))
  ) {
    throw new Error("OpenClaw profile changed or its shared database has a pending journal");
  }
  if (action.target.ownerRoot !== physicalRoot) {
    throw new Error(`provider-file target is outside the configured ${action.adapter} root`);
  }
  if (
    "geminiBackgroundLog" in policy.match &&
    !processLogInactive(basename(action.target.relativePath), "gemini")
  ) {
    throw new Error("Gemini CLI background process must be confirmed inactive");
  }
  if (
    "ompProcessLog" in policy.match &&
    !processLogInactive(basename(action.target.relativePath), "omp")
  )
    throw new Error("oh-my-pi process must be confirmed inactive");
  if ("claudeTaskOutput" in policy.match) {
    const session = claudeTaskOutputSession(action.target.relativePath)!;
    if ((await inspectClaudeTempRoot(physicalRoot)).status !== "safe")
      throw new Error("Claude temp root is no longer private to the current user");
    const activity = await claudeSessionActivity(
      join(physicalRoot, session.slug, session.session),
      config.audit.maxEntries,
    );
    const minAgeMinutes = providerFilePolicy(policy, config.providerRules).minAgeMinutes;
    if (
      activity.status !== "measured" ||
      now.getTime() - activity.newestMtimeMs < minAgeMinutes * 60_000
    )
      throw new Error("Claude session folder must remain idle past the cleanup threshold");
  }
  if ("qwenDebugLog" in policy.match) {
    const directory = join(physicalRoot, ...policy.directory);
    if (!(await lstat(configuredRoot)).isDirectory() || !(await lstat(directory)).isDirectory())
      throw new Error("Qwen log root changed");
    if ((await latestQwenLog(directory)) === basename(action.target.relativePath).toLowerCase())
      throw new Error("Qwen's latest debug log is protected");
  }
  if (policy.provider === "grok") {
    if (grokLogPathOverridden(environment) || !(await lstat(configuredRoot)).isDirectory())
      throw new Error("Grok Build requires its default log path and a direct owner root");
    const contract = await inspectGrokOwnerContract(physicalRoot, environment, platform);
    if (contract.installedVersionStatus !== "exact")
      throw new Error(
        "Grok Build version or revision no longer matches the instrumentation log contract",
      );
  }
  if ("cursorMainLog" in policy.match) {
    const directory = join(physicalRoot, ...policy.directory);
    if (!(await lstat(configuredRoot)).isDirectory() || !(await lstat(directory)).isDirectory())
      throw new Error("Cursor log root changed");
    const names = await readNames(directory, config.audit.maxEntries);
    const newest = names && (await newestCursorLaunch(directory, names, now));
    if (!newest || basename(dirname(action.target.relativePath)) >= newest)
      throw new Error("Cursor requires a newer launch log");
  }
  if (usesDatedLogFloor(policy.match)) {
    const client = policy.provider === "kilo" ? "Kilo Code" : "OpenCode";
    const directory = join(physicalRoot, ...policy.directory);
    if (!(await lstat(configuredRoot)).isDirectory() || !(await lstat(directory)).isDirectory())
      throw new Error(`${client} log root changed`);
    const names = await readNames(directory, config.audit.maxEntries);
    const floor = names && (await openCodeLogFloor(directory, names, now));
    if (!floor || basename(action.target.relativePath) >= floor)
      throw new Error(`${client} requires ten newer dated logs`);
  }
  const refusal = validateRecoveryWindow(action, policy, now, config.providerRules);
  if (refusal !== undefined) {
    throw new Error(
      `provider-file action violates policy ${action.adapter}:${action.policyId}: ${refusal}`,
    );
  }
}
