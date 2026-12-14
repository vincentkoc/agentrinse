import { join } from "node:path";
import { inventoryGit } from "../../adapters/git/inventory-command.js";
import type { GitWorktreeRecord } from "../../adapters/git/porcelain.js";

export function managedWorktreeRoots(home: string) {
  return [join(home, ".codex", "worktrees"), join(home, "GIT", "_Worktrees")];
}

export type CheckoutAge = "over-48h" | "within-48h" | "unknown";

// Directory birth time screens for review. Neither mtime nor age proves inactivity.
export function checkoutAge(birthtimeNs: bigint, started: Date): CheckoutAge {
  const startNs = BigInt(started.getTime()) * 1_000_000n;
  if (birthtimeNs <= 0n || birthtimeNs > startNs) return "unknown";
  return startNs - birthtimeNs > 172_800_000_000_000n ? "over-48h" : "within-48h";
}

export type LinkedCheckoutEvidence = { checkoutAge?: CheckoutAge; detached?: boolean };

export function linkedCheckoutEvidence(
  record: GitWorktreeRecord,
  birthtimeNs: bigint,
  started: Date,
): LinkedCheckoutEvidence {
  const age = checkoutAge(birthtimeNs, started);
  // Missing branch metadata alone cannot establish a detached HEAD.
  if (
    record.bare ||
    !record.head ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(record.head) ||
    /^0+$/u.test(record.head) ||
    record.detached === Boolean(record.branch)
  )
    return { checkoutAge: age };
  return { checkoutAge: age, detached: record.detached };
}

export async function recheckedLinkedCheckoutEvidence(
  record: GitWorktreeRecord,
  birthtimeNs: bigint,
  started: Date,
  source: { path: string; admin: string; signal: AbortSignal },
): Promise<LinkedCheckoutEvidence> {
  const evidence = linkedCheckoutEvidence(record, birthtimeNs, started);
  if (evidence.detached === undefined) return evidence;
  // A checkout can attach or detach at the same commit without replacing its directory.
  const head = await inventoryGit(
    source.path,
    ["--git-dir", source.admin, "rev-parse", "HEAD", "--symbolic-full-name", "HEAD"],
    source.signal,
    { maxBuffer: 16_384, rejectStderr: true },
  ).catch(() => undefined);
  const expected = `${record.head}\n${evidence.detached ? "HEAD" : record.branch}\n`;
  if (head !== expected) delete evidence.detached;
  return evidence;
}

export function linkedCheckoutSummary(items: LinkedCheckoutEvidence[]) {
  const linked = items.filter((item) => item.checkoutAge !== undefined);
  return {
    detached: linked.filter((item) => item.detached === true).length,
    attached: linked.filter((item) => item.detached === false).length,
    unknownHeadMode: linked.filter((item) => item.detached === undefined).length,
    checkoutAge: {
      over48h: linked.filter((item) => item.checkoutAge === "over-48h").length,
      within48h: linked.filter((item) => item.checkoutAge === "within-48h").length,
      unknown: linked.filter((item) => item.checkoutAge === "unknown").length,
    },
  };
}
