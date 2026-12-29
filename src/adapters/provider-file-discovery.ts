import type { Stats } from "node:fs";
import { lstat, opendir } from "node:fs/promises";
import { basename, join } from "node:path";

import type { AuditContext, CollectionResult } from "../contracts/adapter.js";
import { sha256 } from "../core/digest.js";
import { isMissing } from "../core/path-exists.js";
import { inspectProviderFile } from "../core/provider-file-identity.js";
import {
  resolveProviderFileOwnerRoot,
  type ProviderFileOwnerRootOptions,
} from "../core/provider-file-policy.js";
import { cursorLaunchTime, newestCursorLaunch } from "../rules/cursor/main-log.js";
import { latestQwenLog } from "../rules/qwen/debug-log.js";
import {
  claudeSessionActivity,
  claudeTempRoot,
  inspectClaudeTempRoot,
  isClaudeProjectSlug,
  isClaudeSessionId,
} from "../rules/claude/temp-root.js";
import { providerFilePolicy, type ProviderRules } from "../config/rule-options.js";
import {
  fileRules,
  matchesRulePath,
  usesDatedLogFloor,
  providerFilePrefix,
  type ProviderFileRule,
} from "../rules/file-rule.js";
import {
  readNames,
  processLogInactive,
  openCodeLogFloor,
  type Directory,
} from "../core/provider-file-names.js";

type Dependencies = {
  inspect?: (path: string) => Promise<Stats>;
  openDirectory?: (path: string) => Promise<Directory>;
};

export async function collectProviderFileRule(
  context: AuditContext,
  ownerRoot: string,
  rule: ProviderFileRule,
  maxEntries: number,
  dependencies: Dependencies = {},
  minAgeMinutes = rule.minAgeDays * 1440,
): Promise<CollectionResult> {
  const result: CollectionResult = { resources: [], diagnostics: [] };
  const discovery = rule.discovery;
  if (discovery.kind === "native") return result;
  const inspect = dependencies.inspect ?? lstat;
  function warn(code: string, error: unknown) {
    result.diagnostics.push({
      severity: "warning",
      adapter: rule.provider,
      code,
      message: error instanceof Error ? error.message : String(error),
    });
  }
  let directory = ownerRoot;
  let names: string[];
  try {
    // Check each literal directory before enumerating or inspecting its children.
    for (const component of [".", ...rule.directory]) {
      directory = join(directory, component);
      const stats = await inspect(directory);
      if (!stats.isDirectory() || stats.isSymbolicLink()) {
        if (discovery.kind === "exact" && discovery.rootUnsafe)
          warn(discovery.rootUnsafe, discovery.rootUnsafeMessage);
        return result;
      }
    }
    if (discovery.kind === "exact" && "name" in rule.match) {
      names = [rule.match.name];
    } else if (discovery.kind === "children") {
      const entries = await readNames(
        directory,
        maxEntries,
        dependencies.openDirectory ?? opendir,
        context.signal,
      );
      if (!entries) {
        warn(
          discovery.truncated,
          discovery.limitLabel + " requires at most " + maxEntries + " direct entries",
        );
        return result;
      }
      if ("cursorMainLog" in rule.match) {
        const newest = await newestCursorLaunch(directory, entries, context.now);
        if (!newest) return result;
        names = [];
        for (const launch of entries) {
          context.signal?.throwIfAborted();
          if (launch >= newest || cursorLaunchTime(launch) === undefined) continue;
          if ((await inspect(join(directory, launch))).isDirectory())
            names.push(join(launch, "main.log"));
        }
      } else if ("gooseDatedLog" in rule.match) {
        // Share the entry budget across day directories. Never recurse into
        // log contents or authorize removal of an entire directory.
        names = [];
        let remaining = maxEntries - entries.length;
        for (const day of entries) {
          context.signal?.throwIfAborted();
          if (!/^\d{4}-\d\d-\d\d$/u.test(day)) continue;
          const path = join(directory, day);
          const stat = await inspect(path);
          if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
          const files = await readNames(
            path,
            remaining,
            dependencies.openDirectory,
            context.signal,
          );
          if (!files) {
            warn(discovery.truncated, discovery.limitLabel + " exceeded the shared entry budget");
            return result;
          }
          remaining -= files.length;
          for (const file of files) names.push(join(day, file));
        }
      } else if ("claudeTaskOutput" in rule.match) {
        const safety = await inspectClaudeTempRoot(directory, undefined, inspect);
        if (safety.status === "unsafe") {
          warn(discovery.enumerationFailed, safety.reason);
          return result;
        }
        names = [];
        let remaining = maxEntries - entries.length;
        for (const slug of entries) {
          context.signal?.throwIfAborted();
          if (!isClaudeProjectSlug(slug)) continue;
          const slugPath = join(directory, slug);
          const stat = await inspect(slugPath);
          if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
          const sessions = await readNames(
            slugPath,
            remaining,
            dependencies.openDirectory,
            context.signal,
          );
          if (!sessions) {
            warn(discovery.truncated, discovery.limitLabel + " exceeded the shared entry budget");
            return result;
          }
          remaining -= sessions.length;
          for (const session of sessions) {
            if (!isClaudeSessionId(session)) continue;
            const activity = await claudeSessionActivity(
              join(slugPath, session),
              remaining,
              dependencies.openDirectory,
              inspect,
              context.signal,
            );
            if (activity.status !== "measured") {
              warn(discovery.truncated, discovery.limitLabel + ": " + activity.reason);
              return result;
            }
            remaining -= activity.entries;
            if (context.now.getTime() - activity.newestMtimeMs < minAgeMinutes * 60_000) continue;
            const tasks = await readNames(
              join(slugPath, session, "tasks"),
              remaining,
              dependencies.openDirectory,
              context.signal,
            ).catch((error: unknown) => {
              if (isMissing(error)) return [];
              throw error;
            });
            if (!tasks) {
              warn(discovery.truncated, discovery.limitLabel + " exceeded the shared entry budget");
              return result;
            }
            for (const task of tasks) names.push(join(slug, session, "tasks", task));
          }
        }
      } else if ("qwenDebugLog" in rule.match) {
        const latest = await latestQwenLog(directory);
        names = entries.filter((name) => name.toLowerCase() !== latest);
      } else if (usesDatedLogFloor(rule.match)) {
        const floor = await openCodeLogFloor(directory, entries, context.now);
        if (!floor) return result;
        names = entries.filter((name) => name < floor);
      } else names = entries;
    } else {
      throw new Error("Exact discovery requires a literal filename");
    }
  } catch (error) {
    if (!isMissing(error))
      warn(
        discovery.kind === "children"
          ? discovery.enumerationFailed
          : (discovery.rootInspectionFailed ?? discovery.inspectionFailed),
        error,
      );
    return result;
  }

  for (const name of names) {
    context.signal?.throwIfAborted();
    if (!matchesRulePath(rule, join(...rule.directory, name))) continue;
    const path = join(directory, name);
    try {
      const stats = await inspect(path);
      if (
        !stats.isFile() ||
        stats.isSymbolicLink() ||
        context.now.getTime() - stats.mtimeMs < rule.minAgeDays * 86_400_000
      )
        continue;
      if ("geminiBackgroundLog" in rule.match && !processLogInactive(name, "gemini")) continue;
      if ("ompProcessLog" in rule.match && !processLogInactive(name, "omp")) continue;
      const identity = await inspectProviderFile(
        path,
        ownerRoot,
        rule.provider,
        providerFilePrefix(rule),
      );
      const canonicalKey = rule.id.replace(".", ":") + ":" + identity.path;
      result.resources.push({
        resource: {
          id: rule.provider + ":" + rule.resourceKind + ":" + sha256(canonicalKey),
          adapter: rule.provider,
          kind: rule.resourceKind,
          canonicalKey,
          displayName: discovery.includeBasename
            ? rule.displayName + " " + basename(identity.path)
            : rule.displayName,
          path: identity.path,
        },
        observedAt: context.now.toISOString(),
        exists: true,
        measuredBytes: identity.measuredBytes,
        facts: {
          reportOnly: false,
          maintenanceAction: "provider.file-quarantine",
          policyId: rule.id,
          minAgeMinutes,
          providerFileIdentity: identity,
        },
      });
    } catch (error) {
      if (!isMissing(error)) warn(discovery.inspectionFailed, error);
    }
  }
  return result;
}

export async function collectProviderFiles(
  provider: string,
  context: AuditContext,
  options: ProviderFileOwnerRootOptions & { maxEntries: number; providerRules?: ProviderRules },
  providerRoot?: string,
): Promise<CollectionResult> {
  const result: CollectionResult = { resources: [], diagnostics: [] };
  for (const rule of fileRules) {
    if (
      rule.provider !== provider ||
      (provider === "cline" && (options.environment ?? process.env).CLINE_LOG_PATH?.trim()) ||
      (provider === "t3" && (options.environment ?? process.env).T3CODE_TRACE_FILE?.trim()) ||
      rule.discovery.kind === "native" ||
      (!providerRoot && rule.ownerRoot === "provider-root")
    )
      continue;
    if (
      rule.ownerRoot === "claude-temp-root" &&
      (options.root !== undefined ||
        claudeTempRoot(options.environment ?? process.env, options.platform ?? process.platform) ===
          undefined)
    )
      continue;
    const root =
      rule.ownerRoot === "provider-root" && providerRoot
        ? providerRoot
        : resolveProviderFileOwnerRoot(rule, context.home, options);
    const policy = providerFilePolicy(rule, options.providerRules);
    const found = await collectProviderFileRule(
      context,
      root,
      rule,
      options.maxEntries,
      undefined,
      policy.minAgeMinutes,
    );
    result.resources.push(...found.resources);
    result.diagnostics.push(...found.diagnostics);
  }
  return result;
}
