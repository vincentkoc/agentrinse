import { utimes, writeFile } from "node:fs/promises";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  CODEX_DATABASE_CONTRACTS,
  codexDatabaseContractMatches,
  inspectCodexDatabase,
  inspectCodexProcesses,
  inspectDatabaseOpenHandles,
  vacuumCodexDatabaseInto,
  verifyCodexDatabaseIntegrity,
} from "../../src/adapters/codex-database.js";

describe("Codex database inspection", () => {
  it("reads a supported state database contract without opening provider content", async () => {
    const root = createFixtureDirectory(join(tmpdir(), "agentrinse-codex-db-"));
    const path = join(root, "state_5.sqlite");
    const header = Buffer.alloc(100);
    header.write("SQLite format 3\0", "binary");
    header[18] = 2;
    header[19] = 2;
    await writeFile(path, header);
    const queries: string[] = [];

    const inspection = await inspectCodexDatabase(path, {
      async runSqlite(args) {
        const sql = args.at(-1) ?? "";
        queries.push(sql);
        if (sql.includes("pragma_page_size")) {
          return { stdout: "4096\n200000\n150000\n0\nok\n", stderr: "" };
        }
        if (sql.includes("type = 'table'")) {
          return { stdout: "_sqlx_migrations\nthreads\n", stderr: "" };
        }
        if (sql.includes("success != 1")) {
          return { stdout: "0\n", stderr: "" };
        }
        if (sql.includes("lower(hex(checksum))")) {
          return {
            stdout: `39\u001fthreads recency at\u001f${"c".repeat(96)}\n`,
            stderr: "",
          };
        }
        return {
          stdout:
            "index\u001fidx_threads\u001fthreads\u001fCREATE INDEX idx_threads ON threads(id)\n" +
            "table\u001f_sqlx_migrations\u001f_sqlx_migrations\u001fCREATE TABLE _sqlx_migrations(version INTEGER)\n" +
            "table\u001fthreads\u001fthreads\u001fCREATE TABLE threads(id TEXT)\n",
          stderr: "",
        };
      },
    });

    expect(inspection.identity.database).toBe("state");
    expect(inspection.identity.migrationVersion).toBe(39);
    expect(inspection.estimatedReclaimBytes).toBe(614_400_000);
    expect(inspection.freePageRatio).toBe(0.75);
    const contract = CODEX_DATABASE_CONTRACTS["state_5.sqlite"];
    expect(
      codexDatabaseContractMatches({
        ...inspection.identity,
        migrationDigest: contract.migrationDigest,
        schemaDigest: contract.schemaDigest,
      }),
    ).toBe(true);
    expect(queries.join("\n")).not.toContain("SELECT *");
  });

  it("rejects a database with a failed SQLx migration", async () => {
    const root = createFixtureDirectory(join(tmpdir(), "agentrinse-codex-db-failed-migration-"));
    const path = join(root, "state_5.sqlite");
    const header = Buffer.alloc(100);
    header.write("SQLite format 3\0", "binary");
    header[18] = 2;
    header[19] = 2;
    await writeFile(path, header);

    await expect(
      inspectCodexDatabase(path, {
        async runSqlite(args) {
          const sql = args.at(-1) ?? "";
          if (sql.includes("pragma_page_size")) {
            return { stdout: "4096\n200000\n150000\n0\nok\n", stderr: "" };
          }
          if (sql.includes("type = 'table'")) {
            return { stdout: "_sqlx_migrations\nthreads\n", stderr: "" };
          }
          if (sql.includes("success != 1")) {
            return { stdout: "1\n", stderr: "" };
          }
          return { stdout: "", stderr: "" };
        },
      }),
    ).rejects.toThrow("failed SQLx migration");
  });

  it("uses complete file contents for the database fingerprint", async () => {
    const root = createFixtureDirectory(join(tmpdir(), "agentrinse-codex-db-content-"));
    const path = join(root, "state_5.sqlite");
    const bytes = Buffer.alloc(200);
    bytes.write("SQLite format 3\0", "binary");
    bytes[18] = 2;
    bytes[19] = 2;
    await writeFile(path, bytes);
    const fixedTime = new Date("2026-07-25T00:00:00.000Z");
    await utimes(path, fixedTime, fixedTime);
    const runSqlite = async (args: string[]) => {
      const sql = args.at(-1) ?? "";
      if (sql.includes("pragma_page_size")) {
        return { stdout: "4096\n1\n0\n2\nok\n", stderr: "" };
      }
      if (sql.includes("type = 'table'")) {
        return { stdout: "_sqlx_migrations\nthreads\n", stderr: "" };
      }
      if (sql.includes("success != 1")) {
        return { stdout: "0\n", stderr: "" };
      }
      if (sql.includes("lower(hex(checksum))")) {
        return { stdout: `39\u001fthreads recency at\u001f00\n`, stderr: "" };
      }
      return {
        stdout:
          "table\u001f_sqlx_migrations\u001f_sqlx_migrations\u001fCREATE TABLE _sqlx_migrations(version INTEGER)\n" +
          "table\u001fthreads\u001fthreads\u001fCREATE TABLE threads(id TEXT)\n",
        stderr: "",
      };
    };

    const before = await inspectCodexDatabase(path, { runSqlite });
    bytes[150] = 1;
    await writeFile(path, bytes);
    await utimes(path, fixedTime, fixedTime);
    const after = await inspectCodexDatabase(path, { runSqlite });

    expect(after.identity.measuredBytes).toBe(before.identity.measuredBytes);
    expect(after.identity.mtimeMs).toBe(before.identity.mtimeMs);
    expect(after.identity.fingerprint).not.toBe(before.identity.fingerprint);
  });

  it("uses long operation-specific timeouts for compaction and integrity checks", async () => {
    const timeouts: number[] = [];
    const signals: Array<AbortSignal | undefined> = [];
    const controller = new AbortController();
    const runSqlite = async (
      args: string[],
      options?: { timeoutMs: number; signal?: AbortSignal },
    ): Promise<{ stdout: string; stderr: string }> => {
      timeouts.push(options?.timeoutMs ?? 0);
      signals.push(options?.signal);
      return {
        stdout: (args.at(-1) ?? "").includes("integrity_check") ? "ok\n" : "",
        stderr: "",
      };
    };

    await vacuumCodexDatabaseInto("/fixture/state_5.sqlite", "/fixture/output.sqlite", {
      runSqlite,
      signal: controller.signal,
    });
    await verifyCodexDatabaseIntegrity("/fixture/output.sqlite", {
      runSqlite,
      signal: controller.signal,
    });

    expect(timeouts).toEqual([2 * 60 * 60_000, 2 * 60 * 60_000, 30 * 60_000]);
    expect(signals).toEqual([controller.signal, controller.signal, controller.signal]);
  });

  it("parses exact database descriptors and Codex owner processes", async () => {
    const root = createFixtureDirectory(join(tmpdir(), "agentrinse-codex-handles-"));
    const path = join(root, "state_5.sqlite");
    await writeFile(path, "synthetic");
    const handles = await inspectDatabaseOpenHandles(path, {
      async runLsof() {
        return { stdout: `p42\0ccodex\0\nf9\0n${path}\0\n`, stderr: "" };
      },
    });
    const processes = await inspectCodexProcesses({
      async runPs() {
        return {
          stdout:
            "   42 Codex /Applications/Codex.app/Contents/MacOS/Codex\n" +
            "   43 node node ./worker.js\n",
          stderr: "",
        };
      },
    });

    expect(handles).toEqual({ status: "busy", pids: [42] });
    expect(processes).toEqual({ status: "busy", pids: [42] });
  });

  it("withholds database holders on incomplete lsof file sets", async () => {
    const root = createFixtureDirectory(join(tmpdir(), "agentrinse-codex-handles-"));
    const path = join(root, "state_5.sqlite");
    await writeFile(path, "synthetic");
    for (const stdout of [
      "p42\0cprivate\0\nferr\0nprivate diagnostic\0\n",
      "p42\0cprivate\0\nfNOFD\0nprivate diagnostic\0\n",
      "p42\0cprivate\0\n",
      "p42\0\nf9\0\np43\0cprivate\0\n",
    ]) {
      await expect(
        inspectDatabaseOpenHandles(path, { runLsof: async () => ({ stdout, stderr: "" }) }),
      ).resolves.toEqual({
        status: "unknown",
        pids: [],
        reason: "lsof reported an incomplete file set",
      });
    }
  });

  it("counts every direct-selected lsof file set and fails closed on malformed output", async () => {
    const root = createFixtureDirectory(join(tmpdir(), "agentrinse-codex-handles-"));
    const path = join(root, "state_5.sqlite");
    await writeFile(path, "synthetic");

    await expect(
      inspectDatabaseOpenHandles(path, {
        async runLsof() {
          return {
            stdout:
              "p42\0ccodex\0\nf9\0\n" + "p43\0ccodex\0\nf10\0n/fixture/hardlink-alias.sqlite\0\n",
            stderr: "",
          };
        },
      }),
    ).resolves.toEqual({ status: "busy", pids: [42, 43] });

    await expect(
      inspectDatabaseOpenHandles(path, {
        async runLsof() {
          return { stdout: `p42\0ccodex\0\nn${path}\0\n`, stderr: "" };
        },
      }),
    ).resolves.toMatchObject({
      status: "unknown",
      reason: "malformed lsof output: unowned path field",
    });
  });
});
