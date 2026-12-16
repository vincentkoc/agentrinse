import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstat,
  mkdir,
  open,
  readFile,
  readlink,
  rename,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

import { assertDestructiveFixtureRoot } from "../dist/core/safety.js";
import { installPackage } from "./install-package.mjs";
import { createScriptFixture } from "./owned-fixture.mjs";

const args = process.argv.slice(2);
if (args[0] === "--") args.shift();
if (args.length > 1) throw new Error("Usage: pnpm e2e [-- package.tgz]");
const root = await assertDestructiveFixtureRoot(
  createScriptFixture(join(tmpdir(), "agentrinse-e2e-")),
);
const { executable, tarball } = await installPackage(root, args[0]);
const exec = promisify(execFile);
const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const version = (await exec(executable, ["--version"], { cwd: root })).stdout.trim();
assert.equal(version, manifest.version);
const sha256 = createHash("sha256")
  .update(await readFile(tarball))
  .digest("hex");
console.log("Installed agentrinse", version, "sha256", sha256);

async function fixture(name) {
  const cwd = join(root, name);
  const home = join(cwd, "home");
  const state = join(cwd, "state");
  await mkdir(home, { recursive: true });
  // Leave provider and XDG overrides behind. Test the installed CLI's default discovery.
  const env = { HOME: home, PATH: process.env.PATH, TMPDIR: root };
  const cli = (...args) => exec(executable, args, { cwd, env });
  const json = async (...args) =>
    JSON.parse((await cli(...args, "--state-dir", state, "--json")).stdout);
  return { cwd, home, state, cli, json };
}

async function oldFile(path, contents) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, contents);
  await utimes(path, 1, 1);
}

const absent = (path) => assert.rejects(lstat(path), { code: "ENOENT" });

for (const [provider, directory, eligible, protectedFile, policyId] of [
  ["claude", ".claude", "debug/old.txt", "projects/app/session.jsonl", "claude.debug-log"],
  ["hermes", ".hermes", "logs/agent.log.2", "logs/agent.log", "hermes.rotated-log"],
  [
    "nanobot",
    ".nanobot",
    "logs/gateway.log.1",
    "workspace/sessions/chat.jsonl",
    "nanobot.gateway-rotation",
  ],
  ["vibe", ".vibe", "logs/vibe.log.1", "logs/vibe.log", "vibe.rotated-log"],
  [
    "deepagents",
    process.platform === "darwin" ? "Library/Caches/deepagents-code" : ".cache/deepagents-code",
    "update_logs/20240229-143011-update.log",
    "threads/session.log",
    "deepagents.update-log",
  ],
  [
    "zed",
    process.platform === "darwin" ? "Library/Application Support/Zed" : ".local/share/zed",
    "logs/Zed.log.old",
    "logs/Zed.log",
    "zed.rotated-log",
  ],
]) {
  await test(provider + " removes only the previewed file and records one run", async () => {
    const { home, state, json } = await fixture(provider);
    const target = join(home, directory, eligible);
    const keep = join(home, directory, protectedFile);
    const other = join(
      home,
      provider === "vibe" ? ".hermes/logs/agent.log.2" : ".vibe/logs/vibe.log.1",
    );
    if (provider === "claude")
      await writeFile(join(home, ".claude.json"), JSON.stringify({ projects: {} }));
    await oldFile(target, "old");
    await oldFile(keep, "protected");
    await oldFile(other, "other provider");

    const clean = (...flags) => json("clean", "--remove-provider-files", provider, ...flags);
    const preview = await clean();
    assert.equal(preview.schemaVersion, 1);
    assert.equal(preview.status, "ok");
    assert.deepEqual(preview.data.preview, [{ path: target, bytes: 3, policyId }]);
    assert.deepEqual(preview.data.removed, []);
    await assert.rejects(clean("--apply"), { code: 1, stderr: /--apply --json requires --yes/ });
    await absent(state);
    assert.equal(await readFile(target, "utf8"), "old");

    const result = await clean("--apply", "--yes");
    assert.equal(result.status, "ok");
    assert.deepEqual(result.data.preview, preview.data.preview);
    assert.deepEqual(result.data.removed, [target]);
    assert.equal(result.data.reclaimedBytes, 3);
    await absent(target);
    assert.deepEqual((await clean("--apply", "--yes")).data.removed, []);
    const run = await json("show", "run", result.data.runId);
    assert.equal(run.status, "completed");
    assert.equal(run.actions.length, 1);
    assert.equal(run.actions[0].status, "applied");
    const entry = JSON.parse(
      await readFile(
        join(state, "provider-quarantine", run.actions[0].quarantineEntryId + ".json"),
        "utf8",
      ),
    );
    assert.equal(entry.status, "purged");
    assert.equal(entry.originalPath, target);
    assert.equal(entry.runId, run.runId);
    await absent(entry.quarantinePath);
    assert.deepEqual(await json("history"), [run]);
    assert.equal(await readFile(keep, "utf8"), "protected");
    assert.equal(await readFile(other, "utf8"), "other provider");
  });
}

await test("an open provider log stays in place", async () => {
  const { home, json } = await fixture("held log");
  const target = join(home, ".hermes/logs/agent.log.2");
  await oldFile(target, "in use");
  const handle = await open(target);
  try {
    await assert.rejects(
      json("clean", "--remove-provider-files", "hermes", "--apply", "--yes"),
      (error) => {
        assert.equal(error.code, 1);
        const result = JSON.parse(error.stdout);
        assert.equal(result.status, "degraded");
        assert.deepEqual(result.data.removed, []);
        assert.equal(result.data.reclaimedBytes, 0);
        assert.equal(result.diagnostics[0].code, "PROVIDER_FILE_DESCRIPTOR_ACTIVE");
        return true;
      },
    );
    assert.equal(await readFile(target, "utf8"), "in use");
  } finally {
    await handle.close();
  }
});

for (const [scenario, refusal] of [
  ["changed contents", "ARTIFACT_CONTENT_CHANGED"],
  ["symlink replacement", "ARTIFACT_TYPE_CHANGED"],
  ["open file", "ARTIFACT_PROCESS_ACTIVE"],
  ["unchanged artifact", undefined],
]) {
  await test("saved plan with " + scenario, async () => {
    const { cwd, home, cli, json } = await fixture(scenario);
    const project = join(home, "my project");
    const artifact = join(project, "node_modules");
    const file = join(artifact, "cache");
    const source = join(project, "source.ts");
    await oldFile(file, "cache");
    await writeFile(source, "keep");
    const config = join(cwd, "config.json");
    await writeFile(
      config,
      JSON.stringify({
        schemaVersion: 1,
        artifacts: {
          projects: [{ root: project, names: ["node_modules"] }],
          minAgeMinutes: 0,
          minBytes: 0,
          processCheck: "required",
        },
      }),
    );
    const audit = join(cwd, "audit.json");
    const plan = join(cwd, "plan.json");
    await cli("audit", "--config", config, "--output", audit);
    await cli("plan", "--config", config, "--audit", audit, "--output", plan);
    const saved = JSON.parse(await readFile(plan, "utf8"));
    assert.deepEqual(
      saved.actions.map((action) => action.target.path),
      [artifact],
    );
    assert.equal(await readFile(file, "utf8"), "cache");

    const moved = join(project, "original");
    if (scenario === "changed contents") await writeFile(file, "new content");
    if (scenario === "symlink replacement") {
      await rename(artifact, moved);
      await symlink(moved, artifact);
    }
    // Hold a real descriptor in a different process throughout the CLI's recheck.
    const handle = scenario === "open file" ? await open(file) : undefined;
    try {
      const run = await json("apply", "--config", config, "--plan", plan, "--yes");
      assert.equal(run.status, "completed");
      assert.equal(run.planId, saved.planId);
      assert.equal(run.actions.length, 1);
      const [action] = run.actions;
      if (refusal) {
        assert.equal(action.status, "skipped-stale");
        assert.equal(action.diagnostic.code, refusal);
        assert.equal(run.reclaimedBytes, 0);
        if (scenario === "symlink replacement") assert.equal(await readlink(artifact), moved);
        assert.equal(
          await readFile(scenario === "symlink replacement" ? join(moved, "cache") : file, "utf8"),
          scenario === "changed contents" ? "new content" : "cache",
        );
      } else {
        assert.equal(action.status, "applied");
        assert.equal(run.reclaimedBytes, 5);
        await absent(artifact);
      }
      assert.equal(await readFile(source, "utf8"), "keep");
      assert.deepEqual(await json("show", "run", run.runId), run);
    } finally {
      await handle?.close();
    }
  });
}
