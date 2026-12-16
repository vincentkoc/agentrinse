import { isAbsolute, join, resolve } from "node:path";

import { isPathInside } from "../core/safety.js";

import { z } from "zod";

import { actionRiskSchema, artifactNameSchema, type ArtifactName } from "../contracts/action.js";

import {
  artifactOverridesSchema,
  providerRulesSchema,
  storageOptionsSchema,
} from "./rule-options.js";
import { DEFAULT_WORKTREE_RETENTION } from "./defaults.js";

export const adapterIdSchema = z.enum([
  "codex",
  "claude",
  "cursor",
  "copilot",
  "zed",
  "opencode",
  "openclaw",
  "hermes",
  "pi",
  "gemini",
  "t3",
  "cline",
  "qwen",
  "goose",
  "crush",
  "kimi",
  "omp",
  "dsh",
  "nanobot",
  "continue",
  "kilo",
  "vibe",
  "deepagents",
  "grok",
  "runtime",
  "git",
  "docker",
]);

const adapterConfigSchema = z.object({
  enabled: z.boolean(),
  root: z.string().min(1).optional(),
});

const artifactProjectSchema = z.object({
  root: z.string().min(1).refine(isAbsolute, "artifact project root must be absolute"),
  names: z
    .array(artifactNameSchema)
    .min(1)
    .refine((names) => new Set(names).size === names.length, "artifact names must be unique"),
});

const expiresAtSchema = z.string().datetime().optional();

function isValidGitRef(value: string): boolean {
  const match = /^refs\/(?:heads|remotes|tags)\/(.+)$/u.exec(value);
  if (match === null) {
    return false;
  }
  const suffix = match[1]!;
  if (
    suffix.endsWith(".") ||
    suffix.includes("..") ||
    suffix.includes("@{") ||
    suffix.includes("//")
  ) {
    return false;
  }
  for (const component of suffix.split("/")) {
    if (component === "" || component.startsWith(".") || component.endsWith(".lock")) {
      return false;
    }
  }
  for (const character of value) {
    const code = character.codePointAt(0)!;
    if (code <= 0x20 || code === 0x7f || ["~", "^", ":", "?", "*", "[", "\\"].includes(character)) {
      return false;
    }
  }
  return true;
}

const pinSchema = z.union([
  z
    .object({
      path: z.string().min(1).refine(isAbsolute, "pin path must be absolute"),
      expiresAt: expiresAtSchema,
    })
    .strict(),
  z
    .object({
      resourceId: z.string().min(1),
      expiresAt: expiresAtSchema,
    })
    .strict(),
  z
    .object({
      gitRef: z.string().refine(isValidGitRef, "pin Git ref is invalid"),
      expiresAt: expiresAtSchema,
    })
    .strict(),
]);

export const OWNER_DATABASE_HOOK_DEFAULT_TIMEOUT_MS = 120_000;
export const OWNER_DATABASE_HOOK_DEFAULT_MIN_RECLAIM_BYTES = 256 * 1024 * 1024;

// Registered only in AgentRinse's own user config. AgentRinse never reads hooks
// from project files and never runs them through a shell.
export const ownerDatabaseHookSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9.-]*$/u, "owner database hook id is invalid"),
  database: z.string().min(1).refine(isAbsolute, "owner database path must be absolute"),
  command: z
    .array(z.string().min(1))
    .min(1)
    .refine(
      (command) => command.length > 0 && isAbsolute(command[0]!),
      "owner database command must be absolute",
    ),
  timeoutMs: z.number().int().min(1).max(600_000).default(OWNER_DATABASE_HOOK_DEFAULT_TIMEOUT_MS),
  minReclaimBytes: z
    .number()
    .int()
    .nonnegative()
    .default(OWNER_DATABASE_HOOK_DEFAULT_MIN_RECLAIM_BYTES),
  enabled: z.boolean().optional(),
});

export const agentRinseConfigSchema = z
  .object({
    schemaVersion: z.literal(1),
    adapters: z.partialRecord(adapterIdSchema, adapterConfigSchema.partial()).default(() => ({})),
    audit: z
      .object({
        maxEntries: z.number().int().positive().max(1_000_000).default(100_000),
        measureBytes: z.boolean().default(true),
        gitTimeoutMs: z.number().int().positive().max(120_000).default(10_000),
        processOwnershipTimeoutMs: z.number().int().positive().max(120_000).default(10_000),
        deadlineMs: z.number().int().positive().max(600_000).default(180_000),
        phaseTimeoutMs: z.number().int().positive().max(120_000).default(30_000),
      })
      .default(() => ({
        maxEntries: 100_000,
        measureBytes: true,
        gitTimeoutMs: 10_000,
        processOwnershipTimeoutMs: 10_000,
        deadlineMs: 180_000,
        phaseTimeoutMs: 30_000,
      })),
    artifacts: z
      .object({
        projects: z.array(artifactProjectSchema).default([]),
        minAgeMinutes: z
          .number()
          .int()
          .nonnegative()
          .default(24 * 60),
        minBytes: z
          .number()
          .int()
          .nonnegative()
          .default(64 * 1024 * 1024),
        byName: artifactOverridesSchema.optional(),
        processCheck: z.literal("required").default("required"),
      })
      .default(() => ({
        projects: [],
        minAgeMinutes: 24 * 60,
        minBytes: 64 * 1024 * 1024,
        processCheck: "required" as const,
      })),
    worktrees: z
      .object({
        enabled: z.boolean().optional(),
        minAgeMinutes: z
          .number()
          .int()
          .nonnegative()
          .default(DEFAULT_WORKTREE_RETENTION.minAgeMinutes),
        quarantineTtlMinutes: z
          .number()
          .int()
          .positive()
          .max(30 * 24 * 60)
          .default(DEFAULT_WORKTREE_RETENTION.quarantineTtlMinutes),
      })
      .default(() => ({
        ...DEFAULT_WORKTREE_RETENTION,
      })),
    codexVacuum: z.strictObject({ enabled: z.boolean().optional() }).optional(),
    // Absent means no hooks; optional keeps existing config digests stable.
    ownerDatabaseHooks: z.array(ownerDatabaseHookSchema).optional(),
    providerRules: providerRulesSchema.optional(),
    storage: storageOptionsSchema.optional(),
    pins: z.array(pinSchema).default([]),
    plan: z
      .object({
        ttlMinutes: z
          .number()
          .int()
          .positive()
          .max(24 * 60)
          .default(30),
        maxRisk: actionRiskSchema.default("safe"),
      })
      .default(() => ({ ttlMinutes: 30, maxRisk: "safe" as const })),
  })
  .superRefine((config, context) => {
    const hookIds = new Set<string>();
    const hookDatabases = new Set<string>();
    for (const [index, hook] of (config.ownerDatabaseHooks ?? []).entries()) {
      if (hookIds.has(hook.id)) {
        context.addIssue({
          code: "custom",
          message: "owner database hook ids must be unique",
          path: ["ownerDatabaseHooks", index, "id"],
        });
      }
      hookIds.add(hook.id);
      const database = resolve(hook.database);
      if (hookDatabases.has(database)) {
        context.addIssue({
          code: "custom",
          message: "owner database hook databases must be unique",
          path: ["ownerDatabaseHooks", index, "database"],
        });
      }
      hookDatabases.add(database);
    }

    const roots = new Set<string>();
    const targets: { path: string; projectIndex: number }[] = [];

    for (const [projectIndex, project] of config.artifacts.projects.entries()) {
      const root = resolve(project.root);
      if (roots.has(root)) {
        context.addIssue({
          code: "custom",
          message: "artifact project roots must be unique",
          path: ["artifacts", "projects", projectIndex, "root"],
        });
      }
      roots.add(root);
      for (const name of project.names) {
        targets.push({
          path: resolve(join(root, name)),
          projectIndex,
        });
      }
    }

    for (let left = 0; left < targets.length; left += 1) {
      for (let right = left + 1; right < targets.length; right += 1) {
        const first = targets[left]!;
        const second = targets[right]!;
        if (isPathInside(first.path, second.path) || isPathInside(second.path, first.path)) {
          context.addIssue({
            code: "custom",
            message: "artifact cleanup targets must not overlap",
            path: ["artifacts", "projects", second.projectIndex],
          });
        }
      }
    }
  });

export type AdapterId = z.infer<typeof adapterIdSchema>;
export type { ArtifactName };
export type ArtifactProject = z.infer<typeof artifactProjectSchema>;
export type Pin = z.infer<typeof pinSchema>;
export type OwnerDatabaseHook = z.infer<typeof ownerDatabaseHookSchema>;
export type AgentRinseConfig = z.infer<typeof agentRinseConfigSchema>;
