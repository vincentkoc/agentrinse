import { z } from "zod";

// Contract implemented by a database owner's registered maintenance command.
// AgentRinse appends `--report` or `--apply --expect <fingerprint>` and parses
// one JSON object from stdout. Unknown top-level keys are refused.
export const OWNER_DB_MAINTENANCE_SCHEMA = "agentrinse-db-maintenance.v1";

const kebabSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u);

export const ownerDatabaseReportIdentitySchema = z.strictObject({
  path: z.string().min(1),
  device: z.number().int().nonnegative(),
  inode: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
});

export const ownerDatabaseReportSchema = z.strictObject({
  schema: z.literal(OWNER_DB_MAINTENANCE_SCHEMA),
  owner: z.string().min(1),
  engine: z.literal("sqlite"),
  database: ownerDatabaseReportIdentitySchema,
  journalMode: z.string().min(1),
  pageSize: z.number().int().positive(),
  freePages: z.number().int().nonnegative(),
  reclaimableBytes: z.number().int().nonnegative(),
  requiredFreeBytes: z.number().int().nonnegative(),
  freeBytes: z.number().int().nonnegative(),
  appliable: z.boolean(),
  shrinks: z.boolean(),
  blockers: z.array(z.string().min(1)),
  steps: z.array(kebabSchema),
  lock: z.strictObject({
    model: z.string().min(1),
    waits: z.boolean(),
  }),
  pending: z.record(z.string(), z.number()),
  rollback: z.array(z.string()),
});

export const ownerDatabaseApplyResultSchema = z.strictObject({
  schema: z.literal(OWNER_DB_MAINTENANCE_SCHEMA),
  owner: z.string().min(1),
  database: ownerDatabaseReportIdentitySchema,
  status: z.enum(["complete", "stopped"]),
  fileBytesBefore: z.number().int().nonnegative(),
  fileBytesAfter: z.number().int().nonnegative(),
  steps: z.record(z.string(), z.record(z.string(), z.unknown())),
});

export type OwnerDatabaseReport = z.infer<typeof ownerDatabaseReportSchema>;
export type OwnerDatabaseApplyResult = z.infer<typeof ownerDatabaseApplyResultSchema>;
