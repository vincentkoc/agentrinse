import { describe, expect, it } from "vitest";

import { actionMeetsPolicy } from "../../src/config/action-policy.js";
import { DEFAULT_CONFIG } from "../../src/config/defaults.js";
import { policyCatalog } from "../../src/config/policy-catalog.js";
import { agentRinseConfigSchema, ownerDatabaseHookSchema } from "../../src/config/schema.js";
import type { OwnerDatabaseMaintenanceAction } from "../../src/contracts/action.js";
import { ownerHookDigest } from "../../src/core/owner-db-maintenance.js";

const HOOK = {
  id: "gwt",
  database: "/fixture/state/lifecycle.sqlite",
  command: ["/fixture/bin/agent-worktree-finish", "maintenance"],
};

function parse(hooks: unknown) {
  return agentRinseConfigSchema.safeParse({ schemaVersion: 1, ownerDatabaseHooks: hooks });
}

describe("ownerDatabaseHooks config", () => {
  it("applies timeout and threshold defaults", () => {
    const hook = ownerDatabaseHookSchema.parse(HOOK);
    expect(hook.timeoutMs).toBe(120_000);
    expect(hook.minReclaimBytes).toBe(256 * 1024 * 1024);
    expect(hook.enabled).toBeUndefined();
  });

  it("stays absent from configs that do not register hooks", () => {
    expect(agentRinseConfigSchema.parse({ schemaVersion: 1 }).ownerDatabaseHooks).toBeUndefined();
  });

  it.each([
    ["an invalid id", { ...HOOK, id: "Bad_Id" }],
    ["a relative database", { ...HOOK, database: "state/lifecycle.sqlite" }],
    ["an empty command", { ...HOOK, command: [] }],
    ["a relative executable", { ...HOOK, command: ["agent-worktree-finish", "maintenance"] }],
    ["a zero timeout", { ...HOOK, timeoutMs: 0 }],
    ["a timeout above ten minutes", { ...HOOK, timeoutMs: 600_001 }],
    ["a negative threshold", { ...HOOK, minReclaimBytes: -1 }],
    ["an unknown field", { ...HOOK, shell: true }],
  ])("rejects %s", (_name, hook) => {
    expect(parse([hook]).success).toBe(false);
  });

  it("rejects duplicate hook ids and duplicate databases", () => {
    expect(parse([HOOK, { ...HOOK, database: "/fixture/other.sqlite" }]).success).toBe(false);
    expect(parse([HOOK, { ...HOOK, id: "gwt-2" }]).success).toBe(false);
    expect(parse([HOOK, { ...HOOK, id: "other", database: "/fixture/other.sqlite" }]).success).toBe(
      true,
    );
  });

  it("changes the hook digest whenever the registration changes", () => {
    const hook = ownerDatabaseHookSchema.parse(HOOK);
    const digest = ownerHookDigest(hook);
    expect(ownerHookDigest({ ...hook })).toBe(digest);
    expect(ownerHookDigest({ ...hook, timeoutMs: 1 })).not.toBe(digest);
    expect(ownerHookDigest({ ...hook, command: [...hook.command, "--verbose"] })).not.toBe(digest);
    expect(ownerHookDigest({ ...hook, enabled: false })).not.toBe(digest);
  });

  it("lists registered hooks and the authorization requirement in the policy catalog", () => {
    const config = agentRinseConfigSchema.parse({ schemaVersion: 1, ownerDatabaseHooks: [HOOK] });
    expect(policyCatalog(config).ownerDatabaseHooks).toEqual({
      registered: [{ id: "gwt", enabled: true }],
      requires: "--allow-owner-db-maintenance and experimental risk",
    });
  });
});

describe("owner database maintenance plan policy", () => {
  const hook = ownerDatabaseHookSchema.parse(HOOK);
  const action: OwnerDatabaseMaintenanceAction = {
    actionId: "database.owner-maintenance:fixture",
    type: "database.owner-maintenance",
    adapter: "owner-db",
    resourceId: "owner-db:agent-database:fixture",
    risk: "experimental",
    description: "fixture",
    expectedReclaimBytes: 1,
    target: {
      hookId: hook.id,
      hookDigest: ownerHookDigest(hook),
      path: hook.database,
      device: 1,
      inode: 2,
      bytes: 3,
      fingerprint: "a".repeat(64),
      rollback: [],
    },
  };
  const now = new Date("2026-07-23T00:00:00.000Z");

  it("admits only the exact enabled registration", () => {
    const config = { ...structuredClone(DEFAULT_CONFIG), ownerDatabaseHooks: [hook] };
    expect(actionMeetsPolicy(action, config, now)).toBe(true);
    expect(actionMeetsPolicy(action, structuredClone(DEFAULT_CONFIG), now)).toBe(false);
    expect(
      actionMeetsPolicy(
        action,
        { ...config, ownerDatabaseHooks: [{ ...hook, enabled: false }] },
        now,
      ),
    ).toBe(false);
    expect(
      actionMeetsPolicy(
        action,
        { ...config, ownerDatabaseHooks: [{ ...hook, timeoutMs: 5 }] },
        now,
      ),
    ).toBe(false);
  });
});
