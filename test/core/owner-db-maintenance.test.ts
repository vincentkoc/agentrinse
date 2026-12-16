import { chmod, lstat, rename, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  assessOwnerDatabaseHook,
  boundOwnerText,
  ownerHookEnvironment,
  type OwnerDatabaseDependencies,
} from "../../src/core/owner-db-maintenance.js";
import {
  createOwnerFixture,
  exited,
  fakeOwnerRunner,
  ownerReport,
  PLENTY_OF_SPACE,
  type OwnerFixture,
} from "../helpers/owner-db.js";

async function assess(
  fixture: OwnerFixture,
  runner: ReturnType<typeof fakeOwnerRunner>,
  dependencies: OwnerDatabaseDependencies = {},
) {
  return assessOwnerDatabaseHook(fixture.hook, {
    runner,
    availableBytes: PLENTY_OF_SPACE,
    environment: { PATH: "/usr/bin:/bin", HOME: fixture.home, LANG: "C" },
    ...dependencies,
  });
}

function codes(assessment: { roots: { code: string }[] }): string[] {
  return assessment.roots.map(({ code }) => code);
}

describe("assessOwnerDatabaseHook", () => {
  it("accepts a matching owner report and runs only report mode without a shell", async () => {
    const fixture = await createOwnerFixture();
    const report = await ownerReport(fixture);
    const runner = fakeOwnerRunner({ report: () => exited(report) });
    const assessment = await assess(fixture, runner, {
      environment: {
        PATH: "/usr/bin:/bin",
        HOME: fixture.home,
        LANG: "C",
        SECRET_TOKEN: "must-not-leak",
      },
    });

    expect(assessment.roots).toEqual([]);
    expect(assessment.confidence).toBe("certain");
    expect(assessment.report).toEqual(report);
    expect(assessment.requiredAvailableBytes).toBe(16_384);
    expect(runner.calls).toEqual([
      {
        file: fixture.executable,
        args: ["maintenance", "--report"],
        env: { PATH: "/usr/bin:/bin", HOME: fixture.home, LANG: "C" },
      },
    ]);
  });

  it("refuses a symlinked executable before running the hook", async () => {
    const fixture = await createOwnerFixture();
    const link = join(dirname(fixture.executable), "linked-owner");
    await symlink(fixture.executable, link);
    const runner = fakeOwnerRunner({ report: async () => exited(await ownerReport(fixture)) });
    const assessment = await assess(
      { ...fixture, hook: { ...fixture.hook, command: [link, "maintenance"] } },
      runner,
    );
    expect(codes(assessment)).toEqual(["owner-db-executable-unsafe"]);
    expect(assessment.roots[0]?.detail).toContain("symlink");
    expect(runner.calls).toEqual([]);
  });

  it("refuses a group-writable executable and a group-writable executable directory", async () => {
    const fixture = await createOwnerFixture();
    const runner = fakeOwnerRunner({});
    await chmod(fixture.executable, 0o775);
    expect(codes(await assess(fixture, runner))).toEqual(["owner-db-executable-unsafe"]);
    await chmod(fixture.executable, 0o755);
    await chmod(dirname(fixture.executable), 0o777);
    const assessment = await assess(fixture, runner);
    await chmod(dirname(fixture.executable), 0o755);
    expect(codes(assessment)).toEqual(["owner-db-executable-unsafe"]);
    expect(assessment.roots[0]?.detail).toContain("directory");
    expect(runner.calls).toEqual([]);
  });

  it("refuses executables and databases owned by another user", async () => {
    const fixture = await createOwnerFixture();
    const runner = fakeOwnerRunner({});
    const foreign = (target: string) => async (path: string) => {
      const stats = await lstat(path);
      return path === target
        ? Object.assign(Object.create(Object.getPrototypeOf(stats) as object), stats, {
            uid: stats.uid + 4242,
          })
        : stats;
    };
    expect(codes(await assess(fixture, runner, { lstat: foreign(fixture.executable) }))).toEqual([
      "owner-db-executable-unsafe",
    ]);
    const database = await assess(fixture, runner, { lstat: foreign(fixture.database) });
    expect(codes(database)).toEqual(["owner-db-database-unsafe"]);
    expect(database.roots[0]?.detail).toContain("another user");
    expect(runner.calls).toEqual([]);
  });

  it("refuses a symlinked or group-writable database", async () => {
    const fixture = await createOwnerFixture();
    const runner = fakeOwnerRunner({});
    await chmod(fixture.database, 0o660);
    expect(codes(await assess(fixture, runner))).toEqual(["owner-db-database-unsafe"]);
    await chmod(fixture.database, 0o600);
    const real = `${fixture.database}.real`;
    await rename(fixture.database, real);
    await symlink(real, fixture.database);
    expect(codes(await assess(fixture, runner))).toEqual(["owner-db-database-unsafe"]);
    expect(runner.calls).toEqual([]);
  });

  it("reports a missing database without running the hook", async () => {
    const fixture = await createOwnerFixture();
    const runner = fakeOwnerRunner({});
    const missing = join(dirname(fixture.database), "missing.sqlite");
    const assessment = await assess(
      { ...fixture, hook: { ...fixture.hook, database: missing } },
      runner,
    );
    expect(codes(assessment)).toEqual(["owner-db-database-missing"]);
    expect(runner.calls).toEqual([]);
  });

  it("protects a hot rollback journal and a non-empty WAL", async () => {
    const fixture = await createOwnerFixture();
    const runner = fakeOwnerRunner({ report: async () => exited(await ownerReport(fixture)) });
    await writeFile(`${fixture.database}-journal`, "hot");
    expect(codes(await assess(fixture, runner))).toEqual(["database-hot-journal"]);
    await writeFile(`${fixture.database}-journal`, "");
    await writeFile(`${fixture.database}-wal`, "frames");
    expect(codes(await assess(fixture, runner))).toEqual(["database-wal-not-empty"]);
    expect(runner.calls).toEqual([]);
  });

  it("protects an owner report that describes a different file", async () => {
    const fixture = await createOwnerFixture();
    const report = await ownerReport(fixture);
    for (const database of [
      { ...report.database, inode: report.database.inode + 1 },
      { ...report.database, bytes: report.database.bytes + 1 },
      { ...report.database, path: join(fixture.root, "other.sqlite") },
    ]) {
      const assessment = await assess(
        fixture,
        fakeOwnerRunner({ report: () => exited({ ...report, database }) }),
      );
      expect(codes(assessment)).toEqual(["owner-db-identity-mismatch"]);
    }
  });

  it.each([
    ["malformed JSON", exited("{not json")],
    ["an unknown top-level key", exited({ extra: true })],
    ["two JSON objects", exited('{"a":1}\n{"b":2}')],
  ])("protects %s with unknown confidence", async (_name, result) => {
    const fixture = await createOwnerFixture();
    const assessment = await assess(fixture, fakeOwnerRunner({ report: () => result }));
    expect(codes(assessment)).toEqual(["owner-db-report-invalid"]);
    expect(assessment.confidence).toBe("unknown");
  });

  it("rejects reports with unknown top-level keys", async () => {
    const fixture = await createOwnerFixture();
    const report = { ...(await ownerReport(fixture)), surprise: 1 };
    const assessment = await assess(fixture, fakeOwnerRunner({ report: () => exited(report) }));
    expect(codes(assessment)).toEqual(["owner-db-report-invalid"]);
  });

  it("records timeouts and non-zero exits as unknown hook failures", async () => {
    const fixture = await createOwnerFixture();
    const timeout = await assess(
      fixture,
      fakeOwnerRunner({ report: () => ({ kind: "timeout", stderr: "" }) }),
    );
    expect(codes(timeout)).toEqual(["owner-db-hook-timeout"]);
    expect(timeout.confidence).toBe("unknown");

    const refused = await assess(
      fixture,
      fakeOwnerRunner({ report: () => exited("", 3, `locked\n${"x".repeat(10_000)}`) }),
    );
    expect(codes(refused)).toEqual(["owner-db-hook-failed"]);
    expect(refused.confidence).toBe("unknown");
    expect(Buffer.byteLength(refused.ownerStderr ?? "")).toBeLessThanOrEqual(2048);
    expect(refused.ownerStderr).toMatch(/^locked/u);

    const thrown = await assess(
      fixture,
      Object.assign(
        async () => {
          throw new Error("spawn exploded");
        },
        { calls: [] },
      ),
    );
    expect(codes(thrown)).toEqual(["owner-db-hook-failed"]);
  });

  it("measures free space itself before a VACUUM step", async () => {
    const fixture = await createOwnerFixture();
    const report = await ownerReport(fixture, { requiredFreeBytes: 1 });
    const runner = fakeOwnerRunner({ report: () => exited(report) });
    // AgentRinse requires twice the database size even if the owner asks for less.
    const short = await assess(fixture, runner, { availableBytes: async () => 2 * 8192 - 1 });
    expect(codes(short)).toEqual(["owner-db-free-space-insufficient"]);
    const enough = await assess(fixture, runner, { availableBytes: async () => 2 * 8192 });
    expect(codes(enough)).toEqual([]);
    const unknown = await assess(fixture, runner, {
      availableBytes: async () => {
        throw new Error("statfs failed");
      },
    });
    expect(codes(unknown)).toEqual(["owner-db-free-space-unknown"]);
    expect(unknown.confidence).toBe("unknown");

    const noVacuum = await assess(
      fixture,
      fakeOwnerRunner({
        report: async () => exited(await ownerReport(fixture, { steps: ["compact-receipts"] })),
      }),
      { availableBytes: async () => 0 },
    );
    expect(codes(noVacuum)).toEqual([]);
  });

  it("protects owner blockers, non-appliable reports, and small reclaims", async () => {
    const fixture = await createOwnerFixture();
    const assessment = await assess(
      fixture,
      fakeOwnerRunner({
        report: async () =>
          exited(
            await ownerReport(fixture, {
              blockers: ["active-writer"],
              appliable: false,
              reclaimableBytes: 1023,
            }),
          ),
      }),
    );
    expect(codes(assessment)).toEqual([
      "owner-db-blocker",
      "owner-db-not-appliable",
      "database-compaction-not-needed",
    ]);
    expect(assessment.roots[0]?.detail).toBe("active-writer");
  });

  it("refuses reports claiming more reclaim than the file holds", async () => {
    const fixture = await createOwnerFixture();
    const assessment = await assess(
      fixture,
      fakeOwnerRunner({
        report: async () => exited(await ownerReport(fixture, { reclaimableBytes: 8193 })),
      }),
    );
    expect(codes(assessment)).toEqual(["owner-db-report-invalid"]);
  });
});

describe("owner hook helpers", () => {
  it("passes only PATH, HOME, and LANG", () => {
    expect(
      ownerHookEnvironment({ PATH: "/bin", HOME: "/fake", LANG: "C", TOKEN: "secret" }),
    ).toEqual({ PATH: "/bin", HOME: "/fake", LANG: "C" });
  });

  it("bounds recorded owner text", () => {
    expect(boundOwnerText("short")).toBe("short");
    expect(Buffer.byteLength(boundOwnerText("é".repeat(5000)))).toBeLessThanOrEqual(2048);
  });
});
