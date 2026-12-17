import { createHash, randomUUID } from "node:crypto";
import {
  appendFile,
  link,
  lstat,
  mkdir,
  realpath,
  rename,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import * as storageObservation from "../../src/core/storage-observation.js";
import { directStorageEntries } from "../../src/core/storage-observation.js";
import { formatStorageReport } from "../../src/commands/storage-output.js";
import { measureCacheTree } from "../../src/core/storage-measurement.js";
import { collectPackStorage } from "../../src/rules/git/pack-storage.js";
import { currentStagingIdentity } from "../../src/rules/openclaw/crabbox-identity.js";
import { discoverCrabboxStorage } from "../../src/rules/openclaw/crabbox-storage.js";
import { inventoryStorage, executeStorageCommand } from "../../src/commands/storage.js";
import { parseStorageMounts } from "../../src/core/storage-mounts.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";

const local = parseStorageMounts("linux", "1 0 8:1 / / rw - ext4 /dev/example rw");
const deps = { platform: "linux" as const, readMounts: async () => local };
async function fixture() {
  return realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-storage-native-")));
}
async function collectCrabboxStorage(...args: Parameters<typeof discoverCrabboxStorage>) {
  return (await discoverCrabboxStorage(...args))();
}

it("measures default Go proxy artifacts only with an explicit rule", async () => {
  const home = await fixture();
  const modules = join(home, "go/pkg/mod");
  const downloads = join(modules, "cache/download");
  const versionDir = join(downloads, "example.org/example", "@v");
  const extracted = join(modules, "example.org/example@v1.0.0");
  await mkdir(versionDir, { recursive: true });
  await mkdir(extracted, { recursive: true });
  await writeFile(join(versionDir, "v1.0.0.zip"), "zip");
  await writeFile(join(versionDir, "v1.0.0.ziphash"), "hash");
  await writeFile(join(extracted, "example.go"), "package example");

  const defaultAudit = await inventoryStorage({ home, measure: true }, deps);
  expect(defaultAudit.data.areas).not.toContainEqual(
    expect.objectContaining({ rule: "go.module-downloads" }),
  );
  const selected = await inventoryStorage(
    { home, rule: ["go.module-downloads"], measure: true },
    deps,
  );
  expect(selected.data.areas).toMatchObject([
    {
      rule: "go.module-downloads",
      path: downloads,
      measurement: { extent: "complete", fileBytes: { files: 2, logicalBytes: "7" } },
    },
  ]);
  expect(selected.data.reclaimableBytes).toBeNull();

  const capped = await inventoryStorage(
    { home, rule: ["go.module-downloads"], measure: true, maxEntries: "2" },
    deps,
  );
  expect(capped.status).toBe("degraded");
  expect(capped.data.entriesInspected).toBe(2);
  expect(capped.data.areas[0]?.measurement?.reason).toBe("entry-limit");
});

async function gitOwner(path: string) {
  const common = join(path, ".git"),
    pack = join(common, "objects", "pack");
  await mkdir(pack, { recursive: true });
  await writeFile(join(common, "HEAD"), "ref: refs/heads/main\n");
  return pack;
}

it("omits a singleton temporary Git pack that grows after listing", async () => {
  const home = await fixture();
  const repo = join(home, "repo");
  const pack = await gitOwner(repo);
  const growing = join(pack, "tmp_pack_growing");
  await writeFile(growing, "before");
  await writeFile(join(pack, "tmp_idx_stable"), "ok");
  const list = directStorageEntries;
  const spy = vi
    .spyOn(storageObservation, "directStorageEntries")
    .mockImplementation(async (...args) => {
      const rows = await list(...args);
      if (args[0] === pack) await appendFile(growing, "more");
      return rows;
    });
  try {
    const { status, data } = await inventoryStorage(
      { home, family: ["git"], repo: [repo], maxEntries: "2" },
      deps,
    );
    expect(status).toBe("degraded");
    expect(data.entriesInspected).toBe(2);
    const stable = { "temporary-index-name": { files: 1, logicalBytes: "2" } };
    expect(data.gitPacks).toMatchObject({
      byKind: stable,
      uniqueDirectFiles: { files: 1, logicalBytes: "2" },
      changedFilesOmitted: 1,
      reclaimableBytes: null,
    });
    expect(data.gitPacks.byKind).not.toHaveProperty("temporary-pack-name");
    expect(data.gitPacks.repositories[0]).toMatchObject({
      coverage: "changed",
      changedNamesOmitted: 1,
    });
    expect(data.gitPacks.repositories[0]?.observedByKind).toEqual({
      "temporary-index-name": data.gitPacks.byKind["temporary-index-name"],
    });
    expect(formatStorageReport(data, status)).toContain("1 changed names omitted");
  } finally {
    spy.mockRestore();
  }
});

it.each(["between listings", "after both listings", "after both listings with temporary first"])(
  "omits pack aliases in every Git owner when the inode grows %s",
  async (when) => {
    const home = await fixture();
    const a = join(home, "repo-a"),
      b = join(home, "repo-b");
    const packA = await gitOwner(a),
      packB = await gitOwner(b);
    const temporaryFirst = when === "after both listings with temporary first";
    const growing = join(temporaryFirst ? packA : packB, "tmp_pack_alias");
    const ordinary = join(temporaryFirst ? packB : packA, `pack-${"a".repeat(40)}.pack`);
    await writeFile(growing, "before");
    await link(growing, ordinary);
    await writeFile(join(packB, "tmp_idx_stable"), "ok");
    const list = directStorageEntries;
    const growAt = when === "between listings" ? packA : packB;
    const spy = vi
      .spyOn(storageObservation, "directStorageEntries")
      .mockImplementation(async (...args) => {
        const rows = await list(...args);
        if (args[0] === growAt) await appendFile(growing, "more");
        return rows;
      });
    try {
      const { status, data } = await inventoryStorage(
        { home, family: ["git"], repo: [a, b] },
        deps,
      );
      const report = data.gitPacks;
      expect(status).toBe("degraded");
      expect(report).toMatchObject({
        changedFilesOmitted: 1,
        repeatedFiles: 1,
        uniqueDirectFiles: { files: 1, logicalBytes: "2" },
        reclaimableBytes: null,
      });
      expect(report.repositories.map((r) => [r.coverage, r.changedNamesOmitted])).toEqual([
        ["changed", 1],
        ["changed", 1],
      ]);
      expect(report.repositories.map((r) => Object.keys(r.observedByKind ?? {}))).toEqual([
        [],
        ["temporary-index-name"],
      ]);
    } finally {
      spy.mockRestore();
    }
  },
);

it("omits names from a replaced pack directory and retains an independently listed alias", async () => {
  const home = await fixture();
  const repo = join(home, "repo-a");
  const stableRepo = join(home, "repo-b");
  const pack = await gitOwner(repo);
  const stablePack = await gitOwner(stableRepo);
  await writeFile(join(pack, "tmp_pack_original"), "bytes");
  await writeFile(join(pack, `pack-${"a".repeat(40)}.pack`), "ordinary");
  const shared = join(pack, "opaque");
  await writeFile(shared, "retained");
  await link(shared, join(stablePack, `pack-${"b".repeat(40)}.pack`));
  const moved = join(home, "moved");
  const report = await collectPackStorage(
    [repo, stableRepo],
    local,
    { remaining: 4 },
    async (...args) => {
      const rows = await directStorageEntries(...args);
      if (args[0] === pack) {
        await rename(pack, moved);
        await symlink(moved, pack);
      }
      return rows;
    },
  );
  expect(report).toMatchObject({
    changedFilesOmitted: 2,
    uniqueDirectFiles: { files: 1, logicalBytes: "8" },
    reclaimableBytes: null,
  });
  expect(Object.keys(report.byKind)).toEqual(["pack"]);
  expect(report.repositories[0]).toMatchObject({ coverage: "changed", changedNamesOmitted: 3 });
  expect(report.repositories[0]?.observedByKind).toEqual({});
  expect(report.repositories[1]).toMatchObject({
    coverage: "direct-complete",
    observedByKind: { pack: { files: 1, logicalBytes: "8" } },
  });
  expect(report.repositories[1]).not.toHaveProperty("changedNamesOmitted");
});

it("accounts pack names per durable owner and deduplicates global files and common directories", async () => {
  const home = await fixture(),
    a = join(home, "first repo"),
    b = join(home, "other"),
    x = await gitOwner(a),
    y = await gitOwner(b);
  const normal = "pack-" + "a".repeat(40);
  for (const name of [
    normal + ".pack",
    normal + ".idx",
    "tmp_pack_123",
    "tmp_idx_123",
    "tmp-other",
    "other",
  ])
    await writeFile(join(x, name), "ab");
  await link(join(x, normal + ".pack"), join(y, normal + ".pack"));
  await link(join(x, "tmp-other"), join(y, "renamed"));
  await symlink(join(x, "other"), join(x, "unknown-alias"));
  await mkdir(join(x, "nested"));
  const linked = join(home, "linked");
  await mkdir(linked);
  await writeFile(join(linked, ".git"), "gitdir: /private/unknown");
  const result = await inventoryStorage(
    { home, family: ["git"], repo: [a, join(a, ".git"), b, linked] },
    deps,
  );
  expect(result.data.gitPacks).toMatchObject({
    commonStores: 2,
    repeatedFiles: 2,
    ambiguousFiles: 1,
    uniqueDirectFiles: { files: 6, logicalBytes: "12" },
    byKind: {
      pack: { files: 1, logicalBytes: "2" },
      index: { files: 1 },
      "temporary-pack-name": { files: 1 },
      "temporary-index-name": { files: 1 },
      "ambiguous-identity": { files: 1 },
    },
    reclaimableBytes: null,
  });
  expect(result.data.gitPacks.repositories.map((r) => r.coverage)).toContain("duplicate-store");
  expect(result.data.gitPacks.repositories.map((r) => r.coverage)).toContain(
    "requires-durable-owner",
  );
  expect(result.data.gitPacks.repositories.find((r) => r.path === a)).toMatchObject({
    excluded: 1,
    directories: 1,
  });
  const limited = await inventoryStorage(
    { home, family: ["git"], repo: [a], maxEntries: "1" },
    deps,
  );
  expect(limited.status).toBe("degraded");
  const blocked = await inventoryStorage(
    { home, repo: [a], family: ["git"] },
    { readMounts: async () => [...local, { ...local[0]!, path: x }] },
  );
  expect(blocked.data.gitPacks.repositories[0]?.coverage).toBe("mount-boundary");
  for (const json of [true, false]) {
    const out = await executeStorageCommand({
      home: join(home, "synthetic home"),
      repo: [a],
      family: ["git"],
      redact: true,
      json,
    });
    expect(out).not.toContain(a);
    expect(out).not.toContain("first repo");
  }
});
async function capsule(
  root: string,
  extra: Record<string, unknown> = {},
  mirror: Record<string, unknown> = {},
) {
  const id = randomUUID(),
    path = join(root, "openclaw-crabbox-sync-" + id);
  const payload = join(path, "payload");
  await mkdir(payload, { recursive: true });
  async function identityOf(directory: string) {
    const stats = await lstat(directory, { bigint: true });
    return {
      dev: String(stats.dev),
      ino: String(stats.ino),
      ...(stats.birthtimeNs > 0n
        ? {
            stable: {
              path: directory,
              birthtimeNs: String(stats.birthtimeNs),
              volume: "device:" + stats.dev,
            },
          }
        : {}),
    };
  }
  const identity = await identityOf(path),
    payloadIdentity = await identityOf(payload);
  const file = join(path, "staging.json");
  await writeFile(
    file,
    JSON.stringify({
      version: 2,
      id,
      kind: "capsule",
      ownerPid: 1234,
      rootIdentity: identity,
      payloadIdentity,
      durable: true,
      repository: "/private/store",
      manifest: "b".repeat(64),
      users: "settled",
      state: "preserved",
      mirror: {
        key: "a".repeat(64),
        slotIdentity: identity,
        idle: true,
        lastUsed: 1000,
        ...mirror,
      },
      privateField: "secret marker",
      ...extra,
    }),
  );
  return { path, file };
}

it("keeps the idle payload budget and 24-hour clock separate from measured allocation and review age", async () => {
  const home = await fixture();
  const root = join(home, "staging");
  const budget = 8 * 1024 ** 3;
  const now = 1000 + 24 * 60 * 60_000;
  const inspect = (limit = 20) =>
    collectCrabboxStorage(
      root,
      local,
      { remaining: 100 },
      now,
      { remaining: limit },
      true,
      undefined,
      4320,
    );
  await capsule(root, {}, { payloadBytes: budget });
  const exact = await inspect();
  expect(exact.summary).toMatchObject({
    budgetStatus: "within",
    knownIdlePayloadBytes: String(budget),
    ageReached: 1,
  });
  expect(exact.entries[0]).toMatchObject({
    idleAgeReached: true,
    lastUseReview: "under-configured-age",
    measurement: { extent: "complete" },
  });
  expect(exact.entries[0]?.measurement).toMatchObject({
    fileBytes: { logicalBytes: expect.not.stringMatching(/^8589934592$/u) },
  });
  await capsule(root, { users: "admitted", state: "admitted" }, { payloadBytes: 100 });
  await capsule(root, { hold: "claims" }, { payloadBytes: 100 });
  await capsule(root, {}, { disposing: true, payloadBytes: 100 });
  await capsule(root, { manifest: undefined });
  const locked = await capsule(root, {}, { payloadBytes: 100 });
  await mkdir(join(locked.path, "recovery.lock"));
  expect((await inspect()).summary).toMatchObject({
    budgetStatus: "within",
    knownIdlePayloadBytes: String(budget),
    counts: {
      "reported-idle": 1,
      "recovery-locked": 1,
      "writers-unverified": 1,
      held: 1,
      disposing: 1,
      incomplete: 1,
    },
  });
  expect((await inspect(1)).summary.budgetStatus).toBe("unknown");
  await capsule(root);
  expect((await inspect()).summary).toMatchObject({ idleWithoutSize: 1, budgetStatus: "unknown" });
  await capsule(root, {}, { payloadBytes: 1, lastUsed: 1001 });
  expect((await inspect()).summary).toMatchObject({
    budgetStatus: "over",
    ageReached: 2,
    knownIdlePayloadBytes: String(budget + 1),
  });
  const invalid = await capsule(root, {}, { payloadBytes: -1 });
  expect((await inspect()).entries.find((e) => e.path === invalid.path)).toMatchObject({
    receipt: "invalid-or-changed",
    measurement: { extent: "unknown" },
  });
});

it("restricts missing-source hints to managed worktree paths bound to the mirror key", async () => {
  const home = await fixture();
  const root = join(home, ".cache/openclaw/crabbox-sync");
  const parent = join(home, ".codex/worktrees/example");
  await mkdir(parent, { recursive: true });
  const make = (repository: string, key = createHash("sha256").update(repository).digest("hex")) =>
    capsule(root, { repository }, { key });
  const gone = await make(join(parent, "removed"));
  const wrong = await make(join(parent, "unverified"), "a".repeat(64));
  const outside = await make(join(home, "elsewhere"));
  const live = join(parent, "checkout");
  await mkdir(live);
  const present = await make(live);
  const alias = join(home, ".codex/worktrees/alias");
  await symlink(parent, alias);
  const linked = await make(join(alias, "removed"));
  const result = await inventoryStorage({ home, family: ["crabbox"] }, deps);
  const staging = result.data.crabbox[0]!;
  const source = (path: string) => staging.entries.find((e) => e.path === path)?.sourceDirectory;
  expect(source(gone.path)).toBe("missing");
  expect(source(present.path)).toBe("present");
  for (const item of [wrong, outside, linked]) expect(source(item.path)).toBe("unknown");
  expect(staging.summary).toMatchObject({
    missingSources: 1,
    knownIdlePayloadBytes: null,
    budgetStatus: "unknown",
  });
  expect(staging.reclaimableBytes).toBeNull();
  expect(JSON.stringify(result)).not.toContain(parent);
  const text = formatStorageReport(result.data, result.status);
  expect(text).toContain("source directory missing");
  expect(text).toContain("node scripts/crabbox-wrapper.mjs staging inspect");
});

it.each([
  ["darwin", "crabbox.webvnc-logs", "Library/Application Support/crabbox/state/webvnc"],
  ["linux", "crabbox.webvnc-logs-linux", ".config/crabbox/state/webvnc"],
] as const)(
  "counts only direct WebVNC log metadata on %s by explicit rule",
  async (platform, id, path) => {
    const home = await fixture();
    const directory = join(home, path);
    await mkdir(join(directory, "subdir"), { recursive: true });
    const log = join(directory, "private-lease.log");
    await writeFile(log, "secret");
    await link(log, join(directory, "alias.log"));
    await writeFile(join(directory, "private-lease.pid"), "1234");
    await writeFile(join(directory, "other name.log"), "unknown");
    await writeFile(join(directory, "subdir", "nested.log"), "nested");
    await symlink(log, join(directory, "linked.log"));
    const options = { home, family: ["crabbox"] };
    const env = { ...deps, platform };
    const plain = await inventoryStorage(options, env);
    expect(plain.data.areas.some((area) => area.rule === id)).toBe(false);
    const result = await inventoryStorage({ ...options, rule: [id], measure: true }, env);
    expect(result.data.crabbox).toEqual([]);
    expect(result.data.areas).toMatchObject([
      { rule: id, scope: "file-group", fileBytes: { files: 1, logicalBytes: "6" }, excluded: 1 },
    ]);
    expect(result.data.reclaimableBytes).toBeNull();
    expect(JSON.stringify(result)).not.toMatch(/secret|private-lease/u);
  },
);

it("lists both OpenClaw lanes before recursive measurement spends the shared cap", async () => {
  const home = await fixture();
  const openclaw = join(home, ".cache/openclaw");
  const item = await capsule(join(openclaw, "crabbox-sync"));
  const legacy = join(openclaw, "pr-dependencies", "a".repeat(64));
  const current = join(openclaw, "pr-dependencies", "v3", "b".repeat(64));
  await mkdir(legacy, { recursive: true });
  await mkdir(current, { recursive: true });
  for (const name of ["one", "two", "three", "four", "five"])
    await writeFile(join(item.path, "payload", name), "fixture");

  const { data, status } = await inventoryStorage(
    { home, family: ["openclaw"], measure: true, maxEntries: "7" },
    deps,
  );
  expect(status).toBe("degraded");
  expect(data.entriesInspected).toBe(7);
  expect(data.crabbox[0]?.entries[0]).toMatchObject({
    receipt: "v2-observation",
    liveHolders: "unverified",
    measurement: { extent: "lower-bound", reason: "entry-limit" },
  });
  expect(data.prDependencies).toMatchObject({
    liveHolders: "unverified",
    reclaimableBytes: null,
    namespaces: [legacy, current].map((path) => ({
      coverage: "direct-complete",
      entries: [{ path, measurement: { extent: "unknown", reason: "entry-limit" } }],
    })),
  });
});

it("withholds a changed Crabbox receipt before measuring a discovered tree", async () => {
  const home = await fixture();
  const root = join(home, "staging");
  const item = await capsule(root);
  const observe = await discoverCrabboxStorage(
    root,
    local,
    { remaining: 100 },
    Date.now(),
    { remaining: 10 },
    true,
    async () => {
      throw new Error("changed receipt must not reach measurement");
    },
  );
  await writeFile(item.file, "{}");
  const report = await observe();
  expect(report.entries[0]).toMatchObject({
    receipt: "changed-during-measurement",
    measurement: { extent: "unknown", reason: "unverified-receipt" },
  });
  expect(report.unverifiedEntries).toBe(1);
});

it("matches only bounded same-owner receipts and keeps payload and controller contents opaque", async () => {
  const home = await fixture(),
    root = join(home, "staging"),
    healthy = await capsule(root, { leases: ["withheld-lease"] });
  await mkdir(join(healthy.path, "payload", "source", "protected"), { recursive: true });
  const held = await capsule(root, { hold: "writers" });
  const recovering = await capsule(root);
  await writeFile(join(recovering.path, "recovery.lock"), "");
  const noManifest = await capsule(root, { manifest: undefined });
  const mismatch = await capsule(root, { rootIdentity: { ino: "0", dev: "0" } });
  const linked = await capsule(root);
  await link(linked.file, join(home, "other-file"));
  const oversized = await capsule(root);
  await writeFile(oversized.file, "x".repeat(32769));
  const legacy = join(root, "openclaw-crabbox-sync-legacy");
  await mkdir(legacy);
  await mkdir(join(root, "mirrors"));
  await writeFile(join(root, "stray"), "secret");
  const report = await inventoryStorage({ home, family: ["crabbox"], crabboxRoot: [root] }, deps);
  const staging = report.data.crabbox[0]!;
  expect(staging).toMatchObject({
    coverage: "direct-partial",
    mirrorIndex: true,
    otherEntries: 1,
    reclaimableBytes: null,
  });
  const state = (path: string) => staging.entries.find((e) => e.path === path)?.classification;
  expect(state(healthy.path)).toBe("reported-reusable-mirror");
  expect(staging.entries.find((e) => e.path === healthy.path)).toMatchObject({
    recordedLeaseCount: 1,
    liveHolders: "unverified",
    lastUseReview: "at-least-48-hours",
  });
  expect(JSON.stringify(report)).not.toContain("withheld-lease");
  expect(report.status).toBe("degraded");
  expect(state(held.path)).toBe("reported-mirror");
  for (const entry of [recovering, noManifest]) expect(state(entry.path)).toBe("reported-mirror");
  for (const entry of [mismatch, linked, oversized])
    expect(state(entry.path)).toBe("unverified-staging");
  expect(state(legacy)).toBe("legacy-or-unidentified");
  expect(JSON.stringify(staging)).not.toContain("secret");
  expect(JSON.stringify(staging)).not.toContain("ownerPid");
  await expect(inventoryStorage({ home, crabboxRoot: [home] }, deps)).rejects.toThrow(
    "specific owner",
  );
  await expect(
    inventoryStorage({ home, crabboxRoot: [join(home, ".codex", "sessions")] }, deps),
  ).rejects.toThrow("Protected");
});

it("measures only explicitly requested verified staging metadata and reports protected contents as excluded", async () => {
  const home = await fixture(),
    root = join(home, "staging"),
    valid = await capsule(root);
  const source = join(valid.path, "payload", "source");
  await mkdir(join(source, ".git"), { recursive: true });
  await writeFile(join(source, ".git", "private"), "private");
  await writeFile(join(source, "code.ts"), "sample");
  const options = { home, crabboxRoot: [root], family: ["crabbox"] };
  const shallow = await inventoryStorage(options, deps);
  expect(shallow.data.crabbox[0]?.entries[0]).not.toHaveProperty("measurement");
  const measured = await inventoryStorage({ ...options, measure: true }, deps);
  const receiptBytes = (await lstat(valid.file)).size;
  expect(measured.data.crabbox[0]?.entries[0]).toMatchObject({
    measurement: {
      extent: "lower-bound",
      excluded: 1,
      fileBytes: { files: 2, logicalBytes: String(receiptBytes + 6) },
    },
  });
  expect(measured.data.crabbox[0]?.reclaimableBytes).toBeNull();
});

it("omits all observations of a hardlink that shrinks during a scan", async () => {
  const home = await fixture(),
    cache = join(home, "cache"),
    sub = join(cache, "nested");
  await mkdir(sub, { recursive: true });
  const blob = join(cache, "first");
  await writeFile(blob, "several bytes");
  await link(blob, join(sub, "second"));
  await link(blob, join(sub, "third"));
  const measure = await measureCacheTree(
    cache,
    await lstat(cache, { bigint: true }),
    local,
    { remaining: 20 },
    async (path, ...args) => {
      if (path === sub) await writeFile(blob, "x");
      return directStorageEntries(path, ...args);
    },
  );
  expect(measure).toMatchObject({
    extent: "lower-bound",
    reason: "changed",
    fileBytes: { files: 0, logicalBytes: "0", allocatedBytes: "0" },
  });
  const first = join(home, "repo-a"),
    second = join(home, "repo-b"),
    packA = await gitOwner(first),
    packB = await gitOwner(second);
  const file = join(packA, "tmp_pack_ab");
  await writeFile(file, "several bytes");
  await link(file, join(packB, "tmp_pack_ba"));
  const report = await collectPackStorage(
    [first, second],
    local,
    { remaining: 20 },
    async (path, ...args) => {
      if (path === packB) await writeFile(file, "");
      return directStorageEntries(path, ...args);
    },
  );
  expect(report).toMatchObject({
    changedFilesOmitted: 1,
    repeatedFiles: 1,
    ambiguousFiles: 1,
    uniqueDirectFiles: { files: 0, logicalBytes: "0", allocatedBytes: "0" },
  });
});
it("uses the receipt's millisecond clock for the 48-hour review boundary and excludes future timestamps", async () => {
  const home = await fixture(),
    root = join(home, "staging"),
    item = await capsule(root),
    lastUsed = 1000;
  const window = 48 * 60 * 60 * 1000;
  const observe = async (now: number) =>
    (
      await collectCrabboxStorage(root, local, { remaining: 20 }, now, { remaining: 10 })
    ).entries.find((e) => e.path === item.path);
  expect(await observe(lastUsed + window - 1)).toMatchObject({ lastUseReview: "under-48-hours" });
  expect(await observe(lastUsed + window)).toMatchObject({ lastUseReview: "at-least-48-hours" });
  const future = await observe(lastUsed - 1);
  expect(future).toMatchObject({ classification: "reported-mirror", lastUsedMs: null });
  expect(future).not.toHaveProperty("lastUseReview");
});

it("withholds receipt age and bytes for relocated staging and replacement payloads", async () => {
  const home = await fixture(),
    root = join(home, "staging"),
    item = await capsule(root),
    moved = join(home, "moved");
  await rename(root, moved);
  const scan = (dir: string) =>
    collectCrabboxStorage(dir, local, { remaining: 100 }, Date.now(), { remaining: 10 }, true);
  const relocated = (await scan(moved)).entries[0]!;
  expect(relocated).toMatchObject({
    classification: "unverified-staging",
    measurement: { extent: "unknown" },
  });
  expect(relocated).not.toHaveProperty("lastUseReview");
  await rename(moved, root);
  const payload = join(item.path, "payload");
  await rename(payload, join(home, "previous"));
  await mkdir(payload);
  const replacement = (await scan(root)).entries[0]!;
  expect(replacement).toMatchObject({
    classification: "unverified-staging",
    measurement: { extent: "unknown" },
  });
  expect(replacement.measurement).not.toHaveProperty("fileBytes");
});
it("discards collected bytes if the bound payload changes while measurement is running", async () => {
  const home = await fixture(),
    root = join(home, "staging"),
    item = await capsule(root);
  const measured = await collectCrabboxStorage(
    root,
    local,
    { remaining: 100 },
    Date.now(),
    { remaining: 10 },
    true,
    async (...args) => {
      const result = await measureCacheTree(...args);
      await rename(join(item.path, "payload"), join(home, "original"));
      await mkdir(join(item.path, "payload"));
      return result;
    },
  );
  expect(measured.entries[0]).toMatchObject({
    classification: "unverified-staging",
    receipt: "changed-during-measurement",
    measurement: { extent: "unknown" },
  });
  expect(measured.entries[0]?.measurement).not.toHaveProperty("fileBytes");
});
it("reports withheld staging entries when the only child is linked or mounted", async () => {
  const home = await fixture(),
    root = join(home, "staging"),
    other = join(home, "other");
  await mkdir(root);
  await mkdir(other);
  const path = join(root, "openclaw-crabbox-sync-" + randomUUID());
  await symlink(other, path);
  const opts = { home, crabboxRoot: [root], family: ["crabbox"] };
  const linked = await inventoryStorage(opts, deps);
  expect(linked).toMatchObject({
    status: "degraded",
    data: { crabbox: [{ coverage: "direct-partial", excluded: 1, entries: [] }] },
  });
  expect(await executeStorageCommand(opts)).toContain("withheld entries: 1");
  await unlink(path);
  await mkdir(path);
  const mounted = await inventoryStorage(opts, {
    readMounts: async () => [...local, { ...local[0]!, path }],
  });
  expect(mounted).toMatchObject({
    status: "degraded",
    data: { crabbox: [{ coverage: "direct-partial", excluded: 1, entries: [] }] },
  });
});

async function stableStagingFixture() {
  const home = await fixture(),
    root = join(home, "staging"),
    item = await capsule(root),
    payload = join(item.path, "payload");
  const uuid = "uuid:" + randomUUID(),
    stats = await lstat(item.path, { bigint: true }),
    child = await lstat(payload, { bigint: true });
  const rootIdentity = {
    dev: String(stats.dev),
    ino: String(stats.ino),
    stable: { path: item.path, birthtimeNs: String(stats.birthtimeNs), volume: uuid },
  };
  const payloadIdentity = {
    dev: String(child.dev),
    ino: String(child.ino),
    stable: { path: payload, birthtimeNs: String(child.birthtimeNs), volume: uuid },
  };
  const entry = { path: item.path, name: "unused", stats };
  return { entry, rootIdentity, payloadIdentity, stats, uuid };
}

it("requires the receipt's stable volume and birth time even on the same current device", async () => {
  const { entry, rootIdentity, payloadIdentity, stats, uuid } = await stableStagingFixture();
  const owner = { rootIdentity, payloadIdentity };
  expect(await currentStagingIdentity(entry, owner, local, 0n, async () => uuid)).toBe(true);
  expect(await currentStagingIdentity(entry, owner, local, 0n, async () => undefined)).toBe(false);
  expect(
    await currentStagingIdentity(entry, owner, local, 0n, async () => "uuid:" + randomUUID()),
  ).toBe(false);
  rootIdentity.stable.birthtimeNs = String(stats.birthtimeNs + 1n);
  expect(await currentStagingIdentity(entry, owner, local, 0n, async () => uuid)).toBe(false);
});

it("recognizes a renumbered device only with a matching stable volume identity", async () => {
  const { entry, rootIdentity, payloadIdentity, stats, uuid } = await stableStagingFixture();
  const previousDevice = String(stats.dev + 1n);
  const afterRemount = {
    rootIdentity: { ...rootIdentity, dev: previousDevice },
    payloadIdentity: { ...payloadIdentity, dev: previousDevice },
  };
  const matchesPrevious = (root: typeof rootIdentity, volume: string | undefined) =>
    currentStagingIdentity(
      entry,
      { ...afterRemount, rootIdentity: root },
      local,
      0n,
      async () => volume,
    );
  expect(await matchesPrevious(afterRemount.rootIdentity, uuid)).toBe(true);
  expect(await matchesPrevious(afterRemount.rootIdentity, undefined)).toBe(false);
  expect(await matchesPrevious(afterRemount.rootIdentity, "uuid:" + randomUUID())).toBe(false);
  expect(
    await matchesPrevious({ ...afterRemount.rootIdentity, ino: String(stats.ino + 1n) }, uuid),
  ).toBe(false);
  expect(
    await matchesPrevious(
      {
        ...afterRemount.rootIdentity,
        stable: { ...rootIdentity.stable, volume: "device:" + previousDevice },
      },
      uuid,
    ),
  ).toBe(false);
  const legacyRoot = { dev: previousDevice, ino: rootIdentity.ino };
  expect(
    await currentStagingIdentity(
      entry,
      { ...afterRemount, rootIdentity: legacyRoot },
      local,
      stats.birthtimeNs,
      async () => uuid,
    ),
  ).toBe(false);
});
