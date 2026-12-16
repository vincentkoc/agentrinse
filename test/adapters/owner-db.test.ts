import { chmod, lstat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { OwnerDatabaseAuditAdapter } from "../../src/adapters/owner-db.js";
import { createAuditAdapters } from "../../src/adapters/registry.js";
import { DEFAULT_CONFIG } from "../../src/config/defaults.js";
import type { AuditContext } from "../../src/contracts/adapter.js";
import type { Finding } from "../../src/contracts/finding.js";
import { findingSchema } from "../../src/contracts/finding.js";
import {
  ownerHookDigest,
  type OwnerDatabaseDependencies,
} from "../../src/core/owner-db-maintenance.js";
import {
  createOwnerFixture,
  exited,
  fakeOwnerRunner,
  OWNER_FINGERPRINT,
  ownerReport,
  PLENTY_OF_SPACE,
  type OwnerFixture,
} from "../helpers/owner-db.js";

function context(fixture: OwnerFixture): AuditContext {
  return { home: fixture.home, now: new Date("2026-07-23T00:00:00.000Z"), auditId: "audit-owner" };
}

async function audit(
  fixture: OwnerFixture,
  options: {
    authorized?: boolean;
    dependencies?: OwnerDatabaseDependencies;
    hooks?: OwnerFixture["hook"][];
  } = {},
): Promise<Finding[]> {
  const adapter = new OwnerDatabaseAuditAdapter({
    hooks: options.hooks ?? [fixture.hook],
    maintenanceAuthorized: options.authorized ?? true,
    dependencies: {
      availableBytes: PLENTY_OF_SPACE,
      environment: { PATH: "/usr/bin:/bin", HOME: fixture.home, LANG: "C" },
      ...options.dependencies,
    },
  });
  const probe = await adapter.probe(context(fixture));
  const collected = await adapter.collect(context(fixture), probe);
  return Promise.all(
    collected.resources.map(async (resource) =>
      findingSchema.parse(await adapter.classify(context(fixture), resource)),
    ),
  );
}

describe("OwnerDatabaseAuditAdapter", () => {
  it("proposes one experimental owner-maintenance action for an eligible hook", async () => {
    const fixture = await createOwnerFixture();
    const report = await ownerReport(fixture);
    const [finding] = await audit(fixture, {
      dependencies: { runner: fakeOwnerRunner({ report: () => exited(report) }) },
    });
    const stats = await lstat(fixture.database);

    expect(finding?.state).toBe("eligible");
    expect(finding?.roots).toEqual([]);
    expect(finding?.measuredBytes).toBe(8192);
    expect(finding?.estimatedReclaimBytes).toBe(4096);
    expect(finding?.candidateActions).toEqual([
      expect.objectContaining({
        type: "database.owner-maintenance",
        adapter: "owner-db",
        risk: "experimental",
        expectedReclaimBytes: 4096,
        target: {
          hookId: "gwt",
          hookDigest: ownerHookDigest(fixture.hook),
          path: fixture.database,
          device: stats.dev,
          inode: stats.ino,
          bytes: 8192,
          fingerprint: OWNER_FINGERPRINT,
          rollback: report.rollback,
        },
      }),
    ]);
  });

  it("protects every finding without the explicit authorization flag", async () => {
    const fixture = await createOwnerFixture();
    const report = await ownerReport(fixture);
    const [finding] = await audit(fixture, {
      authorized: false,
      dependencies: { runner: fakeOwnerRunner({ report: () => exited(report) }) },
    });
    expect(finding?.state).toBe("protected");
    expect(finding?.roots.map(({ code }) => code)).toEqual(["owner-db-maintenance-not-authorized"]);
    expect(finding?.candidateActions).toEqual([]);
  });

  it("turns owner blockers into protected roots", async () => {
    const fixture = await createOwnerFixture();
    const report = await ownerReport(fixture, { blockers: ["lifecycle-lock-held"] });
    const [finding] = await audit(fixture, {
      dependencies: { runner: fakeOwnerRunner({ report: () => exited(report) }) },
    });
    expect(finding?.state).toBe("protected");
    expect(finding?.roots).toEqual([
      expect.objectContaining({ code: "owner-db-blocker", detail: "lifecycle-lock-held" }),
    ]);
  });

  it("keeps auditing other hooks when one hook fails", async () => {
    const fixture = await createOwnerFixture();
    const second = await createOwnerFixture({ id: "second" });
    const report = await ownerReport(second);
    const findings = await audit(fixture, {
      hooks: [fixture.hook, second.hook],
      dependencies: {
        runner: async (file) =>
          file === fixture.executable ? { kind: "timeout", stderr: "" } : exited({ ...report }),
      },
    });
    expect(findings.map((finding) => [finding.state, finding.confidence])).toEqual([
      ["protected", "unknown"],
      ["eligible", "certain"],
    ]);
    expect(findings[0]?.roots.map(({ code }) => code)).toEqual(["owner-db-hook-timeout"]);
  });

  it("skips disabled hooks", async () => {
    const fixture = await createOwnerFixture({ enabled: false });
    const runner = fakeOwnerRunner({});
    const adapter = new OwnerDatabaseAuditAdapter({
      hooks: [fixture.hook],
      maintenanceAuthorized: true,
      dependencies: { runner },
    });
    const probe = await adapter.probe(context(fixture));
    expect(probe.status).toBe("disabled");
    expect((await adapter.collect(context(fixture), probe)).resources).toEqual([]);
    expect(runner.calls).toEqual([]);
  });

  it("runs a real owner script through execFile with a minimal environment", async () => {
    const fixture = await createOwnerFixture();
    const report = await ownerReport(fixture);
    const marker = join(fixture.root, "shell-ran");
    await writeFile(
      fixture.executable,
      [
        "#!/bin/sh",
        // Any leaked variable or shell evaluation of argv makes the report fail.
        'if [ -n "$SECRET_TOKEN" ]; then echo leaked >&2; exit 9; fi',
        'if [ "$1" != "maintenance; touch ' + marker + '" ]; then exit 8; fi',
        'if [ "$2" != "--report" ]; then exit 7; fi',
        "cat <<'JSON'",
        JSON.stringify(report),
        "JSON",
        "",
      ].join("\n"),
    );
    await chmod(fixture.executable, 0o755);
    const hook = { ...fixture.hook, command: [fixture.executable, `maintenance; touch ${marker}`] };
    const [finding] = await audit(fixture, {
      hooks: [hook],
      dependencies: {
        environment: {
          PATH: "/usr/bin:/bin",
          HOME: fixture.home,
          LANG: "C",
          SECRET_TOKEN: "must-not-leak",
        },
      },
    });
    expect(finding?.roots).toEqual([]);
    expect(finding?.state).toBe("eligible");
    await expect(lstat(marker)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("times out a real owner script and records unknown state", async () => {
    const fixture = await createOwnerFixture({ timeoutMs: 200 });
    await writeFile(fixture.executable, "#!/bin/sh\nexec sleep 5\n");
    await chmod(fixture.executable, 0o755);
    const started = Date.now();
    const [finding] = await audit(fixture);
    expect(Date.now() - started).toBeLessThan(4000);
    expect(finding?.state).toBe("protected");
    expect(finding?.confidence).toBe("unknown");
    expect(finding?.roots.map(({ code }) => code)).toEqual(["owner-db-hook-timeout"]);
  });
});

describe("owner-db audit cancellation", () => {
  it("kills a running real owner report when the audit phase is cancelled", async () => {
    const fixture = await createOwnerFixture({ timeoutMs: 60_000 });
    await writeFile(fixture.executable, "#!/bin/sh\nexec sleep 30\n");
    await chmod(fixture.executable, 0o755);
    const adapter = new OwnerDatabaseAuditAdapter({
      hooks: [fixture.hook],
      maintenanceAuthorized: true,
      dependencies: { environment: { PATH: "/usr/bin:/bin", HOME: fixture.home } },
    });
    const controller = new AbortController();
    const phase = { ...context(fixture), signal: controller.signal };
    setTimeout(() => controller.abort(), 200);
    const started = Date.now();
    const collected = await adapter.collect(phase, await adapter.probe(phase));
    expect(Date.now() - started).toBeLessThan(10_000);
    const finding = await adapter.classify(phase, collected.resources[0]!);
    expect(finding.confidence).toBe("unknown");
    expect(finding.roots.map(({ code }) => code)).toEqual(["owner-db-hook-failed"]);
  });
});

describe("owner-db registry wiring", () => {
  it("adds the adapter only for full audits with enabled hooks", async () => {
    const fixture = await createOwnerFixture();
    const base = { ...structuredClone(DEFAULT_CONFIG) };
    const ids = (config: typeof base, options = {}) =>
      createAuditAdapters(config, "linux", { environment: {}, ...options }).map(({ id }) => id);

    expect(ids(base)).not.toContain("owner-db");
    expect(ids({ ...base, ownerDatabaseHooks: [fixture.hook] })).toContain("owner-db");
    expect(
      ids({ ...base, ownerDatabaseHooks: [{ ...fixture.hook, enabled: false }] }),
    ).not.toContain("owner-db");
    expect(
      ids({ ...base, ownerDatabaseHooks: [fixture.hook] }, { providers: ["codex"] }),
    ).not.toContain("owner-db");
  });

  it("passes the authorization flag through to findings", async () => {
    const fixture = await createOwnerFixture();
    const report = await ownerReport(fixture);
    const config = { ...structuredClone(DEFAULT_CONFIG), ownerDatabaseHooks: [fixture.hook] };
    for (const allowOwnerDbMaintenance of [false, true]) {
      const adapter = createAuditAdapters(config, "linux", {
        environment: {},
        allowOwnerDbMaintenance,
        ownerDatabaseDependencies: {
          runner: fakeOwnerRunner({ report: () => exited(report) }),
          availableBytes: PLENTY_OF_SPACE,
        },
      }).find(({ id }) => id === "owner-db")!;
      const probe = await adapter.probe(context(fixture));
      const [resource] = (await adapter.collect(context(fixture), probe)).resources;
      const finding = await adapter.classify(context(fixture), resource!);
      expect(finding.state).toBe(allowOwnerDbMaintenance ? "eligible" : "protected");
    }
  });
});
