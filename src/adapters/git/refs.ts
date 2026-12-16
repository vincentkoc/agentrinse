import type { GitStatusFacts } from "./status.js";

export type RepositoryGitRunner = (args: string[]) => Promise<string>;

export function branchRef(branch: string | undefined): string | undefined {
  return branch === undefined || branch.startsWith("refs/") ? branch : `refs/heads/${branch}`;
}

export function upstreamRef(upstream: string | undefined): string | undefined {
  return upstream === undefined || upstream.startsWith("refs/")
    ? upstream
    : `refs/remotes/${upstream}`;
}

async function gitRefExists(runGit: RepositoryGitRunner, gitRef: string): Promise<boolean> {
  const refs = (await runGit(["for-each-ref", "--format=%(refname)", "--", gitRef]))
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (refs.some((ref) => !ref.startsWith("refs/"))) {
    throw new Error(`invalid Git ref inspection output for ${gitRef}`);
  }
  return refs.includes(gitRef);
}

async function gitRefContainsHead(
  runGit: RepositoryGitRunner,
  head: string,
  gitRef: string,
  requireCompleteHistory = false,
): Promise<boolean> {
  if (!(await gitRefExists(runGit, gitRef))) {
    return false;
  }
  if (gitRef.startsWith("refs/tags/")) {
    return (await runGit(["rev-parse", `${gitRef}^{commit}`])).trim() === head;
  }
  const contains =
    (await runGit(["rev-list", "--max-count=1", head, "--not", gitRef])).trim() === "";
  if (
    !contains &&
    requireCompleteHistory &&
    (await runGit(["rev-parse", "--is-shallow-repository"])).trim() !== "false"
  ) {
    throw new Error("shallow Git history cannot rule out a ref pin");
  }
  return contains;
}

export async function headActivity(git: RepositoryGitRunner) {
  const selector = (
    await git(["reflog", "show", "-1", "--date=unix", "--format=%gD", "HEAD"])
  ).trim();
  return Number(/^HEAD@\{(\d+)\}$/u.exec(selector)?.[1]) * 1000;
}

export async function reachableFromRemote(runGit: RepositoryGitRunner, head: string) {
  return (await runGit(["rev-list", "--max-count=1", head, "--not", "--remotes"])).trim() === "";
}

export async function isPushedHead(
  runGit: RepositoryGitRunner,
  input: {
    head: string;
    upstream?: string;
    ahead: number;
    remoteConfigured: boolean;
    detached: boolean;
  },
): Promise<boolean> {
  if (!input.remoteConfigured || input.detached) {
    return false;
  }
  const upstream = upstreamRef(input.upstream);
  if (upstream === undefined) {
    return reachableFromRemote(runGit, input.head);
  }
  return (
    upstream.startsWith("refs/remotes/") &&
    input.ahead === 0 &&
    (await gitRefContainsHead(runGit, input.head, upstream))
  );
}

export async function pushedWorktreeStatus(runGit: RepositoryGitRunner, status: GitStatusFacts) {
  if (!status.head || !status.branch) return false;
  return isPushedHead(runGit, {
    head: status.head,
    ...(status.upstream === undefined ? {} : { upstream: status.upstream }),
    ahead: status.ahead,
    remoteConfigured: (await runGit(["remote"])).trim() !== "",
    detached: false,
  });
}

export async function matchingGitRefPins(
  runGit: RepositoryGitRunner,
  head: string,
  gitRefs: readonly string[],
): Promise<string[]> {
  const matches: string[] = [];
  for (const gitRef of gitRefs) {
    if (await gitRefContainsHead(runGit, head, gitRef, true)) {
      matches.push(gitRef);
    }
  }
  return matches;
}

export function githubOrigin(value: string) {
  return /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/u
    .exec(value.trim())?.[1]
    ?.toLowerCase();
}
