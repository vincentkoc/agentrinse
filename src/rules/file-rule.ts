import { basename, sep } from "node:path";

import { openCodeLogTime } from "./opencode/dated-logs.js";
import { providerFileRuleSchema, type ProviderFileRule } from "./schema.js";
export type { ProviderFileRule } from "./schema.js";
import { fileRuleDefinitions } from "./builtin.generated.js";

export function matchesRulePath(rule: ProviderFileRule, relativePath: string): boolean {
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

// Copilot CLI writes process-${Date.now()}-${process.pid}.log. A .log suffix
// alone would also claim extension and user-created logs.
const copilotProcessLog = /^process-([1-9]\d{12})-[1-9]\d{0,9}\.log$/u;

export function providerFileActivity(
  rule: ProviderFileRule,
  target: { relativePath: string; mtimeMs: number },
) {
  if ("openCodeDatedLog" in rule.match)
    return Math.max(openCodeLogTime(basename(target.relativePath)) ?? Infinity, target.mtimeMs);
  if (!("copilotProcessLog" in rule.match)) return target.mtimeMs;
  const timestamp = copilotProcessLog.exec(basename(target.relativePath))?.[1];
  return timestamp ? Math.max(Number(timestamp), target.mtimeMs) : Infinity;
}

function matchesName(match: NameMatch, name: string): boolean {
  if ("name" in match) return name === match.name;
  if ("suffix" in match) return name.endsWith(match.suffix);
  if ("openCodeDatedLog" in match) return openCodeLogTime(name) !== undefined;
  // Bound rotations to the default backup counts in Hermes' setup_logging.
  if ("hermesRotatedLog" in match)
    return /^(?:(?:agent|gateway)\.log\.[1-3]|errors\.log\.[12]|gui\.log\.[1-5])$/u.test(name);
  if ("copilotProcessLog" in match) return copilotProcessLog.test(name);
  const suffix = match.sha256Suffix;
  return name.endsWith(suffix) && /^[a-f0-9]{64}$/u.test(name.slice(0, -suffix.length));
}

function overlaps(a: NameMatch, b: NameMatch): boolean {
  if ("name" in a) {
    const name = a.name.toLowerCase();
    if ("name" in b) return name === b.name.toLowerCase();
    if ("suffix" in b) return name.endsWith(b.suffix.toLowerCase());
    if ("openCodeDatedLog" in b) return matchesName(b, name.replace("t", "T"));
    if ("copilotProcessLog" in b || "hermesRotatedLog" in b) return matchesName(b, name);
    return matchesName({ sha256Suffix: b.sha256Suffix.toLowerCase() }, name);
  }
  if ("name" in b) return overlaps(b, a);
  // The owner schema permits only this matcher for Hermes.
  if ("hermesRotatedLog" in a || "hermesRotatedLog" in b) return true;
  function suffix(match: Exclude<NameMatch, { name: string } | { hermesRotatedLog: true }>) {
    if ("copilotProcessLog" in match || "openCodeDatedLog" in match) return ".log";
    return ("suffix" in match ? match.suffix : match.sha256Suffix).toLowerCase();
  }
  return suffix(a) === suffix(b);
}

function relativeDirectory(rule: ProviderFileRule) {
  // On Linux and under an explicit Zed root its log directory is <provider>/logs.
  const base = rule.ownerRoot === "zed-log-root" ? ["logs"] : [];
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
