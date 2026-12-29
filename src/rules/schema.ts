import { z } from "zod";
import { providerMutationIdSchema } from "../contracts/action.js";

const component = z.string().regex(/^(?!\.{1,2}$)[a-zA-Z0-9_.-]+$/u);
const extension = z.string().regex(/^\.[a-zA-Z0-9]+$/u);
const text = z.string().min(1);
const fileDiscovery = {
  includeBasename: z.boolean(),
  order: z.number().int().optional(),
  inspectionFailed: text,
};
// Each specialized matcher belongs to exactly one provider, directory and
// resource kind. Reject both a transplanted matcher and a broad replacement.
const childMatchers = [
  ["qwenDebugLog", "qwen", "debug", "agent-log-store"],
  ["gooseDatedLog", "goose", "logs/cli", "agent-log-store"],
  ["crushDatedLog", "crush", "logs", "agent-log-store"],
  ["kimiRotatedLog", "kimi", "logs", "agent-log-store"],
  ["cursorMainLog", "cursor", "logs", "agent-log-store"],
  ["ompProcessLog", "omp", "logs", "agent-log-store"],
  ["dshStartupReport", "dsh", "logs", "agent-log-store"],
  ["nanobotRotation", "nanobot", "logs", "agent-log-store"],
  ["continueCliLog", "continue", "logs", "agent-log-store"],
  ["kiloDatedLog", "kilo", "log", "agent-log-store"],
  ["deepAgentsUpdateLog", "deepagents", "update_logs", "agent-log-store"],
  ["t3ServerTrace", "t3", "userdata/logs", "agent-log-store"],
  ["geminiBackgroundLog", "gemini", "tmp/background-processes", "agent-log-store"],
  ["piToolArchive", "pi", "bin", "agent-cache"],
  ["hermesRotatedLog", "hermes", "logs", "agent-log-store"],
  ["openCodeDatedLog", "opencode", "log", "agent-log-store"],
  ["copilotProcessLog", "copilot", "logs", "agent-log-store"],
] as const;

export const providerFileRuleSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/u),
    kind: z.literal("provider-file"),
    provider: providerMutationIdSchema,
    ownerRoot: z.enum(["provider-root", "zed-log-root", "claude-temp-root"]),
    directory: z.array(component),
    match: z.union([
      z.strictObject({ name: component }),
      z.strictObject({ suffix: extension }),
      z.strictObject({ sha256Suffix: extension }),
      z.strictObject({ copilotProcessLog: z.literal(true) }),
      z.strictObject({ hermesRotatedLog: z.literal(true) }),
      z.strictObject({ piToolArchive: z.literal(true) }),
      z.strictObject({ geminiBackgroundLog: z.literal(true) }),
      z.strictObject({ qwenDebugLog: z.literal(true) }),
      z.strictObject({ gooseDatedLog: z.literal(true) }),
      z.strictObject({ crushDatedLog: z.literal(true) }),
      z.strictObject({ kimiRotatedLog: z.literal(true) }),
      z.strictObject({ cursorMainLog: z.literal(true) }),
      z.strictObject({ ompProcessLog: z.literal(true) }),
      z.strictObject({ dshStartupReport: z.literal(true) }),
      z.strictObject({ nanobotRotation: z.literal(true) }),
      z.strictObject({ continueCliLog: z.literal(true) }),
      z.strictObject({ kiloDatedLog: z.literal(true) }),
      z.strictObject({ deepAgentsUpdateLog: z.literal(true) }),
      z.strictObject({ t3ServerTrace: z.literal(true) }),
      z.strictObject({ openCodeDatedLog: z.literal(true) }),
      z.strictObject({ claudeTaskOutput: z.literal(true) }),
    ]),
    discovery: z.discriminatedUnion("kind", [
      z.strictObject({
        kind: z.literal("native"),
        collector: z.literal("openclaw-shell-snapshot"),
      }),
      z.strictObject({
        kind: z.literal("exact"),
        ...fileDiscovery,
        rootUnsafe: text.optional(),
        rootUnsafeMessage: text.optional(),
        rootInspectionFailed: text.optional(),
      }),
      z.strictObject({
        kind: z.literal("children"),
        ...fileDiscovery,
        enumerationFailed: text,
        truncated: text,
        limitLabel: text,
      }),
    ]),
    resourceKind: z.enum(["agent-cache", "agent-log-store"]),
    displayName: text,
    minAgeDays: z.number().int().positive(),
    quarantineDays: z.number().int().positive(),
    subject: text,
    description: text,
    rootCode: text,
    rootDetail: text,
    tooRecentDetail: text,
    contentPrefix: text.optional(),
  })
  .superRefine((rule, ctx) => {
    if (
      !rule.id.startsWith(rule.provider + ".") ||
      (rule.ownerRoot === "zed-log-root" && rule.provider !== "zed") ||
      (rule.ownerRoot === "claude-temp-root") !== "claudeTaskOutput" in rule.match ||
      ("claudeTaskOutput" in rule.match &&
        (rule.provider !== "claude" ||
          rule.discovery.kind !== "children" ||
          rule.directory.length !== 0 ||
          rule.resourceKind !== "agent-log-store")) ||
      (rule.discovery.kind === "exact" && !("name" in rule.match)) ||
      childMatchers.some(
        ([matcher, owner, directory, kind]) =>
          matcher in rule.match !== (rule.provider === owner) ||
          (rule.provider === owner &&
            (rule.discovery.kind !== "children" ||
              rule.directory.join("/") !== directory ||
              rule.resourceKind !== kind)),
      ) ||
      (rule.provider === "dsh" && !rule.contentPrefix) ||
      ((rule.provider === "grok" || rule.provider === "vibe") &&
        (rule.discovery.kind !== "exact" ||
          rule.directory.join("/") !== "logs" ||
          rule.resourceKind !== "agent-log-store" ||
          !("name" in rule.match) ||
          rule.match.name !== (rule.provider === "grok" ? "instrumentation.log" : "vibe.log.1"))) ||
      (rule.provider === "openclaw" && rule.discovery.kind !== "native") ||
      (rule.discovery.kind === "native" &&
        (rule.provider !== "openclaw" ||
          !rule.contentPrefix ||
          rule.directory.length !== 2 ||
          rule.directory[0] !== "cache" ||
          !("sha256Suffix" in rule.match)))
    ) {
      ctx.addIssue({
        code: "custom",
        message: "File rule disagrees with its owner or discovery method",
      });
    }
  });

export type ProviderFileRule = z.infer<typeof providerFileRuleSchema>;

export const projectArtifactRuleSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/u),
  kind: z.literal("project-artifacts"),
  proof: z.literal("cachedir-tag").optional(),
  names: z.array(component.refine((value) => value.toLowerCase() !== ".git")).min(1),
});

export const cleanupRuleSchema = z.union([providerFileRuleSchema, projectArtifactRuleSchema]);
