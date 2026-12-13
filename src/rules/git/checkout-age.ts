import { join } from "node:path";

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

export function checkoutAgeSummary(items: { checkoutAge?: CheckoutAge }[]) {
  return {
    over48h: items.filter((item) => item.checkoutAge === "over-48h").length,
    within48h: items.filter((item) => item.checkoutAge === "within-48h").length,
    unknown: items.filter((item) => item.checkoutAge === "unknown").length,
  };
}
