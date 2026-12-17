import type { RepositoryGitRunner } from "./refs.js";

export type StashFacts = {
  stashedEntries: number;
  otherBranchStashedEntries: number;
  unclassifiedStashedEntries: number;
};

function isBranchLabel(name: string): boolean {
  if (
    name === "HEAD" ||
    name.startsWith("-") ||
    name.endsWith(".") ||
    name.includes("..") ||
    name.includes("@{")
  )
    return false;
  for (const component of name.split("/")) {
    if (!component || component.startsWith(".") || component.endsWith(".lock")) return false;
  }
  for (const character of name) {
    const code = character.codePointAt(0)!;
    if (code <= 0x20 || code === 0x7f || ["~", "^", ":", "?", "*", "[", "\\"].includes(character)) {
      return false;
    }
  }
  return true;
}

export function classifyStashes(subjects: string, branch: string | undefined): StashFacts {
  const facts = { stashedEntries: 0, otherBranchStashedEntries: 0, unclassifiedStashedEntries: 0 };
  if (subjects === "") return facts;
  const entries = subjects.split("\0");
  if (entries.at(-1) === "") entries.pop();
  for (const subject of entries) {
    // Git writes literal short branch names here; custom messages can imitate valid labels.
    const match = /^(?:WIP on|On) ([^:]+): /u.exec(subject);
    if (!match || !isBranchLabel(match[1]!) || branch === undefined)
      facts.unclassifiedStashedEntries++;
    else if (match[1] === branch) facts.stashedEntries++;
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
