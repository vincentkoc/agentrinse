import { branchRef, type RepositoryGitRunner } from "./refs.js";

export type StashFacts = {
  stashedEntries: number;
  otherBranchStashedEntries: number;
  unclassifiedStashedEntries: number;
};

export function classifyStashes(subjects: string, branch: string | undefined): StashFacts {
  const facts = { stashedEntries: 0, otherBranchStashedEntries: 0, unclassifiedStashedEntries: 0 };
  if (subjects === "") return facts;
  const entries = subjects.split("\0");
  if (entries.at(-1) === "") entries.pop();
  for (const subject of entries) {
    // Custom stash-store messages and detached stashes have no branch ownership proof.
    const match = /^(?:WIP on|On) ([^\s\p{Cc}:]+): /u.exec(subject);
    if (!match || branch === undefined) facts.unclassifiedStashedEntries++;
    else if (branchRef(match[1]) === branchRef(branch)) facts.stashedEntries++;
    else facts.otherBranchStashedEntries++;
  }
  return facts;
}

export async function inspectStashes(
  runGit: RepositoryGitRunner,
  branch: string | undefined,
): Promise<StashFacts> {
  return classifyStashes(await runGit(["stash", "list", "-z", "--format=%gs"]), branch);
}
