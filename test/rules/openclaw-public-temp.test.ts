import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { executeStorageCommand, inventoryStorage } from "../../src/commands/storage.js";
import { parseStorageMounts } from "../../src/core/storage-mounts.js";

// The literal selector cannot point at a real test directory. Supply every
// observation in memory, including the simulated Darwin system ancestors.
const fs = vi.hoisted(() => ({ lstat: vi.fn(), opendir: vi.fn(), readFile: vi.fn() }));
vi.mock("node:fs/promises", async (load) => ({
  ...(await load<typeof import("node:fs/promises")>()),
  ...fs,
}));

const root = "/private/tmp";
const name = "openclaw-pr-anchor-v3.42.ab9tQX";
const child = root + "/" + name;
const dependencyMember = child + "/node_modules";
const options = { home: "/synthetic-home", prAnchorRoot: [root] };
const table = "system on / (apfs, local, read-only)\ndata on /System/Volumes/Data (apfs, local)";
const readMounts = async () => parseStorageMounts("darwin", table);
const deps = { platform: "darwin", readMounts } as const;
const now = 1_800_000_000_000;
const cutoff = BigInt(now - 48 * 3600_000) * 1_000_000n;
function directory(ino: bigint, uid: bigint, mode: bigint) {
  return {
    dev: 1n,
    ino,
    uid,
    gid: 1n,
    mode,
    mtimeNs: cutoff,
    ctimeNs: 1n,
    birthtimeNs: 1n,
    isDirectory: () => true,
    isFile: () => false,
    isSymbolicLink: () => false,
  };
}
const paths = new Map<string, ReturnType<typeof directory>>();
beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(now);
  vi.spyOn(process, "getuid").mockReturnValue(1001);
  vi.spyOn(process, "geteuid").mockReturnValue(1001);
  paths.set("/", directory(1n, 0n, 0o755n));
  paths.set("/private", directory(2n, 0n, 0o755n));
  paths.set(root, directory(3n, 0n, 0o1777n));
  paths.set(child, directory(4n, 1001n, 0o700n));
  fs.readFile.mockRejectedValue(Object.assign(new Error(), { code: "ENOENT" }));
  fs.lstat.mockImplementation(async (path: string) => {
    const metadata = paths.get(path);
    if (!metadata) throw Object.assign(new Error(), { code: "ENOENT" });
    return { ...metadata };
  });
  fs.opendir.mockImplementation(async (path: string) => {
    if (path !== root) throw new Error("unexpected descent");
    const names = [
      "unrelated",
      ...[...paths.keys()]
        .filter((p) => p.startsWith(root + "/") && !p.slice(root.length + 1).includes("/"))
        .map((p) => p.slice(root.length + 1)),
    ];
    return {
      read: async () =>
        names.length ? { name: names.shift(), isSymbolicLink: () => false } : null,
      close: async () => {},
    };
  });
});
afterEach(() => {
  paths.clear();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("counts only current-user direct anchors and never visits a payload or emits paths", async () => {
  const old = directory(5n, 1001n, 0o700n);
  old.mtimeNs--;
  paths.set(dependencyMember, directory(8n, 1001n, 0o700n));
  paths.set(root + "/openclaw-pr-anchor.bC3dE4", old);
  paths.set(root + "/openclaw-pr-anchor.23.Xyz123", directory(6n, 1002n, 0o700n));
  paths.set(root + "/openclaw-pr-anchor.11.abc123", directory(7n, 1001n, 0o1700n));
  paths.set(root + "/openclaw-pr-anchor.12.abc123", {
    ...old,
    isSymbolicLink: () => true,
    isDirectory: () => false,
  });
  const result = await inventoryStorage(options, deps);
  expect(result.data).toMatchObject({
    reportedMounts: [],
    entriesInspected: 7,
    prAnchors: {
      coverage: "direct-complete",
      excluded: 3,
      layouts: { legacy: 1, legacyPid: 0, v3: 1 },
      v3NodeModules: { directory: 1, symlink: 0, absent: 0, other: 0, unknown: 0 },
      directoryMtimeReview: { "older-than-48-hours": 1, "within-48-hours": 1 },
      liveHolders: "unverified",
      reclaimableBytes: null,
    },
  });
  expect(result.data.prAnchors?.measurement).toBeUndefined();
  for (const redact of [false, true]) {
    const json = await executeStorageCommand({ ...options, json: true, redact }, deps);
    const human = await executeStorageCommand({ ...options, redact }, deps);
    expect(JSON.parse(json).data.prAnchors).toEqual(result.data.prAnchors);
    expect(human).toContain("older than 48 hours 1");
    expect(human + json).not.toMatch(/ab9tQX|bC3dE4|Xyz123|private|Volumes|synthetic-home/);
  }
  expect((await inventoryStorage({ ...options, maxEntries: "1" }, deps)).data).toMatchObject({
    entriesInspected: 1,
    prAnchors: { coverage: "entry-limit", layouts: { v3: 0 } },
  });
  expect(fs.opendir.mock.calls.every(([p]) => p === root)).toBe(true);
  expect(fs.lstat).toHaveBeenCalledWith(dependencyMember, { bigint: true });
  expect(fs.lstat.mock.calls.every(([p]) => paths.has(p))).toBe(true);
});

it("rejects shared aliases, measurement, mixed selectors, and other platforms before inspection", async () => {
  for (const extra of [
    { prAnchorRoot: ["/tmp"] },
    { prAnchorRoot: ["/PRIVATE/TMP"] },
    { prAnchorRoot: ["/System/Volumes/Data/private/tmp"] },
    { prAnchorRoot: [root + "/"] },
    { measure: true },
    { prAnchorRoot: [root, child] },
    { repo: [child] },
    { crabboxRoot: [root] },
    { project: [child] },
    { rule: ["openclaw.pr-dependencies"] },
    { volume: [root] },
  ])
    await expect(inventoryStorage({ ...options, ...extra }, deps)).rejects.toThrow();
  await expect(inventoryStorage(options, { ...deps, platform: "linux" })).rejects.toThrow();
  expect(fs.lstat).not.toHaveBeenCalled();
  expect(fs.opendir).not.toHaveBeenCalled();
});

it("never opts in another sticky temp directory or an unrelated family", async () => {
  const other = "/other";
  paths.set(other, directory(8n, 0n, 0o1777n));
  const result = await inventoryStorage({ ...options, prAnchorRoot: [other] }, deps);
  expect(result.data.prAnchors?.coverage).toBe("unexpected-kind");
  const skipped = await inventoryStorage({ ...options, family: ["retained"] }, deps);
  expect(skipped.data.prAnchors).toBeUndefined();
  expect(fs.opendir).not.toHaveBeenCalled();
});

it("withholds ambiguous mounts and rejects privileged or mismatched identity", async () => {
  for (const extra of [
    "server on /private (nfs)",
    "other on /private/tmp (apfs)",
    "other on /System/Volumes/Data/private/tmp/" + name + " (autofs)",
    "other on /PRIVATE/TMP/" + name + " (smbfs)",
  ]) {
    const r = await inventoryStorage(options, {
      ...deps,
      readMounts: async () => parseStorageMounts("darwin", table + "\n" + extra),
    });
    expect(r.data.prAnchors?.coverage).toBe("mount-boundary");
    expect(JSON.stringify(r)).not.toContain(name);
  }
  for (const [real, effective] of [
    [0, 0],
    [1001, 0],
    [0, 1001],
  ] as const) {
    vi.mocked(process.getuid!).mockReturnValue(real);
    vi.mocked(process.geteuid!).mockReturnValue(effective);
    expect((await inventoryStorage(options, deps)).data.prAnchors?.layouts).toBeUndefined();
  }
  expect(fs.lstat).not.toHaveBeenCalled();
  expect(fs.opendir).not.toHaveBeenCalled();
});

it.each([
  ["/private", { isSymbolicLink: (): boolean => true }],
  ["/private", { mode: 0o777n }],
  [root, { uid: 1001n }],
  [root, { mode: 0o777n }],
  [root, { mode: 0o3777n }],
  [root, { dev: 2n }],
  [root, { isSymbolicLink: (): boolean => true }],
] as const)("blocks untrusted %s before listing", async (path, change) => {
  Object.assign(paths.get(path)!, change);
  expect((await inventoryStorage(options, deps)).data.prAnchors?.layouts).toBeUndefined();
  expect(fs.opendir).not.toHaveBeenCalled();
});

it("withholds counts if the shared parent changes during a child recheck", async () => {
  const inspect = fs.lstat.getMockImplementation()!;
  let mountReads = 0;
  fs.lstat.mockImplementation(async (path: string) => {
    if (mountReads === 2 && path === child) paths.get(root)!.mtimeNs++;
    return inspect(path);
  });
  const r = await inventoryStorage(options, {
    ...deps,
    readMounts: async () => {
      mountReads++;
      return readMounts();
    },
  });
  expect(r.data.prAnchors?.coverage).toBe("changed");
  expect(r.data.prAnchors?.layouts).toBeUndefined();
});

it.each(["/private", root, child, "mount"])(
  "withholds all counts on late drift at %s",
  async (path) => {
    let calls = 0;
    const r = await inventoryStorage(options, {
      ...deps,
      readMounts: async () => {
        if (++calls === 2) {
          if (path === "mount")
            return parseStorageMounts("darwin", table.replace("data", "replacement"));
          paths.get(path)!.uid++;
        }
        return readMounts();
      },
    });
    expect(r.data.prAnchors?.coverage).toBe("changed");
    expect(r.data.prAnchors?.layouts).toBeUndefined();
  },
);
