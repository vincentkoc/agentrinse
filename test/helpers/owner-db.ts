import { chmod, lstat, mkdir, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ownerDatabaseHookSchema, type OwnerDatabaseHook } from "../../src/config/schema.js";
import {
  OWNER_DB_MAINTENANCE_SCHEMA,
  type OwnerDatabaseReport,
} from "../../src/contracts/owner-db-maintenance.js";
import type { OwnerHookRunner, OwnerHookRunResult } from "../../src/core/owner-db-maintenance.js";
import { createFixtureDirectory } from "./fixture-directory.js";

export const OWNER_FINGERPRINT = "a".repeat(64);
export const PLENTY_OF_SPACE = async () => 64 * 1024 * 1024 * 1024;

export type OwnerFixture = {
  root: string;
  home: string;
  executable: string;
  database: string;
  hook: OwnerDatabaseHook;
};

/** Synthetic owner command and database under a test-owned temporary root. */
export async function createOwnerFixture(
  overrides: Partial<Record<keyof OwnerDatabaseHook, unknown>> = {},
): Promise<OwnerFixture> {
  const root = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-owner-db-")));
  const home = join(root, "home");
  const bin = join(root, "bin");
  const data = join(root, "data");
  await mkdir(home);
  await mkdir(bin);
  await mkdir(data);
  await chmod(bin, 0o755);
  const executable = join(bin, "owner-maintenance");
  await writeFile(executable, "#!/bin/sh\nexit 64\n");
  await chmod(executable, 0o755);
  const database = join(data, "lifecycle.sqlite");
  await writeFile(database, Buffer.alloc(8192, 7));
  await chmod(database, 0o600);
  const hook = ownerDatabaseHookSchema.parse({
    id: "gwt",
    database,
    command: [executable, "maintenance"],
    minReclaimBytes: 1024,
    ...overrides,
  });
  return { root, home, executable, database, hook };
}

export async function ownerReport(
  fixture: Pick<OwnerFixture, "database" | "executable">,
  overrides: Partial<OwnerDatabaseReport> = {},
): Promise<OwnerDatabaseReport> {
  const stats = await lstat(fixture.database);
  return {
    schema: OWNER_DB_MAINTENANCE_SCHEMA,
    owner: "gwt",
    engine: "sqlite",
    database: {
      path: fixture.database,
      device: stats.dev,
      inode: stats.ino,
      bytes: stats.size,
      fingerprint: OWNER_FINGERPRINT,
    },
    journalMode: "delete",
    pageSize: 4096,
    freePages: 1,
    reclaimableBytes: 4096,
    requiredFreeBytes: 16_384,
    freeBytes: 4096,
    appliable: true,
    shrinks: true,
    blockers: [],
    steps: ["compact-receipts", "vacuum"],
    lock: { model: "exclusive-writer", waits: false },
    pending: { receipts: 3 },
    rollback: [fixture.executable, "maintenance", "--restore-snapshot"],
    ...overrides,
  };
}

export type RecordedCall = { file: string; args: string[]; env: NodeJS.ProcessEnv };

/** Fake runner keyed by mode; records every invocation for assertions. */
export function fakeOwnerRunner(handlers: {
  report?: () => OwnerHookRunResult | Promise<OwnerHookRunResult>;
  apply?: (args: string[]) => OwnerHookRunResult | Promise<OwnerHookRunResult>;
}): OwnerHookRunner & { calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const runner = async (
    file: string,
    args: readonly string[],
    options: { env: NodeJS.ProcessEnv },
  ): Promise<OwnerHookRunResult> => {
    calls.push({ file, args: [...args], env: options.env });
    if (args.includes("--report") && handlers.report) return handlers.report();
    if (args.includes("--apply") && handlers.apply) return handlers.apply([...args]);
    return { kind: "exited", exitCode: 70, stdout: "", stderr: "unexpected mode" };
  };
  return Object.assign(runner, { calls });
}

export function exited(stdout: unknown, exitCode = 0, stderr = ""): OwnerHookRunResult {
  return {
    kind: "exited",
    exitCode,
    stdout: typeof stdout === "string" ? stdout : JSON.stringify(stdout),
    stderr,
  };
}
