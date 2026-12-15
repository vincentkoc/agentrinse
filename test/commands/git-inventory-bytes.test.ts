import type { BigIntStats } from "node:fs";
import { describe, expect, it } from "vitest";
import { gitFileObservation, GitIdentityLedger } from "../../src/rules/git/inventory-bytes.js";

describe("Git census file identity accounting", () => {
  const started = new Date("2026-01-03T00:00:00Z");

  it("omits a shrinking identity from every unique group and from cross-owner merges", () => {
    const stats = {
      dev: 1n,
      ino: 1n,
      size: 8192n,
      blocks: 16n,
      nlink: 3n,
      mode: 1n,
      mtimeNs: 1n,
      ctimeNs: 1n,
    } as BigIntStats;
    const ledger = new GitIdentityLedger(),
      sibling = new GitIdentityLedger();
    ledger.observe(gitFileObservation("temporary-pack-name", stats));
    sibling.observe(gitFileObservation("pack", { ...stats, size: 1n, blocks: 1n } as BigIntStats));
    ledger.merge(sibling);
    expect(ledger.report(started)).toMatchObject({
      uniqueFiles: { files: 0 },
      changedIdentitiesOmitted: 1,
      temporaryNames: {
        observedNames: 1,
        omittedChangedNames: 1,
        uniqueIdentities: { files: 0 },
        packMetadataAge: {
          over48h: { files: 0 },
          within48h: { files: 0 },
          unknown: { files: 0 },
          singleLinkOver48h: { files: 0 },
        },
      },
    });
  });

  it("buckets stable temporary identities by both times and deduplicates across owners", () => {
    const startedNs = BigInt(started.getTime()) * 1_000_000n;
    const cutoff = startedNs - 48n * 3_600_000_000_000n;
    const old = cutoff - 1n;
    const stats = {
      dev: 1n,
      ino: 1n,
      size: 5n,
      blocks: 8n,
      nlink: 1n,
      mode: 1n,
      mtimeNs: old,
      ctimeNs: old,
    } as BigIntStats;
    const ledger = new GitIdentityLedger();
    const sibling = new GitIdentityLedger();
    // The first observation can be the regular pack alias in another store.
    ledger.observe(gitFileObservation("pack", { ...stats, ino: 7n, nlink: 2n }));
    ledger.observe(gitFileObservation("temporary-index-name", { ...stats, ino: 9n }));
    ledger.observe(gitFileObservation("other-temporary-name", { ...stats, ino: 10n }));
    for (const temp of [
      stats,
      { ...stats, ino: 2n, ctimeNs: cutoff },
      { ...stats, ino: 3n, mtimeNs: cutoff + 1n },
      { ...stats, ino: 4n, ctimeNs: 0n },
      { ...stats, ino: 5n, mtimeNs: startedNs + 1n },
      { ...stats, ino: 6n, nlink: 2n },
      { ...stats, ino: 8n, nlink: 2n },
    ]) {
      ledger.observe(gitFileObservation("temporary-pack-name", temp));
    }
    for (const ino of [6n, 7n]) {
      sibling.observe(gitFileObservation("temporary-pack-name", { ...stats, ino, nlink: 2n }));
    }
    ledger.merge(sibling);
    const totals = ledger.report(started).temporaryNames;
    expect(totals).toMatchObject({
      uniqueIdentities: { files: 10 },
      allLinksAccountedForAndTemporary: { files: 8 },
      alsoHasNonTemporaryName: { files: 1 },
      unobservedLinks: { files: 1 },
    });
    expect(totals.packMetadataAge).toEqual({
      over48h: { files: 4, logicalBytes: "20", allocatedBytes: "16384" },
      within48h: { files: 2, logicalBytes: "10", allocatedBytes: "8192" },
      unknown: { files: 2, logicalBytes: "10", allocatedBytes: "8192" },
      singleLinkOver48h: { files: 1, logicalBytes: "5", allocatedBytes: "4096" },
    });
  });

  it("accounts for over 400,000 names with exact byte totals", () => {
    const ledger = new GitIdentityLedger(),
      base = {
        dev: 1n,
        ino: 1n,
        size: 2n ** 45n,
        blocks: 8n,
        nlink: 1n,
        mode: 1n,
        mtimeNs: 1n,
        ctimeNs: 1n,
      } as BigIntStats;
    const first = gitFileObservation("pack", base);
    for (let i = 0; i < 400001; i++) ledger.observe({ ...first, key: "1:" + i });
    const totals = ledger.report(started).uniqueFiles;
    expect(totals).toEqual({
      files: 400001,
      logicalBytes: String(400001n * 2n ** 45n),
      allocatedBytes: String(400001n * 4096n),
    });
  });
});
