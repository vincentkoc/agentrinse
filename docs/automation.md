# Automation

AgentRinse keeps human output and machine contracts separate. Scripts must
request JSON or NDJSON explicitly.

## Install in a persistent agent environment

### Agentworks

Add the following fields to the existing `spec` of the agent or admin template that owns the persistent account:

```yaml
npm_enabled: true
npm_packages:
  - agentrinse@1.3.0
```

Keep any packages already in the list. Agentworks needs a compatible Node.js runtime and npm 11.10.0 or newer before the account initializer runs. It installs the CLI into that user's `~/.local/bin`. Open a new login shell after initialization.

The default minimum release age is seven days for the package and its dependencies. The example uses an eligible pin. For `agentrinse@1.4.0`, the package itself is seven days old by December 24, 2026 at 01:07 UTC. If initialization warns that npm could not install the package, check the pin and the release-age policy before reinitializing the account. [Agentworks npm configuration](https://github.com/WayfarerLabs/agentworks/blob/main/docs/guides/npm.md)

### Asylum

Add AgentRinse to the Node kit's package list. Put this in the project's `.asylum` to include it in that project's image, or add it to the existing `~/.asylum/config.yaml` after first-time setup to include it in the shared base:

```yaml
kits:
  node:
    packages:
      - agentrinse@1.4.0
```

Open `asylum shell` in that project. Asylum installs the CLI for the container's Node runtime. [Asylum Node kit](https://github.com/inventage-ai/asylum/blob/main/docs/kits/node.md)

### Audit the persistent home

From the account or container shell, check the installed version and select the provider whose files are present. For OpenCode:

```sh
agentrinse --version
agentrinse audit --providers opencode --no-state --redact --json
```

The audit reports the files visible inside that environment. Run host worktree maintenance on the host, where AgentRinse can inspect the processes using the checkout.

## Saved Evidence

`audit --output` and `plan --output` write exact schema-valid records:

```bash
agentrinse audit --home "$HOME" --output audit.json
agentrinse plan --audit audit.json --output plan.json
agentrinse apply --plan plan.json --yes --json
```

The saved audit is intentionally not wrapped because `plan` consumes it
directly. State records under the AgentRinse state directory use the same raw
schemas.

## Audit JSON

`audit --json` writes one command envelope to stdout:

```json
{
  "schemaVersion": 1,
  "command": "audit",
  "agentrinseVersion": "1.2.0",
  "startedAt": "2026-07-24T00:00:00.000Z",
  "completedAt": "2026-07-24T00:00:01.000Z",
  "status": "ok",
  "data": {},
  "diagnostics": []
}
```

The public JSON Schemas are shipped under `schemas/`, including command
envelopes, command events, audits, plans, runs, quarantine manifests, and
doctor reports.

## Audit NDJSON

`audit --ndjson` streams one compact JSON object per line. Every event has:

- `schemaVersion`
- `event`
- `timestamp`
- `command`
- `commandId`
- monotonic `sequence`
- optional `data`

The stream begins with `command.started`, includes adapter, resource, and
finding events as work completes, and ends with `command.completed`.

```bash
agentrinse audit --ndjson |
  jq -c 'select(.event == "finding.completed")'
```

Do not parse human output.

## Stateless Provider Audits

Headless checks can request only exact provider adapters and keep all evidence
on stdout:

```bash
agentrinse audit --providers cursor,copilot,opencode --no-state --json
agentrinse audit --providers cursor,copilot,opencode --no-state --ndjson
```

`--no-state` requires JSON or NDJSON and rejects `--output` and `--state-dir`
before config or provider discovery. It neither resolves nor creates the
AgentRinse state layout. `--providers` accepts a unique comma-separated list of
known provider IDs, overrides each selected provider's `enabled` setting, and
still honors its configured root when that root is absolute. Relative configured
roots are rejected before provider discovery. The selector is valid only with
`--no-state`. Transient provider reports omit every candidate action; if one is
manually redirected and passed to `plan`, it produces no cleanup actions.

Provider selection does not instantiate Git, Docker, runtime, or artifact
adapters even when configuration enables them. Node permission mode can deny
filesystem writes, child processes, and native addons. Node runtimes that do
not expose network and FFI permission controls still require OS containment:
use `sandbox-exec` on macOS or `bwrap` with seccomp on Linux and WSL. The
launcher owns that containment; AgentRinse does not weaken or emulate it.

### Quick provider checks

Use `--quick` to check specific providers without measuring directory sizes
or saving state. Choose JSON or NDJSON.

```sh
agentrinse audit --quick --providers codex,claude --ndjson
agentrinse audit --quick --providers cursor --phase-timeout 30s --json
```

Each probe, collection and classification phase gets ten seconds by default.
A timeout marks the report partial. AgentRinse ignores late results and
leaves incomplete findings without actions or reclaim estimates.

Quick checks still read Codex and Claude workspace metadata, up to 4 MiB
per file. Missing, invalid, changed or oversized metadata can leave
ownership unknown. To skip provider profiles entirely, use
`agentrinse worktrees --json`.

## Redacted Reports

Redaction is available only with audit JSON or NDJSON:

```bash
agentrinse audit --json --redact > audit-redacted.json
agentrinse audit --ndjson --redact > audit-redacted.ndjson
```

Redaction:

- replaces the audit home with `$HOME`
- replaces other absolute paths with salted opaque tokens
- salts identifiers independently for each report
- removes host and hostname fields
- removes candidate actions
- preserves adapters, resource kinds, sizes, states, reason codes, and
  diagnostics

Redirect stdout to create a shareable report. `--output` and persisted state
remain exact and must not be attached to public issues.

## Non-Interactive Apply

Machine-readable apply requires explicit authorization:

```bash
agentrinse apply --plan plan.json --yes --json
```

Without `--yes`, a non-interactive apply is rejected. An expired or changed
resource is skipped rather than substituted.

## Exit Status

Current `1.2.0` behavior:

| Code  | Meaning                                      |
| ----- | -------------------------------------------- |
| `0`   | command completed                            |
| `1`   | command, arguments, config, or safety failed |
| `2`   | apply completed as failed or partial         |
| `130` | apply was interrupted at a safe checkpoint   |

The run journal remains the source of truth for apply outcomes.

A degraded `audit` remains report-only and exits `0`. A degraded `clean`
closeout exits `1` so automation does not treat incomplete safety evidence as
a clean closeout.

## Closeout Profile

The closeout profile starts from the current Git worktree, inventories every
worktree registered to that repository, loads only Codex and Claude
reachability metadata, and filters configured artifact projects to those
worktrees:

```bash
agentrinse clean --profile closeout
agentrinse clean --profile closeout --json
```

AgentRinse protects the current worktree. The preview saves the audit,
plan and configuration for this repository. To apply the reviewed plan, use
the printed paths and the same risk ceiling. For the default `safe` ceiling,
set `PLAN` and `CONFIG` to those paths before running this command.

```sh
agentrinse apply --plan "$PLAN" --config "$CONFIG" --max-risk safe --yes
```

For a fresh one-command apply of existing `safe` artifact actions:

```bash
agentrinse clean --profile closeout --apply
agentrinse clean --profile closeout --apply --yes --max-risk safe --json
```

The profile does not infer that work is complete. Call it only after the task
has landed, been handed off, or otherwise reached a terminal state.

On macOS, if you have [Mole](https://github.com/tw93/Mole) installed,
closeout suggests `mo purge --dry-run` and `mo clean --dry-run`. AgentRinse
leaves both commands for you to run.

## Fleet Profile

Fleet cleanup requires every repository and the risk ceiling to be explicit:

```bash
agentrinse clean --profile fleet \
  --repo /path/to/repo-a \
  --repo /path/to/repo-b \
  --max-risk safe \
  --json
```

Use `recoverable` to select proven inactive worktree quarantine actions.
`destructive` and `experimental` are refused. Fleet mode does not infer a
repository from the current directory and does not crawl home. Every `--repo`
must be absolute. Main and linked paths for the same repository are
deduplicated by the physical Git common directory.

The fleet summary reports repository count, risk ceiling, candidate and
selected actions, exclusions by risk, candidates by risk, candidate and
selected quarantine bytes, unknown findings, the five most frequent blockers,
and diagnostics. Each `clean --apply --yes` invocation creates a fresh plan.
It uses the same lock, journal and checks as `agentrinse apply`. An empty
selection creates neither a lock nor a run journal.

## Remove files from one provider

Close the app first. Use `agentrinse clean --help` to check that your build
includes `--remove-provider-files`. Preview the exact paths and sizes, then
review the fresh list again at the prompt.

```sh
agentrinse clean --remove-provider-files zed
agentrinse clean --remove-provider-files zed --apply
```

**Confirmation is permanent.** For a recovery window, use a regular
[recoverable plan](recovery.md#restore-a-provider-file) instead.

| Provider     | Eligible after 30 days                                                             |
| ------------ | ---------------------------------------------------------------------------------- |
| `copilot`    | Direct CLI process logs with a matching timestamp and PID                          |
| `zed`        | The single rotated log `Zed.log.old`                                               |
| `claude`     | Direct `debug/*.txt` files and `cache/changelog.md`                                |
| `hermes`     | Numbered agent, errors, gateway and GUI log backups                                |
| `pi`         | Leftover `fd` and `ripgrep` archives in `bin/`                                     |
| `gemini`     | Background process logs with an inactive PID                                       |
| `t3`         | Numbered T3 Code server trace backups                                              |
| `cline`      | Default `logs/cline.log` only                                                      |
| `qwen`       | UUID debug logs except the `latest` target                                         |
| `goose`      | Timestamped CLI logs in matching date directories                                  |
| `crush`      | UTC timestamped backups of `logs/crush.log`                                        |
| `kimi`       | Global `logs/kimi-code.log.1` through `.4`                                         |
| `cursor`     | Older desktop `main.log` files, excluding the newest launch                        |
| `grok`       | Default `logs/instrumentation.log` on the [verified build](adapters.md#grok-build) |
| `omp`        | Dated `omp` logs with a confirmed inactive PID                                     |
| `dsh`        | Timestamped `startup-…` reports with the Harness warning                           |
| `nanobot`    | Gateway backups `.1` to `.5`, including instance-specific logs                     |
| `continue`   | Numbered `cn` logs with a valid CLI header                                         |
| `kilo`       | Dated CLI logs with ten newer logs in the same directory                           |
| `vibe`       | The single backup `logs/vibe.log.1`                                                |
| `deepagents` | UTC `YYYYMMDD-HHMMSS-update.log` files in `update_logs/`                           |
| `opencode`   | Dated CLI logs older than the newest ten                                           |
| `openclaw`   | Generated shell snapshots when the adapter is enabled                              |

Each invocation selects one enabled provider with registered file rules.
Disabled rules, stricter age limits, pins and live activity still apply.
Leave out `--profile`, `--repo`, `--remove-finished-worktrees` and `--max-risk`.

For unattended use, add `--apply --yes --json` only after reviewing the rule
and its scope. The preview goes to stderr. Read `data.removed` and
`data.reclaimedBytes` from the JSON result on stdout. A nonzero exit means
you should inspect the diagnostics and run before trying again.
If any file fails staging, no file in the run is purged. During purge,
completed removals are permanent. Use `agentrinse undo RUN_ID` for files
still in quarantine. Earlier runs are never selected.

## Remove finished worktrees

This option is available on `main`. Check `agentrinse clean --help` for
`--remove-finished-worktrees` before using it with an installed release.

**For GitHub.com remotes, even a preview contacts GitHub.** The command
sends repository and branch names to the GitHub API. It uses `GH_TOKEN` if set.
Read access to metadata and pull requests is sufficient. For local quarantine
without a GitHub lookup, use the closeout or fleet profile.

On macOS or Linux, preview one or more repositories by absolute path.

```sh
agentrinse clean --remove-finished-worktrees --repo "$PWD"
```

A merged PR must match the exact source repository, branch and commit.
Squash merges count. An open PR, a closed PR without a merge, a pushed
branch alone or an incomplete lookup keeps the checkout.

AgentRinse checks the tracked branch. Without an upstream it can use the
local branch name if there is exactly one remote. It skips ambiguous sources,
different fetch and push repositories, and unsupported remotes. It never
fetches history. The usual [quarantine checks](safety.md#recoverable-worktree-boundary)
still apply. Ignored files and Git flags that hide changes block removal.

**Applying this command permanently removes the selected checkouts.**
It keeps branches and earlier quarantines. Review the new preview at
the prompt before you confirm.

```sh
agentrinse clean --remove-finished-worktrees --repo "$PWD" --apply
```

Repeat `--repo` for additional repositories. For unattended use, `--apply --yes`
skips the prompt. With `--json`, apply writes the preview to stderr and the
final result to `data.removal` on stdout.

## Compact an offline Codex database

This workflow is experimental. Quit every Codex CLI and desktop process
before you start. Keep Codex closed through verification and any undo.

```sh
agentrinse audit --allow-offline-vacuum --output audit.json
agentrinse plan --audit audit.json --max-risk experimental --output plan.json
agentrinse show plan ./plan.json
```

Check every action in the plan. A supported database needs at least 512 MiB
of free pages representing at least 25% of the file. Apply only if you
accept all selected actions.

```sh
agentrinse apply --plan plan.json --max-risk experimental
```

AgentRinse keeps the original for [recovery](recovery.md#restore-an-offline-codex-vacuum).
The run records `retainedBackupBytes` and reports zero space reclaimed for
that copy until you purge it. The default retention period is seven days.

## Read cleanup totals and manage recovery

For `artifacts.remove`, the plan’s `expectedReclaimBytes` and the journal’s
`reclaimedBytes` count logical file lengths. Sparse files and shared blocks
can make the actual disk space you recover smaller. This also applies to
mixed plans.

Read `quarantinedBytes` separately. A quarantined worktree frees no space
until you purge it.

Choose one of the following commands. Undo restores recoverable items.
Both purge commands permanently remove the selected backups.

```bash
agentrinse undo <run-id> --yes --json
agentrinse purge --expired --apply --yes --json
agentrinse purge --run <run-id> --apply --yes --json
```
