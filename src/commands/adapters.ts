import { PROVIDER_SPECS } from "../adapters/provider-specs.js";
import { fileRules } from "../rules/file-rule.js";

export function renderAdapters(): string {
  const lines = [
    "AgentRinse adapters",
    "",
    ...Object.values(PROVIDER_SPECS)
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((spec) => {
        const id = spec.id.padEnd(10);
        if (spec.id === "codex")
          return `${id} experimental ${spec.displayName} (offline DB vacuum)`;
        const rules = fileRules.filter((rule) => rule.provider === spec.id);
        if (rules.length === 0) return `${id} audit-only   ${spec.displayName}`;
        return `${id} recoverable  ${spec.displayName} (${rules.map((rule) => rule.id).join(", ")})`;
      }),
    "",
    "Preview permanent file cleanup with agentrinse clean --remove-provider-files <id>.",
    "",
    "git        audit-only  Git worktrees (explicit root)",
    "runtime    audit-only  Installed agent runtimes",
    "docker     audit-only  Docker images, containers, and Buildx cache (opt-in)",
    "artifacts  safe-clean  Explicit rebuildable project directories",
    "owner-db   experimental Registered owner database maintenance hooks (opt-in)",
    "",
  ];

  return lines.join("\n");
}
