import { lstat, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { inventoryStorage } from "../../src/commands/storage.js";
import { parseStorageMounts } from "../../src/core/storage-mounts.js";
import {
  inspectOpenUnlinkedVolume,
  observedUnlinkedFiles,
} from "../../src/rules/storage/open-unlinked.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";

function fields(...values: string[]) {
  return values.join("\0") + "\0\n";
}

function file(device: string, inode: string, size: string, links = "0", type = "REG") {
  return fields("f17", "t" + type, "D" + device, "i" + inode, "s" + size, "k" + links);
}

it("counts each stable local unlinked regular inode once across processes and descriptors", () => {
  const stdout =
    file("0x12", "1", "800") +
    fields("p10") +
    file("0x12", "2", "9007199254740993") +
    file("0x12", "3", "131") +
    file("0x12", "3", "132") +
    file("0x12", "3", "131") +
    file("0x11", "4", "350") +
    file("0x12", "5", "450", "1") +
    file("0x12", "6", "550", "0", "DIR") +
    file("0x12", "7", "-1") +
    fields("f19", "tREG", "D0x12", "i8", "s456") +
    fields("p28") +
    file("0x12", "2", "9007199254740993") +
    file("0x12", "9", "2");
  expect(observedUnlinkedFiles(stdout, 18n)).toEqual({
    observedFiles: 2,
    logicalBytes: "9007199254740995",
  });
});

it("runs only on an explicitly selected stable local APFS mount", async () => {
  const home = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-unlinked-")));
  const device = "0x" + (await lstat(home, { bigint: true })).dev.toString(16);
  const readMounts = vi.fn(async () =>
    parseStorageMounts(
      "darwin",
      "/dev/root on / (apfs, local)\n/dev/test on " + home + " (apfs, local)",
    ),
  );
  const run = vi.fn(async () => ({ stdout: fields("p10") + file(device, "7", "450"), stderr: "" }));
  const observed = await inspectOpenUnlinkedVolume(home, "darwin", readMounts, run, 501);
  expect(observed).toEqual({
    path: home,
    status: "lower-bound",
    observedFiles: 1,
    logicalBytes: "450",
  });
  expect(run).toHaveBeenCalledExactlyOnceWith(
    "/usr/sbin/lsof",
    ["-nP", "-a", "-u", "501", "+L1", "-F0pftDiks", "--", home],
    { maxOutputBytes: 512 * 1024, timeoutMs: 3000 },
  );

  run.mockClear();
  expect(await inspectOpenUnlinkedVolume(home, "linux", readMounts, run, 501)).toMatchObject({
    status: "unavailable",
    logicalBytes: null,
  });
  expect(
    await inspectOpenUnlinkedVolume(join(home, "other"), "darwin", readMounts, run, 501),
  ).toMatchObject({ status: "unavailable" });
  expect(run).not.toHaveBeenCalled();

  readMounts.mockImplementationOnce(async () =>
    parseStorageMounts(
      "darwin",
      "/dev/root on / (apfs, local)\n/dev/different on " + home + " (apfs, local)",
    ),
  );
  expect(await inspectOpenUnlinkedVolume(home, "darwin", readMounts, run, 501)).toMatchObject({
    status: "unavailable",
    logicalBytes: null,
  });
  run.mockRejectedValueOnce(new Error("probe exceeded its work budget"));
  expect(await inspectOpenUnlinkedVolume(home, "darwin", readMounts, run, 501)).toMatchObject({
    status: "unavailable",
    logicalBytes: null,
  });
});

it("keeps the new observation out of default storage output", async () => {
  const home = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-unlinked-")));
  const deps = { platform: "linux" as const, readMounts: async () => [] };
  expect((await inventoryStorage({ home }, deps)).data).not.toHaveProperty("openUnlinkedEvidence");
  expect((await inventoryStorage({ home, openUnlinked: home }, deps)).data).toMatchObject({
    areas: [],
    openUnlinkedEvidence: { path: home, status: "unavailable", logicalBytes: null },
    reclaimableBytes: null,
  });
});

it("preserves explicit Go cache inventory alongside open unlinked files", async () => {
  const root = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-combined-")));
  const home = join(root, "home");
  const options = { home, goBuildCache: join(root, "go-build"), openUnlinked: root };
  const deps = { platform: "linux" as const, readMounts: async () => [] };
  const result = await inventoryStorage(options, deps);
  expect(result.data.areas.map((area) => area.rule)).toEqual(["go.build-task-local"]);
  expect(result.data.openUnlinkedEvidence?.status).toBe("unavailable");
  const volume = Array.from({ length: 63 }, (_, index) => join(root, String(index)));
  await expect(inventoryStorage({ ...options, volume }, deps)).rejects.toThrow("At most 64");
});
