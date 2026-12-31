import { basename, sep } from "node:path";

import { grokInstrumentationPrefix } from "./grok/instrumentation-log.js";
import { cursorMainLogTime, hasCursorHeader } from "./cursor/main-log.js";
import { hasQwenHeader, isQwenLog } from "./qwen/debug-log.js";
import { gooseLogTime } from "./goose/dated-log.js";
import { crushLogTime } from "./crush/dated-log.js";
import { dshReportTime } from "./dsh/startup-report.js";
import { hasContinueHeader } from "./continue/cli-log.js";
import { deepAgentsUpdateTime } from "./deepagents/update-log.js";
import { ompLog } from "./omp/process-log.js";
import { geminiBackgroundPid } from "./gemini/background-log.js";
import { claudeTaskOutputSession } from "./claude/temp-root.js";
import { openCodeLogTime } from "./opencode/dated-logs.js";
import { providerFileRuleSchema, type ProviderFileRule } from "./schema.js";
export type { ProviderFileRule } from "./schema.js";
import { fileRuleDefinitions } from "./builtin.generated.js";

export function matchesRulePath(rule: ProviderFileRule, relativePath: string): boolean {
  if ("cursorMainLog" in rule.match) return cursorMainLogTime(relativePath) !== undefined;
  if ("gooseDatedLog" in rule.match) return gooseLogTime(relativePath) !== undefined;
  if ("claudeTaskOutput" in rule.match) return claudeTaskOutputSession(relativePath) !== undefined;
  const parts = relativePath.split(sep);
  const name = parts.pop();
  if (
    !name ||
    name === "." ||
    name === ".." ||
    parts.length !== rule.directory.length ||
    !parts.every((part, i) => part === rule.directory[i])
  )
    return false;
  return matchesName(rule.match, name);
}

type NameMatch = ProviderFileRule["match"];

// Kilo and OpenCode use the same UTC filename format and retain ten logs.
export function usesDatedLogFloor(match: NameMatch) {
  return "openCodeDatedLog" in match || "kiloDatedLog" in match;
}

// Copilot CLI writes process-${Date.now()}-${process.pid}.log. A .log suffix
// alone would also claim extension and user-created logs.
const copilotProcessLog = /^process-([1-9]\d{12})-[1-9]\d{0,9}\.log$/u;

export function providerFilePrefix(rule: ProviderFileRule) {
  // Only validate source headers during discovery and revalidation. A
  // completed purge is identified by an intentionally empty marker.
  if ("continueCliLog" in rule.match) return { length: 48, matches: hasContinueHeader };
  if (rule.provider === "grok") return grokInstrumentationPrefix;
  if ("cursorMainLog" in rule.match) return { length: 34, matches: hasCursorHeader };
  if ("qwenDebugLog" in rule.match) return { length: 36, matches: hasQwenHeader };
  // Pi's installer downloads gzip-compressed tarballs. Check the signature
  // on the pinned file descriptor during both discovery and revalidation.
  return "piToolArchive" in rule.match ? Buffer.from([0x1f, 0x8b, 0x08]) : rule.contentPrefix;
}

function copilotLogTime(name: string) {
  const timestamp = copilotProcessLog.exec(name)?.[1];
  return timestamp === undefined ? undefined : Number(timestamp);
}

function ompLogEnd(name: string) {
  return ompLog(name)?.dayEnd;
}

function nameTimeParser(match: NameMatch) {
  if (usesDatedLogFloor(match)) return openCodeLogTime;
  if ("crushDatedLog" in match) return crushLogTime;
  if ("ompProcessLog" in match) return ompLogEnd;
  if ("dshStartupReport" in match) return dshReportTime;
  if ("deepAgentsUpdateLog" in match) return deepAgentsUpdateTime;
  if ("copilotProcessLog" in match) return copilotLogTime;
  return undefined;
}

export function providerFileActivity(
  rule: ProviderFileRule,
  { relativePath, mtimeMs }: { relativePath: string; mtimeMs: number },
) {
  if ("cursorMainLog" in rule.match)
    return Math.max(cursorMainLogTime(relativePath) ?? Infinity, mtimeMs);
  if ("gooseDatedLog" in rule.match)
    return Math.max(gooseLogTime(relativePath) ?? Infinity, mtimeMs);
  const parse = nameTimeParser(rule.match);
  // Only undated rules may rely on mtime alone. A malformed date protects the file.
  return parse ? Math.max(parse(basename(relativePath)) ?? Infinity, mtimeMs) : mtimeMs;
}

function matchesName(match: NameMatch, name: string): boolean {
  if ("name" in match) return name === match.name;
  if ("suffix" in match) return name.endsWith(match.suffix);
  if ("qwenDebugLog" in match) return isQwenLog(name);
  if ("cursorMainLog" in match || "gooseDatedLog" in match) return false; // Requires a dated parent.
  if ("claudeTaskOutput" in match) return false;
  if ("kimiRotatedLog" in match) return /^kimi-code\.log\.[1-4]$/u.test(name);
  if ("nanobotRotation" in match) return /^gateway(?:\.[a-f0-9]{16})?\.log\.[1-5]$/u.test(name);
  if ("continueCliLog" in match) return /^cn[1-9]\d{0,8}\.log$/u.test(name);
  if ("t3ServerTrace" in match) return /^server\.trace\.ndjson\.(?:[1-9]|10)$/u.test(name);
  if ("geminiBackgroundLog" in match) return geminiBackgroundPid(name) !== undefined;
  if ("piToolArchive" in match)
    return /^(?:fd-v|ripgrep-)\d+\.\d+\.\d+-(?:x86_64|aarch64)-(?:apple-darwin|unknown-linux-musl)\.tar\.gz$/u.test(
      name,
    );
  // Bound rotations to the default backup counts in Hermes' setup_logging.
  if ("hermesRotatedLog" in match)
    return /^(?:(?:agent|gateway)\.log\.[1-3]|errors\.log\.[12]|gui\.log\.[1-5])$/u.test(name);
  if (!("sha256Suffix" in match)) return nameTimeParser(match)?.(name) !== undefined;
  const suffix = match.sha256Suffix;
  return name.endsWith(suffix) && /^[a-f0-9]{64}$/u.test(name.slice(0, -suffix.length));
}

function overlaps(a: NameMatch, b: NameMatch): boolean {
  if ("name" in a) {
    const name = a.name.toLowerCase();
    if ("name" in b) return name === b.name.toLowerCase();
    if ("suffix" in b) return name.endsWith(b.suffix.toLowerCase());
    if ("crushDatedLog" in b || usesDatedLogFloor(b)) return matchesName(b, name.replace("t", "T"));
    if (!("sha256Suffix" in b)) return matchesName(b, name);
    return matchesName({ sha256Suffix: b.sha256Suffix.toLowerCase() }, name);
  }
  if ("name" in b) return overlaps(b, a);
  // Each owner-specific matcher is exclusive within its provider directory.
  // Only the generic suffix matchers can describe disjoint sets of names.
  function suffix(match: NameMatch) {
    if ("suffix" in match) return match.suffix.toLowerCase();
    if ("sha256Suffix" in match) return match.sha256Suffix.toLowerCase();
    return undefined;
  }
  return suffix(a) === undefined || suffix(b) === undefined || suffix(a) === suffix(b);
}

function relativeDirectory(rule: ProviderFileRule) {
  // On Linux and under an explicit Zed root its log directory is <provider>/logs.
  const base =
    rule.ownerRoot === "zed-log-root"
      ? ["logs"]
      : rule.ownerRoot === "claude-temp-root"
        ? [":claude-temp-root"]
        : [];
  return [...base, ...rule.directory].join("/").toLowerCase();
}

export function registerFileRules(definitions: readonly unknown[]) {
  const registered = definitions.map((definition) => providerFileRuleSchema.parse(definition));
  for (const [index, rule] of registered.entries()) {
    for (const other of registered.slice(0, index)) {
      if (
        rule.id === other.id ||
        (rule.discovery.kind === "native" &&
          other.discovery.kind === "native" &&
          rule.discovery.collector === other.discovery.collector) ||
        (rule.provider === other.provider &&
          relativeDirectory(rule) === relativeDirectory(other) &&
          overlaps(rule.match, other.match))
      ) {
        throw new Error("Conflicting file rules " + other.id + " and " + rule.id);
      }
    }
  }
  return registered
    .map((rule) => ({
      ...rule,
      minAgeMinutes: rule.minAgeDays * 1440,
      quarantineTtlMinutes: rule.quarantineDays * 1440,
    }))
    .sort(
      (a, b) =>
        (a.discovery.kind === "native" ? 100 : (a.discovery.order ?? 100)) -
        (b.discovery.kind === "native" ? 100 : (b.discovery.order ?? 100)),
    );
}

export const fileRules = registerFileRules(fileRuleDefinitions);

export function nativeFileRule(
  collector: Extract<ProviderFileRule["discovery"], { kind: "native" }>["collector"],
) {
  return fileRules.find(
    (rule) => rule.discovery.kind === "native" && rule.discovery.collector === collector,
  );
}

export function matchProviderFilePolicy(provider: string, id: unknown, relativePath: string) {
  return fileRules.find(
    (rule) => rule.provider === provider && rule.id === id && matchesRulePath(rule, relativePath),
  );
}
