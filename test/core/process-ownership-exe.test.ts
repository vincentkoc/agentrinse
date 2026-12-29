import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  findProcessesUsingFile,
  findProcessesUsingPath,
} from "../../src/core/process-ownership.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    readFile: vi.fn(actual.readFile),
    readlink: vi.fn(actual.readlink),
    readdir: vi.fn(actual.readdir),
  };
});

const actualFs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
const readlinkMock = vi.mocked(fs.readlink);
const readdirMock = vi.mocked(fs.readdir);
const readFileMock = vi.mocked(fs.readFile);

afterEach(() => {
  readlinkMock.mockImplementation(actualFs.readlink);
  readdirMock.mockImplementation(actualFs.readdir);
  readFileMock.mockImplementation(actualFs.readFile);
});

async function fixture(uid = 501) {
  const root = createFixtureDirectory(join(tmpdir(), "agentrinse-proc-exe-"));
  const target = join(root, "build");
  const executable = join(target, "runner");
  const elsewhere = join(root, "elsewhere");
  const procRoot = join(root, "proc");
  const processRoot = join(procRoot, "101");
  await fs.mkdir(join(processRoot, "fd"), { recursive: true });
  await fs.mkdir(target);
  await fs.mkdir(elsewhere);
  await fs.writeFile(executable, "synthetic executable");
  await fs.writeFile(join(processRoot, "status"), `Uid:\t${uid}\t${uid}\t${uid}\t${uid}\n`);
  await fs.symlink(elsewhere, join(processRoot, "cwd"));
  await fs.symlink(executable, join(processRoot, "exe"));
  await fs.symlink(join(elsewhere, "stdio"), join(processRoot, "fd", "0"));
  const runLsof = vi.fn(async () => ({ stdout: "", stderr: "permission denied" }));
  return {
    target,
    executable,
    elsewhere,
    processRoot,
    runLsof,
    options: { platform: "linux" as const, procRoot, uid: 501, runLsof },
  };
}

async function replaceLink(path: string, target: string): Promise<void> {
  await fs.unlink(path);
  await fs.symlink(target, path);
}

function failLinks(paths: string[], code: string): void {
  readlinkMock.mockImplementation((async (path: string) => {
    if (paths.includes(path))
      throw Object.assign(new Error("synthetic proc read failure"), { code });
    return actualFs.readlink(path);
  }) as never);
}

describe("Linux executable ownership", () => {
  it.each([
    ["directory", findProcessesUsingPath],
    ["exact file", findProcessesUsingFile],
  ] as const)("finds an executable-only holder of a %s", async (kind, inspect) => {
    const value = await fixture();
    const target = kind === "directory" ? value.target : value.executable;
    expect(await inspect(target, value.options)).toEqual({
      status: "busy",
      matches: [{ pid: 101, source: "exe", path: value.executable }],
    });
    expect(value.runLsof).not.toHaveBeenCalled();
  });

  it("ignores an executable owned by another UID", async () => {
    const value = await fixture(999);
    failLinks([join(value.processRoot, "cwd"), join(value.processRoot, "exe")], "EACCES");
    expect(await findProcessesUsingPath(value.target, value.options)).toEqual({
      status: "idle",
      matches: [],
    });
    expect(value.runLsof).not.toHaveBeenCalled();
  });

  it.each([
    ["directory", findProcessesUsingPath],
    ["exact file", findProcessesUsingFile],
  ] as const)("retains deleted executable provenance for a %s", async (kind, inspect) => {
    const value = await fixture();
    await replaceLink(join(value.processRoot, "exe"), `${value.executable} (deleted)`);
    const target = kind === "directory" ? value.target : value.executable;
    expect(await inspect(target, value.options)).toEqual({
      status: "busy",
      matches: [{ pid: 101, source: "exe", path: value.executable }],
    });
  });

  it.each([
    ["cwd", findProcessesUsingPath],
    ["exe", findProcessesUsingFile],
    ["fd", findProcessesUsingFile],
  ] as const)("keeps %s evidence for a literal deleted suffix", async (source, inspect) => {
    const value = await fixture();
    const target = `${source === "cwd" ? value.target : value.executable} (deleted)`;
    if (source === "cwd") await fs.mkdir(target);
    else await fs.writeFile(target, "literal suffix fixture");
    await replaceLink(
      source === "fd" ? join(value.processRoot, "fd", "0") : join(value.processRoot, source),
      target,
    );
    expect(await inspect(target, value.options)).toEqual({
      status: "busy",
      matches: [{ pid: 101, source, path: target }],
    });
    expect(value.runLsof).not.toHaveBeenCalled();
  });

  it.each(["descendant", "sibling prefix", "relative"])(
    "does not mistake a %s executable path for an exact file",
    async (kind) => {
      const value = await fixture();
      const other =
        kind === "descendant"
          ? join(value.executable, "other")
          : kind === "sibling prefix"
            ? `${value.executable}-other`
            : "runner";
      await replaceLink(join(value.processRoot, "exe"), other);
      expect(await findProcessesUsingFile(value.executable, value.options)).toEqual({
        status: "idle",
        matches: [],
      });
    },
  );

  it.each(["EACCES", "EPERM", "ENOENT", "ESRCH"])(
    "keeps executable evidence when CWD returns %s",
    async (code) => {
      const value = await fixture();
      failLinks([join(value.processRoot, "cwd")], code);
      expect(await findProcessesUsingPath(value.target, value.options)).toEqual({
        status: "busy",
        matches: [{ pid: 101, source: "exe", path: value.executable }],
      });
      expect(value.runLsof).not.toHaveBeenCalled();
    },
  );

  it.each(["EACCES", "EPERM", "ENOENT", "ESRCH"])(
    "keeps CWD and descriptor evidence when exe returns %s",
    async (code) => {
      const value = await fixture();
      await replaceLink(join(value.processRoot, "cwd"), value.target);
      await replaceLink(join(value.processRoot, "fd", "0"), value.executable);
      failLinks([join(value.processRoot, "exe")], code);
      expect(await findProcessesUsingPath(value.target, value.options)).toEqual({
        status: "busy",
        matches: [
          { pid: 101, source: "cwd", path: value.target },
          { pid: 101, source: "fd", path: value.executable },
        ],
      });
      expect(value.runLsof).not.toHaveBeenCalled();
    },
  );

  it("keeps descriptor evidence when both CWD and exe are inaccessible", async () => {
    const value = await fixture();
    await replaceLink(join(value.processRoot, "fd", "0"), value.executable);
    failLinks([join(value.processRoot, "cwd"), join(value.processRoot, "exe")], "EACCES");
    expect(await findProcessesUsingPath(value.target, value.options)).toEqual({
      status: "busy",
      matches: [{ pid: 101, source: "fd", path: value.executable }],
    });
    expect(value.runLsof).not.toHaveBeenCalled();
  });

  it("keeps executable evidence when descriptors are inaccessible", async () => {
    const value = await fixture();
    readdirMock.mockImplementation((async (path: string) => {
      if (path === join(value.processRoot, "fd")) {
        throw Object.assign(new Error("synthetic proc read failure"), { code: "EACCES" });
      }
      return actualFs.readdir(path);
    }) as never);
    expect(await findProcessesUsingPath(value.target, value.options)).toEqual({
      status: "busy",
      matches: [{ pid: 101, source: "exe", path: value.executable }],
    });
    expect(value.runLsof).not.toHaveBeenCalled();
  });

  it.each([
    ["directory", findProcessesUsingPath, "+D"],
    ["file", findProcessesUsingFile, "--"],
  ] as const)("preserves %s fallback when exe is inaccessible", async (kind, inspect, selector) => {
    const value = await fixture();
    const target = kind === "file" ? value.executable : value.target;
    failLinks([join(value.processRoot, "exe")], "EACCES");
    expect(await inspect(target, value.options)).toMatchObject({ status: "unknown" });
    expect(value.runLsof).toHaveBeenCalledWith(target, ["-nP", "-F0pcfn", selector, target]);
  });

  it.each(["ENOENT", "ESRCH"])(
    "does not mistake a missing exe for a vanished process (%s)",
    async (code) => {
      const value = await fixture();
      failLinks([join(value.processRoot, "exe")], code);
      value.runLsof.mockResolvedValue({ stdout: "", stderr: "" });
      expect(await findProcessesUsingPath(value.target, value.options)).toMatchObject({
        status: "unknown",
        matches: [],
        reason: expect.stringContaining("PID 101"),
      });
      expect(value.runLsof).toHaveBeenCalledOnce();
    },
  );

  it.each(["cwd", "exe", "fd"])(
    "protects a surviving PID with missing %s coverage",
    async (source) => {
      const value = await fixture();
      await replaceLink(join(value.processRoot, "exe"), join(value.elsewhere, "runtime"));
      if (source === "fd") {
        readdirMock.mockImplementation((async (path: string) => {
          if (path === join(value.processRoot, "fd"))
            throw Object.assign(new Error("gone"), { code: "ENOENT" });
          return actualFs.readdir(path);
        }) as never);
      } else failLinks([join(value.processRoot, source)], "ENOENT");
      value.runLsof.mockResolvedValue({ stdout: "", stderr: "" });
      expect(await findProcessesUsingPath(value.target, value.options)).toMatchObject({
        status: "unknown",
      });
    },
  );

  it.each(["ENOENT", "ESRCH"])(
    "accepts fresh status disappearance after missing exe (%s)",
    async (code) => {
      const value = await fixture();
      failLinks([join(value.processRoot, "exe")], "ENOENT");
      let statusReads = 0;
      readFileMock.mockImplementation((async (path: string, options: never) => {
        if (path === join(value.processRoot, "status") && ++statusReads === 2)
          throw Object.assign(new Error("gone"), { code });
        return actualFs.readFile(path, options);
      }) as never);
      expect(await findProcessesUsingPath(value.target, value.options)).toEqual({
        status: "idle",
        matches: [],
      });
      expect(statusReads).toBe(2);
      expect(value.runLsof).not.toHaveBeenCalled();
    },
  );

  it("retains a missing-source gap when fresh status is unreadable", async () => {
    const value = await fixture();
    failLinks([join(value.processRoot, "exe")], "ENOENT");
    let statusReads = 0;
    readFileMock.mockImplementation((async (path: string, options: never) => {
      if (path === join(value.processRoot, "status") && ++statusReads === 2)
        throw Object.assign(new Error("denied"), { code: "EACCES" });
      return actualFs.readFile(path, options);
    }) as never);
    value.runLsof.mockResolvedValue({ stdout: "", stderr: "" });
    expect(await findProcessesUsingPath(value.target, value.options)).toMatchObject({
      status: "unknown",
    });
  });

  it.each([
    ["sole zombie", "State:\tZ (zombie)\nThreads:\t1\n", "idle"],
    ["zombie leader", "State:\tZ (zombie)\nThreads:\t2\n", "unknown"],
    ["zombie without count", "State:\tZ (zombie)\n", "unknown"],
    ["single kernel thread", "Kthread:\t1\nThreads:\t1\n", "idle"],
    ["kernel thread without count", "Kthread:\t1\n", "unknown"],
    ["kernel-looking name", "Name:\t[kworker]\nThreads:\t1\n", "unknown"],
    ["ordinary single thread", "Kthread:\t0\nThreads:\t1\n", "unknown"],
  ])(
    "qualifies missing links for %s only with explicit kernel state",
    async (_, fields, status) => {
      const value = await fixture();
      await fs.writeFile(join(value.processRoot, "status"), `Uid:\t501\t501\t501\t501\n${fields}`);
      await fs.unlink(join(value.processRoot, "fd", "0"));
      failLinks([join(value.processRoot, "cwd"), join(value.processRoot, "exe")], "ENOENT");
      value.runLsof.mockResolvedValue({ stdout: "", stderr: "" });
      expect(await findProcessesUsingPath(value.target, value.options)).toMatchObject({
        status,
        matches: [],
      });
    },
  );

  it("does not excuse a missing fd directory with a kernel marker", async () => {
    const value = await fixture();
    await fs.writeFile(
      join(value.processRoot, "status"),
      "Uid:\t501\t501\t501\t501\nKthread:\t1\nThreads:\t1\n",
    );
    await replaceLink(join(value.processRoot, "exe"), join(value.elsewhere, "runtime"));
    await fs.unlink(join(value.processRoot, "fd", "0"));
    await fs.rmdir(join(value.processRoot, "fd"));
    value.runLsof.mockResolvedValue({ stdout: "", stderr: "" });
    expect(await findProcessesUsingPath(value.target, value.options)).toMatchObject({
      status: "unknown",
    });
  });

  it("does not block a root scan solely for a qualified kernel thread's absent executable", async () => {
    const value = await fixture(0);
    await fs.writeFile(
      join(value.processRoot, "status"),
      "Uid:\t0\t0\t0\t0\nKthread:\t1\nThreads:\t1\n",
    );
    failLinks([join(value.processRoot, "exe")], "ENOENT");
    expect(await findProcessesUsingPath(value.target, { ...value.options, uid: 0 })).toEqual({
      status: "idle",
      matches: [],
    });
    expect(value.runLsof).not.toHaveBeenCalled();
  });

  it("preserves normal per-descriptor disappearance", async () => {
    const value = await fixture();
    await replaceLink(join(value.processRoot, "exe"), join(value.elsewhere, "runtime"));
    failLinks([join(value.processRoot, "fd", "0")], "ENOENT");
    expect(await findProcessesUsingPath(value.target, value.options)).toEqual({
      status: "idle",
      matches: [],
    });
    expect(value.runLsof).not.toHaveBeenCalled();
  });

  it("does not use empty lsof to clear a permission-only gap", async () => {
    const value = await fixture();
    failLinks([join(value.processRoot, "exe")], "EACCES");
    value.runLsof.mockResolvedValue({ stdout: "", stderr: "" });
    expect(await findProcessesUsingPath(value.target, value.options)).toMatchObject({
      status: "unknown",
      matches: [],
    });
    expect(value.runLsof).toHaveBeenCalledOnce();
  });

  it("protects indeterminate UID visibility even when lsof is empty", async () => {
    const value = await fixture();
    readFileMock.mockImplementation((async (path: string, options: never) => {
      if (path === join(value.processRoot, "status"))
        throw Object.assign(new Error("denied"), { code: "EACCES" });
      return actualFs.readFile(path, options);
    }) as never);
    value.runLsof.mockResolvedValue({ stdout: "", stderr: "" });
    expect(await findProcessesUsingPath(value.target, value.options)).toMatchObject({
      status: "unknown",
    });
  });

  it("does not use empty lsof to clear unreadable descriptors", async () => {
    const value = await fixture();
    await replaceLink(join(value.processRoot, "exe"), join(value.elsewhere, "runtime"));
    failLinks([join(value.processRoot, "fd", "0")], "EACCES");
    value.runLsof.mockResolvedValue({ stdout: "", stderr: "" });
    expect(await findProcessesUsingPath(value.target, value.options)).toMatchObject({
      status: "unknown",
    });
  });

  it("retains positive lsof evidence when aggregate coverage is missing", async () => {
    const value = await fixture();
    failLinks([join(value.processRoot, "exe")], "ENOENT");
    value.runLsof.mockResolvedValue({ stdout: `p42\0\nf4\0n${value.executable}\0\n`, stderr: "" });
    expect(await findProcessesUsingPath(value.target, value.options)).toMatchObject({
      status: "busy",
    });
  });
});
