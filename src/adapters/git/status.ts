import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { artifactNames } from "../../rules/builtin.generated.js";
import { worktreeGit } from "./inventory-command.js";

export type GitStatusFacts = {
  head?: string;
  branch?: string;
  upstream?: string;
  ahead: number;
  behind: number;
  staged: number;
  modified: number;
  untracked: number;
  conflicted: number;
  ignored: number;
};

function changeFlags(token: string): { staged: boolean; modified: boolean } {
  return {
    staged: token[0] !== undefined && token[0] !== ".",
    modified: token[1] !== undefined && token[1] !== ".",
  };
}

export function parseGitStatusPorcelainV2(input: string): GitStatusFacts {
  const facts: GitStatusFacts = {
    ahead: 0,
    behind: 0,
    staged: 0,
    modified: 0,
    untracked: 0,
    conflicted: 0,
    ignored: 0,
  };
  let expectRenameSource = false;

  for (const token of input.split("\0")) {
    if (token === "") {
      continue;
    }
    if (expectRenameSource) {
      expectRenameSource = false;
      continue;
    }
    if (token.startsWith("# branch.oid ")) {
      const value = token.slice("# branch.oid ".length);
      if (value !== "(initial)") {
        facts.head = value;
      }
      continue;
    }
    if (token.startsWith("# branch.head ")) {
      const value = token.slice("# branch.head ".length);
      if (value !== "(detached)") {
        facts.branch = value;
      }
      continue;
    }
    if (token.startsWith("# branch.upstream ")) {
      facts.upstream = token.slice("# branch.upstream ".length);
      continue;
    }
    if (token.startsWith("# branch.ab ")) {
      const match = /^# branch\.ab \+(\d+) -(\d+)$/u.exec(token);
      if (match === null) {
        throw new Error(`invalid branch.ab record: ${token}`);
      }
      facts.ahead = Number.parseInt(match[1]!, 10);
      facts.behind = Number.parseInt(match[2]!, 10);
      continue;
    }
    if (token.startsWith("1 ") || token.startsWith("2 ")) {
      const flags = changeFlags(token.slice(2, 4));
      facts.staged += Number(flags.staged);
      facts.modified += Number(flags.modified);
      expectRenameSource = token.startsWith("2 ");
      continue;
    }
    if (token.startsWith("u ")) {
      facts.conflicted += 1;
      facts.staged += 1;
      facts.modified += 1;
      continue;
    }
    if (token.startsWith("? ")) {
      facts.untracked += 1;
      continue;
    }
    if (token.startsWith("! ")) {
      facts.ignored += 1;
      continue;
    }
    if (token.startsWith("# ")) {
      continue;
    }
    throw new Error(`unknown porcelain v2 record: ${token}`);
  }

  return facts;
}

export function countStatusSuppressedIndexEntries(input: string): number {
  return input
    .split("\0")
    .filter(
      (entry) =>
        entry.startsWith("S ") ||
        (entry.length >= 2 && entry[1] === " " && /^[a-z]$/u.test(entry[0]!)),
    ).length;
}

export async function hasIgnoredArtifacts(git: (...args: string[]) => Promise<string>) {
  return Boolean(
    await git(
      "ls-files",
      "-z",
      "--others",
      "--ignored",
      "--directory",
      "--no-empty-directory",
      "--exclude-standard",
      "--",
      ".*",
      ...artifactNames,
    ),
  );
}

// Compare Git's stage-zero listing with the tree Git resolved for HEAD in
// the repository-wide batch. Git lists index paths in tree order. Fall back
// to porcelain for unmerged entries, gitlinks and unusual path encodings.
function indexMatchesTree(listing: string, tree: string): boolean {
  if (!/^[0-9a-f]{40}$/u.test(tree) || listing.includes("\uFFFD")) return false;
  const stack = [{ name: "", entries: [] as Buffer[] }];
  function closeDirectory() {
    const { name, entries } = stack.pop()!;
    const body = Buffer.concat(entries);
    const id = createHash("sha1").update(`tree ${body.length}\0`).update(body).digest();
    stack.at(-1)?.entries.push(Buffer.from(`40000 ${name}\0`), id);
    return id;
  }
  for (const entry of listing.split("\0")) {
    if (!entry) continue;
    const fields = /^H (100644|100755|120000) ([0-9a-f]{40}) 0\t(.+)$/su.exec(entry);
    if (!fields) return false;
    const parts = fields[3]!.split("/");
    const file = parts.pop()!;
    let depth = 0;
    while (depth < parts.length && stack[depth + 1]?.name === parts[depth]) depth++;
    while (stack.length > depth + 1) closeDirectory();
    for (; depth < parts.length; depth++) stack.push({ name: parts[depth]!, entries: [] });
    stack
      .at(-1)!
      .entries.push(Buffer.from(`${fields[1]} ${file}\0`), Buffer.from(fields[2]!, "hex"));
  }
  while (stack.length > 1) closeDirectory();
  return closeDirectory().toString("hex") === tree;
}

// Preview-only status for a checkout that is already excluded from the plan.
// Group untracked directories for this report. A quiet status is
// inconclusive when index flags suppress changes.
export async function previewWorktreeChanges(
  path: string,
  facts: Record<string, unknown>,
  timeoutMs: number,
  signal: AbortSignal,
  maxBuffer: number,
) {
  const git = (...args: string[]) =>
    worktreeGit(["-C", path, ...args], timeoutMs, signal, maxBuffer);
  const sameDirectory = async () => {
    const after = await lstat(path);
    return after.dev === facts.device && after.ino === facts.inode && after.isDirectory();
  };
  try {
    if (signal.aborted || (await realpath(path)) !== path) return "unknown";
    // Positive evidence only. An empty result still requires the whole checkout.
    if (await hasIgnoredArtifacts(git)) {
      return (await sameDirectory()) ? "ignored" : "unknown";
    }
    // No exclusions: the listing covers both untracked and ignored names,
    // plus assume-unchanged and skip-worktree flags.
    const listing = await git(
      "ls-files",
      "-z",
      "-v",
      "--cached",
      "--stage",
      "--others",
      "--directory",
      "--no-empty-directory",
    );
    if (/(?:^|\0)\? /u.test(listing)) {
      const other = await git(
        "ls-files",
        "-z",
        "--others",
        "--directory",
        "--no-empty-directory",
        "--exclude-standard",
      );
      if (!(await sameDirectory())) return "unknown";
      return other ? "dirty" : "ignored";
    }
    if (/(?:^|\0)[Sa-z] /u.test(listing)) return (await sameDirectory()) ? "hidden" : "unknown";
    if (typeof facts.headTree === "string" && indexMatchesTree(listing, facts.headTree)) {
      const changed = await git(
        "diff-files",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--name-only",
        "-z",
      );
      const ref = facts.branch === undefined ? "HEAD" : `refs/heads/${facts.branch}`;
      const current = await git("rev-parse", "HEAD", "--symbolic-full-name", "HEAD");
      if (current !== `${facts.head}\n${ref}\n` || !(await sameDirectory())) return "unknown";
      return changed ? "dirty" : "clean";
    }
    const status = parseGitStatusPorcelainV2(
      await git(
        "status",
        "--porcelain=v2",
        "--branch",
        "-z",
        "--no-renames",
        "--untracked-files=no",
      ),
    );
    if (status.head !== facts.head || status.branch !== facts.branch || !(await sameDirectory()))
      return "unknown";
    return status.staged + status.modified + status.conflicted > 0 ? "dirty" : "clean";
  } catch {
    return "unknown";
  }
}
