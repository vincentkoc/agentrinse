import { z } from "zod";

import { githubOrigin, headActivity, type RepositoryGitRunner } from "./refs.js";
import type { GitStatusFacts } from "./status.js";

export type Completion = {
  state: "finished" | "keep" | "unknown";
  reason: string;
  verifyBinding?: () => Promise<void>;
};
export type FinishCheck = (
  git: RepositoryGitRunner,
  status: GitStatusFacts,
  signal?: AbortSignal,
) => Promise<Completion>;

const repo = z.object({ full_name: z.string().regex(/^[\w.-]+\/[\w.-]+$/u) });
const repository = repo.extend({ fork: z.boolean(), parent: repo.optional() });
const pulls = z.array(
  z.object({
    number: z.number().int().positive(),
    state: z.enum(["open", "closed"]),
    merged_at: z.iso.datetime().nullable(),
    base: z.object({ repo }),
    head: z.object({ repo, ref: z.string(), sha: z.string().regex(/^[a-f0-9]{40}$/u) }),
  }),
);
const unknown: Completion = {
  state: "unknown",
  reason: "Could not verify the GitHub source and pull requests",
};

async function github(path: string, signal: AbortSignal) {
  const response = await fetch("https://api.github.com/repos/" + path, {
    signal,
    redirect: "error",
    headers: {
      Accept: "application/vnd.github+json",
      ...(process.env.GH_TOKEN ? { Authorization: "Bearer " + process.env.GH_TOKEN } : {}),
    },
  });
  if (!response.ok || response.headers.get("link")?.includes('rel="next"'))
    throw new Error("Incomplete GitHub response");
  return response.json();
}

// Read the tracking pair, not the Cartesian product of branch aliases and remotes.
// A matching commit on a different fork must never authorize this checkout.
async function readBinding(git: RepositoryGitRunner, branch: string, head: string) {
  const common = (await git(["rev-parse", "--path-format=absolute", "--git-common-dir"])).trimEnd();
  const names = (await git(["remote"])).trim().split("\n");
  const refs = (
    await git([
      "for-each-ref",
      "--format=%(refname)%00%(objectname)%00%(upstream:remotename)%00%(upstream:remoteref)%00%(push:remotename)%00%(push:remoteref)",
      "--",
      "refs/heads/" + branch,
    ])
  )
    .trimEnd()
    .split("\0");
  const [local, tip, tracking, upstream, push, destination] = refs;
  if (
    !common ||
    refs.length !== 6 ||
    local !== "refs/heads/" + branch ||
    tip !== head ||
    !names[0] ||
    (tracking && !names.includes(tracking)) ||
    (push && !names.includes(push)) ||
    (!tracking && names.length !== 1) ||
    !!tracking !== !!upstream ||
    (destination && !push)
  )
    throw new Error("Ambiguous branch source");
  const source = tracking || names[0];
  const sourceRef = upstream ? upstream.slice("refs/heads/".length) : branch;
  const remotes = [];
  for (const name of names) {
    const fetchUrl = await git(["remote", "get-url", "--all", "--", name]);
    const pushUrl = await git(["remote", "get-url", "--push", "--all", "--", name]);
    const repo = githubOrigin(fetchUrl);
    if (!repo || githubOrigin(pushUrl) !== repo) throw new Error("Cannot verify GitHub remote");
    const branches = new Set([branch]);
    for (const ref of [tracking === name && upstream, push === name && destination]) {
      if (!ref) continue;
      if (!ref.startsWith("refs/heads/")) throw new Error("Unknown remote branch");
      branches.add(ref.slice("refs/heads/".length));
    }
    remotes.push({ name, repo, fetchUrl, pushUrl, branches: [...branches] });
  }
  return { common, refs, remotes, source, sourceRef };
}

// Only the explicit removal command creates this check. Never reuse a PR verdict.
export function finishCheck(timeoutMs: number, cutoff: number, signal?: AbortSignal): FinishCheck {
  const bindings = new Map<string, string>();
  return async (git, status, inspection) => {
    const { branch, head } = status;
    if (!branch || !head) return unknown;
    try {
      const bound = AbortSignal.any([
        AbortSignal.timeout(timeoutMs),
        ...(signal ? [signal] : []),
        ...(inspection ? [inspection] : []),
      ]);
      const binding = await readBinding(git, branch, head);
      const key = JSON.stringify([binding.common, branch]);
      const identity = JSON.stringify(binding);
      const verifyBinding = async () => {
        if (JSON.stringify(await readBinding(git, branch, head)) !== identity)
          throw new Error("Worktree branch or remote changed");
      };
      let finished: string | undefined;
      for (const { name, repo, branches } of binding.remotes) {
        const info = repository.parse(await github(repo, bound));
        if (info.full_name.toLowerCase() !== repo || (info.fork && !info.parent)) return unknown;
        const bases = [repo];
        if (info.parent) bases.push(info.parent.full_name.toLowerCase());
        for (const base of bases)
          for (const ref of branches) {
            const query = new URLSearchParams({
              state: "all",
              head: repo.split("/")[0] + ":" + ref,
              per_page: "100",
            });
            const rows = pulls.parse(await github(base + "/pulls?" + query, bound));
            for (const pr of rows) {
              if (
                pr.base.repo.full_name.toLowerCase() !== base ||
                pr.head.repo.full_name.toLowerCase() !== repo ||
                pr.head.ref !== ref
              )
                return unknown;
              if (pr.state === "open")
                return { state: "keep", reason: "Open pull request " + base + "#" + pr.number };
              if (
                pr.merged_at &&
                pr.head.sha === head &&
                name === binding.source &&
                ref === binding.sourceRef
              )
                finished = "Merged pull request " + base + "#" + pr.number + " at this commit";
            }
          }
      }
      const activity = await headActivity(git);
      if (!Number.isFinite(activity) || activity > cutoff)
        return { state: "keep", reason: "Recent or unknown HEAD activity" };
      if (!finished)
        return { state: "keep", reason: "No merged pull request for this branch and commit" };
      const proof = JSON.stringify([identity, finished]);
      if (bindings.has(key) && bindings.get(key) !== proof) return unknown;
      await verifyBinding();
      bound.throwIfAborted();
      bindings.set(key, proof);
      return { state: "finished", reason: finished, verifyBinding };
    } catch {
      signal?.throwIfAborted();
      inspection?.throwIfAborted();
      return unknown;
    }
  };
}
