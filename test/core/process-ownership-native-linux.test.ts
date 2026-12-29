import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import {
  copyFile,
  mkdir,
  readFile,
  readlink,
  realpath,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, it, vi } from "vitest";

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

it.runIf(process.platform === "linux")(
  "protects an executable after its main thread exits while a worker remains alive",
  async () => {
    const root = await realpath(
      createFixtureDirectory(join(tmpdir(), "agentrinse-native-thread-")),
    );
    const target = join(root, "build");
    const elsewhere = join(root, "elsewhere");
    const procRoot = join(root, "proc");
    for (const directory of [target, elsewhere, procRoot]) await mkdir(directory);
    const source = join(root, "worker.c");
    const executable = join(target, "worker");
    await writeFile(
      source,
      `
#include <pthread.h>
#include <poll.h>
#include <stdio.h>
#include <unistd.h>
static void *worker(void *unused) {
  struct pollfd input = { STDIN_FILENO, POLLIN, 0 };
  puts("ready"); fflush(stdout);
  poll(&input, 1, 5000);
  return NULL;
}
int main(void) {
  pthread_t thread;
  if (pthread_create(&thread, NULL, worker, NULL)) return 1;
  pthread_exit(NULL);
}
`,
    );
    await promisify(execFile)("/usr/bin/cc", ["-pthread", source, "-o", executable], {
      cwd: elsewhere,
      env: { PATH: "/usr/bin:/bin", LC_ALL: "C" },
      maxBuffer: 64 * 1024,
    });
    const child = spawn(executable, [], {
      cwd: elsewhere,
      env: {},
      stdio: ["pipe", "pipe", "ignore"],
    });
    const exited = once(child, "close");
    try {
      await Promise.race([
        once(child.stdout, "data"),
        exited.then(() => {
          throw new Error("worker exited before readiness");
        }),
      ]);
      const nativeProcess = `/proc/${child.pid}`;
      await vi.waitFor(
        async () => {
          const status = await readFile(join(nativeProcess, "status"), "utf8");
          expect(status).toMatch(/^State:\s+Z/m);
          expect(status).toMatch(/^Threads:\s+2\s*$/m);
        },
        { timeout: 2000, interval: 10 },
      );
      await expect(readlink(join(nativeProcess, "exe"))).rejects.toMatchObject({ code: "ENOENT" });
      await symlink(nativeProcess, join(procRoot, String(child.pid)), "dir");
      // Default lsof can omit zombie leaders too; empty output cannot close this gap.
      const runLsof = vi.fn(async () => ({ stdout: "", stderr: "" }));
      const options = { platform: "linux" as const, procRoot, runLsof };
      expect(await findProcessesUsingPath(target, options)).toMatchObject({ status: "unknown" });
      expect(await findProcessesUsingFile(executable, options)).toMatchObject({
        status: "unknown",
      });
    } finally {
      // EOF or the worker's own poll deadline ends the process without a signal.
      child.stdin.end();
      expect(await exited).toEqual([0, null]);
    }
  },
  10_000,
);
