# Configuration

AgentRinse is safe by default: provider adapters inventory state, while
artifact cleanup remains disabled until project roots are explicitly listed.
Codex database compaction additionally requires an audit opt-in and the
`experimental` risk ceiling.

## Resolution

Configuration is resolved in this order:

1. `--config <path>`
2. `$XDG_CONFIG_HOME/agentrinse/config.json`
3. `$HOME/.config/agentrinse/config.json`

Use the CLI to inspect or initialize the selected path:

```bash
agentrinse config path
agentrinse config init
agentrinse config show
agentrinse config validate
```

`config init` uses an exclusive create and never overwrites an existing file.
If the default path does not exist, audit uses safe built-in defaults.
An explicitly requested missing or invalid file is an error.

## Portable rule profiles

`config policy` prints JSON with the installed provider rule IDs, effective retention
values, built-in floors, project artifact names and inventory-only storage rules.
`config render` starts from the selected config (or defaults) and writes a complete
validated version 1 document to stdout. Give the result a separate filename.

```sh
agentrinse config render \
  --set '/worktrees/minAgeMinutes=4320' \
  --set '/providerRules/claude.changelog-cache/minAgeMinutes=86400' \
  --set '/artifacts/byName/node_modules/minBytes=536870912' \
  --set '/storage/rules=["npm.content","openclaw.pr-dependencies"]' \
  --set '/storage/reviewAgeMinutes/openclaw.pr-dependencies=4320' > review-profile.json
agentrinse config validate --config review-profile.json
agentrinse config policy --config review-profile.json
agentrinse storage --config review-profile.json --json
agentrinse clean --profile closeout --config review-profile.json --max-risk recoverable
```

The final command previews the current checkout. The worktree threshold here is
72 hours since the newest measured change. Cleanliness, branch reachability,
provider ownership, pins, locks, holders, and measurement checks still apply.

Each `--set` uses slash-separated field names and a JSON value. Dots in rule IDs
or artifact names are literal. Quote JSON strings, and set lists such as
`/artifacts/projects` or `/pins` as whole JSON arrays. Assignments apply in order.
Unknown fields, rule IDs and invalid values fail rendering.

| Config field                                                 | Effect                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `worktrees.enabled`, `minAgeMinutes`, `quarantineTtlMinutes` | Control quarantine independently of Git inventory. Closeout and fleet previews honor the switch.                                                                                                                                                                                                                                                                                                             |
| `artifacts.byName.<name>`                                    | Override `enabled`, `minAgeMinutes` or `minBytes` for an exact artifact name. Other values inherit the global thresholds. A project must still explicitly list that name.                                                                                                                                                                                                                                    |
| `providerRules.<id>`                                         | Set `enabled`, `minAgeMinutes` or `quarantineTtlMinutes` per built-in provider file rule. Both durations can be raised above their published floor. Disabling quarantine preserves ownership discovery.                                                                                                                                                                                                      |
| `codexVacuum.enabled`                                        | Disable experimental database compaction independently of Codex inventory. Enabling it still requires the explicit offline audit flag, risk ceiling and native proofs.                                                                                                                                                                                                                                       |
| `ownerDatabaseHooks`                                         | Register owner-native database maintenance commands. See [Owner Database Hooks](adapters.md#owner-database-hooks). Proposals still require `audit --allow-owner-db-maintenance` and the experimental risk ceiling.                                                                                                                                                                                           |
| `storage.families`, `storage.rules`, `storage.system`        | Choose default read-only inventory families, named catalog locations and system locations. An explicit CLI scope such as `--family`, `--rule`, `--system` or `--repo` replaces the profile selection for that call. `--measure` and `--json` preserve the selection. A configured rule for another platform is reported as skipped. Explicit-path rules such as `npm.rescue` still require a literal `--at`. |
| `storage.reviewAgeMinutes.<id>`                              | Set the review clock separately for `crabbox.staging` or `openclaw.pr-dependencies`. The default is 2,880 minutes. Directory mtime must exceed the threshold. A verified Crabbox last-use timestamp qualifies at equality. Reports include the cutoff in minutes. These clocks never authorize retirement.                                                                                                   |

For a saved audit, planning can drop previously eligible actions under a tighter
policy. A looser profile requires a new audit to discover new candidates. Use the
same profile for `audit`, `plan` and `apply`. Changing it after generating a plan
invalidates the plan digest.

## Schema

```json
{
  "schemaVersion": 1,
  "adapters": {
    "codex": { "enabled": true },
    "claude": { "enabled": true },
    "cursor": { "enabled": true },
    "copilot": { "enabled": true },
    "zed": { "enabled": true },
    "opencode": { "enabled": true },
    "openclaw": { "enabled": false },
    "grok": { "enabled": true },
    "runtime": { "enabled": false },
    "git": { "enabled": false, "root": "/absolute/repository" },
    "docker": { "enabled": false }
  },
  "audit": {
    "maxEntries": 100000,
    "measureBytes": true,
    "gitTimeoutMs": 10000,
    "processOwnershipTimeoutMs": 10000,
    "deadlineMs": 180000,
    "phaseTimeoutMs": 30000
  },
  "artifacts": {
    "projects": [
      {
        "root": "/absolute/project",
        "names": ["node_modules", "dist"]
      }
    ],
    "minAgeMinutes": 1440,
    "minBytes": 67108864,
    "processCheck": "required"
  },
  "worktrees": {
    "minAgeMinutes": 20160,
    "quarantineTtlMinutes": 10080
  },
  "pins": [
    { "path": "/absolute/project-worktree" },
    { "resourceId": "git:git-worktree:..." },
    {
      "gitRef": "refs/heads/release",
      "expiresAt": "2026-08-01T00:00:00.000Z"
    }
  ],
  "plan": {
    "ttlMinutes": 30,
    "maxRisk": "safe"
  }
}
```

Existing version 1 sections ignore legacy extension keys when loading a file. New rule sections and explicit render assignments reject unknown fields. Project roots must be
unique absolute paths. Cleanup targets from different project entries may not
overlap.

`gitTimeoutMs` bounds each Git audit/discovery command, including fleet and
closeout discovery. `processOwnershipTimeoutMs` bounds each macOS `lsof` probe
created for an audit, and each process-ownership probe that `apply` (and
`clean --apply`) repeats during artifact revalidation and in the artifact and
worktree executors. Both default to 10 seconds and are capped at 120 seconds;
a timeout remains unknown, not permission to act. `deadlineMs` is the total audit
budget for a clean/audit pass (default 180 seconds, max 600). `phaseTimeoutMs`
bounds each probe/collect/classify phase (default 30 seconds, max 120).
In fleet cleanup the repository roster and each checkout have separate
collection phases. A slow checkout stays protected and other checkouts
can finish within the overall audit budget. Progress
events for `--json` clean go to stderr; the final JSON document on stdout includes
deadline diagnostics and never mixes progress text into stdout. Other
mutation-time revalidation, including `undo` and `purge`, retains its own
defaults.

## Pins

Pins are explicit user-owned protection roots. A pin may name one absolute
path, one exact AgentRinse resource ID, or one full Git ref under
`refs/heads`, `refs/remotes`, or `refs/tags`.

`expiresAt` is optional and must be an ISO 8601 timestamp. An expired pin is
ignored. Pin evidence is hashed in findings; AgentRinse does not emit the
configured path or ref as the evidence reference.

Git ref pins resolve through the Git adapter before artifact classification.
If Git is disabled or ref inspection is incomplete, AgentRinse conservatively
protects the unresolved scope instead of allowing an artifact action.

## Provider Adapters

AgentRinse inventories the [supported clients](adapters.md) by default, except
OpenClaw. Set an adapter’s `root` to select a different directory. Claude
resolves its root from the explicit adapter `root`, then an absolute
`$CLAUDE_CONFIG_DIR`, then `$HOME/.claude`. A relative `$CLAUDE_CONFIG_DIR`
degrades the Claude adapter rather than auditing the wrong directory. Copilot
uses the same explicit-root precedence with absolute `$COPILOT_HOME`, then
`$HOME/.copilot`; a relative value degrades only the Copilot adapter. Grok uses
an explicit adapter `root`, then absolute `$GROK_HOME`, then `$HOME/.grok`; a
relative value degrades only the Grok adapter. The same resolution is repeated
before any provider-file action is authorized.

Hermes Agent uses the configured `root`, an absolute `HERMES_HOME`, or `~/.hermes`.
Select a single profile by pointing the root at its directory.

Pi uses the configured `root`, an absolute `PI_CODING_AGENT_DIR`, or `~/.pi/agent`.
For a Pi instance launched with `--agent-dir`, set `adapters.pi.root` to that directory.

Gemini CLI uses the configured `root`, then `$GEMINI_CLI_HOME/.gemini`, then
`~/.gemini`. Set `GEMINI_CLI_HOME` to the absolute parent of `.gemini`.

T3 Code uses the configured `root`, then an absolute `T3CODE_HOME`, then `~/.t3`.
For `t3 --base-dir`, set `adapters.t3.root` to that base directory.

Cline CLI uses the configured data `root`, then `CLINE_DATA_DIR`, then
`$CLINE_DIR/data`, then `~/.cline/data`. Use absolute paths for overrides.

Qwen Code uses the configured runtime `root`, then `QWEN_RUNTIME_DIR`,
then `QWEN_HOME`, then `~/.qwen`. Use absolute paths for overrides.

Goose uses the configured state `root`, then `$GOOSE_PATH_ROOT/state`,
then `$XDG_STATE_HOME/goose`, then `~/.local/state/goose` on Linux and macOS.
Use absolute paths for overrides.

Crush stores data per project. Set `adapters.crush.root` to the absolute path
of the project's `.crush` directory or its custom `--data-dir`. The default
covers only `~/.crush`. AgentRinse never searches projects for this directory.

Kimi Code uses `adapters.kimi.root`, then `$KIMI_CODE_HOME`, then
`~/.kimi-code`. Select the global home directory. Session logs live separately.

oh-my-pi uses `~/.omp` by default. `OMP_PROFILE` takes precedence over
`PI_PROFILE`. A migrated profile uses its existing `$XDG_STATE_HOME/omp`
directory on Linux and macOS. Set `adapters.omp.root` to the state directory
that contains `logs` for a custom installation.

DeepSeek Harness uses `adapters.dsh.root`, then an absolute `DSH_HOME`,
then `~/.dsh`. Use the home directory containing `logs`.

nanobot uses `~/.nanobot`. For a custom instance, set `adapters.nanobot.root`
to its `--home` directory or the directory containing its selected configuration.

Continue CLI uses `~/.continue` or `CONTINUE_GLOBAL_DIR`. Set
`adapters.continue.root` to select a different home.

Kilo Code uses `$XDG_DATA_HOME/kilo` or `~/.local/share/kilo`. Set
`adapters.kilo.root` to select another Kilo data directory.

Mistral Vibe uses `~/.vibe` or `VIBE_HOME`. Set `adapters.vibe.root`
to select a different Vibe home.

Deep Agents Code keeps update logs in the `deepagents-code` cache under
`~/Library/Caches` on macOS or `$XDG_CACHE_HOME` (default `~/.cache`) on Linux.
Set `adapters.deepagents.root` to the `deepagents-code` cache directory.
Changing `DEEPAGENTS_HOME` only selects a profile.

OpenClaw inventory requires `adapters.openclaw.enabled: true` or a one-time
`audit --providers openclaw --no-state --json`. An explicit adapter `root`
selects the state directory directly, followed by `OPENCLAW_STATE_DIR`.
Otherwise, the adapter uses `.openclaw` under `OPENCLAW_HOME` or the audited
home. A named `OPENCLAW_PROFILE` selects `.openclaw-<profile>` there.
Use absolute paths for overrides. A relative path or invalid profile degrades
the adapter.

Zed uses `$HOME/Library/Logs/Zed` as the native macOS log root. An explicit
Zed adapter `root` uses its `logs` child. Linux and other Unix-like defaults
use `FLATPAK_XDG_DATA_HOME/zed/logs`, then `XDG_DATA_HOME/zed/logs`, then the
platform default; environment paths must be absolute. Only the exact stale
`Zed.log.old` file can produce an action.

Claude, Zed and OpenClaw provider-file quarantine require
`plan --max-risk recoverable` and matching apply authorization. Missing
default roots mean the provider is absent, not broken. Codex can propose
offline database maintenance only with
`audit --allow-offline-vacuum`; the flag is intentionally not persisted in
configuration. A missing explicit root is a doctor warning.

Git is disabled by default and requires an explicit repository root. When
enabled, eligible linked worktrees may produce `recoverable` quarantine
actions; the default `safe` plan ceiling excludes them. Runtime
inventory is disabled by default because it searches `PATH` and may execute
selected binaries with `--version`. Docker is disabled by default and uses
the active Docker context when enabled. Runtime and Docker remain report-only.

`clean --profile fleet` does not add a configuration surface. Repeated
absolute `--repo` values are ephemeral command scope, canonicalized by their
physical Git common directory, and persisted only through the derived plan
config needed for verification. Revalidation resolves each worktree
repository from the planned action rather than `adapters.git.root`.

## Worktree Quarantine

`worktrees.minAgeMinutes` defaults to 14 days and uses the later of the newest
entry in the complete worktree scan and the latest HEAD reflog entry.
`worktrees.quarantineTtlMinutes` defaults to 7 days and may not exceed 30 days.

Normal cleanup requires a risk ceiling of `recoverable` or higher for
quarantine. The separate `clean --remove-finished-worktrees` option selects
only worktrees and explicitly requests immediate purge with `--apply`.
It honors `worktrees.enabled` and the minimum age. Omit `--max-risk` and
`--profile` with this option.

## Artifact Projects

The supported names are:

```text
node_modules  dist  dist-runtime  build  .next  .turbo
.cache        coverage  target    .venv
```

Names are fixed enums, not patterns. AgentRinse does not crawl for projects,
expand globs, or run rebuild commands.

An artifact becomes eligible only when:

- its project root and target are canonical real directories inside the audit
  home
- the complete tree fits within `audit.maxEntries`
- no unsupported special entries or mount boundaries exist
- measured bytes meet `artifacts.minBytes`
- the newest descendant age meets `artifacts.minAgeMinutes`
- same-user process ownership is proven idle

Apply repeats every check under the exclusive lock.

## State

State is resolved in this order:

1. `--state-dir <path>`
2. `$XDG_STATE_HOME/agentrinse`
3. `$HOME/.local/state/agentrinse`

The state root stores exact audits, plans, run journals, quarantine manifests,
and the apply lock. Do not place it inside a configured cleanup target.
