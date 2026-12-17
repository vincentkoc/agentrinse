import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { quarantineEntrySchema } from "../../src/contracts/quarantine.js";
import {
  executeWorktreeQuarantine,
  worktreeRecoveryRef,
} from "../../src/core/worktree-executor.js";
import { purgeWorktreeQuarantine } from "../../src/core/worktree-purge.js";
import { undoWorktreeQuarantine } from "../../src/core/worktree-undo.js";
import { renameNoReplace } from "../../src/core/no-clobber-rename.js";
import { currentStashProtectionRoots } from "../../src/core/worktree-revalidation.js";
import { readJsonFile, writeJsonAtomic } from "../../src/state/json-file.js";
import {
  gitFixture,
  idle,
  lockReason,
  missing,
  quarantined,
  type Fixture,
} from "./worktree-fixture.js";

async function parkOnMain(fixture: Fixture, subject = "On main: main work"): Promise<string> {
  await writeFile(join(fixture.main, "README.md"), `parked work: ${subject}\n`);
  const stash = (await fixture.runGit(["-C", fixture.main, "stash", "create"])).trim();
  await fixture.runGit(["-C", fixture.main, "restore", "README.md"]);
  await fixture.runGit(["-C", fixture.main, "stash", "store", "-m", subject, stash]);
  expect(
    (await fixture.runGit(["-C", fixture.main, "stash", "list", "-1", "--format=%gs"])).trim(),
  ).toBe(subject);
  return stash;
}

const cases = [
  { subject: "On task: parked", code: "stashed-worktree", finish: false },
  { subject: "custom parked work", code: "stash-ownership-unknown", finish: true },
  { subject: null, code: "git-inspection-incomplete", finish: true },
];
const finished = async () => ({ state: "finished" as const, reason: "fixture" });

describe("stash action branch representation", () => {
  it.each([
    ["refs/heads/task", "task", ["stashed-worktree"]],
    ["refs/heads/refs/heads/task", "refs/heads/task", ["stashed-worktree"]],
    ["refs/heads/task", "refs/heads/task", []],
    ["refs/heads/refs/heads/task", "task", []],
    ["refs/heads/task", "task..backup", ["stash-ownership-unknown"]],
  ] as const)("compares action %s with stash label %s", async (branch, label, expected) => {
    const roots = await currentStashProtectionRoots(
      { branch, repositoryCommonDir: "/fixture/repo.git" },
      new Date("2026-07-24T00:00:00.000Z"),
      async () => `On ${label}: parked\0`,
    );
    expect(roots.map((root) => root.code)).toEqual(expected);
  });
});

describe("stash protection at mutation boundaries", () => {
  it.each(cases)("refuses quarantine after admission: $code", async ({ subject, code, finish }) => {
    const fixture = await gitFixture();
    let stash = await parkOnMain(fixture);
    let boundary = false;
    await expect(
      executeWorktreeQuarantine(fixture.action, {
        runId: "run-stash",
        entryId: "entry-stash",
        quarantineDirectory: join(fixture.home, "state", "quarantine"),
        dependencies: {
          ...idle,
          finish: finish ? finished : undefined,
          runGit: async (args) => {
            if (boundary && subject === null && args.includes("stash"))
              throw new Error("stash listing failed");
            return fixture.runGit(args);
          },
          revalidateProtection: async () => {
            boundary = true;
            if (subject !== null) stash = await parkOnMain(fixture, subject);
          },
        },
      }),
    ).rejects.toMatchObject({
      outcome: "skipped-stale",
      diagnosticCode: "WORKTREE_PROTECTION_CHANGED",
      message: expect.stringContaining(code),
    });
    expect(boundary).toBe(true);
    expect(await readFile(join(fixture.linked, "README.md"), "utf8")).toBe("fixture\n");
    expect(await lockReason(fixture, fixture.linked)).toBeUndefined();
    await expect(
      fixture.runGit([
        "-C",
        fixture.main,
        "rev-parse",
        "--verify",
        worktreeRecoveryRef(fixture.action, "run-stash"),
      ]),
    ).rejects.toThrow();
    expect((await fixture.runGit(["-C", fixture.main, "rev-parse", "refs/stash"])).trim()).toBe(
      stash,
    );
  });

  it.each(cases)(
    "holds fresh purge before unlock: $code",
    async ({ subject, code, finish }) => {
      const fixture = await gitFixture();
      const { result, manifest, quarantineDirectory } = await quarantined(
        fixture,
        "stash-admission",
      );
      const stash = await parkOnMain(fixture, subject ?? undefined);
      let unlocked = false;
      await expect(
        purgeWorktreeQuarantine(manifest, {
          manifestPath: result.manifestPath,
          quarantineDirectory,
          allowUnexpired: true,
          finish: finish ? finished : undefined,
          dependencies: {
            ...idle,
            runGit: async (args) => {
              if (args.includes("unlock")) unlocked = true;
              if (subject === null && args.includes("stash"))
                throw new Error("stash listing failed");
              return fixture.runGit(args);
            },
          },
        }),
      ).rejects.toMatchObject({
        code: "QUARANTINE_PROTECTION_CHANGED",
        message: expect.stringContaining(code),
      });
      expect(unlocked).toBe(false);
      expect(await lockReason(fixture, result.quarantinePath)).toBe(
        "AgentRinse quarantine entry-stash-admission",
      );
      await undoWorktreeQuarantine(manifest, {
        manifestPath: result.manifestPath,
        quarantineDirectory,
        dependencies: { ...idle, runGit: fixture.runGit },
      });
      expect(await missing(fixture.linked)).toBe(false);
      expect((await fixture.runGit(["-C", fixture.main, "rev-parse", "refs/stash"])).trim()).toBe(
        stash,
      );
    },
    30_000,
  );

  describe.each([false, true])("purge after admission (resumed %s)", (resumed) => {
    it.each(cases)(
      "rolls back and permits undo: $code",
      async ({ subject, code, finish }) => {
        const fixture = await gitFixture();
        const { result, manifest, quarantineDirectory } = await quarantined(fixture, "stash-race");
        let stash: string | undefined;
        expect(await fixture.runGit(["-C", fixture.main, "stash", "list", "--format=%H"])).toBe("");
        const isolationPath = `${result.quarantinePath}.purging`;
        let entry = manifest;
        if (resumed) {
          await fixture.runGit(["-C", fixture.main, "worktree", "unlock", result.quarantinePath]);
          await renameNoReplace(result.quarantinePath, isolationPath);
          entry = quarantineEntrySchema.parse({ ...manifest, status: "purging" });
          await writeJsonAtomic(result.manifestPath, entry, {
            privateDirectories: [quarantineDirectory],
          });
        }
        let boundary = false;
        let removed = false;
        await expect(
          purgeWorktreeQuarantine(entry, {
            manifestPath: result.manifestPath,
            quarantineDirectory,
            allowUnexpired: true,
            finish: finish ? finished : undefined,
            revalidateProtection: async () => {
              boundary = true;
              if (subject !== null) stash = await parkOnMain(fixture, subject);
            },
            dependencies: {
              ...idle,
              runGit: async (args) => {
                if (args.includes("remove")) removed = true;
                if (boundary && subject === null && args.includes("stash"))
                  throw new Error("stash listing failed");
                return fixture.runGit(args);
              },
            },
          }),
        ).rejects.toMatchObject({
          code: "QUARANTINE_PURGE_FAILED",
          cause: { message: expect.stringContaining(code) },
        });
        expect(boundary).toBe(true);
        expect(removed).toBe(false);
        const recovered = quarantineEntrySchema.parse(await readJsonFile(result.manifestPath));
        expect(recovered.status).toBe("quarantined");
        expect(recovered.immediatePurge).toBeUndefined();
        expect(await missing(isolationPath)).toBe(true);
        expect(await lockReason(fixture, result.quarantinePath)).toBe(
          "AgentRinse quarantine entry-stash-race",
        );
        expect(
          (await fixture.runGit(["-C", fixture.main, "rev-parse", manifest.recoveryRef])).trim(),
        ).toBe(fixture.action.target.head);
        await undoWorktreeQuarantine(recovered, {
          manifestPath: result.manifestPath,
          quarantineDirectory,
          dependencies: { ...idle, runGit: fixture.runGit },
        });
        expect(await readFile(join(fixture.linked, "README.md"), "utf8")).toBe("fixture\n");
        expect(
          (await fixture.runGit(["-C", fixture.main, "stash", "list", "--format=%H"])).trim(),
        ).toBe(stash ?? "");
      },
      30_000,
    );
  });

  it("allows known other-branch stashes through quarantine and finish-mode purge", async () => {
    const fixture = await gitFixture();
    let stash = await parkOnMain(fixture);
    const { result, manifest, quarantineDirectory } = await quarantined(fixture, "other-stash");
    const purged = await purgeWorktreeQuarantine(manifest, {
      manifestPath: result.manifestPath,
      quarantineDirectory,
      allowUnexpired: true,
      finish: finished,
      revalidateProtection: async () => {
        stash = await parkOnMain(fixture, "On main: more parked work");
      },
      dependencies: { ...idle, runGit: fixture.runGit },
    });
    expect(purged.entry.status).toBe("purged");
    expect(await missing(result.quarantinePath)).toBe(true);
    expect((await fixture.runGit(["-C", fixture.main, "rev-parse", "refs/stash"])).trim()).toBe(
      stash,
    );
    expect(
      (await fixture.runGit(["-C", fixture.main, "stash", "list", "--format=%gs"]))
        .trim()
        .split("\n"),
    ).toHaveLength(2);
  });

  it("records an already completed removal without losing later stashes or claiming rollback", async () => {
    const fixture = await gitFixture();
    const { result, manifest, quarantineDirectory } = await quarantined(fixture, "removed-stash");
    const entry = quarantineEntrySchema.parse({
      ...manifest,
      status: "purging",
      immediatePurge: true,
    });
    await writeJsonAtomic(result.manifestPath, entry, {
      privateDirectories: [quarantineDirectory],
    });
    await fixture.runGit(["-C", fixture.main, "worktree", "unlock", result.quarantinePath]);
    await fixture.runGit(["-C", fixture.main, "worktree", "remove", result.quarantinePath]);
    const stash = await parkOnMain(fixture, "custom parked work");
    const resultAfterCrash = await purgeWorktreeQuarantine(entry, {
      manifestPath: result.manifestPath,
      quarantineDirectory,
      dependencies: { ...idle, runGit: fixture.runGit },
    });
    expect(resultAfterCrash.entry.status).toBe("purged");
    expect(await missing(result.quarantinePath)).toBe(true);
    expect(await missing(fixture.linked)).toBe(true);
    expect((await fixture.runGit(["-C", fixture.main, "rev-parse", "refs/stash"])).trim()).toBe(
      stash,
    );
    expect(
      (await fixture.runGit(["-C", fixture.main, "rev-parse", "refs/heads/task"])).trim(),
    ).toBe(fixture.action.target.head);
  });
});
