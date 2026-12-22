import {
  lstat,
  mkdir,
  open,
  readFile,
  realpath,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { executeStorageCommand, inventoryStorage } from "../../src/commands/storage.js";
import { formatStorageReport } from "../../src/commands/storage-output.js";
import { storageRuleCatalog } from "../../src/commands/storage-rules.js";
import { parseStorageMounts } from "../../src/core/storage-mounts.js";
import {
  directoryMtimeReview,
  reviewAgeMs,
  lastUseReview,
} from "../../src/rules/openclaw/lane-caches.js";
import { discoverPrDependencies } from "../../src/rules/openclaw/pr-dependencies.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";

const local = parseStorageMounts("linux", "1 0 8:1 / / rw - ext4 /dev/example rw");
const deps = { readMounts: async () => local };
const fixture = async () =>
  realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-lane-cache-")));

it("withholds changing namespace evidence and reports a malformed v3 without entering it", async () => {
  const home = await fixture();
  const root = join(home, ".cache/openclaw/pr-dependencies");
  const v3 = join(root, "v3");
  await mkdir(root, { recursive: true });
  await writeFile(v3, "unexpected");
  const discoverMalformed = await discoverPrDependencies(
    home,
    local,
    { remaining: 10 },
    Date.now(),
    false,
  );
  const malformed = await discoverMalformed();
  expect(malformed.namespaces[1]).toMatchObject({ coverage: "unexpected-kind", entries: [] });
  expect(malformed.observedCounts).toBeNull();
  const donor = join(root, "a".repeat(64));
  await mkdir(donor);
  const discoverChanged = await discoverPrDependencies(
    home,
    local,
    { remaining: 10 },
    Date.now(),
    true,
    async () => {
      await mkdir(join(root, "new-install"));
      return { extent: "complete" };
    },
  );
  const changed = await discoverChanged();
  expect(changed.namespaces).toEqual([
    { path: root, coverage: "changed", entries: [], otherEntries: 0, excluded: 0 },
  ]);
  expect(changed.observedCounts).toBeNull();
});

it("counts validated PR directory kinds without inferring lifecycle or retention policy", async () => {
  const home = await fixture();
  const root = join(home, ".cache/openclaw/pr-dependencies");
  const v3 = join(root, "v3");
  await mkdir(v3, { recursive: true });
  for (let index = 0; index < 24; index++)
    await mkdir(join(v3, index.toString(16).padStart(64, "0")));
  await mkdir(join(v3, "install-42-8b2a3f7c4d9e401ca2758359c692bf11"));
  await mkdir(join(v3, "retired-00000000-0000-0000-0000-000000000001"));
  await mkdir(join(v3, "private-directory"));
  const ledger = join(v3, "lifetime.sqlite");
  await writeFile(ledger, "opaque ledger fixture");
  const options = { home, rule: ["openclaw.pr-dependencies"] };
  const { data, status } = await inventoryStorage(options, deps);
  expect(data.prDependencies).toMatchObject({
    observedCounts: {
      installation: 24,
      "installation-stage": 1,
      "retirement-stage": 1,
      "unrecognized-directory": 1,
    },
    lifecycleEvidence: "not-inspected",
    retentionAssessment: "unknown",
    liveHolders: "unverified",
    reclaimableBytes: null,
  });
  expect(formatStorageReport(data, status)).toContain(
    "installations 24, installation stages 1, retirement stages 1, unrecognized directories 1",
  );
  expect(formatStorageReport(data, status)).toContain(
    "lifecycle evidence and collection status were not inspected",
  );
  expect(data).not.toHaveProperty("candidateActions");
  for (const json of [true, false]) {
    const output = await executeStorageCommand({ ...options, json, redact: true }, deps);
    expect(output).not.toContain(home);
    expect(output).not.toContain("private-directory");
    expect(output).not.toContain("opaque ledger fixture");
    if (json) expect(JSON.parse(output).data.prDependencies.observedCounts.installation).toBe(24);
    else expect(output).toContain("Retention unknown");
  }
  expect(await readFile(ledger, "utf8")).toBe("opaque ledger fixture");
});

it("distinguishes an empty PR inventory from unavailable evidence", async () => {
  const home = await fixture();
  await mkdir(join(home, ".cache/openclaw/pr-dependencies"), { recursive: true });
  const options = { home, rule: ["openclaw.pr-dependencies"] };
  const complete = await inventoryStorage(options, deps);
  expect(complete.data.prDependencies?.observedCounts).toEqual({
    installation: 0,
    "installation-stage": 0,
    "retirement-stage": 0,
    "unrecognized-directory": 0,
  });
  const unavailable = await inventoryStorage(options, { readMounts: async () => undefined });
  expect(unavailable.data.prDependencies?.observedCounts).toBeNull();
  expect(formatStorageReport(unavailable.data, unavailable.status)).toContain(
    "directory counts  unknown",
  );
});

it("withholds PR counts when a measured child changes without changing its namespace", async () => {
  const home = await fixture();
  const donor = join(home, ".cache/openclaw/pr-dependencies", "a".repeat(64));
  await mkdir(donor, { recursive: true });
  const discover = await discoverPrDependencies(
    home,
    local,
    { remaining: 10 },
    Date.now(),
    true,
    async () => {
      await writeFile(join(donor, "new-file"), "fixture");
      return { extent: "complete" };
    },
  );
  const report = await discover();
  expect(report.namespaces[0]?.coverage).toBe("direct-complete");
  expect(report.namespaces[0]?.entries[0]?.measurement).toEqual({
    extent: "unknown",
    reason: "changed",
  });
  expect(report.observedCounts).toBeNull();
});

it("lists v3 PR dependencies before measuring a legacy tree with the shared budget", async () => {
  const home = await fixture();
  const root = join(home, ".cache/openclaw/pr-dependencies");
  const legacy = join(root, "a".repeat(64));
  const current = join(root, "v3", "b".repeat(64));
  await mkdir(legacy, { recursive: true });
  await mkdir(current, { recursive: true });
  for (const name of ["one", "two", "three"]) await writeFile(join(legacy, name), "fixture");

  const { data, status } = await inventoryStorage(
    { home, rule: ["openclaw.pr-dependencies"], measure: true, maxEntries: "5" },
    deps,
  );
  expect(status).toBe("degraded");
  expect(data.entriesInspected).toBe(5);
  expect(data.prDependencies?.observedCounts?.installation).toBe(2);
  const [legacyNamespace, versionedNamespace] = data.prDependencies!.namespaces;
  expect(legacyNamespace?.entries[0]).toMatchObject({
    path: legacy,
    measurement: { extent: "lower-bound", reason: "entry-limit" },
  });
  expect(versionedNamespace).toMatchObject({
    coverage: "direct-complete",
    entries: [{ path: current, measurement: { extent: "unknown", reason: "entry-limit" } }],
  });
});

it("finds old Crabbox and PR staging and preserves an old donor used by a live lane", async () => {
  const home = await fixture();
  const root = join(home, ".cache/openclaw/pr-dependencies");
  const staging = join(home, ".cache/openclaw/crabbox-sync/openclaw-crabbox-sync-legacy");
  const donor = join(root, "v3", "a".repeat(64));
  const legacy = join(root, "install-42-abc");
  const recent = join(root, "v3", "install-12-abc");
  const unknown = join(root, "custom-private");
  const lock = join(root, "v3", ".metadata-lock");
  for (const path of [staging, donor, legacy, recent, unknown, lock])
    await mkdir(path, { recursive: true });
  const file = join(donor, "dependency");
  const laneLink = join(home, "live-lane-modules");
  await writeFile(file, "active");
  await symlink(donor, laneLink);
  await writeFile(join(root, "v3", "lifetime.sqlite"), "opaque ledger fixture");
  const now = Date.now();
  const old = new Date(now - reviewAgeMs - 60_000);
  for (const path of [donor, legacy, staging]) await utimes(path, old, old);
  // The filesystem can record a sub-millisecond mtime ahead of the integer scan clock.
  const recentTime = new Date(now - 60_000);
  await utimes(recent, recentTime, recentTime);
  const held = await open(join(laneLink, "dependency"), "r");
  try {
    const { data, status } = await inventoryStorage(
      { home, family: ["openclaw"], measure: true },
      deps,
    );
    expect(data.crabbox[0]?.entries[0]).toMatchObject({
      path: staging,
      directoryMtimeReview: "older-than-48-hours",
    });
    const pr = data.prDependencies!;
    expect(pr).toMatchObject({
      observedCounts: {
        installation: 1,
        "installation-stage": 2,
        "retirement-stage": 0,
        "unrecognized-directory": 1,
      },
      lifecycleEvidence: "not-inspected",
      retentionAssessment: "unknown",
      liveHolders: "unverified",
      reclaimableBytes: null,
    });
    const [outer, v3] = pr.namespaces;
    expect(outer?.entries).toContainEqual(
      expect.objectContaining({ path: legacy, directoryMtimeReview: "older-than-48-hours" }),
    );
    expect(outer?.entries.find((e) => e.path === unknown)).not.toHaveProperty("measurement");
    expect(v3?.entries).toContainEqual(
      expect.objectContaining({
        path: donor,
        kind: "installation",
        directoryMtimeReview: "older-than-48-hours",
        measurement: expect.objectContaining({
          fileBytes: expect.objectContaining({ logicalBytes: "6" }),
        }),
      }),
    );
    expect(v3?.entries).toContainEqual(
      expect.objectContaining({ path: recent, directoryMtimeReview: "within-48-hours" }),
    );
    expect(v3?.otherEntries).toBe(2);
    expect(formatStorageReport(data, status)).toContain("live lane holds unverified");
    expect(await held.readFile("utf8")).toBe("active");
    expect(await realpath(laneLink)).toBe(donor);
    expect(await readFile(join(root, "v3", "lifetime.sqlite"), "utf8")).toBe(
      "opaque ledger fixture",
    );
  } finally {
    await held.close();
  }
});

it("discovers both cache rules by default, allows independent selection and withholds linked namespaces", async () => {
  const home = await fixture();
  const root = join(home, ".cache/openclaw/pr-dependencies");
  const rule = ["openclaw.pr-dependencies"];
  const plain = await inventoryStorage({ home }, deps);
  expect(plain.data.crabbox).toHaveLength(1);
  expect(plain.data.prDependencies?.namespaces[0]).toMatchObject({
    path: root,
    coverage: "missing",
  });
  expect(plain.data.prDependencies?.observedCounts).toBeNull();
  expect(storageRuleCatalog().ownerEvidence.map((e) => e.id)).toEqual(
    expect.arrayContaining([...rule, "crabbox.staging"]),
  );
  await mkdir(root, { recursive: true });
  await symlink(home, join(root, "v3"));
  const linked = await inventoryStorage({ home, rule }, deps);
  expect(linked.status).toBe("degraded");
  expect(linked.data.prDependencies?.namespaces).toHaveLength(1);
  expect(linked.data.prDependencies?.namespaces[0]).toMatchObject({ entries: [], excluded: 1 });
  expect(linked.data.prDependencies?.observedCounts).toBeNull();
  expect(linked.data.crabbox).toEqual([]);
  const crabboxOnly = await inventoryStorage({ home, rule: ["crabbox.staging"] }, deps);
  expect(crabboxOnly.data.crabbox).toHaveLength(1);
  expect(crabboxOnly.data.prDependencies).toBeUndefined();
});

it("preserves the strict 48-hour boundary and reports future timestamps and incomplete scans", async () => {
  const home = await fixture();
  const root = join(home, ".cache/openclaw/pr-dependencies");
  await mkdir(join(root, "legacy"), { recursive: true });
  await mkdir(join(root, "another"));
  const now = Math.floor(Date.now() / 1000) * 1000;
  await utimes(root, now / 1000, (now - reviewAgeMs) / 1000);
  const stats = await lstat(root, { bigint: true });
  expect(directoryMtimeReview(stats, now)).toBe("within-48-hours");
  expect(directoryMtimeReview(stats, now + 1)).toBe("older-than-48-hours");
  expect(directoryMtimeReview(stats, now - reviewAgeMs - 1)).toBe("unknown");
  const limited = await inventoryStorage(
    { home, rule: ["openclaw.pr-dependencies"], maxEntries: "1" },
    deps,
  );
  expect(limited).toMatchObject({
    status: "degraded",
    data: { prDependencies: { namespaces: [{ coverage: "entry-limit" }] } },
  });
  expect(limited.data.prDependencies?.observedCounts).toBeNull();
});

it("uses distinct directory and native receipt equality boundaries for a custom review clock", async () => {
  const root = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-age-rule-")));
  const now = 1_800_000_000_000,
    minutes = 4320,
    past = now - minutes * 60_000;
  await utimes(root, past / 1000, past / 1000);
  const stats = await lstat(root, { bigint: true });
  expect(directoryMtimeReview(stats, now, minutes)).toBe("within-configured-age");
  expect(directoryMtimeReview(stats, now + 1, minutes)).toBe("older-than-configured-age");
  expect(lastUseReview(now, past, minutes)).toBe("at-least-configured-age");
  expect(lastUseReview(now, past + 1, minutes)).toBe("under-configured-age");
});
