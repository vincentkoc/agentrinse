import { chmod, link, mkdir, realpath, rename, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { executeStorageCommand, inventoryStorage } from "../../src/commands/storage.js";
import { parseStorageMounts } from "../../src/core/storage-mounts.js";
import { buildProgram } from "../../src/main.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";

const table = "1 0 8:1 / / rw - ext4 /dev/example rw";
const deps = { readMounts: async () => parseStorageMounts("linux", table) };
const legacy = "openclaw-pr-anchor.q3Km9p";
const pid = "openclaw-pr-anchor.77.123456";
const v3 = "openclaw-pr-anchor-v3.42.DX193Y";

async function fixture() {
  const home = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-anchor-")));
  const root = join(home, "custom-temp");
  await mkdir(root, { mode: 0o700 });
  const options = { home, prAnchorRoot: [root] };
  return { home, root, options };
}

async function anchor(root: string, name: string) {
  const dir = join(root, name);
  await mkdir(dir, { mode: 0o700 });
  await mkdir(join(dir, "scripts"), { mode: 0o700 });
  await writeFile(join(dir, "scripts/pr"), "pr", { mode: 0o700 });
  const recent = new Date(Date.now() - 60_000);
  await utimes(dir, recent, recent);
  return dir;
}

it("only selects the three direct mktemp shapes on an explicitly requested root", async () => {
  const { home, root, options } = await fixture();
  const old = await anchor(root, legacy);
  await utimes(old, 1, 1);
  await anchor(root, pid);
  await anchor(root, v3);
  for (const wrong of [
    "openclaw-pr-git.123456",
    "openclaw-pr-anchor.0.123456",
    legacy + "7",
    legacy + ".old",
    "openclaw-pr-anchor-v3.abcdef",
    "nested",
  ])
    await mkdir(join(root, wrong));
  await anchor(join(root, "nested"), legacy);
  const result = await inventoryStorage(options, deps);
  expect(result.status).toBe("ok");
  expect(result.data).toMatchObject({
    entriesInspected: 10,
    areas: [],
    crabbox: [],
    prAnchors: {
      coverage: "direct-complete",
      layouts: { legacy: 1, legacyPid: 1, v3: 1 },
      v3NodeModules: { directory: 0, symlink: 0, absent: 1, other: 0, unknown: 0 },
      directoryMtimeReview: { "older-than-48-hours": 1, "within-48-hours": 2 },
      liveHolders: "unverified",
      reclaimableBytes: null,
    },
  });
  expect(result.data.prDependencies).toBeUndefined();
  expect(result.data.prAnchors?.measurement).toBeUndefined();
  for (const scope of [
    { home },
    { home, family: ["openclaw"] },
    { ...options, family: ["retained"] },
    { home, at: ["runtime.temp=" + root], measure: true },
  ]) {
    const other = await inventoryStorage(scope, deps);
    expect(other.data.prAnchors).toBeUndefined();
    if ("at" in scope) expect(other.data.entriesInspected).toBe(0);
  }
  const command = buildProgram().commands.find((c) => c.name() === "storage")!;
  expect(command.helpInformation()).toContain("--pr-anchor-root");
});

it("counts only the immediate v3 node_modules member type", async () => {
  const { home, root, options } = await fixture();
  const [physical, linked, other, , olderLayout] = await Promise.all([
    anchor(root, v3),
    anchor(root, "openclaw-pr-anchor-v3.43.abcdef"),
    anchor(root, "openclaw-pr-anchor-v3.44.qwerty"),
    anchor(root, "openclaw-pr-anchor-v3.45.asdfgh"),
    anchor(root, legacy),
  ]);
  await mkdir(join(physical, "node_modules"));
  await writeFile(join(physical, "node_modules/dependency-file"), "excluded dependency");
  await symlink(join(home, "missing-donor"), join(linked, "node_modules"), "dir");
  await writeFile(join(other, "node_modules"), "other member");
  await mkdir(join(olderLayout, "node_modules"));

  const result = await inventoryStorage(options, deps);
  const counts = { directory: 1, symlink: 1, absent: 1, other: 1, unknown: 0 };
  expect(result.status).toBe("ok");
  expect(result.data.entriesInspected).toBe(9);
  expect(result.data.prAnchors?.v3NodeModules).toEqual(counts);
  expect(JSON.stringify(result.data.prAnchors)).not.toMatch(
    /missing-donor|dependency-file|DX193Y/u,
  );
  expect(await executeStorageCommand(options, deps)).toContain(
    "v3 node_modules directory 1  symlink 1  absent 1  other 1  unknown 0",
  );
  const measured = await inventoryStorage({ ...options, measure: true }, deps);
  expect(measured.data.prAnchors?.v3NodeModules).toEqual(counts);
  expect(measured.data.prAnchors?.measurement?.fileBytes).toMatchObject({
    files: 5,
    logicalBytes: "10",
  });
});

it("charges one shared entry for each attempted v3 member lookup", async () => {
  const { root, options } = await fixture();
  await anchor(root, v3);
  await anchor(root, "openclaw-pr-anchor-v3.43.abcdef");
  for (const maximum of [2, 3, 4]) {
    const observed = maximum - 2;
    const result = await inventoryStorage({ ...options, maxEntries: String(maximum) }, deps);
    expect(result.data.entriesInspected).toBe(maximum);
    expect(result.status).toBe(observed === 2 ? "ok" : "degraded");
    expect(result.data.prAnchors).toMatchObject({
      coverage: observed === 2 ? "direct-complete" : "entry-limit",
      layouts: { v3: 2 },
      v3NodeModules: {
        directory: 0,
        symlink: 0,
        absent: observed,
        other: 0,
        unknown: 2 - observed,
      },
    });
  }
});

it("withholds the v3 counts when the member changes before revalidation", async () => {
  const { root, options } = await fixture();
  const dir = await anchor(root, v3);
  await mkdir(join(dir, "node_modules"));
  let observations = 0;
  const result = await inventoryStorage(options, {
    readMounts: async () => {
      if (observations++ > 0) await rename(join(dir, "node_modules"), join(dir, "replacement"));
      return deps.readMounts();
    },
  });
  expect(result.data.prAnchors?.coverage).toBe("changed");
  expect(result.data.prAnchors?.v3NodeModules).toBeUndefined();
});

it("reports only aggregate source metadata, deduplicating inodes across roots", async () => {
  const { home, root } = await fixture();
  const second = join(home, "elsewhere");
  await mkdir(second, { mode: 0o700 });
  const a = await anchor(root, legacy);
  const b = await anchor(second, v3);
  await mkdir(join(a, "src"), { mode: 0o700 });
  await writeFile(join(a, "src/private-file"), "123", { mode: 0o600 });
  await link(join(a, "src/private-file"), join(b, "scripts/copy"));
  await writeFile(join(a, "package.json"), "not read");
  for (const hidden of ["node_modules", "src/sessions", "src/.git", "scripts/node_modules"]) {
    await mkdir(join(a, hidden));
    await writeFile(join(a, hidden, "sensitive"), "withheld");
  }
  await symlink(join(a, "node_modules"), join(b, "packages"), "dir");
  await utimes(a, 1, 1);
  await utimes(b, 1, 1);
  const options = { home, prAnchorRoot: [root, second, root], measure: true };
  const result = await inventoryStorage(options, deps);
  expect(result).toMatchObject({
    status: "degraded",
    data: {
      reclaimableBytes: null,
      prAnchors: {
        layouts: { legacy: 1, legacyPid: 0, v3: 1 },
        measurement: {
          extent: "lower-bound",
          anchorsObserved: 2,
          fileBytes: { files: 3, logicalBytes: "7" },
        },
      },
    },
  });
  for (const redact of [false, true]) {
    const json = await executeStorageCommand({ ...options, json: true, redact }, deps);
    const human = await executeStorageCommand({ ...options, redact }, deps);
    expect(JSON.parse(json).data.prAnchors).toEqual(result.data.prAnchors);
    expect(human).toContain("lower bound");
    expect(human).toContain("7 logical");
    expect(human + json).not.toContain(home);
    expect(human + json).not.toMatch(/DX193Y|q3Km9p|private-file|sensitive|elsewhere/);
  }
});

it("withholds aliases, checkouts, suspect modes, missing and linked markers", async () => {
  const { root, options } = await fixture();
  const a = await anchor(root, legacy);
  await chmod(a, 0o755);
  const b = await anchor(root, pid);
  await mkdir(join(b, ".git"));
  await symlink(b, join(root, v3), "dir");
  const c = await anchor(root, "openclaw-pr-anchor.abc123");
  await rename(join(c, "scripts/pr"), join(c, "scripts/real"));
  await symlink(join(c, "scripts/real"), join(c, "scripts/pr"));
  await mkdir(join(root, "openclaw-pr-anchor.z9kH4q"), { mode: 0o700 });
  const { data } = await inventoryStorage({ ...options, measure: true }, deps);
  expect(data.prAnchors).toMatchObject({
    excluded: 5,
    measurement: { anchorsObserved: 0, fileBytes: { files: 0 } },
  });
  const alias = root + "-alias";
  await symlink(root, alias, "dir");
  expect(
    (await inventoryStorage({ ...options, prAnchorRoot: [alias] }, deps)).data.prAnchors?.coverage,
  ).toBe("linked");
});

it("charges shared budget before measuring any anchor and includes nonmatches and marker checks", async () => {
  const { root, options } = await fixture();
  await anchor(root, legacy);
  await anchor(root, pid);
  await mkdir(join(root, "other"));
  for (const limit of [1, 3, 4, 5, 6, 9]) {
    const r = await inventoryStorage(
      { ...options, measure: true, maxEntries: String(limit) },
      deps,
    );
    expect(r.data.entriesInspected).toBe(limit);
    expect(r.data.prAnchors?.coverage).toBe(limit < 3 ? "entry-limit" : "direct-complete");
    expect(r.data.prAnchors?.measurement?.fileBytes.files).toBe(limit < 6 ? 0 : limit < 9 ? 1 : 2);
    expect(r.data.prAnchors?.measurement?.reason).toBe(limit < 9 ? "entry-limit" : undefined);
  }
});

it("rejects protected or overbroad selectors and requires stable local mount coverage", async () => {
  const { home, root, options } = await fixture();
  for (const path of [
    "relative",
    home,
    join(home, ".codex", "worktrees"),
    join(home, ".ssh"),
    join(home, "sessions"),
  ]) {
    await expect(inventoryStorage({ home, prAnchorRoot: [path] }, deps)).rejects.toThrow();
  }
  await expect(
    inventoryStorage({ home, prAnchorRoot: Array.from({ length: 65 }, (_, i) => root + i) }, deps),
  ).rejects.toThrow(/64/);
  const a = await anchor(root, v3);
  const nested = join(a, "scripts");
  const mounted = async () =>
    parseStorageMounts("linux", table + "\n2 1 8:2 / " + nested + " rw - apfs /dev/other rw");
  const withheld = await inventoryStorage(
    { ...options, measure: true },
    { platform: "linux", readMounts: mounted },
  );
  expect(withheld.data.prAnchors?.measurement?.anchorsObserved).toBe(0);
  expect(JSON.stringify(withheld)).not.toContain(nested);
  for (const change of ["mount", "binding", "unknown"]) {
    let calls = 0;
    const result = await inventoryStorage(
      { ...options, measure: true },
      {
        platform: "linux",
        readMounts: async () => {
          if (!calls++) return deps.readMounts();
          if (change === "mount") return mounted();
          if (change === "unknown") return undefined;
          await rename(nested, join(a, "replaced"));
          await mkdir(nested);
          return deps.readMounts();
        },
      },
    );
    expect(result.status).toBe("degraded");
    expect(result.data.prAnchors?.coverage).toBe(change === "unknown" ? "unavailable" : "changed");
    expect(result.data.prAnchors?.measurement).toBeUndefined();
  }
});

it("withholds Darwin anchor observations across aliased mount boundaries", async () => {
  const { root, options } = await fixture();
  const dir = await anchor(root, v3);
  const nested = join(dir, "src", "child");
  await mkdir(nested, { recursive: true });
  await writeFile(join(nested, "payload"), "sample");
  const local = "/dev/root on / (apfs)\n/dev/data on /System/Volumes/Data (apfs)";
  const mounted = `${local}\nmap on /System/Volumes/Data${nested.toUpperCase()} (autofs)`;
  const measure = { ...options, measure: true };
  const initial = await inventoryStorage(measure, {
    platform: "darwin",
    readMounts: async () => parseStorageMounts("darwin", mounted),
  });
  expect(initial.data.entriesInspected).toBe(0);
  expect(initial.data.prAnchors?.coverage).toBe("mount-boundary");
  expect(initial.data.prAnchors?.measurement).toBeUndefined();

  const count = await inventoryStorage(options, {
    platform: "darwin",
    readMounts: async () => parseStorageMounts("darwin", mounted),
  });
  expect(count.data.prAnchors).toMatchObject({ coverage: "direct-complete", layouts: { v3: 1 } });
  const direct = await inventoryStorage(options, {
    platform: "darwin",
    readMounts: async () =>
      parseStorageMounts("darwin", `${local}\nmap on /System/Volumes/Data${dir} (autofs)`),
  });
  expect(direct.data.prAnchors?.coverage).toBe("mount-boundary");
  const member = await inventoryStorage(options, {
    platform: "darwin",
    readMounts: async () =>
      parseStorageMounts(
        "darwin",
        `${local}\nmap on /System/Volumes/Data${join(dir, "node_modules").toUpperCase()} (autofs)`,
      ),
  });
  expect(member.data.prAnchors?.coverage).toBe("mount-boundary");
  expect(member.data.prAnchors?.v3NodeModules).toBeUndefined();

  let probes = 0;
  const changed = await inventoryStorage(measure, {
    platform: "darwin",
    readMounts: async () => parseStorageMounts("darwin", probes++ ? mounted : local),
  });
  expect(changed.data.prAnchors?.coverage).toBe("changed");
  expect(changed.data.prAnchors?.measurement).toBeUndefined();
});

it("blocks retained roots, descendants and overlapping explicit areas before probing", async () => {
  const { home, root, options } = await fixture();
  let probes = 0;
  const readMounts = async () => {
    probes++;
    return deps.readMounts();
  };
  for (const [platform, relative] of [
    ["linux", ".jupyter/runtime"],
    ["linux", ".azure/logs"],
    ["linux", ".local/share/Trash"],
    ["linux", ".local/state/agentrinse/quarantine"],
    ["darwin", ".AZURE/Logs"],
    ["darwin", ".JUPYTER/runtime"],
    ["darwin", "Library/Application Support/Crabbox"],
  ] as const) {
    const path = join(home, relative);
    await mkdir(path, { recursive: true });
    for (const parent of [path, join(path, "nested")]) {
      await expect(
        inventoryStorage(
          { home, family: ["openclaw"], prAnchorRoot: [root, parent], measure: true },
          { platform, readMounts },
        ),
      ).rejects.toThrow(/retained storage/);
    }
  }
  await expect(
    inventoryStorage(
      { ...options, prAnchorRoot: ["/system/volumes/DATA" + join(home, ".jupyter/runtime")] },
      { platform: "darwin", readMounts },
    ),
  ).rejects.toThrow(/physical temporary directory/);
  const systemRoot = join(home, "system");
  await expect(
    inventoryStorage(
      { home, prAnchorRoot: [join(systemRoot, "Library/UPDATES/child")] },
      { platform: "darwin", systemRoot, readMounts },
    ),
  ).rejects.toThrow(/retained storage/);
  for (const explicit of [
    { retainedRoot: [root] },
    { retainedRoot: ["/System/Volumes/Data" + root] },
    { at: ["runtime.recovery=" + join(root, legacy, "scripts")] },
    { project: [root], prAnchorRoot: [join(root, "vendor", "child")] },
    {
      at: ["runtime.temp=" + join(home, "café")],
      prAnchorRoot: [join(home, "cafe\u0301", "child")],
    },
  ]) {
    await expect(
      inventoryStorage({ ...options, ...explicit }, { platform: "darwin", readMounts }),
    ).rejects.toThrow(/retained storage/);
  }
  expect(probes).toBe(0);
});

it("rejects linked ancestors and special bits but accepts a dedicated temp sibling", async () => {
  const { home, options } = await fixture();
  const retained = join(home, ".jupyter/runtime");
  const root = join(home, ".jupyter/runtime-temp");
  await mkdir(join(retained, "nested"), { recursive: true });
  await symlink(retained, join(home, "alias"), "dir");
  const linked = await inventoryStorage(
    { ...options, prAnchorRoot: [join(home, "alias/nested")] },
    deps,
  );
  expect(linked.data.entriesInspected).toBe(0);
  expect(linked.data.prAnchors?.coverage).toBe("linked");
  await mkdir(root, { mode: 0o700 });
  const sticky = await anchor(root, legacy);
  await chmod(sticky, 0o1700);
  await anchor(root, pid);
  const { data } = await inventoryStorage(
    { ...options, prAnchorRoot: [root], measure: true },
    deps,
  );
  expect(data.prAnchors).toMatchObject({
    layouts: { legacy: 0, legacyPid: 1 },
    excluded: 1,
    measurement: { anchorsObserved: 1 },
  });
});

it("degrades for later temp parent churn but withholds on replacement", async () => {
  const { root, options } = await fixture();
  await anchor(root, v3);
  for (const replace of [false, true]) {
    let calls = 0;
    const result = await inventoryStorage(
      { ...options, measure: true },
      {
        readMounts: async () => {
          if (calls++) {
            if (replace) {
              await rename(root, root + "-old");
              await mkdir(root, { mode: 0o700 });
              await rename(join(root + "-old", v3), join(root, v3));
            } else {
              await writeFile(join(root, "unrelated"), "");
              // Backdating mtime before creation also changes the birth time on APFS.
              const later = new Date(Date.now() + 60_000);
              await utimes(root, later, later);
            }
          }
          return deps.readMounts();
        },
      },
    );
    expect(result.status).toBe("degraded");
    const report = result.data.prAnchors;
    if (replace) {
      expect(report?.coverage).toBe("changed");
      expect(report?.layouts).toBeUndefined();
      expect(report?.measurement).toBeUndefined();
    } else {
      expect(report).toMatchObject({
        coverage: "parent-churn",
        layouts: { v3: 1 },
        measurement: { anchorsObserved: 1 },
      });
    }
  }
});
