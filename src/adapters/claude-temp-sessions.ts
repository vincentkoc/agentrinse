import { lstat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";

import type { AuditContext, CollectionResult } from "../contracts/adapter.js";
import type { Finding } from "../contracts/finding.js";
import type { ResourceSnapshot } from "../contracts/resource.js";
import { sha256 } from "../core/digest.js";
import { measurePath } from "../core/measure.js";
import { isMissing } from "../core/path-exists.js";
import { readNames } from "../core/provider-file-names.js";
import {
  inspectProviderProcesses,
  type ProviderProcessResult,
} from "../core/provider-processes.js";
import {
  claudeTempRoot,
  inspectClaudeTempRoot,
  isClaudeProjectSlug,
  isClaudeScratchpadId,
  isClaudeSessionId,
} from "../rules/claude/temp-root.js";
import { reportOnlyFinding } from "./report-only-finding.js";

export const claudeTempSessionFactsSchema = z.strictObject({
  sessionKind: z.enum(["task-session", "scratchpad"]),
  newestMtimeMs: z.number(),
  idleMinutes: z.number(),
  idleThresholdMinutes: z.number().int().positive(),
  measurementTruncated: z.boolean(),
  claudeProcesses: z.enum(["idle", "busy", "unknown"]),
});

export type ClaudeTempSessionFacts = z.infer<typeof claudeTempSessionFactsSchema>;

type Options = {
  maxEntries: number;
  idleThresholdMinutes: number;
  environment?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  inspectProcesses?: () => Promise<ProviderProcessResult>;
};

export async function collectClaudeTempSessions(
  context: AuditContext,
  options: Options,
): Promise<CollectionResult> {
  const result: CollectionResult = { resources: [], diagnostics: [] };
  const root = claudeTempRoot(
    options.environment ?? process.env,
    options.platform ?? process.platform,
  );
  if (root === undefined) return result;
  const warn = (code: string, message: string) =>
    result.diagnostics.push({ severity: "warning", adapter: "claude", code, message });
  let folders: { relativePath: string; sessionKind: ClaudeTempSessionFacts["sessionKind"] }[];
  try {
    const safety = await inspectClaudeTempRoot(root);
    if (safety.status === "unsafe") {
      warn("CLAUDE_TEMP_ROOT_UNSAFE", safety.reason);
      return result;
    }
    folders = await sessionFolders(root, options.maxEntries, context.signal);
  } catch (error) {
    if (!isMissing(error))
      warn(
        "CLAUDE_TEMP_ROOT_INSPECTION_FAILED",
        error instanceof Error ? error.message : String(error),
      );
    return result;
  }
  const processes = await (
    options.inspectProcesses ?? (() => inspectProviderProcesses("claude"))
  )();
  for (const folder of folders) {
    context.signal?.throwIfAborted();
    const path = resolve(root, folder.relativePath);
    try {
      const measurement = await measurePath(path, {
        maxEntries: options.maxEntries,
        ...(context.signal === undefined ? {} : { signal: context.signal }),
      });
      const canonicalKey = "claude:temp-session:" + path;
      const facts: ClaudeTempSessionFacts = {
        sessionKind: folder.sessionKind,
        newestMtimeMs: measurement.newestMtimeMs,
        idleMinutes: Math.max(
          0,
          Math.floor((context.now.getTime() - measurement.newestMtimeMs) / 60_000),
        ),
        idleThresholdMinutes: options.idleThresholdMinutes,
        measurementTruncated: measurement.truncated,
        claudeProcesses: processes.status,
      };
      result.resources.push({
        resource: {
          id: "claude:agent-session-store:" + sha256(canonicalKey),
          adapter: "claude",
          kind: "agent-session-store",
          canonicalKey,
          displayName:
            folder.sessionKind === "scratchpad"
              ? "Claude session scratchpad"
              : "Claude session temp folder",
          path,
        },
        observedAt: context.now.toISOString(),
        exists: true,
        measuredBytes: measurement.bytes,
        facts: { reportOnly: true, claudeTempSession: facts },
      });
    } catch (error) {
      if (!isMissing(error))
        warn(
          "CLAUDE_TEMP_SESSION_INSPECTION_FAILED",
          error instanceof Error ? error.message : String(error),
        );
    }
  }
  return result;
}

async function sessionFolders(root: string, maxEntries: number, signal?: AbortSignal) {
  const folders: { relativePath: string; sessionKind: ClaudeTempSessionFacts["sessionKind"] }[] =
    [];
  const entries = await readNames(root, maxEntries, undefined, signal);
  if (!entries) throw new Error("Claude temp root exceeds " + maxEntries + " direct entries");
  let remaining = maxEntries - entries.length;
  for (const entry of entries) {
    const scratchpads = entry === "s";
    if (!scratchpads && !isClaudeProjectSlug(entry)) continue;
    const stats = await lstat(join(root, entry));
    if (!stats.isDirectory() || stats.isSymbolicLink()) continue;
    const children = await readNames(join(root, entry), remaining, undefined, signal);
    if (!children) throw new Error("Claude temp root exceeds the shared entry budget");
    remaining -= children.length;
    for (const child of children) {
      if (scratchpads ? !isClaudeScratchpadId(child) : !isClaudeSessionId(child)) continue;
      const childStats = await lstat(join(root, entry, child));
      if (!childStats.isDirectory() || childStats.isSymbolicLink()) continue;
      folders.push({
        relativePath: join(entry, child),
        sessionKind: scratchpads ? "scratchpad" : "task-session",
      });
    }
  }
  return folders;
}

export function classifyClaudeTempSession(
  context: AuditContext,
  resource: ResourceSnapshot,
): Finding | undefined {
  const parsed = claudeTempSessionFactsSchema.safeParse(resource.facts.claudeTempSession);
  if (!parsed.success) return undefined;
  const facts = parsed.data;
  const idle =
    facts.idleMinutes >= facts.idleThresholdMinutes &&
    !facts.measurementTruncated &&
    facts.claudeProcesses === "idle";
  const liveness =
    facts.claudeProcesses === "busy"
      ? {
          code: "claude-temp-session-live",
          detail: "A Claude process is running; every temp session folder is retained.",
        }
      : facts.claudeProcesses === "unknown" || facts.measurementTruncated
        ? {
            code: "claude-temp-session-uncertain",
            detail:
              "Claude process or folder activity could not be confirmed; the folder is retained.",
          }
        : idle
          ? {
              code: "claude-temp-session-idle",
              detail: "No Claude process is running and the folder is idle past the threshold.",
            }
          : {
              code: "claude-temp-session-recent",
              detail: "The folder changed within the idle threshold.",
            };
  return reportOnlyFinding(context, resource, "claude", "high", [
    liveness,
    facts.sessionKind === "scratchpad"
      ? {
          code: "claude-scratchpad-native-cleanup",
          detail:
            "Claude deletes a scratchpad with its transcript during the cleanupPeriodDays sweep; AgentRinse does not mutate it.",
        }
      : {
          code: "claude-task-output-file-policy",
          detail:
            "Only regular background task output files may be quarantined, by the claude.task-output rule; the folder itself stays in place.",
        },
  ]);
}
