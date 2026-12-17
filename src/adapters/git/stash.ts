// Git writes "WIP on <branch>: ..." or "On <branch>: ..." as each stash's reflog subject.
// Ref names cannot contain ":", so the prefix identifies the branch exactly.
export function countBranchStashes(subjects: string, branch: string): number {
  const prefixes = [`WIP on ${branch}: `, `On ${branch}: `];
  return subjects
    .split("\0")
    .filter((subject) => prefixes.some((prefix) => subject.startsWith(prefix))).length;
}
