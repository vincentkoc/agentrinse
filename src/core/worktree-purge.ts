import { relative, sep } from "node:path";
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
  // On Windows, move junctions, directory symlinks, and mount points out of the
  // tree first so Git never descends through them. They are links only; their
  // targets stay untouched. A failed removal puts them back before rollback.
  const windows = process.platform === "win32";
  const reparse = windows ? await import("./windows-reparse.js") : undefined;
  const detached =
    reparse === undefined
      ? []
      : await reparse.detachWindowsReparsePoints(isolationPath, {
          // Only ignored, untracked links are moved aside. Tracked symlinks stay so
          // Git's clean-worktree check does not see deletions, and visible
          // untracked links stay so Git still refuses to remove the worktree.
          keepInPlace: async (path) => {
            const relativePath = relative(isolationPath, path).split(sep).join("/");
            const listed = await dependencies.runGit([
              "-C",
              isolationPath,
              "ls-files",
              "-z",
              "--",
              relativePath,
            ]);
            if (listed.split("\0").includes(relativePath)) return true;
            try {
              await dependencies.runGit([
                "-C",
                isolationPath,
                "check-ignore",
                "-q",
                "--",
                relativePath,
              ]);
              return false;
            } catch {
              return true;
            }
          },
        });
  if (reparse !== undefined) {
    // Links left in place must be tracked. An untracked link that Git status
    // hides (status.showUntrackedFiles=no) could otherwise be followed by Git.
    try {
      for (const path of await reparse.listWindowsReparsePoints(isolationPath)) {
        const relativePath = relative(isolationPath, path).split(sep).join("/");
        const listed = await dependencies.runGit([
          "-C",
          isolationPath,
          "ls-files",
          "-z",
          "--",
          relativePath,
        ]);
        if (!listed.split("\0").includes(relativePath)) {
          throw new WorktreeRecoveryError(
            "QUARANTINE_PURGE_TRANSITION_AMBIGUOUS",
            `untracked reparse point remains in the isolated worktree: ${relativePath}`,
            entry,
          );
        }
      }
    } catch (error) {
      if (detached.length > 0) await reparse.restoreWindowsReparsePoints(detached);
      throw error;
    }
  }
  try {
    // The default runner also checks after its asynchronous Git filter probe.
    await dependencies.runGit(
      ["--git-dir", entry.target.repositoryCommonDir, "worktree", "remove", isolationPath],
      options.assertAuthorized,
    );
  } catch (error) {
    if (reparse !== undefined && detached.length > 0) {
      try {
        await reparse.restoreWindowsReparsePoints(detached);
      } catch (restoreError) {
        throw new WorktreeRecoveryError(
          "QUARANTINE_PURGE_TRANSITION_AMBIGUOUS",
          `Git removal failed and detached reparse points could not be restored; inspect ${detached[0]!.holdingDirectory}`,
          entry,
          { cause: restoreError },
        );
      }
    }
    throw error;
  }
  if (reparse !== undefined && detached.length > 0) {
    await reparse.discardWindowsReparsePoints(detached);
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
