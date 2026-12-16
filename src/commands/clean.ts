import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";

import { isPathInside } from "../core/safety.js";
import { promisify } from "node:util";

import { finishCheck } from "../adapters/git/finished.js";
import { worktreeGit } from "../adapters/git/inventory-command.js";
import { executePurgeCommand } from "./purge.js";
import { parseWorktreePorcelain } from "../adapters/git/porcelain.js";
import { createAuditAdapters, type AuditAdapterRegistryOptions } from "../adapters/registry.js";
import { confirmApply } from "./apply.js";
import { confirmMutation } from "./confirmation.js";
import { loadConfigForHome } from "../config/load.js";
import type { AgentRinseConfig } from "../config/schema.js";
import { actionRiskSchema, type ActionRisk, type PlannedAction } from "../contracts/action.js";
import type { Diagnostic } from "../contracts/diagnostic.js";
import type { CleanupPlan } from "../contracts/plan.js";
import type { AuditReport } from "../contracts/report.js";
import type { CleanupRun } from "../contracts/run.js";
import { applyCleanupPlan } from "../core/apply.js";
import { runFullAudit, type AuditProgressEvent } from "../core/audit.js";
import { CommandInterruptedError } from "../core/interruption.js";
import { createCleanupPlan } from "../core/plan.js";
import { createCommandEnvelope, jsonDocument } from "../machine-output.js";
import { formatReclaimBytes, formatRunReclaimBytes } from "../output.js";
import { writeJsonAtomic } from "../state/json-file.js";
import { resolveStateRoot, stateLayout } from "../state/layout.js";

const execFileAsync = promisify(execFile);
const ACTION_RISKS = actionRiskSchema.options;
type FleetRepository = NonNullable<AuditAdapterRegistryOptions["gitRepositories"]>[number];

type CleanCommandBaseOptions = {
  home: string;
  config?: string;
  stateDir?: string;
  apply: boolean;
  yes: boolean;
  json: boolean;
  maxRisk?: ActionRisk;
  signal?: AbortSignal;
  dependencies?: {
    platform?: NodeJS.Platform;
    now?: () => Date;
    runCommand?: (
      command: string,
      args: string[],
      timeoutMs?: number,
    ) => Promise<{ stdout: string; stderr: string }>;
  };
};

export type CloseoutCleanCommandOptions = CleanCommandBaseOptions & {
  profile: "closeout";
  cwd?: string;
};

export type FleetCleanCommandOptions = CleanCommandBaseOptions & {
  profile: "fleet";
  repos: string[];
  removeFinishedWorktrees?: boolean;
};

export type CleanCommandOptions = CloseoutCleanCommandOptions | FleetCleanCommandOptions;

export type MoleHandoff = {
  status: "available" | "absent" | "not-applicable";
  suggestions: string[];
};

type RunSummary = Pick<CleanupRun, "runId" | "status" | "reclaimedBytes"> & {
  journalPath: string;
  quarantinedBytes: number;
};

type SavedCleanSummary = {
  gitInventory: { status: "not-run"; command: "git-inventory" };
  auditId: string;
  planId: string;
  auditPath: string;
  planPath: string;
  configPath: string;
  auditIncomplete: boolean;
  auditDeadlineExceeded: boolean;
  selectedUnprovenTargets: number;
  run?: RunSummary;
};

export type CloseoutSummary = SavedCleanSummary & {
  profile: "closeout";
  repositoryRoot: string;
  currentWorktree: string;
  worktrees: number;
  protectedWorktrees: number;
  eligibleActions: number;
  expectedReclaimBytes: number;
  pendingQuarantineBytes: number;
  mole: MoleHandoff;
};

export type FleetSummary = SavedCleanSummary & {
  profile: "fleet";
  repositoryCount: number;
  riskCeiling: "safe" | "recoverable" | "destructive";
  removal?: {
    risk: "destructive";
    preview: ReturnType<typeof removalPreview>;
    removed: string[];
    reclaimedBytes: number;
  };
  worktrees: number;
  protectedWorktrees: number;
  candidateActions: number;
  selectedActions: number;
  excludedByRisk: number;
  candidatesByRisk: Record<ActionRisk, number>;
  candidateQuarantineBytes: number;
  selectedQuarantineBytes: number;
  unknownFindings: number;
  topBlockers: { code: string; count: number }[];
};

export type CleanSummary = CloseoutSummary | FleetSummary;

export type CleanCommandResult<TSummary extends CleanSummary = CleanSummary> = {
  audit: AuditReport;
  plan: CleanupPlan;
  run?: CleanupRun;
  status: "ok" | "degraded" | "failed";
  summary: TSummary;
  output: string;
};

export function cleanCommandExitCode(
  result: Pick<CleanCommandResult, "run" | "status">,
): number | undefined {
  if (result.run?.status === "interrupted") {
    return 130;
  }
  if (result.run !== undefined && ["failed", "partial"].includes(result.run.status)) {
    return 2;
  }
  return result.status === "degraded" ? 1 : undefined;
}

export function cleanCommandStatus(
  audit: Pick<AuditReport, "diagnostics" | "probes">,
  run?: Pick<CleanupRun, "status">,
): CleanCommandResult["status"] {
  if (run !== undefined && ["failed", "interrupted", "partial"].includes(run.status)) {
    return "failed";
  }
  return audit.probes.some((probe) => probe.status === "degraded") || audit.diagnostics.length > 0
    ? "degraded"
    : "ok";
}

async function defaultRunCommand(
  command: string,
  args: string[],
  timeoutMs = 10_000,
): Promise<{ stdout: string; stderr: string }> {
  if (command === "git") return { stdout: await worktreeGit(args, timeoutMs), stderr: "" };
  const result = await execFileAsync(command, args, {
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
    timeout: timeoutMs,
  });
  return { stdout: result.stdout, stderr: result.stderr };
}

function scopedConfig(
  config: AgentRinseConfig,
  gitRoot: string,
  worktrees: string[],
  maxRisk: ActionRisk | undefined,
  worktreesOnly = false,
): AgentRinseConfig {
  const scoped = structuredClone(config);
  for (const id of [
    "cursor",
    "copilot",
    "zed",
    "opencode",
    "hermes",
    "pi",
    "gemini",
    "t3",
    "cline",
    "qwen",
    "goose",
    "crush",
    "kimi",
    "omp",
    "dsh",
    "nanobot",
    "continue",
    "kilo",
    "vibe",
    "deepagents",
    "grok",
    "runtime",
    "docker",
  ] as const) {
    scoped.adapters[id] = { enabled: false };
  }
  scoped.adapters.git = { enabled: true, root: gitRoot };
  scoped.artifacts.projects = worktreesOnly
    ? []
    : scoped.artifacts.projects.filter((project) =>
        worktrees.some((worktree) => isPathInside(worktree, project.root)),
      );
  if (maxRisk !== undefined) {
    scoped.plan.maxRisk = maxRisk;
  }
  return scoped;
}

async function fleetRepositories(
  repos: readonly string[],
  runCommand: (
    command: string,
    args: string[],
    timeoutMs?: number,
  ) => Promise<{ stdout: string; stderr: string }>,
  timeoutMs: number,
): Promise<{ repositories: FleetRepository[]; worktrees: string[] }> {
  if (repos.some((repo) => !isAbsolute(repo))) {
    throw new Error("clean --profile fleet requires absolute --repo paths");
  }
  const requested = [...new Set(repos)].sort();
  const valid = new Map<string, FleetRepository>();
  const invalid: FleetRepository[] = [];
  const failed = (root: string, code: string, error: unknown): FleetRepository => ({
    root,
    discovery: {
      diagnostic: {
        severity: "warning",
        code,
        message: error instanceof Error ? error.message : String(error),
        adapter: "git",
      },
    },
  });

  for (const repo of requested) {
    let commonDir: string;
    try {
      const commonOutput = (
        await runCommand(
          "git",
          ["-C", repo, "rev-parse", "--path-format=absolute", "--git-common-dir"],
          timeoutMs,
        )
      ).stdout.trim();
      commonDir = await realpath(commonOutput);
    } catch (error) {
      invalid.push(failed(repo, "GIT_PROBE_FAILED", error));
      continue;
    }
    if (valid.has(commonDir)) {
      continue;
    }
    try {
      const output = (
        await runCommand("git", ["-C", repo, "worktree", "list", "--porcelain", "-z"], timeoutMs)
      ).stdout;
      valid.set(commonDir, {
        root: repo,
        discovery: { records: parseWorktreePorcelain(output) },
      });
    } catch (error) {
      valid.set(commonDir, failed(repo, "GIT_REPOSITORY_INSPECTION_FAILED", error));
    }
  }

  const repositories = [...valid.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, repository]) => repository)
    .concat(invalid.sort((left, right) => left.root!.localeCompare(right.root!)));
  const worktrees = new Set<string>();
  for (const repository of valid.values()) {
    for (const record of repository.discovery?.records ?? []) {
      worktrees.add(resolve(record.path));
    }
  }
  return { repositories, worktrees: [...worktrees].sort() };
}

function quarantineBytes(actions: readonly PlannedAction[]): number {
  return actions.reduce(
    (total, action) =>
      total + ("pendingQuarantineBytes" in action ? action.pendingQuarantineBytes : 0),
    0,
  );
}

function fleetBlockers(audit: AuditReport): { code: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const { roots } of audit.findings) {
    for (const { code } of roots) {
      counts.set(code, (counts.get(code) ?? 0) + 1);
    }
  }
  return [...counts]
    .map(([code, count]) => ({ code, count }))
    .sort((left, right) => right.count - left.count || left.code.localeCompare(right.code))
    .slice(0, 5);
}

async function moleHandoff(
  platform: NodeJS.Platform,
  runCommand: (command: string, args: string[]) => Promise<{ stdout: string; stderr: string }>,
): Promise<MoleHandoff> {
  if (platform !== "darwin") {
    return { status: "not-applicable", suggestions: [] };
  }
  try {
    await runCommand("mo", ["--version"]);
    return {
      status: "available",
      suggestions: ["mo purge --dry-run", "mo clean --dry-run"],
    };
  } catch {
    return {
      status: "absent",
      suggestions: ["Install Mole to preview broad macOS cleanup outside AgentRinse."],
    };
  }
}

function renderDiagnostics(diagnostics: readonly Diagnostic[]): string[] {
  return diagnostics.length === 0
    ? []
    : ["", "Diagnostics:", ...diagnostics.map(({ code, message }) => `  ${code}: ${message}`)];
}

function renderCloseout(
  summary: CloseoutSummary,
  actions: CleanupPlan["actions"],
  diagnostics: readonly Diagnostic[],
  run?: CleanupRun,
): string {
  const lines = [
    "AgentRinse closeout",
    "",
    `Repository: ${summary.repositoryRoot}`,
    `Worktrees: ${summary.worktrees} (${summary.protectedWorktrees} protected)`,
    "Git pack storage and all linked registrations: agentrinse git-inventory --repo <owner>",
    `Eligible actions: ${summary.eligibleActions}`,
    `Estimated reclaim: ${formatReclaimBytes(summary.expectedReclaimBytes, actions)}`,
    `Pending quarantine: ${summary.pendingQuarantineBytes} bytes`,
    `Audit: ${summary.auditPath}`,
    `Plan: ${summary.planPath}`,
    `Config: ${summary.configPath}`,
    ...renderDiagnostics(diagnostics),
  ];
  if (summary.run !== undefined && run !== undefined) {
    lines.push(
      `Run: ${summary.run.status} (${formatRunReclaimBytes(run)} reclaimed, ${summary.run.quarantinedBytes} quarantined bytes)`,
      `Journal: ${summary.run.journalPath}`,
    );
  }
  if (summary.mole.suggestions.length > 0) {
    lines.push("", "Mole handoff:", ...summary.mole.suggestions.map((item) => `  ${item}`));
  }
  return `${lines.join("\n")}\n`;
}

function removalPreview(paths: string[], audit: AuditReport, plan: CleanupPlan) {
  const findings = new Map(
    audit.findings
      .filter((f) => f.resource.kind === "git-worktree")
      .map((f) => [f.resource.path, f]),
  );
  const selected = new Set(plan.actions.map((a) => a.resourceId));
  return paths.map((path) => {
    const finding = findings.get(path);
    const facts = finding?.facts;
    const remove = !!finding && selected.has(finding.resource.id);
    const reason = remove
      ? facts?.finishReason
      : (finding?.roots.find((r) => r.code === "main-worktree")?.detail ??
        finding?.roots.find((r) => r.code === "unfinished-worktree")?.detail ??
        finding?.roots[0]?.detail ??
        "Cleanup could not be verified");
    return { path, branch: facts?.branch, head: facts?.head, remove, reason };
  });
}

function renderRemoval(rows: ReturnType<typeof removalPreview>) {
  return (
    [
      "Finished worktree preview. Removal is permanent. Branches stay.",
      ...rows.map(
        (row) =>
          (row.remove ? "Remove " : "Keep ") +
          JSON.stringify(row.path) +
          (row.branch ? " [" + JSON.stringify(row.branch) + "]" : "") +
          " — " +
          row.reason,
      ),
      "Selected for removal: " + rows.filter((row) => row.remove).length,
    ].join("\n") + "\n"
  );
}

function renderFleet(
  summary: FleetSummary,
  diagnostics: readonly Diagnostic[],
  run?: CleanupRun,
): string {
  if (summary.removal) {
    const { preview, removed, reclaimedBytes } = summary.removal;
    const output = run
      ? [
          ...removed.map((path) => "Removed " + JSON.stringify(path)),
          `Removed ${removed.length} worktree(s), ${reclaimedBytes} logical bytes reclaimed.`,
          "Quarantine journal: " + summary.run?.journalPath,
          ...(run.status !== "completed" && run.quarantinedBytes
            ? [`To restore remaining worktrees, run agentrinse undo ${run.runId}`]
            : []),
          ...run.actions
            .filter((a) => a.status !== "applied")
            .map((a) => a.diagnostic?.message ?? a.status),
        ].join("\n") + "\n"
      : renderRemoval(preview);
    return output + renderDiagnostics(diagnostics).join("\n");
  }
  const riskCounts = ACTION_RISKS.map((risk) => `${risk}=${summary.candidatesByRisk[risk]}`).join(
    ", ",
  );
  const lines = [
    "AgentRinse fleet cleanup",
    "",
    `Repositories: ${summary.repositoryCount}`,
    `Worktrees: ${summary.worktrees} (${summary.protectedWorktrees} protected)`,
    "Git pack storage and all linked registrations: agentrinse git-inventory --repo-root <parent>",
    `Risk ceiling: ${summary.riskCeiling}`,
    `Candidate actions: ${summary.candidateActions} (${riskCounts})`,
    `Selected actions: ${summary.selectedActions} (${summary.excludedByRisk} excluded by risk)`,
    `Candidate quarantine: ${summary.candidateQuarantineBytes} bytes`,
    `Selected quarantine: ${summary.selectedQuarantineBytes} bytes`,
    `Unknown findings: ${summary.unknownFindings}`,
    `Audit: ${summary.auditPath}`,
    `Plan: ${summary.planPath}`,
    `Config: ${summary.configPath}`,
  ];
  if (summary.topBlockers.length > 0) {
    lines.push(
      "",
      "Top blockers:",
      ...summary.topBlockers.map((blocker) => `  ${blocker.code}: ${blocker.count}`),
    );
  }
  lines.push(...renderDiagnostics(diagnostics));
  if (summary.run !== undefined && run !== undefined) {
    lines.push(
      "",
      `Run: ${summary.run.status} (${formatRunReclaimBytes(run)} reclaimed, ${summary.run.quarantinedBytes} quarantined bytes)`,
      `Journal: ${summary.run.journalPath}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

function interruptionFrom(signal?: AbortSignal): CommandInterruptedError | undefined {
  if (signal?.aborted !== true) {
    return undefined;
  }
  return signal.reason instanceof CommandInterruptedError
    ? signal.reason
    : new CommandInterruptedError("clean interrupted");
}

function auditDeadlineExceeded(audit: AuditReport): boolean {
  return audit.diagnostics.some(
    (diagnostic) => diagnostic.code === "AUDIT_PHASE_DEADLINE_EXCEEDED",
  );
}

function countSelectedUnprovenTargets(audit: AuditReport, plan: CleanupPlan): number {
  const eligibleUnproven = new Set(
    audit.findings
      .filter(
        (finding) =>
          finding.state === "eligible" &&
          finding.resource.kind === "git-worktree" &&
          finding.resource.id !== undefined &&
          (finding.roots.some((root) => root.code === "process-ownership-deferred") ||
            finding.confidence === "unknown"),
      )
      .map((finding) => finding.resource.id),
  );
  return plan.actions.filter((action) => eligibleUnproven.has(action.resourceId)).length;
}

function writeCleanAuditProgress(event: AuditProgressEvent, json: boolean): void {
  if (json) {
    process.stderr.write(
      `${JSON.stringify({
        source: "agentrinse.clean",
        type: event.type,
        timestamp: event.timestamp,
        data:
          event.type === "phase.started" || event.type === "phase.completed"
            ? event.data
            : event.type === "diagnostic.reported"
              ? {
                  code: event.data.code,
                  severity: event.data.severity,
                  adapter: event.data.adapter,
                }
              : event.type === "finding.completed"
                ? {
                    findingId: event.data.findingId,
                    state: event.data.state,
                    resourceId: event.data.resource.id,
                  }
                : event.type === "resource.discovered"
                  ? { resourceId: event.data.resource.id, kind: event.data.resource.kind }
                  : { adapter: event.data.adapter, status: event.data.status },
      })}\n`,
    );
    return;
  }
  if (event.type === "phase.started" || event.type === "phase.completed") {
    const deadline =
      event.data.deadlineMs === undefined ? "" : ` deadlineMs=${event.data.deadlineMs}`;
    process.stderr.write(
      `agentrinse: audit ${event.data.adapter} ${event.data.phase} ${event.type === "phase.started" ? "start" : event.data.status}${deadline}\n`,
    );
  }
}

export function executeCleanCommand(
  options: CloseoutCleanCommandOptions,
): Promise<CleanCommandResult<CloseoutSummary>>;
export function executeCleanCommand(
  options: FleetCleanCommandOptions,
): Promise<CleanCommandResult<FleetSummary>>;
export async function executeCleanCommand(
  options: CleanCommandOptions,
): Promise<CleanCommandResult> {
  const removing = options.profile === "fleet" && options.removeFinishedWorktrees === true;
  if (removing && options.maxRisk !== undefined)
    throw new Error("--remove-finished-worktrees selects worktrees only. Omit --max-risk.");
  const requestedRisk = removing ? "recoverable" : options.maxRisk;
  if (options.json && options.apply && !options.yes) {
    throw new Error("clean --json --apply requires --yes");
  }
  if (options.profile === "fleet") {
    if (removing && !options.repos.length)
      throw new Error("--remove-finished-worktrees requires an absolute --repo path");
    const requirement =
      options.repos.length === 0
        ? "at least one --repo"
        : requestedRisk === undefined
          ? "--max-risk safe or recoverable"
          : undefined;
    if (requirement !== undefined) {
      throw new Error(`clean --profile fleet requires ${requirement}`);
    }
    if (requestedRisk !== "safe" && requestedRisk !== "recoverable") {
      throw new Error("clean --profile fleet supports only --max-risk safe or recoverable");
    }
  }
  const platform = options.dependencies?.platform ?? process.platform;
  const clock = options.dependencies?.now ?? (() => new Date());
  const home = resolve(options.home);
  if (options.profile === "fleet" && options.repos.some((repo) => !isAbsolute(repo))) {
    throw new Error("clean --profile fleet requires absolute --repo paths");
  }
  const { config } = await loadConfigForHome(home, options.config);
  const runCommand =
    options.dependencies?.runCommand ??
    ((command: string, args: string[], timeoutMs?: number) =>
      defaultRunCommand(command, args, timeoutMs));
  let repositories: FleetRepository[];
  let worktrees: string[];
  let currentWorktree: string | undefined;
  let repositoryRoot: string | undefined;
  if (options.profile === "closeout") {
    const cwd = resolve(options.cwd ?? process.cwd());
    currentWorktree = (
      await runCommand(
        "git",
        ["-C", cwd, "rev-parse", "--show-toplevel"],
        config.audit.gitTimeoutMs,
      )
    ).stdout.trim();
    if (currentWorktree === "") {
      throw new Error("closeout requires a Git worktree");
    }
    const worktreeOutput = (
      await runCommand(
        "git",
        ["-C", currentWorktree, "worktree", "list", "--porcelain", "-z"],
        config.audit.gitTimeoutMs,
      )
    ).stdout;
    worktrees = parseWorktreePorcelain(worktreeOutput).map((record) => resolve(record.path));
    repositoryRoot = worktrees[0] ?? currentWorktree;
    repositories = [{ root: currentWorktree }];
  } else {
    const fleet = await fleetRepositories(options.repos, runCommand, config.audit.gitTimeoutMs);
    repositories = fleet.repositories;
    worktrees = fleet.worktrees;
  }
  const maxRisk = requestedRisk === undefined ? undefined : actionRiskSchema.parse(requestedRisk);
  const scoped = scopedConfig(config, repositories[0]!.root!, worktrees, maxRisk, removing);
  const finish = removing
    ? finishCheck(
        scoped.audit.gitTimeoutMs,
        clock().getTime() - scoped.worktrees.minAgeMinutes * 60_000,
        options.signal,
      )
    : undefined;
  const roots =
    options.profile === "closeout"
      ? [
          {
            path: currentWorktree!,
            code: "current-worktree",
            source: "closeout",
            detail: "The worktree running the closeout profile is protected.",
            scope: "exact" as const,
            resourceKinds: ["git-worktree" as const],
          },
          {
            path: currentWorktree!,
            code: "current-worktree",
            source: "closeout",
            detail: "Artifacts inside the current worktree are protected.",
            scope: "subtree" as const,
            resourceKinds: ["build-artifact" as const],
          },
        ]
      : [];
  const audit = await runFullAudit({
    home,
    config: scoped,
    adapters: createAuditAdapters(scoped, platform, {
      providerInventory: false,
      finish,
      roots,
      ...(options.profile === "fleet" ? { gitRepositories: repositories } : {}),
    }),
    now: clock,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    onEvent: (event) => writeCleanAuditProgress(event, options.json),
  });
  const plan = createCleanupPlan(audit, scoped, clock());
  const removal = finish
    ? {
        risk: "destructive" as const,
        preview: removalPreview(worktrees, audit, plan),
        removed: [] as string[],
        reclaimedBytes: 0,
      }
    : undefined;
  const selected = plan.actions.filter((action) => action.type === "worktree.quarantine");
  if (
    removal &&
    (selected.length !== plan.actions.length ||
      selected.length !== removal.preview.filter((row) => row.remove).length)
  )
    throw new Error("Removal plan differs from the worktree preview");
  const layout = stateLayout(resolveStateRoot(home, options.stateDir));
  const auditPath = resolve(layout.audits, `${audit.auditId}.json`);
  const planPath = resolve(layout.plans, `${plan.planId}.json`);
  const configPath = resolve(layout.plans, `${plan.planId}.config.json`);
  await writeJsonAtomic(auditPath, audit, {
    privateDirectories: [layout.root, layout.audits],
  });
  await writeJsonAtomic(planPath, plan, {
    privateDirectories: [layout.root, layout.plans],
  });
  await writeJsonAtomic(configPath, scoped, {
    privateDirectories: [layout.root, layout.plans],
  });

  let run: CleanupRun | undefined;
  let journalPath: string | undefined;
  if (options.apply && plan.actions.length > 0) {
    const interruption = interruptionFrom(options.signal);
    if (interruption !== undefined) {
      throw interruption;
    }
    if (removal) {
      (options.json ? process.stderr : process.stdout).write(
        options.json
          ? JSON.stringify({
              type: "worktree-removal.preview",
              permanent: true,
              worktrees: removal.preview,
            }) + "\n"
          : renderRemoval(removal.preview),
      );
    }
    if (
      !options.yes &&
      !(removal
        ? await confirmMutation(
            `Permanently remove ${selected.length} selected worktree(s)? This cannot be undone. [y/N] `,
          )
        : await confirmApply(plan.actions.length, options.signal))
    ) {
      throw new Error("clean apply cancelled");
    }
    const result = await applyCleanupPlan({
      input: plan,
      config: scoped,
      stateRoot: layout.root,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      dependencies: {
        finish,
        clock,
        ...(options.profile === "closeout" && options.cwd !== undefined
          ? { cwd: options.cwd }
          : {}),
        loadCurrentConfig: async () =>
          scopedConfig(
            (await loadConfigForHome(home, options.config)).config,
            repositories[0]!.root!,
            worktrees,
            maxRisk,
            removing,
          ),
      },
    });
    run = result.run;
    journalPath = result.journalPath;
    if (finish && removal && run.status === "completed") {
      const applied = new Set(
        run.actions.filter((a) => a.status === "applied").map((a) => a.actionId),
      );
      const actions = selected.filter((a) => applied.has(a.actionId));
      if (actions.length) {
        try {
          const purged = await executePurgeCommand({
            home,
            stateDir: layout.root,
            runId: run.runId,
            expired: false,
            apply: true,
            yes: true,
            json: true,
            ...(options.config === undefined ? {} : { config: options.config }),
            finished: {
              check: finish,
              actions,
              signal: options.signal,
              worktrees: scoped.worktrees,
              expiresAt: plan.expiresAt,
            },
          });
          removal.removed = actions.map((a) => a.target.path);
          removal.reclaimedBytes = purged.reclaimedBytes;
        } catch (error) {
          throw new Error(
            "Removal stopped. Inspect run " +
              run.runId +
              " and use agentrinse undo " +
              run.runId +
              " for remaining quarantines. " +
              (error instanceof Error ? error.message : String(error)),
            { cause: error },
          );
        }
      }
    }
  }

  const gitFindings = audit.findings.filter((finding) => finding.resource.kind === "git-worktree");
  const runSummary: { run?: RunSummary } =
    run === undefined || journalPath === undefined
      ? {}
      : {
          run: {
            runId: run.runId,
            status: run.status,
            journalPath,
            reclaimedBytes: run.reclaimedBytes,
            quarantinedBytes: run.quarantinedBytes ?? 0,
          },
        };
  const deadlineExceeded = auditDeadlineExceeded(audit);
  const selectedUnprovenTargets = countSelectedUnprovenTargets(audit, plan);
  const savedSummary: SavedCleanSummary = {
    gitInventory: { status: "not-run", command: "git-inventory" },
    auditId: audit.auditId,
    planId: plan.planId,
    auditPath,
    planPath,
    configPath,
    auditIncomplete:
      deadlineExceeded || audit.findings.some((finding) => finding.state === "unknown"),
    auditDeadlineExceeded: deadlineExceeded,
    selectedUnprovenTargets,
    ...runSummary,
  };
  const summary: CleanSummary =
    options.profile === "closeout"
      ? {
          ...savedSummary,
          profile: "closeout",
          repositoryRoot: repositoryRoot!,
          currentWorktree: currentWorktree!,
          worktrees: gitFindings.length,
          protectedWorktrees: gitFindings.filter((finding) => finding.state !== "eligible").length,
          eligibleActions: plan.actions.length,
          expectedReclaimBytes: plan.expectedReclaimBytes,
          pendingQuarantineBytes: plan.pendingQuarantineBytes ?? 0,
          mole: await moleHandoff(platform, runCommand),
        }
      : (() => {
          const candidates = audit.findings.flatMap((finding) => finding.candidateActions);
          const candidatesByRisk = Object.fromEntries(
            ACTION_RISKS.map((risk) => [
              risk,
              candidates.filter((action) => action.risk === risk).length,
            ]),
          ) as Record<ActionRisk, number>;
          return {
            ...savedSummary,
            profile: "fleet" as const,
            ...(removal ? { removal } : {}),
            repositoryCount: repositories.length,
            riskCeiling: removal ? removal.risk : (maxRisk as "safe" | "recoverable"),
            worktrees: gitFindings.length,
            protectedWorktrees: gitFindings.filter((finding) => finding.state !== "eligible")
              .length,
            candidateActions: candidates.length,
            selectedActions: plan.actions.length,
            excludedByRisk: candidates.length - plan.actions.length,
            candidatesByRisk,
            candidateQuarantineBytes: quarantineBytes(candidates),
            selectedQuarantineBytes: quarantineBytes(plan.actions),
            unknownFindings: audit.findings.filter((finding) => finding.state === "unknown").length,
            topBlockers: fleetBlockers(audit),
          };
        })();
  const startedAt = audit.startedAt;
  const completedAt = clock().toISOString();
  const status = cleanCommandStatus(audit, run);
  return {
    audit,
    plan,
    ...(run === undefined ? {} : { run }),
    status,
    summary,
    output: options.json
      ? jsonDocument(
          createCommandEnvelope({
            command: "clean",
            startedAt,
            completedAt,
            status,
            data: summary,
            diagnostics: audit.diagnostics,
          }),
        )
      : summary.profile === "closeout"
        ? renderCloseout(summary, plan.actions, audit.diagnostics, run)
        : renderFleet(summary, audit.diagnostics, run),
  };
}
