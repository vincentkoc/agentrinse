import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

export async function inventoryGit(
  path: string,
  args: string[],
  signal: AbortSignal,
  limits: { timeoutMs?: number; maxBuffer?: number; rejectStderr?: boolean } = {},
): Promise<string> {
  return worktreeGit(
    ["-C", path, ...args],
    limits.timeoutMs ?? 5_000,
    signal,
    limits.maxBuffer ?? 8 * 1024 * 1024,
    limits.rejectStderr,
  );
}

export async function worktreeGit(
  args: string[],
  timeoutMs = 15_000,
  signal?: AbortSignal,
  maxBuffer = 4 * 1024 * 1024,
  rejectStderr = false,
  beforeExec?: () => void,
): Promise<string> {
  // Git also runs status internally when removing an isolated checkout.
  const checkout =
    args[2] === "status"
      ? args[1]
      : args[2] === "worktree" && args[3] === "remove"
        ? args[4]
        : undefined;
  const options =
    checkout === undefined
      ? []
      : await statusOptions((command) =>
          worktreeGit(["-C", checkout, ...command], timeoutMs, signal, maxBuffer),
        );
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  beforeExec?.();
  const { stdout, stderr } = await exec(
    "git",
    [
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "protocol.allow=never",
      ...options,
      ...args,
    ],
    {
      env: {
        ...env,
        GIT_OPTIONAL_LOCKS: "0",
        GIT_TERMINAL_PROMPT: "0",
        GIT_NO_REPLACE_OBJECTS: "1",
        GIT_NO_LAZY_FETCH: "1",
        GIT_ALLOW_PROTOCOL: "",
      },
      encoding: "utf8",
      signal,
      timeout: timeoutMs,
      maxBuffer,
    },
  );
  if (rejectStderr && stderr) throw new Error("Git inventory returned diagnostics");
  return stdout;
}

// A configured clean/process filter can run an external program during status. Skip affected
// checkouts. Disable the inspected filters while running status even if attributes change.
export async function statusOptions(run: (args: string[]) => Promise<string>) {
  const keys = (await run(["config", "--null", "--name-only", "--list"])).split("\0");
  const drivers = new Set<string>();
  for (const key of keys) {
    const name = /^filter\.(.+)\.(clean|process)$/u.exec(key)?.[1];
    if (name !== undefined) {
      if (!/^[a-zA-Z0-9_-]+$/u.test(name) || drivers.size >= 64)
        throw new Error("unsupported Git filter");
      drivers.add(name);
    }
  }
  const options = ["-c", "diff.ignoreSubmodules=all"];
  if (drivers.size) {
    const affected = await run([
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      ...Array.from(drivers, (name) => ":(attr:filter=" + name + ")"),
    ]);
    if (affected) throw new Error("external Git filter applies");
    for (const name of drivers) {
      options.push(
        "-c",
        "filter." + name + ".clean=",
        "-c",
        "filter." + name + ".process=",
        "-c",
        "filter." + name + ".required=false",
      );
    }
  }
  return options;
}
