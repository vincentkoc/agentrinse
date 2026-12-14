import { isAbsolute, resolve } from "node:path";

import { isPathInside } from "./safety.js";

import type { RootEvidence } from "../contracts/finding.js";
import type { ResourceKind, ResourceRef } from "../contracts/resource.js";

type ReachabilityEvidence = Omit<RootEvidence, "observedAt"> & {
  expiresAt?: string;
};

export type ReachabilityRoot = ReachabilityEvidence & {
  path: string;
  scope?: "exact" | "overlap" | "subtree";
  resourceKinds?: readonly ResourceKind[];
  matchesPath?: (path: string) => boolean;
  describeMatch?: (
    registeredPath: string,
    workspacePath: string,
  ) => Pick<RootEvidence, "code" | "detail">;
};

export class ReachabilityIndex {
  private readonly roots = new Map<string, ReachabilityRoot>();
  private readonly resourceRoots = new Map<string, ReachabilityEvidence>();
  private readonly gitRefRoots = new Map<string, ReachabilityEvidence>();
  private readonly threadDirectories = new Set<string>();
  private readonly globalRoots = new Map<string, ReachabilityEvidence>();

  noteThreadDirectory(path: string): boolean {
    if (!isAbsolute(path) || path.includes("\0")) return false;
    this.threadDirectories.add(resolve(path));
    return true;
  }

  hasThreadDirectory(path: string): boolean {
    return this.threadDirectories.has(resolve(path));
  }

  add(root: ReachabilityRoot): void {
    const path = resolve(root.path);
    const resourceKinds = [...(root.resourceKinds ?? [])].sort();
    const key = `${root.code}\0${root.source}\0${path}\0${root.scope ?? "overlap"}\0${resourceKinds.join(",")}\0${root.evidenceRef ?? ""}`;
    this.roots.set(key, { ...root, path });
  }

  addGlobal(root: ReachabilityEvidence): void {
    const key = `${root.code}\0${root.source}\0${root.evidenceRef ?? ""}`;
    this.globalRoots.set(key, root);
  }

  addResource(resourceId: string, root: ReachabilityEvidence): void {
    const key = `${resourceId}\0${root.code}\0${root.source}\0${root.evidenceRef ?? ""}`;
    this.resourceRoots.set(key, root);
  }

  addGitRef(gitRef: string, root: ReachabilityEvidence): void {
    const key = `${gitRef}\0${root.code}\0${root.source}\0${root.evidenceRef ?? ""}`;
    this.gitRefRoots.set(key, root);
  }

  bindGitRefsToPath(
    path: string,
    gitRefs: Iterable<string>,
    observedAt: string,
    inspectionComplete = true,
  ): void {
    const refs = new Set(gitRefs);
    for (const [key, root] of this.gitRefRoots) {
      if (!this.isCurrent(root, observedAt)) {
        continue;
      }
      const gitRef = key.slice(0, key.indexOf("\0"));
      if (inspectionComplete && !refs.has(gitRef)) {
        continue;
      }
      this.add({
        ...root,
        path,
        scope: "subtree",
        ...(inspectionComplete
          ? {}
          : { detail: "A configured Git ref pin could not be ruled out for this worktree." }),
      });
    }
  }

  protectUnresolvedGitRefs(observedAt: string): void {
    for (const root of this.gitRefRoots.values()) {
      if (this.isCurrent(root, observedAt)) {
        this.addGlobal({
          ...root,
          detail: "Configured Git ref pins could not be resolved.",
        });
      }
    }
  }

  activeGitRefs(observedAt: string): string[] {
    return [...this.gitRefRoots]
      .filter(([, root]) => this.isCurrent(root, observedAt))
      .map(([key]) => key.slice(0, key.indexOf("\0")))
      .sort();
  }

  private isCurrent(root: ReachabilityEvidence, observedAt: string): boolean {
    return root.expiresAt === undefined || Date.parse(root.expiresAt) > Date.parse(observedAt);
  }

  private evidence(root: ReachabilityEvidence, observedAt: string): RootEvidence {
    const { expiresAt: _expiresAt, ...evidence } = root;
    return { ...evidence, observedAt };
  }

  private sort(roots: RootEvidence[]): RootEvidence[] {
    return roots.sort((left, right) => {
      const byCode = left.code.localeCompare(right.code);
      if (byCode !== 0) {
        return byCode;
      }
      const bySource = left.source.localeCompare(right.source);
      return bySource !== 0
        ? bySource
        : (left.evidenceRef ?? "").localeCompare(right.evidenceRef ?? "");
    });
  }

  private pathRoots(
    path: string,
    observedAt: string,
    resourceKind?: ResourceKind,
    workspacePath = path,
  ): RootEvidence[] {
    const target = resolve(path);
    const matchingRoots = [...this.roots.values()]
      .filter((root) => this.isCurrent(root, observedAt))
      .filter(
        (root) =>
          root.resourceKinds === undefined ||
          (resourceKind !== undefined && root.resourceKinds.includes(resourceKind)),
      )
      .filter((root) =>
        root.matchesPath
          ? root.matchesPath(target)
          : root.scope === "exact"
            ? root.path === target
            : root.scope === "subtree"
              ? isPathInside(root.path, target)
              : isPathInside(root.path, target) || isPathInside(target, root.path),
      )
      .map(
        ({
          path: registeredPath,
          scope: _scope,
          resourceKinds: _resourceKinds,
          matchesPath: _matchesPath,
          describeMatch,
          ...root
        }) =>
          this.evidence(
            describeMatch
              ? { ...root, ...describeMatch(registeredPath, resolve(workspacePath)) }
              : root,
            observedAt,
          ),
      );
    const globalRoots = [...this.globalRoots.values()]
      .filter((root) => this.isCurrent(root, observedAt))
      .map((root) => this.evidence(root, observedAt));

    return this.sort([...matchingRoots, ...globalRoots]);
  }

  rootsFor(path: string, observedAt: string): RootEvidence[] {
    return this.pathRoots(path, observedAt);
  }

  rootsForResource(
    resource: ResourceRef,
    facts: Record<string, unknown>,
    observedAt: string,
  ): RootEvidence[] {
    // Artifact protection still intersects the resource path. Its workspace label describes the configured project.
    const workspacePath =
      resource.kind === "build-artifact" &&
      resource.path !== undefined &&
      typeof facts.projectRoot === "string" &&
      isAbsolute(facts.projectRoot) &&
      isPathInside(facts.projectRoot, resource.path)
        ? facts.projectRoot
        : resource.path;
    const roots =
      resource.path === undefined
        ? this.pathRoots("/", observedAt, resource.kind)
        : this.pathRoots(resource.path, observedAt, resource.kind, workspacePath);
    for (const [key, root] of this.resourceRoots) {
      if (key.startsWith(`${resource.id}\0`) && this.isCurrent(root, observedAt)) {
        roots.push(this.evidence(root, observedAt));
      }
    }

    const branch = typeof facts.branch === "string" ? facts.branch : undefined;
    const upstream = typeof facts.upstream === "string" ? facts.upstream : undefined;
    const gitRefs = new Set(
      Array.isArray(facts.gitRefs)
        ? facts.gitRefs.filter((value): value is string => typeof value === "string")
        : [],
    );
    for (const [key, root] of this.gitRefRoots) {
      const gitRef = key.slice(0, key.indexOf("\0"));
      const matchesBranch =
        branch === gitRef ||
        (gitRef.startsWith("refs/heads/") && branch === gitRef.slice("refs/heads/".length));
      const matchesUpstream =
        upstream === gitRef ||
        (gitRef.startsWith("refs/remotes/") && upstream === gitRef.slice("refs/remotes/".length));
      if (
        (matchesBranch || matchesUpstream || gitRefs.has(gitRef)) &&
        this.isCurrent(root, observedAt)
      ) {
        roots.push(this.evidence(root, observedAt));
      }
    }
    return this.sort(roots);
  }

  size(): number {
    return (
      this.roots.size + this.resourceRoots.size + this.gitRefRoots.size + this.globalRoots.size
    );
  }
}
