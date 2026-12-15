import { mkdir, symlink, writeFile } from "node:fs/promises";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  createProcessOwnershipProbe,
  findProcessesUsingFile,
  findProcessesUsingPath,
  openWorktreeDirectories,
} from "../../src/core/process-ownership.js";

async function fakeProcess(
  procRoot: string,
  pid: number,
  uid: number,
  cwd: string,
  descriptors: string[] = [],
): Promise<void> {
  const root = join(procRoot, String(pid));
  await mkdir(join(root, "fd"), { recursive: true });
  await writeFile(join(root, "status"), `Name:\tfixture\nUid:\t${uid}\t${uid}\t${uid}\t${uid}\n`);
  await symlink(cwd, join(root, "cwd"));
  for (const [index, path] of descriptors.entries()) {
    await symlink(path, join(root, "fd", String(index)));
  }
}

it("reports nested holders without inferring idle from the fleet snapshot", async () => {
  const root = createFixtureDirectory(join(tmpdir(), "agentrinse-proc-"));
  const other = join(root, "other");
  const path = join(root, "inside", "file");
  const matches = await openWorktreeDirectories([root, other], {
    uid: 501,
    runLsof: async () => ({ stdout: `p101\0\nf1\0n\0\nf3\0n${path}\0\n`, stderr: "" }),
  });
  expect(matches?.get(root)).toEqual([{ pid: 101, source: "fd", path }]);
  expect(matches?.has(other)).toBe(false);
  const partial = await openWorktreeDirectories([root, other], {
    uid: 501,
    runLsof: async () => {
      throw { code: 1, stdout: `p101\0\nf3\0n${path}\0\n`, stderr: "" };
    },
  });
  expect(partial).toBeUndefined();
});

describe("findProcessesUsingPath", () => {
  it("finds same-user cwd and file descriptor ownership", async () => {
    const root = createFixtureDirectory(join(tmpdir(), "agentrinse-proc-"));
    const procRoot = join(root, "proc");
    const target = join(root, "project", "node_modules");
    await mkdir(target, { recursive: true });
    await fakeProcess(procRoot, 101, 501, target, [join(target, "package.json")]);

    const result = await findProcessesUsingPath(target, {
      platform: "linux",
      procRoot,
      uid: 501,
    });

    expect(result.status).toBe("busy");
    expect(result.matches).toEqual([
      { pid: 101, source: "cwd", path: target },
      {
        pid: 101,
        source: "fd",
        path: join(target, "package.json"),
      },
    ]);
  });

  it("recognizes holders inside double-dot-prefixed subdirectories", async () => {
    const root = createFixtureDirectory(join(tmpdir(), "agentrinse-proc-"));
    const target = join(root, "project");
    const cwd = join(target, "..cache");
    const fd = join(cwd, "open");
    const procRoot = join(root, "proc");
    await fakeProcess(procRoot, 101, 501, cwd, [fd, join(root, "..other", "outside")]);
    expect(await findProcessesUsingPath(target, { platform: "linux", procRoot, uid: 501 })).toEqual(
      {
        status: "busy",
        matches: [
          { pid: 101, source: "cwd", path: cwd },
          { pid: 101, source: "fd", path: fd },
        ],
      },
    );
  });

  it("ignores processes owned by other users", async () => {
    const root = createFixtureDirectory(join(tmpdir(), "agentrinse-proc-"));
    const procRoot = join(root, "proc");
    const target = join(root, "project", "dist");
    await mkdir(target, { recursive: true });
    await fakeProcess(procRoot, 202, 999, target);

    const result = await findProcessesUsingPath(target, {
      platform: "linux",
      procRoot,
      uid: 501,
    });

    expect(result).toEqual({ status: "idle", matches: [] });
  });

  it("uses lsof when hardened procfs blocks a same-user process scan", async () => {
    const root = createFixtureDirectory(join(tmpdir(), "agentrinse-proc-"));
    const procRoot = join(root, "proc");
    const processRoot = join(procRoot, "303");
    const target = join(root, "project", "build");
    await mkdir(join(processRoot, "fd"), { recursive: true });
    await mkdir(target, { recursive: true });
    await writeFile(join(processRoot, "status"), "Name:\tfixture\nUid:\t501\t501\t501\t501\n");
    await writeFile(join(processRoot, "cwd"), "not a symlink");

    const result = await findProcessesUsingPath(target, {
      platform: "linux",
      procRoot,
      uid: 501,
      runLsof: async () => ({ stdout: "", stderr: "" }),
    });

    expect(result).toEqual({ status: "idle", matches: [] });
  });

  it("keeps Linux process ownership unknown when lsof fallback is incomplete", async () => {
    const root = createFixtureDirectory(join(tmpdir(), "agentrinse-proc-"));
    const procRoot = join(root, "proc");
    const processRoot = join(procRoot, "404");
    const target = join(root, "project", "build");
    await mkdir(join(processRoot, "fd"), { recursive: true });
    await mkdir(target, { recursive: true });
    await writeFile(join(processRoot, "status"), "Name:\tfixture\nUid:\t501\t501\t501\t501\n");
    await writeFile(join(processRoot, "cwd"), "not a symlink");

    const result = await findProcessesUsingPath(target, {
      platform: "linux",
      procRoot,
      uid: 501,
      runLsof: async () => ({ stdout: "", stderr: "permission denied" }),
    });

    expect(result).toMatchObject({ status: "unknown" });
  });

  it("fails closed on unsupported platforms", async () => {
    const result = await findProcessesUsingPath("/tmp/fixture", {
      platform: "win32",
    });

    expect(result.status).toBe("unknown");
  });

  it.each([
    ["directory", findProcessesUsingPath],
    ["file", findProcessesUsingFile],
  ])("treats empty macOS lsof output as idle for a %s", async (_, inspect) => {
    await expect(
      inspect("/fixture/target", {
        platform: "darwin",
        runLsof: async () => ({ stdout: "", stderr: "" }),
      }),
    ).resolves.toEqual({ status: "idle", matches: [] });
    await expect(
      inspect("/fixture/target", {
        platform: "darwin",
        runLsof: async () => {
          throw { code: 1, stdout: "", stderr: "" };
        },
      }),
    ).resolves.toEqual({ status: "idle", matches: [] });
  });

  it.each([
    ["directory", findProcessesUsingPath, "/fixture/project"],
    ["file", findProcessesUsingFile, "/fixture/project/state.sqlite"],
  ])(
    "keeps only concrete holders from nonzero lsof output for a %s",
    async (_, inspect, target) => {
      const selected = "/fixture/project/state.sqlite";
      const inspectOutput = (stdout: string) =>
        inspect(target, {
          platform: "darwin",
          runLsof: async () => {
            throw { code: 1, stdout, stderr: "" };
          },
        });
      await expect(
        inspectOutput(`p42\0cfixture\0\nf9\0n${selected}\0\nf8\0n/fixture/elsewhere\0\nf7\0\n`),
      ).resolves.toEqual({ status: "busy", matches: [{ pid: 42, source: "fd", path: selected }] });
      await expect(
        inspectOutput("p42\0cfixture\0\nf9\0n/fixture/elsewhere\0\nf8\0\n"),
      ).resolves.toEqual({
        status: "unknown",
        matches: [],
        reason: "lsof exited with status 1 without a verified holder",
        scope: "path",
      });
    },
  );

  it("fails closed when macOS lsof reports an incomplete scan", async () => {
    await expect(
      findProcessesUsingPath("/tmp/fixture", {
        platform: "darwin",
        runLsof: async () => {
          throw {
            code: 1,
            stdout: "",
            stderr: "permission denied",
          };
        },
      }),
    ).resolves.toMatchObject({ status: "unknown" });
  });

  it("fails closed when the bounded lsof command times out", async () => {
    await expect(
      findProcessesUsingPath("/tmp/fixture", {
        platform: "darwin",
        runLsof: async () => {
          throw new Error("lsof timed out after 10000ms");
        },
      }),
    ).resolves.toMatchObject({
      status: "unknown",
      reason: "lsof timed out after 10000ms",
    });
  });

  it("parses NUL-delimited target-selected paths with spaces and newlines", async () => {
    const target = "/fixture/project build";
    const nested = `${target}/nested\noutput.log`;
    const stdout = `p42\0cnode\0\nfcwd\0n${target}\0\nf9\0n${nested}\0\n`;

    await expect(
      findProcessesUsingPath(target, {
        platform: "darwin",
        runLsof: async (selectedTarget, args) => {
          expect(selectedTarget).toBe(target);
          expect(args).toEqual(["-nP", "-F0pcfn", "+D", target]);
          return { stdout, stderr: "" };
        },
      }),
    ).resolves.toEqual({
      status: "busy",
      matches: [
        { pid: 42, source: "cwd", path: target },
        { pid: 42, source: "fd", path: nested },
      ],
    });
  });

  it("uses direct exact-file selection without textual path filtering", async () => {
    const target = "/fixture/state.sqlite";
    await expect(
      findProcessesUsingFile(target, {
        platform: "darwin",
        runLsof: async () => ({
          stdout: "p42\0ccodex\0\nf9\0n/fixture/hardlink-alias.sqlite\0\n",
          stderr: "",
        }),
      }),
    ).resolves.toEqual({
      status: "busy",
      matches: [{ pid: 42, source: "fd", path: "/fixture/hardlink-alias.sqlite" }],
    });
  });

  it.each([
    ["descriptor error", "p42\0cprivate\0\nferr\0nprivate diagnostic\0\n"],
    ["inaccessible descriptors", "p42\0cprivate\0\nfNOFD\0nprivate diagnostic\0\n"],
    ["process alone", "p42\0cprivate\0\n"],
    ["leading process without files", "p42\0cprivate\0\np43\0\nf4\0\n"],
    ["trailing process without files", "p42\0\nf4\0\np43\0cprivate\0\n"],
    ["error after a valid file", "p42\0\nf4\0n/fixture/private\0\nferr\0nprivate diagnostic\0\n"],
  ])("reports unknown for %s without leaking lsof details", async (_, stdout) => {
    for (const inspect of [findProcessesUsingPath, findProcessesUsingFile]) {
      for (const code of [0, 1]) {
        await expect(
          inspect("/fixture/private", {
            platform: "darwin",
            runLsof: async () => {
              if (code === 1) throw { code, stdout, stderr: "" };
              return { stdout, stderr: "" };
            },
          }),
        ).resolves.toEqual({
          status: "unknown",
          matches: [],
          scope: "path",
          reason: "lsof reported an incomplete file set",
        });
      }
    }
  });

  it("preserves Darwin fileports, unnamed descriptors and literal diagnostic-like paths", async () => {
    const target = "/fixture";
    const literal = target + "/err\nNOFD (deleted)";
    const stdout = "p42\0cprivate\0\nffp.\0n" + literal + "\0\nftxt\0\np43\0\nf9\0\n";
    await expect(
      findProcessesUsingPath(target, {
        platform: "darwin",
        runLsof: async () => ({ stdout, stderr: "" }),
      }),
    ).resolves.toEqual({
      status: "busy",
      matches: [
        { pid: 42, source: "fd", path: literal },
        { pid: 42, source: "fd", path: target },
        { pid: 43, source: "fd", path: target },
      ],
    });
  });

  it("opens the audit-pass circuit after one incomplete macOS scan", async () => {
    let scans = 0;
    const probe = createProcessOwnershipProbe({
      platform: "darwin",
      runLsof: async () => {
        scans += 1;
        return { stdout: "", stderr: "permission denied" };
      },
    });

    await expect(probe("/fixture/one")).resolves.toMatchObject({
      status: "unknown",
      reason: "lsof reported an incomplete scan: permission denied",
      scope: "host",
    });
    await expect(probe("/fixture/two")).resolves.toMatchObject({
      status: "unknown",
      reason: "lsof reported an incomplete scan: permission denied",
    });
    expect(scans).toBe(1);
  });

  it("does not poison later paths after a path-local lsof timeout", async () => {
    const targets: string[] = [];
    const probe = createProcessOwnershipProbe({
      platform: "darwin",
      runLsof: async (target) => {
        targets.push(target);
        if (targets.length === 1) {
          throw { code: "ETIMEDOUT", stdout: "", stderr: "" };
        }
        return { stdout: "", stderr: "" };
      },
    });

    await expect(probe("/fixture/slow")).resolves.toMatchObject({
      status: "unknown",
      scope: "path",
    });
    await expect(probe("/fixture/fast")).resolves.toEqual({ status: "idle", matches: [] });
    expect(targets).toHaveLength(2);
  });

  it("freshly observes the same path instead of caching idle or busy state", async () => {
    let scans = 0;
    const probe = createProcessOwnershipProbe({
      platform: "darwin",
      runLsof: async () => {
        scans += 1;
        return scans === 1
          ? { stdout: "p42\0cnode\0\nf9\0n/fixture/project/cache\0\n", stderr: "" }
          : { stdout: "", stderr: "" };
      },
    });

    await expect(probe("/fixture/project")).resolves.toMatchObject({ status: "busy" });
    await expect(probe("/fixture/project")).resolves.toEqual({ status: "idle", matches: [] });
    expect(scans).toBe(2);
  });

  it("starts a fresh target-selected scan after successful audit probes", async () => {
    const targets: string[] = [];
    const probe = createProcessOwnershipProbe({
      platform: "darwin",
      runLsof: async (target) => {
        targets.push(target);
        return { stdout: "", stderr: "" };
      },
    });

    await expect(probe("/fixture/one")).resolves.toEqual({ status: "idle", matches: [] });
    await expect(probe("/fixture/two")).resolves.toEqual({ status: "idle", matches: [] });
    expect(targets).toEqual(["/fixture/one", "/fixture/two"]);
  });

  it("fails closed on malformed structured lsof output", async () => {
    await expect(
      findProcessesUsingPath("/fixture/project", {
        platform: "darwin",
        runLsof: async () => ({
          stdout: "n/fixture/project\0\n",
          stderr: "",
        }),
      }),
    ).resolves.toMatchObject({
      status: "unknown",
      reason: "malformed lsof output: unowned path field",
    });
  });

  it("fails closed when the final lsof set has no newline terminator", async () => {
    await expect(
      findProcessesUsingPath("/fixture/project", {
        platform: "darwin",
        runLsof: async () => ({
          stdout: "p42\0cnode\0\nf9\0n/fixture/project/cache\0",
          stderr: "",
        }),
      }),
    ).resolves.toMatchObject({
      status: "unknown",
      reason: "malformed lsof output: unterminated set",
    });
  });

  it("preserves a literal lsof path ending in the deleted marker text", async () => {
    const target = "/fixture/cache (deleted)";
    await expect(
      findProcessesUsingFile(target, {
        platform: "darwin",
        runLsof: async () => ({
          stdout: `p42\0cnode\0\nf9\0n${target}\0\n`,
          stderr: "",
        }),
      }),
    ).resolves.toEqual({
      status: "busy",
      matches: [{ pid: 42, source: "fd", path: target }],
    });
  });
});
