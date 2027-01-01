import { basename, dirname, join } from "node:path";
import { parseWorktreePorcelain } from "../adapters/git/porcelain.js";
import { quarantineEntrySchema, type QuarantineEntry } from "../contracts/quarantine.js";
import { pathExists } from "./path-exists.js";
import { unlockOwnedWorktree } from "./worktree-lock.js";
import { currentStashProtectionRoots } from "./worktree-revalidation.js";
import {
  assertManifestPath,
  assertNoGitOperations,
  assertSupportedPlatform,
  assertTargetRegistrationLock,
  deleteRecoveryRef,
  isImmutableRecoveryProtection,
  persist,
  type PurgeWorktreeOptions,
  quarantineLockReason,
  readRecoveryRef,
  resolveDependencies,
  type ResolvedRecoveryDependencies,
  worktreePurgeIsolationPath,
  WorktreeRecoveryError,
} from "./worktree-recovery.js";
import {
  validateQuarantinedEntry,
  verifyLockedRegistration,
} from "./worktree-recovery-validation.js";

async function assertNoStashProtection(
  entry: QuarantineEntry,
  dependencies: ResolvedRecoveryDependencies,
): Promise<void> {
  const roots = await currentStashProtectionRoots(
    entry.target,
    dependencies.clock(),
    dependencies.runGit,
  );
  if (roots.length > 0) {
    throw new WorktreeRecoveryError(
      "QUARANTINE_PROTECTION_CHANGED",
      `worktree is protected: ${roots.map((root) => root.code).join(", ")}`,
      entry,
    );
  }
}

// Fresh and resumed purges must rebind the Git registration and prove isolation again after the live protection check.
const ISOLATION_MARKER = (isolationPath: string): string =>
  join(dirname(isolationPath), "." + basename(isolationPath) + ".agentrinse-deleting");

async function removeWindowsWorktreeRegistration(
  entry: QuarantineEntry,
  isolationPath: string,
): Promise<void> {
  const { lstat, readdir, readFile, rm } = await import("node:fs/promises");
  if ((await lstat(isolationPath).catch(() => undefined)) !== undefined) {
    throw new WorktreeRecoveryError(
      "QUARANTINE_PURGE_TRANSITION_AMBIGUOUS",
      "isolated worktree path exists after deletion",
      entry,
    );
  }
  const commonDir = entry.target.repositoryCommonDir;
  const adminRoot = join(commonDir, "worktrees");
  const matches: string[] = [];
  const missing = (error: unknown) =>
    (error as NodeJS.ErrnoException).code === "ENOENT" ||
    (error as NodeJS.ErrnoException).code === "ENOTDIR";
  const names = await readdir(adminRoot).catch((error: unknown) => {
    if (missing(error)) return [] as string[];
    throw error;
  });
  for (const name of names) {
    const gitdirFile = join(adminRoot, name, "gitdir");
    const raw = await readFile(gitdirFile, "utf8").catch((error: unknown) => {
      if (missing(error)) return undefined;
      throw error;
    });
    if (raw === undefined) continue;
    const recorded = raw.trim();
    const absolute =
      recorded.startsWith("/") || /^[A-Za-z]:[\\/]/u.test(recorded)
        ? recorded
        : join(adminRoot, name, recorded);
    const worktreePath = absolute.replace(/[\\/]\.git$/u, "");
    const { sameWindowsPath } = await import("./windows-paths.js");
    if (sameWindowsPath(worktreePath, isolationPath)) matches.push(join(adminRoot, name));
  }
  if (matches.length === 0) {
    // The gitdir file may already be gone from an interrupted registration removal.
    // The marker records which administrative directory this purge verified.
    const marker = await readFile(ISOLATION_MARKER(isolationPath), "utf8").catch(() => undefined);
    const recorded = marker?.split("\n")[1];
    if (marker?.split("\n")[0] !== entry.entryId || recorded === undefined || recorded === "")
      return;
    if (basename(recorded) !== recorded || recorded === "." || recorded === "..") {
      throw new WorktreeRecoveryError(
        "QUARANTINE_PURGE_TRANSITION_AMBIGUOUS",
        "purge marker names an invalid worktree registration",
        entry,
      );
    }
    const recordedIdentity = marker?.split("\n")[2];
    const admin = join(adminRoot, recorded);
    const stats = await lstat(admin, { bigint: true }).catch((error: unknown) => {
      if (missing(error)) return undefined;
      throw error;
    });
    if (stats === undefined) return;
    if (!stats.isDirectory() || stats.isSymbolicLink()) {
      throw new WorktreeRecoveryError(
        "QUARANTINE_PURGE_TRANSITION_AMBIGUOUS",
        "worktree registration path is not a real directory",
        entry,
      );
    }
    // Git can reuse a freed registration name for another worktree. Only finish
    // removing the directory this purge verified, and never one whose gitdir
    // now points at a different checkout.
    if (
      recordedIdentity === undefined ||
      recordedIdentity === "" ||
      stats.ino === 0n ||
      recordedIdentity !== stats.dev + ":" + stats.ino
    ) {
      throw new WorktreeRecoveryError(
        "QUARANTINE_PURGE_TRANSITION_AMBIGUOUS",
        "worktree registration changed since purge deletion started",
        entry,
      );
    }
    const currentGitdir = await readFile(join(admin, "gitdir"), "utf8").catch((error: unknown) => {
      if (missing(error)) return undefined;
      throw error;
    });
    if (currentGitdir !== undefined) {
      const recordedPath = currentGitdir.trim();
      const absolute =
        recordedPath.startsWith("/") || /^[A-Za-z]:[\\/]/u.test(recordedPath)
          ? recordedPath
          : join(admin, recordedPath);
      const { sameWindowsPath } = await import("./windows-paths.js");
      if (!sameWindowsPath(absolute.replace(/[\\/]\.git$/u, ""), isolationPath)) {
        throw new WorktreeRecoveryError(
          "QUARANTINE_PURGE_TRANSITION_AMBIGUOUS",
          "worktree registration now belongs to a different checkout",
          entry,
        );
      }
    }
    const { removeWindowsTreeNoFollow } = await import("./windows-reparse.js");
    await removeWindowsTreeNoFollow(admin);
    return;
  }
  if (matches.length !== 1) {
    throw new WorktreeRecoveryError(
      "QUARANTINE_PURGE_TRANSITION_AMBIGUOUS",
      "could not identify exactly one registration for the deleted worktree",
      entry,
    );
  }
  const admin = matches[0]!;
  const locked = await lstat(join(admin, "locked")).catch(() => undefined);
  if (locked !== undefined) {
    throw new WorktreeRecoveryError(
      "QUARANTINE_PURGE_TRANSITION_AMBIGUOUS",
      "deleted worktree registration is locked",
      entry,
    );
  }
  const stats = await lstat(admin);
  if (!stats.isDirectory() || stats.isSymbolicLink()) {
    throw new WorktreeRecoveryError(
      "QUARANTINE_PURGE_TRANSITION_AMBIGUOUS",
      "worktree registration path is not a real directory",
      entry,
    );
  }
  // Record the verified registration before deleting it, so a retry can finish
  // even if the gitdir file is already gone.
  const markerPath = ISOLATION_MARKER(isolationPath);
  const { writeFile, rename } = await import("node:fs/promises");
  const temporaryMarker = markerPath + "." + process.pid + ".tmp";
  const adminStats = await lstat(admin, { bigint: true });
  await writeFile(
    temporaryMarker,
    entry.entryId + "\n" + basename(admin) + "\n" + adminStats.dev + ":" + adminStats.ino + "\n",
    "utf8",
  );
  await rename(temporaryMarker, markerPath);
  const { removeWindowsTreeNoFollow } = await import("./windows-reparse.js");
  await removeWindowsTreeNoFollow(admin);
  await rm(admin, { recursive: false, force: true }).catch(() => undefined);
}

async function removeIsolatedWorktree(
  entry: QuarantineEntry,
  isolationPath: string,
  options: PurgeWorktreeOptions,
  dependencies: ResolvedRecoveryDependencies,
): Promise<void> {
  await assertNoGitOperations(entry, isolationPath, dependencies);
  await assertTargetRegistrationLock(entry, dependencies, "unlocked", [
    entry.quarantinePath,
    isolationPath,
  ]);
  await dependencies.runGit([
    "--git-dir",
    entry.target.repositoryCommonDir,
    "worktree",
    "repair",
    isolationPath,
  ]);
  const { status } = await validateQuarantinedEntry(
    entry,
    options,
    false,
    ["purging"],
    "unlocked",
    isolationPath,
  );
  // One-shot authorization cannot survive a process restart. Return an
  // interrupted removal to locked quarantine before any new purge decision.
  if (entry.immediatePurge && !options.finish)
    throw new WorktreeRecoveryError(
      "QUARANTINE_CONFIRMATION_EXPIRED",
      "Removal interrupted",
      entry,
    );
  let verifyBinding: (() => Promise<void>) | undefined;
  // Refresh pins, policy, filesystem and process ownership after the network wait.
  if (options.finish) {
    const result = await options.finish(
      (args) => dependencies.runGit(["-C", isolationPath, ...args]),
      status,
    );
    verifyBinding = result.verifyBinding;
    if (result.state !== "finished")
      throw new WorktreeRecoveryError("QUARANTINE_GIT_STATE_CHANGED", result.reason, entry);
  }
  await options.revalidateProtection?.(entry);
  await validateQuarantinedEntry(entry, options, false, ["purging"], "unlocked", isolationPath);
  await verifyBinding?.();
  await assertNoStashProtection(entry, dependencies);
  options.assertAuthorized?.();
  // On Windows, never let Git delete the tree: Git for Windows before 2.54.0
  // follows NTFS junctions, and a junction added after any scan could still be
  // traversed. Instead prove the worktree is clean, delete it without following
  // reparse points, and then remove only the registration of the missing tree.
  const windows = process.platform === "win32";
  let resumedEmptyRoot = false;
  let windowsPurgeMarker:
    | { markerPath: string; rm: (path: string, options: { force: boolean }) => Promise<void> }
    | undefined;
  if (windows) {
    const reparse = await import("./windows-reparse.js");
    // Put back links that an earlier interrupted purge moved aside.
    await reparse.recoverDetachedWindowsReparsePoints(isolationPath);
    const refuse = async (reason: string): Promise<never> => {
      throw new WorktreeRecoveryError("QUARANTINE_GIT_STATE_CHANGED", reason, entry);
    };
    // A marker beside the isolated tree records that deletion started, so a retry
    // after a partial deletion does not mistake our own deletions for user changes.
    const markerPath = ISOLATION_MARKER(isolationPath);
    // Bind Git to the isolated worktree explicitly so core.worktree cannot point
    // status or ls-files at a different checkout.
    const gitFile = await (
      await import("node:fs/promises")
    )
      .readFile(join(isolationPath, ".git"), "utf8")
      .catch(() => undefined);
    const gitDirLine = gitFile?.split(/\r?\n/u).find((line) => line.startsWith("gitdir:"));
    const recordedGitDir = gitDirLine?.slice("gitdir:".length).trim();
    const boundGitDir =
      recordedGitDir === undefined
        ? undefined
        : recordedGitDir.startsWith("/") || /^[A-Za-z]:[\\/]/u.test(recordedGitDir)
          ? recordedGitDir
          : join(isolationPath, recordedGitDir);
    const boundGit =
      boundGitDir === undefined
        ? ["-C", isolationPath]
        : ["--git-dir", boundGitDir, "--work-tree", isolationPath];
    const { lstat, writeFile, rm } = await import("node:fs/promises");
    const marker = await lstat(markerPath).catch(() => undefined);
    let deletionStarted = false;
    if (marker !== undefined) {
      const { readFile } = await import("node:fs/promises");
      // Only a marker written by this quarantine entry proves deletion started.
      if (
        !marker.isFile() ||
        marker.isSymbolicLink() ||
        (await readFile(markerPath, "utf8")).split("\n")[0] !== entry.entryId
      ) {
        await refuse("purge deletion marker does not belong to this quarantine entry");
      }
      deletionStarted = true;
    }
    if (!deletionStarted) {
      if (boundGitDir === undefined) {
        await refuse("isolated worktree Git directory could not be identified");
      }
      const staged = await dependencies.runGit([...boundGit, "ls-files", "-z", "--stage"]);
      if (staged.split("\0").some((record) => record.startsWith("160000 "))) {
        await refuse("isolated worktree contains submodule entries");
      }
      const status = await dependencies.runGit([
        ...boundGit,
        "-c",
        "status.showUntrackedFiles=all",
        "status",
        "--porcelain=v1",
        "-z",
        "--untracked-files=all",
        "--ignore-submodules=none",
      ]);
      if (status.length > 0) {
        await refuse("isolated worktree has modified or untracked files");
      }
      // Git also refuses removal while the worktree's administrative modules
      // directory exists, even if the current branch has no gitlinks.
      const modulesPath = (
        await dependencies.runGit([...boundGit, "rev-parse", "--git-path", "modules"])
      ).trim();
      if (modulesPath.length === 0) {
        await refuse("isolated worktree administrative directory could not be located");
      }
      const modules = await lstat(
        modulesPath.startsWith("/") || /^[A-Za-z]:[\\/]/u.test(modulesPath)
          ? modulesPath
          : join(isolationPath, modulesPath),
      ).catch(() => undefined);
      if (modules !== undefined) {
        await refuse("isolated worktree retains submodule metadata");
      }
      // Publish a complete marker with a no-replace rename so a crash cannot
      // leave an empty marker that looks foreign.
      const temporaryMarker = markerPath + "." + process.pid + ".tmp";
      await writeFile(temporaryMarker, entry.entryId + "\n", { encoding: "utf8", flag: "wx" });
      const { renameNoReplace } = await import("./no-clobber-rename.js");
      await renameNoReplace(temporaryMarker, markerPath, "win32");
    } else if ((await lstat(join(isolationPath, ".git")).catch(() => undefined)) === undefined) {
      // Deletion already removed the .git file. Finish only if the root is empty.
      resumedEmptyRoot = true;
    } else {
      // Deletion already started. Only our own unstaged deletions may show up.
      // A failed status check cannot prove that, so it fails closed.
      const status = await dependencies
        .runGit([
          ...boundGit,
          "-c",
          "status.showUntrackedFiles=all",
          "status",
          "--porcelain=v1",
          "-z",
          "--untracked-files=all",
          "--ignore-submodules=none",
        ])
        .catch((error: unknown) => {
          throw new WorktreeRecoveryError(
            "QUARANTINE_GIT_STATE_CHANGED",
            "could not check the isolated worktree after purge deletion started",
            entry,
            { cause: error },
          );
        });
      if (
        status
          .split("\0")
          .filter((record) => record.length > 0)
          .some((record) => !record.startsWith(" D "))
      ) {
        await refuse("isolated worktree changed after purge deletion started");
      }
    }
    options.assertAuthorized?.();
    if (resumedEmptyRoot) {
      // Deletion was interrupted after the .git file was removed. Git checks can
      // no longer run, so finish only if nothing except the empty root remains.
      const { readdir, rmdir } = await import("node:fs/promises");
      const remaining = await readdir(isolationPath);
      if (remaining.length > 0) {
        await refuse("isolated worktree lost its Git metadata before deletion finished");
      }
      await rmdir(isolationPath);
    } else {
      await reparse.removeWindowsTreeNoFollow(isolationPath);
    }
    windowsPurgeMarker = { markerPath, rm };
  }
  if (windows) {
    // Remove only the registration. Git decides whether to delete files from
    // whether the path exists when it runs, so a recreated path could be deleted
    // by Git, and older Git for Windows can follow junctions while doing so.
    await removeWindowsWorktreeRegistration(entry, isolationPath);
  } else {
    // The default runner also checks after its asynchronous Git filter probe.
    await dependencies.runGit(
      ["--git-dir", entry.target.repositoryCommonDir, "worktree", "remove", isolationPath],
      options.assertAuthorized,
    );
  }
  if (windowsPurgeMarker !== undefined) {
    await windowsPurgeMarker.rm(windowsPurgeMarker.markerPath, { force: true });
  }
}

async function rollbackPurgeIsolation(
  entry: QuarantineEntry,
  isolationPath: string,
  options: PurgeWorktreeOptions,
  dependencies: ResolvedRecoveryDependencies,
  error: unknown,
): Promise<never> {
  try {
    if (
      (await pathExists(entry.quarantinePath, dependencies.inspect)) ||
      !(await pathExists(isolationPath, dependencies.inspect))
    ) {
      throw new Error("worktree paths are not safe for purge isolation rollback");
    }
    await assertNoGitOperations(entry, isolationPath, dependencies);
    await assertTargetRegistrationLock(entry, dependencies, "unlocked", [
      entry.quarantinePath,
      isolationPath,
    ]);
    await dependencies.move(isolationPath, entry.quarantinePath);
    await assertNoGitOperations(entry, entry.quarantinePath, dependencies);
    await dependencies.runGit([
      "--git-dir",
      entry.target.repositoryCommonDir,
      "worktree",
      "repair",
      entry.quarantinePath,
    ]);
    await dependencies.runGit([
      "--git-dir",
      entry.target.repositoryCommonDir,
      "worktree",
      "lock",
      "--reason",
      quarantineLockReason(entry),
      entry.quarantinePath,
    ]);
    await verifyLockedRegistration(entry, dependencies);
    const recovered = await persist(
      {
        ...entry,
        status: "quarantined",
        immediatePurge: undefined,
        diagnostic: {
          severity: "error",
          code: "QUARANTINE_PURGE_FAILED",
          message: error instanceof Error ? error.message : String(error),
          adapter: "git",
          resourceId: entry.resourceId,
        },
      },
      options,
    );
    throw new WorktreeRecoveryError(
      "QUARANTINE_PURGE_FAILED",
      "purge failed and the isolated worktree was returned to locked quarantine",
      recovered,
      { cause: error },
    );
  } catch (recoveryError) {
    if (recoveryError instanceof WorktreeRecoveryError && recoveryError.cause === error) {
      throw recoveryError;
    }
    const partial = await persist(
      {
        ...entry,
        status: "partial",
        diagnostic: {
          severity: "error",
          code: "QUARANTINE_PURGE_PARTIAL",
          message: `purge left partial state: ${
            recoveryError instanceof Error ? recoveryError.message : String(recoveryError)
          }`,
          adapter: "git",
          resourceId: entry.resourceId,
        },
      },
      options,
    ).catch(() => entry);
    throw new WorktreeRecoveryError(
      "QUARANTINE_PURGE_PARTIAL",
      `purge left partial state; inspect ${options.manifestPath}`,
      partial,
      { cause: recoveryError },
    );
  }
}

async function resumeInterruptedPurge(
  entry: QuarantineEntry,
  options: PurgeWorktreeOptions,
): Promise<{ entry: QuarantineEntry; reclaimedBytes: number } | QuarantineEntry> {
  const dependencies = resolveDependencies(options);
  const isolationPath = worktreePurgeIsolationPath(entry);
  const [quarantineExists, isolationExists] = await Promise.all([
    pathExists(entry.quarantinePath, dependencies.inspect),
    pathExists(isolationPath, dependencies.inspect),
  ]);
  if (quarantineExists && isolationExists) {
    throw new WorktreeRecoveryError(
      "QUARANTINE_PURGE_TRANSITION_AMBIGUOUS",
      "interrupted purge has both source and isolation paths",
      entry,
    );
  }
  if (quarantineExists) {
    const validated = await validateQuarantinedEntry(
      entry,
      options,
      false,
      ["purging"],
      "owned-or-unlocked",
    );
    if (!validated.registrationLocked) {
      await dependencies.runGit([
        "--git-dir",
        entry.target.repositoryCommonDir,
        "worktree",
        "lock",
        "--reason",
        quarantineLockReason(entry),
        entry.quarantinePath,
      ]);
      await verifyLockedRegistration(entry, dependencies);
    }
    const recovered = await persist(
      { ...entry, status: "quarantined", immediatePurge: undefined },
      options,
    );
    if (entry.immediatePurge)
      throw new WorktreeRecoveryError(
        "QUARANTINE_CONFIRMATION_EXPIRED",
        "Removal interrupted. Worktree returned to locked quarantine.",
        recovered,
      );
    return recovered;
  }
  if (isolationExists) {
    try {
      await removeIsolatedWorktree(entry, isolationPath, options, dependencies);
      if (await pathExists(isolationPath, dependencies.inspect)) {
        throw new WorktreeRecoveryError(
          "QUARANTINE_PURGE_TRANSITION_AMBIGUOUS",
          "Git reported success but the purge isolation path remains",
          entry,
        );
      }
    } catch (error) {
      if (isImmutableRecoveryProtection(error)) {
        throw error;
      }
      return rollbackPurgeIsolation(entry, isolationPath, options, dependencies, error);
    }
  }
  if (!quarantineExists && !isolationExists && process.platform === "win32") {
    // Git already removed the isolated worktree. Finish discarding links that an
    // interrupted purge left in the sibling holding directory.
    const reparse = await import("./windows-reparse.js");
    const leftover = await reparse.readDetachedWindowsReparsePoints(isolationPath);
    if (leftover !== undefined) await reparse.discardWindowsReparsePoints(leftover);
    // The checkout can be gone while its registration removal was interrupted.
    await removeWindowsWorktreeRegistration(entry, isolationPath);
    const { rm } = await import("node:fs/promises");
    await rm(ISOLATION_MARKER(isolationPath), { force: true });
  }
  if (!quarantineExists && !isolationExists) {
    assertSupportedPlatform(entry, options);
    assertManifestPath(entry, options);
    const records = await dependencies.runGit([
      "--git-dir",
      entry.target.repositoryCommonDir,
      "worktree",
      "list",
      "--porcelain",
      "-z",
    ]);
    if (
      parseWorktreePorcelain(records).some(
        (record) =>
          record.path === entry.quarantinePath ||
          record.path === isolationPath ||
          (record.head === entry.target.head && record.branch === entry.target.branch),
      )
    ) {
      throw new WorktreeRecoveryError(
        "QUARANTINE_REGISTRATION_CHANGED",
        "interrupted purge left or moved the target worktree registration",
        entry,
      );
    }
    const recoveryHead = await readRecoveryRef(entry, dependencies);
    if (recoveryHead !== undefined && recoveryHead !== entry.target.head) {
      throw new WorktreeRecoveryError(
        "QUARANTINE_RECOVERY_REF_CHANGED",
        "recovery ref no longer points to the planned HEAD",
        entry,
      );
    }
    await deleteRecoveryRef(entry, dependencies);
    const purged = await persist(
      {
        ...entry,
        status: "purged",
        purgedAt: dependencies.clock().toISOString(),
      },
      options,
    );
    return { entry: purged, reclaimedBytes: purged.target.measuredBytes };
  }
  return resumeInterruptedPurge(entry, options);
}

export async function purgeWorktreeQuarantine(
  input: QuarantineEntry,
  options: PurgeWorktreeOptions,
): Promise<{ entry: QuarantineEntry; reclaimedBytes: number }> {
  let entry = quarantineEntrySchema.parse(input);
  if (entry.status === "purging") {
    const resumed = await resumeInterruptedPurge(entry, options);
    if ("entry" in resumed) {
      return resumed;
    }
    entry = resumed;
  }
  const { dependencies } = await validateQuarantinedEntry(entry, options, false);
  if (
    options.allowUnexpired !== true &&
    dependencies.clock().getTime() < Date.parse(entry.expiresAt)
  ) {
    throw new WorktreeRecoveryError(
      "QUARANTINE_NOT_EXPIRED",
      `quarantine entry does not expire until ${entry.expiresAt}`,
      entry,
    );
  }
  await assertNoStashProtection(entry, dependencies);
  entry = await persist(
    { ...entry, status: "purging", immediatePurge: options.finish ? true : undefined },
    options,
  );
  const isolationPath = worktreePurgeIsolationPath(entry);
  let unlocked = false;
  let isolated = false;
  let removed = false;

  try {
    await unlockOwnedWorktree({
      worktreePath: entry.quarantinePath,
      repositoryCommonDir: entry.target.repositoryCommonDir,
      expectedReason: quarantineLockReason(entry),
      claimId: entry.entryId,
      runGit: dependencies.runGit,
      platform: options.dependencies?.platform ?? process.platform,
    });
    unlocked = true;
    await validateQuarantinedEntry(entry, options, false, ["purging"], "unlocked");
    if (await pathExists(isolationPath, dependencies.inspect)) {
      throw new Error(`purge isolation path already exists: ${isolationPath}`);
    }
    await dependencies.move(entry.quarantinePath, isolationPath);
    isolated = true;
    await removeIsolatedWorktree(entry, isolationPath, options, dependencies);
    if (await pathExists(isolationPath, dependencies.inspect)) {
      throw new Error("Git reported success but the purge isolation path still exists");
    }
    removed = true;
    const records = await dependencies.runGit([
      "--git-dir",
      entry.target.repositoryCommonDir,
      "worktree",
      "list",
      "--porcelain",
      "-z",
    ]);
    if (
      parseWorktreePorcelain(records).some(
        (record) =>
          record.path === isolationPath ||
          (record.head === entry.target.head && record.branch === entry.target.branch),
      )
    ) {
      throw new Error("Git reported success but the target worktree registration remains or moved");
    }
    await deleteRecoveryRef(entry, dependencies);
    entry = await persist(
      {
        ...entry,
        status: "purged",
        purgedAt: dependencies.clock().toISOString(),
      },
      options,
    );
    return { entry, reclaimedBytes: entry.target.measuredBytes };
  } catch (error) {
    if (removed) {
      throw new WorktreeRecoveryError(
        "QUARANTINE_PURGE_FINALIZE_PENDING",
        "purge removed the worktree but could not persist terminal state; retry purge",
        entry,
        { cause: error },
      );
    }
    if (isolated && isImmutableRecoveryProtection(error)) {
      throw error;
    }
    try {
      if (isolated) {
        return rollbackPurgeIsolation(entry, isolationPath, options, dependencies, error);
      }
      if (await pathExists(entry.quarantinePath, dependencies.inspect)) {
        if (unlocked) {
          await dependencies.runGit([
            "--git-dir",
            entry.target.repositoryCommonDir,
            "worktree",
            "lock",
            "--reason",
            quarantineLockReason(entry),
            entry.quarantinePath,
          ]);
        }
        entry = await persist(
          {
            ...entry,
            status: "quarantined",
            immediatePurge: undefined,
            diagnostic: {
              severity: "error",
              code: "QUARANTINE_PURGE_FAILED",
              message: error instanceof Error ? error.message : String(error),
              adapter: "git",
              resourceId: entry.resourceId,
            },
          },
          options,
        );
        throw new WorktreeRecoveryError(
          "QUARANTINE_PURGE_FAILED",
          unlocked
            ? "purge failed and the quarantine entry was relocked"
            : "purge failed before mutation and the quarantine entry remains retryable",
          entry,
          { cause: error },
        );
      }
      throw error;
    } catch (recoveryError) {
      if (recoveryError instanceof WorktreeRecoveryError && recoveryError.cause === error) {
        throw recoveryError;
      }
      entry = await persist(
        {
          ...entry,
          status: "partial",
          diagnostic: {
            severity: "error",
            code: "QUARANTINE_PURGE_PARTIAL",
            message: `purge left partial state: ${
              recoveryError instanceof Error ? recoveryError.message : String(recoveryError)
            }`,
            adapter: "git",
            resourceId: entry.resourceId,
          },
        },
        options,
      ).catch(() => entry);
      throw new WorktreeRecoveryError(
        "QUARANTINE_PURGE_PARTIAL",
        `purge left partial state; inspect ${options.manifestPath}`,
        entry,
        { cause: recoveryError },
      );
    }
  }
}
