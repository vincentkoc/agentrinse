import {
  lstat,
  stat,
  mkdir,
  rmdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { measurePath } from "../../src/core/measure.js";
import { findWindowsMountBoundaries } from "../../src/core/windows-mounts.js";
import type { WindowsReparseKind } from "../../src/core/windows-native.js";
import {
  isFullyQualifiedWindowsPath,
  isWindowsPathInside,
  sameCanonicalPath,
  sameWindowsPath,
  windowsPathKey,
} from "../../src/core/windows-paths.js";
import { inspectWindowsProcessOwnership } from "../../src/core/windows-process-ownership.js";
import {
  detachWindowsReparsePoints,
  discardWindowsReparsePoints,
  removeWindowsTreeNoFollow,
  restoreWindowsReparsePoints,
} from "../../src/core/windows-reparse.js";

const roots: string[] = [];

async function fixture(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "agentrinse-windows-"));
  roots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("Windows path comparison", () => {
  it("compares drive letters, separators, and case the way Windows does", () => {
    expect(sameWindowsPath("D:\\Projects\\App", "d:/projects/app/")).toBe(true);
    expect(sameWindowsPath("\\\\?\\E:\\Cache", "e:\\cache")).toBe(true);
    expect(sameWindowsPath("C:\\a", "D:\\a")).toBe(false);
    expect(windowsPathKey("C:\\")).toBe("C:\\");
  });

  it("keeps containment on drive and component boundaries across drives", () => {
    expect(isWindowsPathInside("D:\\src", "d:\\SRC\\app\\dist")).toBe(true);
    expect(isWindowsPathInside("D:\\src", "D:\\src2")).toBe(false);
    expect(isWindowsPathInside("D:\\src", "E:\\src\\app")).toBe(false);
    expect(isWindowsPathInside("C:\\", "C:\\Users")).toBe(true);
  });

  it("treats only real aliases as canonical differences on Windows", async () => {
    await expect(sameCanonicalPath("C:\\Users\\Dev", "C:/Users/Dev/", "win32")).resolves.toBe(true);
    // Case-only differences count as the same path only when both name the same file.
    await expect(sameCanonicalPath("C:\\Users\\Dev", "c:\\users\\dev", "win32")).resolves.toBe(
      false,
    );
    await expect(sameCanonicalPath("D:\\real", "D:\\junction", "win32")).resolves.toBe(false);
    await expect(sameCanonicalPath("/tmp/A", "/tmp/a", "linux")).resolves.toBe(false);
    const root = await fixture();
    await expect(sameCanonicalPath(root, root, "win32")).resolves.toBe(true);
  });

  it("accepts fully qualified drive and UNC paths only", () => {
    expect(isFullyQualifiedWindowsPath("D:\\projects")).toBe(true);
    expect(isFullyQualifiedWindowsPath("\\\\server\\share\\projects")).toBe(true);
    expect(isFullyQualifiedWindowsPath("D:projects")).toBe(false);
    expect(isFullyQualifiedWindowsPath("\\projects")).toBe(false);
  });
});

describe("Windows mount boundaries", () => {
  it("blocks a directory mount point on another drive inside the target", async () => {
    const result = await findWindowsMountBoundaries("D:\\src\\app", async () => ({
      status: "complete",
      paths: ["C:\\", "D:\\", "d:\\src\\app\\mounted\\", "E:\\"],
    }));
    expect(result).toEqual({ status: "blocked", paths: ["d:\\src\\app\\mounted\\"] });
  });

  it("does not treat the target's own drive root or sibling mounts as boundaries", async () => {
    await expect(
      findWindowsMountBoundaries("D:\\", async () => ({
        status: "complete",
        paths: ["D:\\", "D:\\other\\mount\\"],
      })),
    ).resolves.toEqual({ status: "blocked", paths: ["D:\\other\\mount\\"] });
    await expect(
      findWindowsMountBoundaries("D:\\src", async () => ({
        status: "complete",
        paths: ["C:\\", "D:\\", "D:\\src2\\mount\\"],
      })),
    ).resolves.toEqual({ status: "clear", paths: [] });
  });

  it("fails closed when volumes cannot be listed", async () => {
    await expect(
      findWindowsMountBoundaries("D:\\src", async () => ({ status: "unknown", reason: "denied" })),
    ).resolves.toMatchObject({ status: "unknown" });
  });
});

type Tree = { links: Map<string, "dir" | "file">; others?: Set<string> };

function reparseReader(tree: Tree) {
  return async (path: string): Promise<WindowsReparseKind> => {
    if (tree.links.has(path)) return { kind: "name-surrogate", tag: 0xa0000003 };
    if (tree.others?.has(path)) return { kind: "other-reparse", tag: 0x9000001a };
    try {
      await readdir(path);
      return { kind: "none" };
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ENOENT"
        ? { kind: "missing" }
        : { kind: "none" };
    }
  };
}

async function buildTree(root: string) {
  const outside = join(root, "outside");
  const target = join(root, "artifact");
  await mkdir(join(outside, "keep"), { recursive: true });
  await writeFile(join(outside, "keep", "data.txt"), "keep me\n");
  await mkdir(join(target, "nested"), { recursive: true });
  await writeFile(join(target, "nested", "out.js"), "built\n");
  await symlink(outside, join(target, "junction"), "dir");
  await symlink(join(outside, "keep", "data.txt"), join(target, "nested", "file-link"));
  return { outside, target };
}

describe("Windows reparse-safe removal", () => {
  it("removes junctions and symlinks as links without touching their targets", async () => {
    const root = await fixture();
    const { outside, target } = await buildTree(root);
    const tree: Tree = {
      links: new Map([
        [join(target, "junction"), "dir"],
        [join(target, "nested", "file-link"), "file"],
      ]),
    };
    const removed: string[] = [];
    await removeWindowsTreeNoFollow(target, {
      readReparse: reparseReader(tree),
      isDirectory: async (path) =>
        tree.links.has(path) ? tree.links.get(path) === "dir" : (await lstat(path)).isDirectory(),
      removeDirectoryEntry: async (path) => {
        removed.push(path);
        const { lstat: inspect, unlink } = await import("node:fs/promises");
        if ((await inspect(path)).isSymbolicLink()) await unlink(path);
        else await rmdir(path);
      },
      removeFileEntry: async (path) => {
        removed.push(path);
        await rm(path, { force: true });
      },
    });
    expect(removed).toContain(join(target, "junction"));
    await expect(readdir(target)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(join(outside, "keep", "data.txt"), "utf8")).resolves.toBe("keep me\n");
  });

  it("fails closed on unsupported reparse tags before deleting them", async () => {
    const root = await fixture();
    const { target } = await buildTree(root);
    const cloud = join(target, "nested", "out.js");
    await expect(
      removeWindowsTreeNoFollow(target, {
        readReparse: reparseReader({ links: new Map(), others: new Set([cloud]) }),
        removeDirectoryEntry: async (path) => rm(path, { recursive: false }),
        removeFileEntry: async (path) => rm(path, { force: true }),
      }),
    ).rejects.toThrow(/unsupported tag/u);
    await expect(readFile(cloud, "utf8")).resolves.toBe("built\n");
  });

  it("refuses to remove a root that is itself a junction", async () => {
    const root = await fixture();
    const { outside, target } = await buildTree(root);
    await expect(
      removeWindowsTreeNoFollow(target, {
        readReparse: async (path) =>
          path === target ? { kind: "name-surrogate", tag: 0xa0000003 } : { kind: "none" },
      }),
    ).rejects.toThrow(/reparse point/u);
    await expect(readFile(join(outside, "keep", "data.txt"), "utf8")).resolves.toBe("keep me\n");
  });

  it("detaches links before another tool removes the tree and can restore them", async () => {
    const root = await fixture();
    const { outside, target } = await buildTree(root);
    const junction = join(target, "junction");
    const fileLink = join(target, "nested", "file-link");
    const tree: Tree = {
      links: new Map([
        [junction, "dir"],
        [fileLink, "file"],
      ]),
    };
    const { rename } = await import("node:fs/promises");
    const dependencies = {
      readReparse: reparseReader(tree),
      moveNoReplace: async (source: string, destination: string) => {
        await rename(source, destination);
        const kind = tree.links.get(source);
        if (kind !== undefined) {
          tree.links.delete(source);
          tree.links.set(destination, kind);
        }
      },
    };
    const detached = await detachWindowsReparsePoints(target, dependencies);
    expect(detached.map((entry) => entry.originalPath).sort()).toEqual([junction, fileLink].sort());
    await expect(readdir(target)).resolves.not.toContain("junction");

    await restoreWindowsReparsePoints(detached, {
      ...dependencies,
      removeDirectoryEntry: async (path) => rm(path, { recursive: true, force: true }),
    });
    await expect(readdir(target)).resolves.toContain("junction");

    const again = await detachWindowsReparsePoints(target, {
      ...dependencies,
      readReparse: reparseReader(tree),
    });
    await rm(target, { recursive: true, force: true });
    await discardWindowsReparsePoints(again, {
      readReparse: reparseReader(tree),
      isDirectory: async (path) =>
        tree.links.has(path) ? tree.links.get(path) === "dir" : (await lstat(path)).isDirectory(),
      removeDirectoryEntry: async (path) => {
        const { unlink } = await import("node:fs/promises");
        await unlink(path).catch(() => rm(path, { recursive: true, force: true }));
      },
      removeFileEntry: async (path) => rm(path, { force: true }),
    });
    await expect(readFile(join(outside, "keep", "data.txt"), "utf8")).resolves.toBe("keep me\n");
  });
});

describe("Windows process ownership", () => {
  it("reports idle when the Restart Manager finds no holders", async () => {
    const root = await fixture();
    const { target } = await buildTree(root);
    const seen: string[][] = [];
    const result = await inspectWindowsProcessOwnership(target, false, {
      readReparse: reparseReader({ links: new Map([[join(target, "junction"), "dir"]]) }),
      isDirectory: async (path) => {
        const stats = await lstat(path);
        if (!stats.isSymbolicLink()) return stats.isDirectory();
        return stat(path).then(
          (target) => target.isDirectory(),
          () => false,
        );
      },
      probeDirectory: async () => "free",
      listHolders: async (paths) => {
        seen.push([...paths]);
        return { status: "complete", pids: [] };
      },
    });
    expect(result).toEqual({ status: "idle", matches: [] });
    expect(seen[0]).toContain(join(target, "nested", "out.js"));
    expect(seen[0]!.some((path) => path.startsWith(join(root, "outside")))).toBe(false);
  });

  it("reports busy holders and fails closed on incomplete scans", async () => {
    const root = await fixture();
    const { target } = await buildTree(root);
    await expect(
      inspectWindowsProcessOwnership(target, false, {
        readReparse: reparseReader({ links: new Map() }),
        isDirectory: async (path) => {
          const stats = await lstat(path);
          if (!stats.isSymbolicLink()) return stats.isDirectory();
          return stat(path).then(
            (target) => target.isDirectory(),
            () => false,
          );
        },
        probeDirectory: async () => "free",
        listHolders: async () => ({ status: "complete", pids: [42, 42] }),
      }),
    ).resolves.toMatchObject({ status: "busy", matches: [{ pid: 42 }] });
    await expect(
      inspectWindowsProcessOwnership(target, false, {
        readReparse: reparseReader({ links: new Map() }),
        isDirectory: async (path) => {
          const stats = await lstat(path);
          if (!stats.isSymbolicLink()) return stats.isDirectory();
          return stat(path).then(
            (target) => target.isDirectory(),
            () => false,
          );
        },
        probeDirectory: async () => "free",
        listHolders: async () => ({ status: "unknown", reason: "RmGetList failed" }),
      }),
    ).resolves.toMatchObject({ status: "unknown" });
    await expect(
      inspectWindowsProcessOwnership(target, false, {
        readReparse: async () => ({ kind: "unknown", reason: "access denied" }),
      }),
    ).resolves.toMatchObject({ status: "unknown" });
  });

  it("treats a directory that refuses delete access as busy and never registers directories as files", async () => {
    const root = await fixture();
    const { target } = await buildTree(root);
    const registered: string[] = [];
    const result = await inspectWindowsProcessOwnership(target, false, {
      readReparse: reparseReader({ links: new Map([[join(target, "junction"), "dir"]]) }),
      isDirectory: async (path) => {
        const stats = await lstat(path);
        if (!stats.isSymbolicLink()) return stats.isDirectory();
        return stat(path).then(
          (target) => target.isDirectory(),
          () => false,
        );
      },
      probeDirectory: async (path) => (path === join(target, "nested") ? "busy" : "free"),
      listHolders: async (paths) => {
        registered.push(...paths);
        return { status: "complete", pids: [] };
      },
    });
    expect(result).toMatchObject({ status: "busy", matches: [{ path: join(target, "nested") }] });
    expect(registered).toEqual([]);

    const idle = await inspectWindowsProcessOwnership(target, false, {
      readReparse: reparseReader({ links: new Map([[join(target, "junction"), "dir"]]) }),
      isDirectory: async (path) => {
        const stats = await lstat(path);
        if (!stats.isSymbolicLink()) return stats.isDirectory();
        return stat(path).then(
          (target) => target.isDirectory(),
          () => false,
        );
      },
      probeDirectory: async () => "free",
      listHolders: async (paths) => {
        registered.push(...paths);
        return { status: "complete", pids: [] };
      },
    });
    expect(idle.status).toBe("idle");
    expect(registered).not.toContain(join(target, "junction"));
    expect(registered).not.toContain(target);
    expect(registered).not.toContain(join(target, "nested"));
  });
});

describe("Windows measurement", () => {
  it("never descends through a reparse point that looks like a directory", async () => {
    const root = await fixture();
    const { target } = await buildTree(root);
    const junction = join(target, "junction");
    const measured = await measurePath(
      target,
      { maxEntries: 1000 },
      {
        platform: "win32",
        readReparse: async (path) =>
          path === junction ? { kind: "name-surrogate", tag: 0xa0000003 } : { kind: "none" },
      },
    );
    expect(measured.symlinksSkipped).toBeGreaterThanOrEqual(1);
    expect(measured.bytes).toBe(Buffer.byteLength("built\n"));
  });

  it("counts unsupported reparse tags as special entries", async () => {
    const root = await fixture();
    const { target } = await buildTree(root);
    const cloud = join(target, "nested");
    const measured = await measurePath(
      target,
      { maxEntries: 1000 },
      {
        platform: "win32",
        readReparse: async (path) =>
          path === cloud ? { kind: "other-reparse", tag: 0x9000001a } : { kind: "none" },
      },
    );
    expect(measured.specialEntries).toBe(1);
  });
});
