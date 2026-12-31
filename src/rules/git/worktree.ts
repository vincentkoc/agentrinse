import { basename } from "node:path";
import type { ResourceSnapshot } from "../../contracts/resource.js";
import type { RootEvidence } from "../../contracts/finding.js";
import type { ReachabilityIndex } from "../../core/reachability.js";
import { registrationProtections } from "./registration.js";

export function stashProtectionRoots(
  facts: ResourceSnapshot["facts"],
  observedAt: string,
): RootEvidence[] {
  const roots: RootEvidence[] = [];
  if (typeof facts.stashedEntries === "number" && facts.stashedEntries > 0) {
    roots.push({
      code: "stashed-worktree",
      source: "git",
      observedAt,
      detail: "Git has a stash labeled for this worktree's branch.",
    });
  }
  if (
    typeof facts.unclassifiedStashedEntries === "number" &&
    facts.unclassifiedStashedEntries > 0
  ) {
    roots.push({
      code: "stash-ownership-unknown",
      source: "git",
      observedAt,
      detail: "Git has stashes whose branch ownership cannot be established.",
    });
  }
  return roots;
}

export function sessionProtection(root: RootEvidence): boolean {
  return [
    "recent-session",
    "active-session",
    "unknown-provider-state",
    "registered-project",
    "provider-managed-worktree",
  ].includes(root.code);
}

export function confirmedRetention(root: RootEvidence): boolean {
  return (
    [
      "recent-resource",
      "git-lock",
      "worktree-registration-unsafe",
      "detached-worktree",
      "live-process-worktree",
      "unpushed-commit",
      "stashed-worktree",
      "ignored-worktree-content",
      "ignored-dependency-install",
    ].includes(root.code) || sessionProtection(root)
  );
}

export function worktreeProtectionRoots(
  resource: ResourceSnapshot,
  observedAt: string,
  minAgeMinutes: number,
  reachability?: ReachabilityIndex,
): RootEvidence[] {
  const facts = resource.facts;
  const roots: RootEvidence[] = registrationProtections({
    isMain: facts.isMain === true,
    platform: String(facts.platform),
    bare: facts.bare === true,
    prunable: facts.prunable,
    locked: facts.locked,
  }).map(({ code, detail }) => ({ code, source: "git", observedAt, detail }));

  function protect(code: string, detail: string, source = "git") {
    roots.push({ code, source, observedAt, detail });
  }

  if (facts.missing === true) {
    if (facts.locked !== undefined || facts.prunable !== undefined) return roots;
    protect("missing-worktree", "The checkout is missing and Git has not marked it prunable.");
    return roots;
  }
  if (facts.processOwnership === "busy") {
    protect("live-process-worktree", "A running process is using this worktree.", "process");
  }
  if (facts.detached === true) {
    protect("detached-worktree", "Detached worktrees are outside the 0.3 quarantine boundary.");
  }
  roots.push(
    ...(reachability?.rootsForResource(resource.resource, resource.facts, observedAt) ?? []),
  );
  if (typeof facts.ageMinutes === "number" && facts.ageMinutes < minAgeMinutes) {
    const window =
      minAgeMinutes % 1440 === 0 ? minAgeMinutes / 1440 + " days" : minAgeMinutes + " minutes";
    protect("recent-resource", `Changed within the last ${window}.`);
  }
  if (
    Number(facts.staged ?? 0) +
      Number(facts.modified ?? 0) +
      Number(facts.untracked ?? 0) +
      Number(facts.conflicted ?? 0) >
    0
  ) {
    protect("dirty-worktree", "Git reports staged, modified, conflicted, or untracked work.");
  }
  if (typeof facts.ignored === "number" && facts.ignored > 0) {
    if (facts.ignored === facts.ignoredDependencyInstalls) {
      protect(
        "ignored-dependency-install",
        "Only ignored node_modules directories remain. Remove the checkout through its owner's native route.",
      );
    } else {
      protect(
        "ignored-worktree-content",
        "Git reports ignored content that would be lost by whole-worktree cleanup.",
      );
    }
  }
  roots.push(...stashProtectionRoots(facts, observedAt));
  if (typeof facts.statusSuppressedEntries === "number" && facts.statusSuppressedEntries > 0) {
    protect(
      "git-status-suppressed",
      "Git index flags suppress status visibility for one or more tracked paths.",
    );
  }
  if (Array.isArray(facts.operations) && facts.operations.length > 0) {
    protect(
      "git-operation-in-progress",
      `Git operation in progress: ${facts.operations.join(", ")}.`,
    );
  }
  if (facts.finishState !== undefined) {
    if (facts.finishState !== "finished" && typeof facts.finishReason === "string")
      protect("unfinished-worktree", facts.finishReason);
    else if (facts.finishState !== "finished" && !roots.length)
      protect("unfinished-worktree", "Worktree completion could not be verified.");
  } else if (facts.remoteHistoryComplete === false) {
    protect(
      "remote-history-incomplete",
      "Shallow history cannot prove whether the work is pushed.",
    );
  } else if (facts.unpushed === true) {
    protect("unpushed-commit", "Local remote-tracking refs do not contain the worktree HEAD.");
  } else if (facts.remoteConfigured === true && !facts.detached && facts.remoteReachable !== true) {
    protect(
      "upstream-unverified",
      "The configured upstream does not prove this checkout is pushed.",
    );
  }
  if (
    facts.directoryMtimeMs !== undefined &&
    (roots.some(confirmedRetention) || facts.remoteHistoryComplete === false)
  )
    return roots.sort((a, b) => a.code.localeCompare(b.code));
  if (facts.processOwnership === "unknown") {
    protect(
      "process-ownership-incomplete",
      "Live process ownership could not be proven completely.",
      "process",
    );
  }
  if (facts.remoteConfigured !== true) {
    protect("unknown-remote", "No configured remote is available for reachability proof.");
  }
  if (
    resource.resource.path !== undefined &&
    basename(resource.resource.path) === ".agentrinse-quarantine"
  ) {
    protect(
      "worktree-quarantine-path-reserved",
      "A worktree cannot use AgentRinse's reserved quarantine container path.",
    );
  }
  if (
    typeof facts.head !== "string" ||
    typeof facts.branch !== "string" ||
    typeof facts.repositoryCommonDir !== "string"
  ) {
    protect(
      "worktree-identity-incomplete",
      "Worktree HEAD, branch, or common Git directory could not be proven.",
    );
  }
  if (facts.hasSubmodules === true) {
    protect(
      "worktree-submodules",
      "Worktrees containing gitlink entries are not quarantine candidates.",
    );
  }
  if (
    resource.measuredBytes === undefined ||
    facts.measurementTruncated === true ||
    typeof facts.fingerprint !== "string"
  ) {
    protect(
      "worktree-measurement-incomplete",
      "Worktree contents could not be measured completely.",
    );
  }
  if (
    (typeof facts.specialEntries === "number" && facts.specialEntries > 0) ||
    (typeof facts.mountBoundaries === "number" && facts.mountBoundaries > 0) ||
    facts.mountBoundaryStatus === "blocked"
  ) {
    protect(
      "worktree-filesystem-boundary",
      "Worktree contents include an unsupported filesystem entry or mount boundary.",
    );
  }
  if (facts.mountBoundaryStatus !== "clear") {
    protect(
      "worktree-mount-inspection-incomplete",
      "Filesystem mount boundaries could not be proven absent.",
    );
  }
  if (typeof facts.ageMinutes !== "number") {
    protect("worktree-activity-incomplete", "The last worktree activity could not be established.");
  }
  if (facts.inspectionComplete !== true) {
    protect(
      "git-inspection-incomplete",
      "Git state or reachability could not be proven completely.",
    );
  }
  if (facts.processOwnershipDeferred === true && roots.length === 0) {
    protect(
      "process-ownership-deferred",
      "Process ownership was deferred for a supposedly protected worktree, but no protection root remained.",
      "process",
    );
  }
  return roots.sort((left, right) => left.code.localeCompare(right.code));
}
