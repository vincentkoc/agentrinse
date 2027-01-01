import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

import { artifactProjectEnabled } from "../config/action-policy.js";
import { artifactPolicy } from "../config/rule-options.js";
import { hasCacheTag, requiresCacheTag } from "../rules/build/cache-tag.js";
import { artifactMeasurementChanged, isArtifactAgentState } from "./artifact-measurement.js";
import type { AgentRinseConfig } from "../config/schema.js";
import { openClawPathProtection } from "../adapters/openclaw-ownership.js";
import type { ArtifactRemoveAction } from "../contracts/action.js";
import type { Diagnostic } from "../contracts/diagnostic.js";
import { inspectArtifactGitState } from "./artifact-git-state.js";
import { measurePath, type Measurement } from "./measure.js";
import { findMountBoundaries, type MountBoundaryResult } from "./mount-boundaries.js";
import { findProcessesUsingPath, type ProcessOwnershipResult } from "./process-ownership.js";
import { isPathInside } from "./safety.js";
import { sameCanonicalPath } from "./windows-paths.js";

export type ArtifactRevalidationResult =
  | { status: "valid"; measurement: Measurement }
  | { status: "stale"; diagnostic: Diagnostic };

export type ArtifactRevalidationDependencies = {
  cwd?: string;
  now?: () => Date;
  measure?: typeof measurePath;
  processProbe?: (path: string) => Promise<ProcessOwnershipResult>;
  mountProbe?: (path: string) => Promise<MountBoundaryResult>;
};

function stale(
  action: ArtifactRemoveAction,
  code: string,
  message: string,
): ArtifactRevalidationResult {
  return {
    status: "stale",
    diagnostic: {
      severity: "warning",
      code,
      message,
      adapter: action.adapter,
      resourceId: action.resourceId,
    },
  };
}

export async function revalidateArtifactRemove(
  action: ArtifactRemoveAction,
  home: string,
  config: AgentRinseConfig,
  dependencies: ArtifactRevalidationDependencies = {},
): Promise<ArtifactRevalidationResult> {
  const projectRoot = resolve(action.target.projectRoot);
  const targetPath = resolve(action.target.path);
  const expectedPath = resolve(join(projectRoot, action.target.name));
  if (projectRoot === resolve(home)) {
    return stale(
      action,
      "ARTIFACT_PROJECT_IS_HOME",
      "artifact project root must be below, not equal to, the audited home",
    );
  }

  if (
    !isAbsolute(action.target.projectRoot) ||
    !isAbsolute(action.target.path) ||
    targetPath !== expectedPath ||
    !isPathInside(home, projectRoot) ||
    !isPathInside(projectRoot, targetPath) ||
    !artifactProjectEnabled(action, config)
  ) {
    return stale(
      action,
      "ARTIFACT_SCOPE_CHANGED",
      "artifact path is no longer within the exact configured cleanup scope",
    );
  }

  if (config.adapters.openclaw?.enabled === true) {
    const reason = await openClawPathProtection(
      home,
      config,
      [targetPath],
      dependencies.now?.() ?? new Date(),
    );
    if (reason) return stale(action, "OPENCLAW_ARTIFACT_PROTECTED", reason);
  }

  const cwd = resolve(dependencies.cwd ?? process.cwd());
  if (isPathInside(targetPath, cwd)) {
    return stale(
      action,
      "ARTIFACT_OWNS_CWD",
      "artifact is the current working directory or one of its ancestors",
    );
  }

  try {
    const [homeStats, projectStats, targetStats] = await Promise.all([
      lstat(resolve(home)),
      lstat(projectRoot),
      lstat(targetPath),
    ]);
    if (
      !homeStats.isDirectory() ||
      homeStats.isSymbolicLink() ||
      !projectStats.isDirectory() ||
      projectStats.isSymbolicLink() ||
      !targetStats.isDirectory() ||
      targetStats.isSymbolicLink() ||
      projectStats.dev !== targetStats.dev
    ) {
      return stale(
        action,
        "ARTIFACT_TYPE_CHANGED",
        "home, project root, and artifact must remain real directories",
      );
    }

    const [homeReal, projectReal, targetReal, cwdReal] = await Promise.all([
      realpath(resolve(home)),
      realpath(projectRoot),
      realpath(targetPath),
      realpath(cwd),
    ]);
    if (
      !(await sameCanonicalPath(homeReal, resolve(home))) ||
      !(await sameCanonicalPath(projectReal, projectRoot)) ||
      !(await sameCanonicalPath(targetReal, targetPath)) ||
      !isPathInside(homeReal, projectReal) ||
      !(await sameCanonicalPath(targetReal, resolve(join(projectReal, action.target.name))))
    ) {
      return stale(
        action,
        "ARTIFACT_REALPATH_CHANGED",
        "artifact realpath no longer matches its planned project root",
      );
    }

    if (isPathInside(targetReal, cwdReal)) {
      return stale(
        action,
        "ARTIFACT_OWNS_CWD",
        "artifact is the physical current working directory or one of its ancestors",
      );
    }

    if (
      targetStats.dev !== action.target.device ||
      targetStats.ino !== action.target.inode ||
      targetStats.mtimeMs !== action.target.mtimeMs
    ) {
      return stale(
        action,
        "ARTIFACT_IDENTITY_CHANGED",
        "artifact filesystem identity changed after planning",
      );
    }

    const mounts = await (dependencies.mountProbe ?? findMountBoundaries)(targetPath);
    if (mounts.status !== "clear") {
      return stale(
        action,
        mounts.status === "blocked"
          ? "ARTIFACT_MOUNT_BOUNDARY"
          : "ARTIFACT_MOUNT_INSPECTION_UNKNOWN",
        mounts.status === "blocked"
          ? "artifact contains a filesystem mount boundary"
          : "filesystem mount boundaries could not be proven absent",
      );
    }

    if (requiresCacheTag(action.target.name) && !(await hasCacheTag(targetPath, targetStats.dev))) {
      return stale(
        action,
        "ARTIFACT_CACHE_TAG_UNVERIFIED",
        "artifact cache declaration could not be verified",
      );
    }
    const measurement = await (dependencies.measure ?? measurePath)(targetPath, {
      maxEntries: config.audit.maxEntries,
      protectEntry: isArtifactAgentState,
    });
    if (measurement.protectedEntries) {
      return stale(
        action,
        "ARTIFACT_NESTED_AGENT_STATE",
        "artifact contains protected agent state",
      );
    }
    if (artifactMeasurementChanged(measurement, action.target)) {
      return stale(
        action,
        "ARTIFACT_CONTENT_CHANGED",
        "artifact contents changed or could not be measured completely",
      );
    }

    const gitState = await inspectArtifactGitState(projectRoot, action.target.name);
    if (gitState.status !== "clear") {
      return stale(
        action,
        gitState.status === "tracked" ? "ARTIFACT_GIT_TRACKED" : "ARTIFACT_GIT_STATUS_UNKNOWN",
        gitState.status === "tracked"
          ? "Git tracks files inside this artifact"
          : `Git tracking could not be verified: ${gitState.reason}`,
      );
    }

    if (measurement.specialEntries > 0) {
      return stale(
        action,
        "ARTIFACT_SPECIAL_ENTRY",
        "artifact contains a socket, pipe, device, or another unsupported filesystem entry",
      );
    }

    const policy = artifactPolicy(config.artifacts, action.target.name);
    const ageMs = (dependencies.now?.() ?? new Date()).getTime() - measurement.newestMtimeMs;
    if (
      !policy.enabled ||
      measurement.bytes < policy.minBytes ||
      ageMs < policy.minAgeMinutes * 60_000
    ) {
      return stale(
        action,
        "ARTIFACT_POLICY_CHANGED",
        "artifact no longer meets the configured size and age retention policy",
      );
    }

    const ownership = await (dependencies.processProbe ?? findProcessesUsingPath)(targetPath);
    if (ownership.status !== "idle") {
      return stale(
        action,
        ownership.status === "busy" ? "ARTIFACT_PROCESS_ACTIVE" : "ARTIFACT_PROCESS_UNKNOWN",
        ownership.status === "busy"
          ? "a same-user process currently owns the artifact"
          : "process ownership could not be proven idle",
      );
    }

    return { status: "valid", measurement };
  } catch (error) {
    return stale(
      action,
      "ARTIFACT_REVALIDATION_FAILED",
      error instanceof Error ? error.message : String(error),
    );
  }
}
