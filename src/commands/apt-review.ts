import { createCommandEnvelope, jsonDocument } from "../machine-output.js";
import { formatBytes } from "../output.js";
import { AptSelectionError, aptTarget, reviewPackages } from "../rules/apt/packages.js";
import { oldUsage } from "../rules/apt/usage.js";
import type { runBoundedCommand } from "../core/bounded-command.js";

type Report = Awaited<ReturnType<typeof reviewPackages>>;
type Options = { package?: string | string[]; usage?: boolean; redact?: boolean; json?: boolean };
type Dependencies = {
  platform?: NodeJS.Platform;
  run?: typeof runBoundedCommand;
  usage?: () => Promise<Set<string> | null>;
  setExitCode?: (code: number) => void;
};

const unavailableUsage = "Local usage evidence unavailable or stale.";

function format({ autoremove, impact, oldManual, kernelImages, residualConfig }: Report) {
  const lines = ["APT review only. Installed sizes are estimates, not free space."];
  const size = (kib: number | null) => (kib === null ? "size unknown" : formatBytes(kib * 1024));
  const name = (p: { package?: string }) => p.package ?? "[redacted]";
  function describe(label: string, { packages, installedKiB }: Report["autoremove"]) {
    lines.push(`${label}: ${packages.length} (${size(installedKiB)})`);
    for (const p of packages) {
      const role = p.requested ? "requested" : p.automatic ? "automatic" : "manual";
      const keep = p.protected ? "  KEEP: " + p.protected : "";
      lines.push(`  ${name(p)}  ${size(p.installedKiB)}  ${role}${keep}`);
    }
  }
  describe("APT autoremove simulation", autoremove);
  if (impact) {
    describe(
      impact.alreadyInAutoremove
        ? "Already in autoremove; additional removals"
        : "Additional removals for requested package",
      impact,
    );
    if (impact.packages.some((p) => !p.requested && !p.automatic))
      lines.push("Warning: other manually installed packages would also be removed.");
  }
  if ([autoremove, impact].some((g) => g?.packages.some((p) => p.protected)))
    lines.push("Do not apply this simulation: it includes protected packages.");
  lines.push("Residual configuration only: " + residualConfig.length);
  for (const p of residualConfig) lines.push("  " + name(p));
  lines.push("Retain kernel images: " + kernelImages.length);
  for (const p of kernelImages)
    lines.push("  " + name(p) + (p.runningImageName ? "  running release" : ""));
  if (oldManual === null) lines.push(unavailableUsage);
  if (oldManual)
    describe("Manual packages: sampled access over 30 days old (not proof of disuse)", oldManual);
  lines.push("Verify with APT before deciding. No packages were changed.");
  return lines.join("\n") + "\n";
}

export async function executeAptReview(options: Options, deps: Dependencies = {}) {
  const startedAt = new Date().toISOString();
  if ((deps.platform ?? process.platform) !== "linux") throw new Error("APT review requires Linux");
  let report: Report | undefined;
  let warning;
  try {
    const target = aptTarget(options.package);
    const usage = options.usage
      ? await (deps.usage ?? (() => oldUsage("/")))().catch(() => null)
      : undefined;
    report = await reviewPackages(target, !!options.redact, usage, deps.run);
    if (!options.json) return format(report);
    if (usage === null) warning = { code: "apt-usage-unavailable", message: unavailableUsage };
  } catch (error) {
    const selection = error instanceof AptSelectionError ? error : undefined;
    deps.setExitCode?.(selection?.exitCode ?? 1);
    const message =
      (selection?.message ?? "APT review unavailable: check APT and dpkg state.") +
      " No packages were changed.";
    if (!options.json) return message + "\n";
    warning = { code: selection ? "apt-selection-refused" : "apt-review-unavailable", message };
  }
  return jsonDocument(
    createCommandEnvelope({
      command: "apt-review",
      startedAt,
      completedAt: new Date().toISOString(),
      status: warning ? "degraded" : "ok",
      data: report ?? { actionable: false, reclaimableBytes: null },
      diagnostics: warning ? [{ severity: "warning", ...warning }] : [],
    }),
  );
}
