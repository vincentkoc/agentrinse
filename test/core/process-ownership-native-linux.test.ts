import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdir, readlink, realpath, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import {
  findProcessesUsingFile,
  findProcessesUsingPath,
} from "../../src/core/process-ownership.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";

it.runIf(process.platform === "linux")(
  "detects a running executable with its CWD and descriptors outside the artifact",
  async () => {
    const root = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-native-exe-")));
    const target = join(root, "build");
    const elsewhere = join(root, "elsewhere");
    const procRoot = join(root, "proc");
    for (const directory of [target, elsewhere, procRoot]) await mkdir(directory);
    const executable = join(target, "node");
    await copyFile(process.execPath, executable);
    const child = spawn(
      executable,
      [
        "-e",
        "process.stdout.write('ready\\n'); process.stdin.resume(); " +
          "setTimeout(() => process.stdin.destroy(), 5000).unref();",
      ],
      { cwd: elsewhere, env: {}, stdio: ["pipe", "pipe", "ignore"] },
    );
    const exited = once(child, "close");
    try {
      await Promise.race([
        once(child.stdout, "data"),
        exited.then(() => {
          throw new Error("test runtime exited before readiness");
        }),
      ]);
      const nativeProcess = `/proc/${child.pid}`;
      expect(await readlink(join(nativeProcess, "exe"))).toBe(executable);
      // Expose only our child, while reading its actual kernel proc entries.
      await symlink(nativeProcess, join(procRoot, String(child.pid)), "dir");
      const options = { platform: "linux" as const, procRoot };
      const expected = {
        status: "busy",
        matches: [{ pid: child.pid, source: "exe", path: executable }],
      };
      expect(await findProcessesUsingPath(target, options)).toEqual(expected);
      expect(await findProcessesUsingFile(executable, options)).toEqual(expected);
    } finally {
      // EOF lets the child finish naturally; its own deadline also closes stdin.
      child.stdin.end();
      expect(await exited).toEqual([0, null]);
    }
  },
  10_000,
);
