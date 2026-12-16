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
export const providerFileRuleSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/u),
    kind: z.literal("provider-file"),
    provider: providerMutationIdSchema,
    ownerRoot: z.enum(["provider-root", "zed-log-root"]),
    directory: z.array(component),
    match: z.union([
      z.strictObject({ name: component }),
      z.strictObject({ suffix: extension }),
      z.strictObject({ sha256Suffix: extension }),
      z.strictObject({ copilotProcessLog: z.literal(true) }),
      z.strictObject({ hermesRotatedLog: z.literal(true) }),
      z.strictObject({ piToolArchive: z.literal(true) }),
      z.strictObject({ geminiBackgroundLog: z.literal(true) }),
      z.strictObject({ openCodeDatedLog: z.literal(true) }),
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
      (rule.discovery.kind === "exact" && !("name" in rule.match)) ||
      "geminiBackgroundLog" in rule.match !== (rule.provider === "gemini") ||
      (rule.provider === "gemini" &&
        (rule.directory.length !== 2 ||
          rule.directory[0] !== "tmp" ||
          rule.directory[1] !== "background-processes" ||
          rule.discovery.kind !== "children" ||
          rule.resourceKind !== "agent-log-store")) ||
      "piToolArchive" in rule.match !== (rule.provider === "pi") ||
      (rule.provider === "pi" &&
        (rule.directory.length !== 1 ||
          rule.directory[0] !== "bin" ||
          rule.discovery.kind !== "children" ||
          rule.resourceKind !== "agent-cache")) ||
      "hermesRotatedLog" in rule.match !== (rule.provider === "hermes") ||
      "openCodeDatedLog" in rule.match !== (rule.provider === "opencode") ||
      "copilotProcessLog" in rule.match !== (rule.provider === "copilot") ||
      ((rule.provider === "copilot" ||
        rule.provider === "hermes" ||
        rule.provider === "opencode") &&
        (rule.directory.length !== 1 ||
          rule.directory[0] !== (rule.provider === "opencode" ? "log" : "logs") ||
          rule.discovery.kind !== "children" ||
          rule.resourceKind !== "agent-log-store")) ||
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
