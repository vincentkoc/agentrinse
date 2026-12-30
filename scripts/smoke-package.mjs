import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, realpath } from "node:fs/promises";
import { installPackage } from "./install-package.mjs";
import { createScriptFixture } from "./owned-fixture.mjs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const root = await realpath(createScriptFixture(join(tmpdir(), "agentrinse-package-smoke-")));
const requestedTarball = process.argv.slice(2).find((argument) => argument !== "--");
const { tarball, installRoot, executable } = await installPackage(root, requestedTarball);
const skill = await readFile(
  join(installRoot, "node_modules", "agentrinse", "skills", "agentrinse", "SKILL.md"),
  "utf8",
);
if (
  !skill.startsWith("---\nname: agentrinse\n") ||
  !skill.includes("--pack-headers") ||
  !skill.includes("--promisor-index") ||
  !skill.includes("SQLite")
) {
  throw new Error("Installed package is missing the AgentRinse operator skill");
}
const censusRoot = join(root, "empty-owner-parent");
await mkdir(censusRoot);
const census = JSON.parse(
  (
    await execFileAsync(
      executable,
      ["git-inventory", "--repo-root", censusRoot, "--pack-headers", "--json"],
      {
        cwd: root,
      },
    )
  ).stdout,
);
if (
  census.command !== "git-inventory" ||
  census.schemaVersion !== 1 ||
  census.data.summary.commonStores !== 0 ||
  census.data.summary.packHeaders.observed.empty !== 0
) {
  throw new Error("Installed Git inventory contract mismatch");
}
const owner = join(censusRoot, "owner");
const gitEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
  HOME: root,
  USERPROFILE: root,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
};
await execFileAsync("git", ["init", "-q", "--template=", "-b", "main", owner], {
  cwd: root,
  env: gitEnv,
});
const inventory = JSON.parse(
  (
    await execFileAsync(
      executable,
      [
        "git-inventory",
        "--repo",
        owner,
        "--pack-headers",
        "--promisor-index",
        "auto",
        "--redact",
        "--json",
      ],
      { cwd: root, env: gitEnv },
    )
  ).stdout,
);
assert.equal(inventory.data.repositories[0].packs.promisorIndex.coverage, "not-mixed");
assert.equal(inventory.data.reclaimableBytes, null);
assert.deepEqual(inventory.data.summary.checkoutDevices, {
  registrations: 0,
  sameAsCommon: 0,
  differentFromCommon: 0,
  unknown: 0,
});
const version = (await execFileAsync(executable, ["--version"], { cwd: root })).stdout.trim();
if (process.platform === "linux") {
  await readFile(join(installRoot, "node_modules", "agentrinse", "resources", "apt-review.conf"));
  for (const args of [[], ["bad name"], ["private-one", "--package", "private-two"]]) {
    const run = execFileAsync(
      executable,
      ["apt-review", "--redact", "--json", "--package", ...args],
      { cwd: root, env: { ...process.env, HOME: root } },
    );
    await assert.rejects(run, ({ code, stdout, stderr }) => {
      assert.equal(code, 2);
      assert.doesNotMatch(stdout + stderr, /private-|bad name/u);
      return true;
    });
  }
}
if (process.platform !== "win32") {
  // Start the installed CLI only after the parent has closed the pipe reader.
  const invocation = execFileAsync(
    "/bin/sh",
    [
      "-c",
      'IFS= read -r gate || exit 97; exec "$@"',
      "closed-stdout",
      executable,
      "storage-rules",
      "--json",
    ],
    { cwd: root, timeout: 5_000 },
  );
  const rejected = assert.rejects(invocation, { code: 1, signal: null, stderr: "" });
  const stdoutClosed = once(invocation.child.stdout, "close");
  invocation.child.stdout.destroy();
  await stdoutClosed;
  invocation.child.stdin.end("\n");
  await rejected;
}
const smoke = await execFileAsync(process.execPath, ["scripts/smoke.mjs"], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    AGENTRINSE_SMOKE_CLI: executable,
  },
});
const result = JSON.parse(smoke.stdout);

process.stdout.write(
  `${JSON.stringify({
    ...result,
    version,
    package: basename(tarball),
    installed: true,
  })}\n`,
);
