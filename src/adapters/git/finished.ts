import { z } from "zod";

import {
  githubOrigin,
  headActivity,
  reachableFromRemote,
  type RepositoryGitRunner,
} from "./refs.js";
import type { GitStatusFacts } from "./status.js";

export type Completion = { state: "finished" | "keep" | "unknown"; reason: string };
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
  reason: "Could not verify pull requests or branch history",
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

// Only the explicit removal command creates this check. Bind the repository,
// branch and exact tip across the preview, quarantine and purge. Never reuse a PR verdict.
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
      const common = (
        await git(["rev-parse", "--path-format=absolute", "--git-common-dir"])
      ).trimEnd();
      const names = (await git(["remote"])).trim().split("\n");
      const urls = await Promise.all(
        names.flatMap((name) => [
          git(["remote", "get-url", "--all", "--", name]),
          git(["remote", "get-url", "--push", "--all", "--", name]),
        ]),
      );
      const tracked = (
        await git([
          "for-each-ref",
          "--format=%(refname)%00%(upstream:remoteref)%00%(push:remoteref)",
          "--",
          "refs/heads/" + branch,
        ])
      )
        .trimEnd()
        .split("\0");
      if (tracked.length !== 3 || tracked.shift() !== "refs/heads/" + branch) return unknown;
      const branches = new Set([branch]);
      for (const ref of tracked) {
        if (!ref) continue;
        if (!ref.startsWith("refs/heads/")) return unknown;
        branches.add(ref.slice("refs/heads/".length));
      }
      const key = JSON.stringify([common, branch]);
      const identity = JSON.stringify([head, status.upstream, tracked, names, urls]);
      if (bindings.has(key) && bindings.get(key) !== identity) return unknown;
      bindings.set(key, identity);
      const repositories = new Set<string>();
      for (const url of urls) {
        const name = githubOrigin(url);
        if (name) repositories.add(name);
        else if (/github\.com|\n.+/iu.test(url.trim())) return unknown;
      }
      let finished: string | undefined;
      for (const name of repositories) {
        const info = repository.parse(await github(name, bound));
        if (info.full_name.toLowerCase() !== name || (info.fork && !info.parent)) return unknown;
        const bases = [name];
        if (info.parent) bases.push(info.parent.full_name.toLowerCase());
        for (const base of bases)
          for (const ref of branches) {
            const query = new URLSearchParams({
              state: "all",
              head: name.split("/")[0] + ":" + ref,
              per_page: "100",
            });
            const rows = pulls.parse(await github(base + "/pulls?" + query, bound));
            for (const pr of rows) {
              if (
                pr.base.repo.full_name.toLowerCase() !== base ||
                pr.head.repo.full_name.toLowerCase() !== name ||
                pr.head.ref !== ref
              )
                return unknown;
              if (pr.state === "open")
                return { state: "keep", reason: "Open pull request " + base + "#" + pr.number };
              if (pr.head.sha === head)
                finished = `${pr.merged_at ? "Merged" : "Closed"} pull request ${base}#${pr.number} at this commit`;
            }
          }
      }
      const activity = await headActivity(git);
      if (!Number.isFinite(activity) || activity > cutoff)
        return { state: "keep", reason: "Recent or unknown HEAD activity" };
      if (finished) return { state: "finished", reason: finished };
      if (await reachableFromRemote(git, head))
        return { state: "finished", reason: "Branch tip is in remote-tracking history" };
      return { state: "keep", reason: "No finished pull request or push verified for this commit" };
    } catch {
      signal?.throwIfAborted();
      inspection?.throwIfAborted();
      return unknown;
    }
  };
}
