import * as fs from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it, vi } from "vitest";
import { executeStorageCommand, inventoryStorage } from "../../src/commands/storage.js";
import { storageRuleCatalog } from "../../src/commands/storage-rules.js";
import { parseStorageMounts } from "../../src/core/storage-mounts.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";

const local = parseStorageMounts("linux", "1 0 8:1 / / rw - ext4 /dev/example rw");
const aptPath = "var/cache/apt/archives";
const machine = "a".repeat(32);
const aptOther = [
  "lock",
  ".#tmp.deb",
  "..deb",
  "partial/app.deb",
  ".deb",
  "app.deb.part",
  "bad\nname.deb",
];
const pacmanOther = ["app.pkg.tar.zst.sig", "bad.pkg.tar.tmp", ".bad.pkg.tar.zst"];
const packages = ["app.pkg.tar.zst", "old.pkg.tar.xz"] as const;
const metadata = [
  "repo/repodata/repomd.xml",
  "app.rpm",
  "repo/packages/.temp.rpm",
  ".temp/packages/a.rpm",
];
const journalOther = ["other/system.journal", "system.journal.tmp", machine + "/.x.journal"];
const journals = [machine + "/system.journal", machine + ".test/user.journal~"] as const;
const dumps = ["core.app.42.zst", "core.app.xz", "core.app.lz4"] as const;
const dumpOther = ["core..zst", "core...zst", "core.app.part", "other.zst"];
const measured = [
  ["apt.archives", aptPath, ["app.deb"], aptOther],
  ["pacman.packages", "var/cache/pacman/pkg", packages, pacmanOther],
  ["dnf.cache", "var/cache/dnf", ["repo/packages/app.rpm"], metadata],
  ["systemd.journal", "var/log/journal", journals, journalOther],
  ["systemd.coredumps", "var/lib/systemd/coredump", dumps, dumpOther],
] as const;
const opaque = [
  ["flatpak.system", "var/lib/flatpak"],
  ["snapd.cache", "var/lib/snapd/cache"],
  ["snapd.snaps", "var/lib/snapd/snaps"],
] as const;

function fixture() {
  const root = fs.realpathSync(createFixtureDirectory(join(tmpdir(), "agentrinse-linux-")));
  const home = join(root, "home");
  const systemRoot = join(root, "system");
  fs.mkdirSync(home);
  const deps = { platform: "linux" as const, systemRoot, readMounts: async () => local };
  const options = { home, rule: ["apt.archives"], measure: true };
  return { deps, options, apt: join(systemRoot, aptPath) };
}

function put(path: string, data = "x") {
  fs.mkdirSync(dirname(path), { recursive: true });
  fs.writeFileSync(path, data);
  return path;
}

it("keeps system roots opaque unless a measurable Linux rule is named", async () => {
  const { deps, options } = fixture();
  const defaults = { home: options.home, measure: true };
  const roots = [...measured, ...opaque];
  for (const [, path] of roots) put(join(deps.systemRoot, path, "private"));
  const normal = await inventoryStorage(defaults, deps);
  expect(normal.data.areas.some((a) => a.path.startsWith(deps.systemRoot))).toBe(false);
  const system = await inventoryStorage({ ...defaults, system: true }, deps);
  expect(system.data.entriesInspected).toBe(0);
  const catalog = storageRuleCatalog().locations;
  const retained = { selection: "system", platform: "linux", scope: "retained" };
  for (const [id, path, files] of roots) {
    const area = system.data.areas.find((a) => a.rule === id);
    expect(area).toMatchObject({ path: join(deps.systemRoot, path), coverage: "stat-only" });
    expect(area).not.toHaveProperty("measurement");
    const entry = catalog.find((r) => r.id === id);
    expect(entry).toMatchObject({ ...retained, path: "/" + path, treeMeasurement: !!files });
  }
  const named = { ...defaults, rule: opaque.map(([id]) => id) };
  const unmeasured = { ...options, measure: false };
  for (const flags of [named, unmeasured]) {
    const { data } = await inventoryStorage(flags, deps);
    expect(data.entriesInspected).toBe(0);
    expect(data.areas).toHaveLength(flags.rule.length);
    expect(data.areas.every((a) => a.coverage === "stat-only" && !a.measurement)).toBe(true);
  }
  const darwin = { ...deps, platform: "darwin" as const };
  await expect(inventoryStorage(options, darwin)).rejects.toThrow("Unknown storage rule");
});

it("counts each inode once, withholding names and never classifying aliases", async () => {
  const { deps, options } = fixture();
  for (const [id, path, matches, others] of measured) {
    const root = join(deps.systemRoot, path);
    const add = (name: string, body: string) => fs.lstatSync(put(join(root, name), body));
    const good = matches.map((name, i) => add(name, i ? "ab" : "abc"));
    const rest = others.map((name) => add(name, "de"));
    const shared = matches[0].replace(/app|system/u, "shared");
    rest.push(add(shared, "shared"));
    fs.linkSync(join(root, shared), join(root, "alias"));
    fs.chmodSync(join(root, matches[0]), 0);
    const totals = (files: fs.Stats[]) => ({
      files: files.length,
      logicalBytes: String(files.reduce((n, f) => n + f.size, 0)),
      allocatedBytes: String(files.reduce((n, f) => n + f.blocks * 512, 0)),
    });
    const full = { extent: "complete", excluded: 0 };
    const linuxFiles = {
      ...full,
      classified: totals(good),
      unclassified: totals(rest),
      ...(id === "systemd.coredumps" ? { largestMatch: totals([good[0]!]) } : {}),
    };
    const args = { ...options, rule: [id], redact: true };
    const json = await executeStorageCommand({ ...args, json: true }, deps);
    const { data, status } = JSON.parse(json);
    expect(status, id).toBe("ok");
    expect(data.reclaimableBytes).toBeNull();
    expect(data.areas[0].measurement, id).toEqual({
      ...full,
      fileBytes: totals([...good, ...rest]),
      linuxFiles,
    });
    const human = await executeStorageCommand(args, deps);
    expect(human).toContain(id + " filenames  complete");
    if (id === "systemd.coredumps") {
      expect(human).toContain("largest revalidated filename match");
      fs.symlinkSync(options.home, join(root, "linked"));
      const partial = (await inventoryStorage(args, deps)).data.areas[0]?.measurement?.linuxFiles;
      expect(partial?.extent).toBe("lower-bound");
      expect(partial).not.toHaveProperty("largestMatch");
    }
    expect(human).toContain("\n  classified  " + good.length + " files");
    expect(human).toContain("\n  unclassified  " + rest.length + " files");
    expect(human + json).not.toMatch(/shared\.|app\.|alias|system\.journal~/u);
  }
});

it("rechecks every leaf without walking the same ancestors for each file", async () => {
  const { apt, options, deps } = fixture();
  for (let i = 0; i < 64; i++) put(join(apt, i + ".deb"));
  const stat = vi.spyOn(fsp, "lstat");
  syncBuiltinESMExports();
  try {
    const { data } = await inventoryStorage(options, deps);
    expect(data.areas[0]?.measurement?.fileBytes?.files).toBe(64);
    const paths = stat.mock.calls.map(([path]) => path);
    expect(paths.filter((p) => p === apt).length).toBeLessThan(16);
    expect(paths.filter((p) => String(p).endsWith(".deb"))).toHaveLength(128);
  } finally {
    stat.mockRestore();
    syncBuiltinESMExports();
  }
});

it("ranks dumps by allocated blocks before logical size and omits an empty maximum", async () => {
  const { deps, options } = fixture();
  const root = join(deps.systemRoot, "var/lib/systemd/coredump");
  const read = async () =>
    (await inventoryStorage({ ...options, rule: ["systemd.coredumps"] }, deps)).data.areas[0]
      ?.measurement?.linuxFiles;
  put(join(root, "core...zst"));
  expect(await read()).not.toHaveProperty("largestMatch");
  fs.truncateSync(put(join(root, "core.sparse.zst"), ""), 1024 * 1024);
  const full = fs.statSync(put(join(root, "core.full.zst"), "x".repeat(65536)));
  const sparse = fs.statSync(join(root, "core.sparse.zst"));
  const winner = full.blocks > sparse.blocks ? full : sparse;
  expect((await read())?.largestMatch?.logicalBytes).toBe(String(winner.size));
});

it("does not traverse absent, malformed or linked paths", async () => {
  const { apt, options, deps } = fixture();
  async function check(coverage: string) {
    const { data } = await inventoryStorage(options, deps);
    expect(data.entriesInspected).toBe(0);
    expect(data.areas[0]?.coverage).toBe(coverage);
    expect(data.areas[0]?.measurement).toEqual({ extent: "unknown" });
  }
  await check("missing");
  put(apt);
  await check("unexpected-kind");
  put(join(options.home, "outside.deb"));
  for (const path of [apt, dirname(apt)]) {
    fs.renameSync(path, path + "-saved");
    fs.symlinkSync(options.home, path, "dir");
    await check("linked");
  }
});

it.skipIf(process.getuid?.() === 0)("withholds unreadable totals", async ({ onTestFinished }) => {
  const { apt, options, deps } = fixture();
  put(join(apt, "hidden.deb"));
  const partial = join(apt, "partial");
  fs.mkdirSync(partial, { mode: 0 });
  try {
    const { data } = await inventoryStorage(options, deps);
    expect(data.areas[0]?.measurement).toMatchObject({
      extent: "lower-bound",
      excluded: 1,
      reason: "unavailable",
      linuxFiles: { classified: { files: 1 } },
    });
  } finally {
    fs.chmodSync(partial, 0o700);
  }
  fs.chmodSync(apt, 0);
  onTestFinished(() => fs.chmodSync(apt, 0o700));
  const { data, status } = await inventoryStorage(options, deps);
  expect(status).toBe("degraded");
  expect(data.areas[0]?.measurement).not.toHaveProperty("fileBytes");
  expect(data.areas[0]?.measurement?.linuxFiles).toEqual({ extent: "unknown" });
});

it("skips linked, protected and mounted content and shares the budget", async () => {
  const { apt, options, deps } = fixture();
  const mounted = join(apt, "mounted");
  put(join(mounted, "package.deb"));
  put(join(apt, "sessions/state"));
  fs.symlinkSync(options.home, join(apt, "linked"), "dir");
  fs.symlinkSync(put(join(options.home, "other.deb")), join(apt, "other.deb"));
  put(join(apt, "one.deb"), "abc");
  const readMounts = async () => [...local, { ...local[0]!, path: mounted }];
  const { data, status } = await inventoryStorage(options, { ...deps, readMounts });
  expect(status).toBe("degraded");
  expect(data.entriesInspected).toBe(5);
  const lower = { extent: "lower-bound", excluded: 4 };
  const linuxFiles = { ...lower, classified: { files: 1 }, unclassified: { files: 0 } };
  const fileBytes = { files: 1, logicalBytes: "3" };
  expect(data.areas[0]?.measurement).toMatchObject({ ...lower, fileBytes, linuxFiles });
  put(join(deps.systemRoot, "var/log/journal/system.journal"));
  const rule = ["apt.archives", "systemd.journal"];
  const limited = await inventoryStorage({ ...options, rule, maxEntries: "1" }, deps);
  expect(limited.data.entriesInspected).toBe(1);
  const cap = (extent: string) => ({ reason: "entry-limit", linuxFiles: { extent } });
  const measurements = limited.data.areas.map((a) => a.measurement);
  expect(measurements).toMatchObject([cap("lower-bound"), cap("unknown")]);
});

it("discards measurements on revalidation failure", async () => {
  const changes = ["dump", "grow", "missing", "link", "alias", "mount", "unavailable", "root"];
  for (const change of changes) {
    const { apt, options, deps } = fixture();
    const dump = change === "dump";
    const file = put(
      dump
        ? join(deps.systemRoot, "var/lib/systemd/coredump/core.private.zst")
        : join(apt, "one.deb"),
    );
    if (dump) options.rule = ["systemd.coredumps"];
    let calls = 0;
    const readMounts = async () => {
      if (!calls++) return local;
      if (change === "unavailable") return;
      if (change === "mount") return [...local, { ...local[0]!, path: file }];
      if (dump || change === "grow") fs.appendFileSync(file, "more");
      if (change === "alias") fs.linkSync(file, join(options.home, "alias"));
      if (change === "root") fs.chmodSync(apt, fs.statSync(apt).mode ^ 0o010);
      if (change === "missing" || change === "link") fs.renameSync(file, file + ".saved");
      if (change === "link") fs.symlinkSync(file + ".saved", file);
      return local;
    };
    const { data, status } = await inventoryStorage(options, { ...deps, readMounts });
    expect(status, change).toBe("degraded");
    const reason = change === "unavailable" ? "unavailable" : "changed";
    expect(data.areas[0]?.coverage, change).toBe(reason);
    const unknown = { extent: "unknown" };
    expect(data.areas[0]?.measurement, change).toEqual({ ...unknown, reason, linuxFiles: unknown });
  }
});
