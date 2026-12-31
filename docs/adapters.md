# What can AgentRinse change?

AgentRinse keeps sessions, transcripts, credentials and configuration.
The table lists the cleanup options for each tool. A read-only entry means
the tool handles its own cleanup. For eligible logs and caches, choose a
[recovery window](recovery.md#restore-a-provider-file) or
[immediate removal](automation.md#remove-files-from-one-provider).

| Tool                                                                                                                 | What AgentRinse checks                                           | Available cleanup                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| <img width="22" src="client-openai.jpg" alt="" /> [Codex](https://github.com/openai/codex)                           | Sessions, worktrees and SQLite databases                         | [Compact supported databases offline](automation.md#compact-an-offline-codex-database)                                        |
| <img width="22" src="client-claude.jpg" alt="" /> [Claude Code](https://code.claude.com/docs/en/overview)            | Sessions, workspace roots, temp sessions, logs and caches        | Clean up old debug logs, the changelog cache and idle task output                                                             |
| <img width="22" src="client-cursor.jpg" alt="" /> [Cursor](https://cursor.com/docs)                                  | Workspaces, global database and logs                             | Clean up old desktop logs                                                                                                     |
| <img width="22" src="client-copilot.png" alt="" /> [GitHub Copilot CLI](https://github.com/github/copilot-cli)       | Local sessions and process logs                                  | Clean up old process logs                                                                                                     |
| <img width="22" src="client-zed.svg" alt="" /> [Zed](https://zed.dev/docs/ai/overview)                               | Agent state and application logs                                 | Clean up the rotated log `Zed.log.old`                                                                                        |
| <img width="22" src="client-opencode.png" alt="" /> [OpenCode](https://opencode.ai/)                                 | Local state, snapshots and logs                                  | Clean up dated CLI logs, keeping the newest ten                                                                               |
| <img width="22" src="client-openclaw.svg" alt="" /> [OpenClaw](https://docs.openclaw.ai/)                            | Sessions, memory, worktrees, logs and caches                     | Clean up old generated shell snapshots                                                                                        |
| <img width="22" src="client-hermes.png" alt="" /> [Hermes Agent](https://github.com/NousResearch/hermes-agent)       | Sessions, state database and logs                                | Clean up numbered log backups                                                                                                 |
| <img width="22" src="client-pi.png" alt="" /> [Pi](https://github.com/earendil-works/pi)                             | Sessions and downloaded tools                                    | Clean up leftover `fd` and `ripgrep` downloads                                                                                |
| <img width="22" src="client-gemini.png" alt="" /> [Gemini CLI](https://github.com/google-gemini/gemini-cli)          | Project history, background logs and Antigravity folders         | Clean up old background process logs                                                                                          |
| <img width="22" src="client-t3.png" alt="" /> [T3 Code](https://github.com/pingdotgg/t3code)                         | Server data and traces                                           | Clean up rotated server traces                                                                                                |
| <img width="22" src="client-cline.png" alt="" /> [Cline CLI](https://github.com/cline/cline)                         | Sessions, databases and CLI logs                                 | Clean up the stale CLI log                                                                                                    |
| <img width="22" src="client-qwen.png" alt="" /> [Qwen Code](https://github.com/QwenLM/qwen-code)                     | Project histories and debug logs                                 | Clean up old debug logs, keep `latest`                                                                                        |
| <img width="22" src="client-goose.png" alt="" /> [Goose](https://github.com/aaif-goose/goose)                        | CLI and server log storage                                       | Clean up dated CLI logs                                                                                                       |
| <img width="22" src="client-crush.png" alt="" /> [Crush](https://github.com/charmbracelet/crush)                     | Logs and database in one data directory                          | Clean up rotated project logs                                                                                                 |
| <img width="22" src="client-kimi.png" alt="" /> [Kimi Code](https://github.com/MoonshotAI/kimi-code)                 | Global logs and session storage                                  | Clean up rotated global logs                                                                                                  |
| <img width="22" src="client-omp.png" alt="" /> [oh-my-pi](https://github.com/can1357/oh-my-pi)                       | Process logs for the selected profile                            | Clean up logs from exited processes                                                                                           |
| <img width="22" src="client-dsh.png" alt="" /> [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)   | Startup diagnostics in the Harness home                          | Clean up old failure reports                                                                                                  |
| <img width="22" src="client-nanobot.png" alt="" /> [nanobot](https://github.com/HKUDS/nanobot)                       | Gateway logs in the selected home                                | Clean up rotated gateway logs                                                                                                 |
| <img width="22" src="client-continue.png" alt="" /> [Continue CLI](https://github.com/continuedev/continue)          | Logs under the Continue home                                     | Clean up numbered CLI logs                                                                                                    |
| <img width="22" src="client-kilo.png" alt="" /> [Kilo Code](https://github.com/Kilo-Org/kilocode)                    | CLI logs in the Kilo data directory                              | Keep the newest ten, clean up older logs                                                                                      |
| <img width="22" src="client-vibe.png" alt="" /> [Mistral Vibe](https://github.com/mistralai/mistral-vibe)            | Logs in the Vibe home                                            | Clean up the rotated log                                                                                                      |
| <img width="22" src="client-deepagents.png" alt="" /> [Deep Agents Code](https://github.com/langchain-ai/deepagents) | Timestamped logs in the OS cache                                 | Clean up old update logs                                                                                                      |
| <img width="22" src="client-grok-build.svg" alt="" /> [Grok Build](https://docs.x.ai/build/overview)                 | Sessions, memory and logs                                        | Clean up instrumentation logs on supported builds                                                                             |
| Git                                                                                                                  | Linked worktrees                                                 | [Quarantine](safety.md#recoverable-worktree-boundary) or [remove finished worktrees](automation.md#remove-finished-worktrees) |
| Build outputs                                                                                                        | Directories you [configured](configuration.md#artifact-projects) | Remove eligible directories permanently                                                                                       |
| Docker                                                                                                               | Images, containers and Buildx cache (opt-in)                     | Read-only                                                                                                                     |
| Runtimes                                                                                                             | Selected executable and Claude versions (opt-in)                 | Read-only                                                                                                                     |
| Owner database hooks                                                                                                 | Databases whose owner registered a maintenance command (opt-in)  | [Owner-native compaction](#owner-database-hooks)                                                                              |

## Artifact Rules

Artifact discovery is disabled until at least one project root and supported
name are configured. Eligible directories must be real, completely measured,
older and larger than configured thresholds, and proven idle by the process
ownership probe. Apply performs the full check again under the lock.

## Provider Rules

### Codex

JSONL sessions are durable replay state. SQLite is not treated as a complete
substitute and no rows are deleted. AgentRinse recognizes only
`state_5.sqlite`, `logs_2.sqlite`, `goals_1.sqlite`, and
`memories_1.sqlite`, with their current SQLx migration versions and required
tables.

`audit --allow-offline-vacuum` may propose `database.vacuum` when free pages
are at least 512 MiB and 25 percent of the file. The action remains
`experimental`, so planning and apply also require
`--max-risk experimental`.

Compaction requires every Codex process stopped, no descriptor for the
database/WAL/SHM paths, no non-empty WAL, a successful quick check, sufficient
same-filesystem space, and an exact schema match. Zero-length WAL and SHM
companions are preserved with the rollback copy. Apply uses
`VACUUM INTO`, runs a full integrity check, fsyncs the output, retains the
original file, then holds POSIX record locks on both database inodes while an
atomic path exchange installs the compacted file. A second owner/descriptor
check runs after those locks are held and permits only AgentRinse's own file
descriptors.

### Claude

Transcripts, prompt history, checkpoint files, task state, settings,
credentials, plugins, undocumented caches, and native orphaned-worktree
cleanup stay provider-owned.

Claude project keys in `~/.claude.json` establish a retained registration. Evidence distinguishes the registered workspace, a registered parent directory, and a registered project within the workspace. Each overlap keeps its existing protection. A registration supplies no session timestamp. Reports use static descriptions and hashed evidence references.

AgentRinse reports Claude's native startup retention for project sessions,
debug data, `paste-cache`, and `image-cache`. It reads only the direct user
`settings.json`, with a 1 MiB limit and stable-file check. A valid user
`cleanupPeriodDays` value is reported alongside Claude's documented 30-day
default, but never presented as globally effective because higher-precedence
settings are not resolved. AgentRinse validates only empty or retention-only
user settings objects; additional fields remain unverified rather than copying
Claude's full settings schema. Missing settings preserve the documented default
signal. Malformed, unreadable, changing, symlinked, oversized, invalid, or
unverified settings make native cleanup uncertain and emit no action.

Direct regular files matching `debug/*.txt` may produce
`provider.file-quarantine` after 30 days. The action is `recoverable`, excluded
by the default `safe` ceiling, retains the exact file for seven days, and
requires Claude to be stopped with no open descriptor. JSONL and nested paths
never match this policy.

The exact regular file `cache/changelog.md` may use the same recoverable
quarantine boundary after 30 days. [Claude's application-data
reference](https://code.claude.com/docs/en/claude-directory) documents it as a
release-notes cache that is refreshed in the background. AgentRinse does not
enumerate or mutate neighboring cache files, `paste-cache`, `image-cache`,
`remote-settings.json`, or `policy-limits.json`.

Claude [creates a private temp
directory](https://code.claude.com/docs/en/errors#temp-directory-refused-or-cannot-be-created)
named `claude-<uid>`, mode 0700, under `/tmp` on macOS, the system temp
directory on Linux, or
[`CLAUDE_CODE_TMPDIR`](https://code.claude.com/docs/en/env-vars). It
[saves background Bash output](https://code.claude.com/docs/en/errors#task-output-swap-refused)
to `<project>/<session>/tasks/<id>.output` and keeps each
[session scratchpad](https://code.claude.com/docs/en/claude-directory#session-scratchpad-directory)
under `s/<id>/`. Claude deletes a scratchpad with its transcript during the
`cleanupPeriodDays` sweep. It documents no cleanup for task output, and
`claude purge` leaves the temp directory alone.

AgentRinse reports each session folder and scratchpad with its size, idle
time, and whether a Claude process is running. These reports never propose an
action. Any running Claude process, an incomplete measurement, or a folder
changed within seven days keeps the folder retained.

Regular files named `b<8 characters>.output` directly under a session's
`tasks/` may produce `provider.file-quarantine` once the session folder, its
direct entries, and every `tasks/` entry are older than seven days. The
`claude.task-output` rule uses the same recoverable boundary as debug logs. It
requires Claude stopped and no open descriptor. Apply measures the session
folder again. Subagent `.output` entries are symlinks to transcripts and never
match. AgentRinse checks the temp root only for the default Claude root. It
refuses a root that is not owned by the current user or that grants group or
other access. Scratchpads, images and unrecognized folders stay in place.
`CLAUDE_CODE_TMPDIR` set only in Claude settings is not visible to AgentRinse.

### Cursor

Workspace and global databases can carry chat history. A missing project path
does not make workspace storage disposable.

AgentRinse inventories the exact global
`User/globalStorage/state.vscdb` file and reports the byte size and file type
of its `.backup`, `-wal`, and `-shm` companions without following symlinks or
opening SQLite. Workspace storage remains protected.

After quitting Cursor, preview `agentrinse clean --remove-provider-files cursor`.
Cursor writes a [desktop log](https://forum.cursor.com/t/title-cursor-reaches-98gb-memory-with-6-parallel-background-agents-macos-memory-pressure-system-freeze-16gb-mac/168061)
under `logs/YYYYMMDDTHHMMSS/main.log`. AgentRinse checks the log header,
launch timestamp and last write. It keeps the newest launch and files from
the last 30 days. It leaves folders, window logs and extension logs intact.

Cursor staff guidance current on 2026-07-13 documents two command-palette
operations:

- `Developer: GC Agent KV Blobs` removes orphaned agent KV blob data, preserves
  existing chats, then runs SQLite `VACUUM`
- `Developer: Delete Old Chats...` deletes chats older than a user-selected
  cutoff, then runs `VACUUM`

AgentRinse reports both commands with unknown confidence because it does not
probe the installed Cursor version. It never invokes either operation. The
second command is destructive logical history deletion and remains entirely
user-owned.

### GitHub Copilot

Configuration, authentication, custom agents, skills, and plugins are
permanent protection roots. AgentRinse never prunes sessions or extension logs.

The `copilot.process-log` rule recognizes only direct
`logs/process-<milliseconds>-<pid>.log` files under the configured Copilot root.
The [Copilot directory guide](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference)
describes this layout. Both the filename timestamp and last modification must
be at least 30 days old. Stop Copilot before applying a `recoverable` plan.
Use [undo or purge](recovery.md#restore-a-provider-file) on the resulting run.

AgentRinse reports Copilot's local-only `/session prune` command, including
dry-run support and the default protection for named and current sessions. It
also reports the process-log startup retention introduced in Copilot CLI
`1.0.52`: direct `process-*.log` files older than seven days or beyond the
newest 50 are provider-pruned, while extension logs are outside that contract.
The provider adapter does not execute Copilot to determine its installed
version, so these directory findings remain informational. The file rule does not
apply Copilot's count-based retention or run the CLI.

### Zed

Zed keeps its native macOS application logs under
`$HOME/Library/Logs/Zed`. Other platforms and explicit user-data roots keep
logs under the resolved data root's `logs` directory. Linux data-root
resolution honors absolute `FLATPAK_XDG_DATA_HOME` and `XDG_DATA_HOME` values.
Relative environment paths make discovery incomplete.

AgentRinse checks only the exact regular file `Zed.log.old`; it does not
enumerate the log directory. The file may produce
`provider.file-quarantine` after 30 days, with a seven-day undo window. The
action is `recoverable`, requires an explicit recoverable risk ceiling, and
requires all Zed and headless Zed processes stopped with no open descriptor.

The active `Zed.log`, ACP logs, neighboring files, databases, threads, crash
reports, settings, credentials, extensions, and every unknown Zed path remain
protected.

### Hermes Agent

Quit Hermes and stop its gateway before cleanup. AgentRinse checks `HERMES_HOME`
or `~/.hermes` unless you configure a root. It accepts only the
[default backup slots](https://github.com/NousResearch/hermes-agent/blob/v0.22.5/hermes_logging.py#L388-L406)
directly under `logs/` after 30 days. Those are `agent.log.1` through `.3`,
`errors.log.1` through `.2`, `gateway.log.1` through `.3` and `gui.log.1` through `.5`.
Current logs, additional rotations, sessions, memories and the database stay in place.

### Pi

[Pi’s installer](https://github.com/earendil-works/pi/blob/db23a5bd88b76becdeeef934e5826e5fcfac6ef7/packages/coding-agent/src/utils/tools-manager.ts#L249-L315)
normally deletes each download after extraction. Quit Pi to clear leftovers
from interrupted installs. AgentRinse checks for a gzip header and the exact
`fd` or `ripgrep` release filename under `bin/` after 30 days. It recognizes
macOS and Linux musl builds for x64 and arm64. Installed tools, packages,
sessions and [`pi-debug.log`](https://github.com/earendil-works/pi/blob/db23a5bd88b76becdeeef934e5826e5fcfac6ef7/packages/coding-agent/src/modes/interactive/interactive-mode.ts#L7330-L7348)
stay in place. The debug file can contain an entire conversation.

### Gemini CLI

Gemini CLI writes [background command output](https://github.com/google-gemini/gemini-cli/blob/v0.45.0/packages/core/src/services/shellExecutionService.ts#L298-L321)
to `tmp/background-processes/background-<pid>.log`. Its
[own cleanup](https://github.com/google-gemini/gemini-cli/blob/v0.45.0/packages/cli/src/utils/logCleanup.ts)
runs after seven days. AgentRinse waits 30 days and skips a log if the PID
is live or its status is uncertain. Close Gemini CLI before cleanup.
Chats, project logs, checkpoints and other files under `tmp/` stay in place.

The Antigravity CLI, `agy`, keeps
[settings](https://antigravity.google/docs/cli/reference.md) and its
[updater state](https://antigravity.google/docs/cli/troubleshooting.md) in
`antigravity-cli/` under the same `~/.gemini` root. The
[SDK](https://antigravity.google/docs/sdk/sessions.md) writes per-conversation
artifacts to `antigravity/brain/<conversation_id>/`. AgentRinse reports both
folders without proposing changes. Conversation cleanup belongs to
[`agy conversations clean`](https://antigravity.google/docs/cli/conversations.md).
Nothing documents agy writing Gemini CLI background logs, so the background-log
rule does not claim agy output.

A running `agy`, `antigravity` or Antigravity app process counts as a Gemini
root owner. It blocks background-log quarantine and apply, even when the process
uses another root through the undocumented `--gemini-dir` option. To inventory
that root, set `adapters.gemini.root` to the same directory. Its background-log
rule then applies only to Gemini CLI's own file names under
`tmp/background-processes/`.

### T3 Code

Quit T3 Code and stop the server. AgentRinse checks the
[default server trace directory](https://github.com/pingdotgg/t3code/blob/v0.1.6/apps/server/src/config.ts#L144-L168)
under `userdata/logs/`. Only [numbered rotations](https://github.com/pingdotgg/t3code/blob/v0.1.6/packages/shared/src/logging.ts#L228-L237)
from `server.trace.ndjson.1` through `.10` qualify after 30 days.
A custom `T3CODE_TRACE_FILE` disables this rule. Live traces, terminal logs,
provider events, attachments and the thread database stay in place.

### Cline CLI

Cline CLI normally [clears its diagnostic log](https://github.com/cline/cline/blob/df56020eed56a6f375e39f04746968d41d0b4df6/apps/cli/src/logging/adapter.ts#L169-L197)
after two days. AgentRinse waits 30 days and requires Cline to be closed.
Only the [default `logs/cline.log`](https://github.com/cline/cline/blob/df56020eed56a6f375e39f04746968d41d0b4df6/apps/cli/src/logging/log-path.ts) under the data
directory qualifies. A custom `CLINE_LOG_PATH` disables cleanup. Connector
logs, sessions, databases and settings stay in place.

### Qwen Code

Close Qwen Code and its daemon first. AgentRinse checks only
[debug logs](https://github.com/QwenLM/qwen-code/blob/v0.29.7/packages/core/src/utils/debugLogger.ts#L114-L153)
in `debug/<UUID>.txt` with a timestamped log header. After 30 days it
can remove old logs while preserving the [`latest` target](https://github.com/QwenLM/qwen-code/blob/v0.29.7/packages/core/src/utils/debugLogger.ts#L205-L228).
An unexpected alias blocks cleanup. Project histories and workflow journals
stay in place.

### Goose

Goose [groups CLI logs by local date](https://github.com/aaif-goose/goose/blob/v1.57.0/crates/goose/src/logging.rs#L115-L159).
AgentRinse checks individual `logs/cli/YYYY-MM-DD/YYYYMMDD_HHMMSS.log`
files after 30 days. Both dates must agree and the file must be old enough
by modification time. Quit Goose before cleanup. It keeps the directories,
named MCP logs, server logs, sessions and unrelated files.

### Crush

Set `adapters.crush.root` to one project's [Crush data directory](https://github.com/charmbracelet/crush/blob/v0.99.0/internal/cmd/root.go).
[Crush rotates its log](https://github.com/charmbracelet/crush/blob/v0.99.0/internal/log/log.go)
into files like `logs/crush-2024-01-02T15-04-05.123.log`. Both the UTC
rotation time and last write must be at least 30 days old. Quit Crush before
cleanup. The active log, panic reports and `crush.db` stay in place.

### Kimi Code

Kimi Code [keeps five global log files](https://github.com/MoonshotAI/kimi-code/blob/@moonshot-ai/kimi-code@2.10.1/packages/agent-core-v2/src/_base/log/logConfig.ts#L8-L12)
by default. Quit Kimi before cleaning `logs/kimi-code.log.1` through `.4`
older than 30 days. AgentRinse keeps the current log, extra rotations,
[per-session logs](https://github.com/MoonshotAI/kimi-code/blob/@moonshot-ai/kimi-code@2.10.1/packages/agent-core-v2/src/_base/log/logConfig.ts#L33-L39)
and legacy `~/.kimi` data.

### oh-my-pi

[oh-my-pi writes one log per process and day](https://github.com/can1357/oh-my-pi/blob/v19.7.0/packages/utils/src/logger.ts#L176-L193).
AgentRinse checks `logs/omp.YYYY-MM-DD.PID.log` and numbered rotations.
The date and last write must both be at least 30 days old. A live or reused
PID, or one whose status is unknown, keeps the file. Shared daily logs,
audit files and session history stay in place.

### DeepSeek Harness

DeepSeek Harness [writes a private report when startup fails](https://github.com/deepseek-ai/deepseek-harness/blob/d87fa15ef2c744cab21b4684eb7bd3d882c36a39/apps/cli/src/startup-diagnostics.ts#L34-L62).
AgentRinse checks the UTC timestamp and version 4 UUID in the name under
`logs` and the warning at the start of the file. Both the report and its
last write must be at least 30 days old. Other logs, session exports and
configuration stay in place.

### nanobot

nanobot [records background gateway output](https://github.com/HKUDS/nanobot/blob/v0.5.1/nanobot/gateway/runtime.py#L181-L195)
in `logs/gateway.log`, sometimes with a 16-character instance ID before `.log`.
Stop the gateway before cleaning up its [five default rotations](https://github.com/HKUDS/nanobot/blob/v0.5.1/nanobot/utils/rotating_output.py#L149-L179)
older than 30 days. Current logs, launchd output, workspace memory and
session history stay in place.

### Continue CLI

Quit `cn` before cleanup. Continue CLI [writes logs](https://github.com/continuedev/continue/blob/v2.0.0-vscode/extensions/cli/src/util/logger.ts#L73-L117)
under `logs/`. [Winston](https://github.com/winstonjs/winston/blob/v3.17.0/lib/winston/transports/file.js#L612-L686)
can keep writing to a numbered file. AgentRinse checks the timestamp, session ID
and level at the start of files like `cn1.log` after 30 days without writes.
It leaves `cn.log`, configuration and sessions alone.

### Kilo Code

Kilo Code [names CLI logs by UTC time](https://github.com/Kilo-Org/kilocode/blob/v7.9.0/packages/core/src/util/log.ts#L72-L141).
AgentRinse keeps the newest ten in `log/` and checks again before removal.
Both the filename and last write must be at least 30 days old. Developer logs,
rotation history, sessions and databases stay in place.

### Mistral Vibe

Mistral Vibe [keeps one backup](https://github.com/mistralai/mistral-vibe/blob/v3.2.4/vibe/observability/logging.py#L87-L128)
at `logs/vibe.log.1`. Quit Vibe first because another process can still have
that file open after rotation. Only this backup is eligible after 30 days.
The current log, session transcripts and project settings stay in place.

### Deep Agents Code

The [Deep Agents Code updater](https://github.com/langchain-ai/deepagents/blob/deepagents-code%3D%3D0.2.26/libs/code/deepagents_code/update_check.py#L2074-L2109)
writes `update_logs/YYYYMMDD-HHMMSS-update.log` in the
[OS cache](https://github.com/langchain-ai/deepagents/blob/deepagents-code%3D%3D0.2.26/libs/code/deepagents_code/model_config.py#L792-L834).
Quit `dcode` first. The UTC filename and last write must both be at least
30 days old. Installer output, thread logs and profiles stay in place.

### OpenCode

Older versions of OpenCode wrote one UTC-dated CLI log per run. AgentRinse
[keeps the newest ten](https://github.com/anomalyco/opencode/blob/v1.4.4/packages/opencode/src/util/log.ts#L61-L95)
and checks that both the name and modification date are at least 30 days
old. Only direct `log/YYYY-MM-DDTHHMMSS.log` files qualify. Close OpenCode
first. An explicit root takes precedence over `$XDG_DATA_HOME/opencode`
and the default `~/.local/share/opencode`.

Snapshot repositories are recovery state, not ordinary Git cache. AgentRinse
never runs Git garbage collection inside them.

The inspected OpenCode `1.18.9` source schedules its own snapshot
`git gc --prune=7.days` after a one-minute delay and repeats it hourly while
the snapshot service is active. AgentRinse reports that owner maintenance but
does not invoke it, because the installed OpenCode version is not probed.

The same source writes server logs by appending to
`$XDG_DATA_HOME/opencode/log/opencode.log` and defines no server-log retention
sweep. OpenCode Desktop's separate seven-day cleanup applies to its Electron
user-data log runs, not this server log directory. AgentRinse reports the
distinction and leaves both surfaces alone. Newer builds can also
[compact the shared log in place](https://github.com/anomalyco/opencode/blob/d432a06b9c07bab0be4e8d642173b1cb14137f11/packages/util/src/observability/logging.ts#L59-L93).

### OpenClaw

Run `agentrinse audit --providers openclaw --no-state --json` for a one-time
inventory. The full audit distinguishes the following OpenClaw resources.

| Resource                        | Evidence and cleanup decision                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Per-agent SQLite                | `agents/<id>/agent/openclaw-agent.sqlite` holds sessions, transcripts, memory and auth. Each stored session has a protected finding with its pinned, running and archived flags. The report also counts transcript events, memory sources and embedding-cache entries. Raw deletion or vacuum affects the whole store. OpenClaw provides `openclaw sessions cleanup --all-agents --dry-run --json` for its current retention decisions. |
| Legacy sessions                 | The index, JSONL transcripts, reset/deleted archives and other files in `agents/<id>/sessions/` can still be migration inputs or recovery history.                                                                                                                                                                                                                                                                                      |
| Worktrees                       | The shared database's `worktrees` rows identify the checkout and source repository, owner kind, removal status and snapshot presence. Both paths are protected, including old or external locations. On-disk checkouts and shared preparation templates are inventoried even when registry rows are unavailable. OpenClaw coordinates allocation and restoration. `openclaw worktrees list --json` shows its registry.                  |
| Workspace and memory            | Local workspace files, `MEMORY.md`, `memory/` and profile memory stores are durable user or agent data. Local workspace byte totals exclude the separately reported memory.                                                                                                                                                                                                                                                             |
| Logs                            | Dated gateway logs and numbered rotations in the profile log directory or its state-local temporary fallback carry the 24-hour rolling retention signal. Custom log paths and audit trails have different lifetimes. OpenClaw owns rotation.                                                                                                                                                                                            |
| Credentials, media and recovery | Client credentials, pairing records, agent auth, configuration and backups, database sidecars and recovery stores stay protected. Attachments can still belong to a session or a pending delivery.                                                                                                                                                                                                                                      |
| Caches                          | OpenClaw refreshes exec shell snapshots and sweeps captures older than three days. Other cache files, temporary writes and unknown assets have no independently verified removal policy.                                                                                                                                                                                                                                                |

AgentRinse can propose **recoverable quarantine** for one exact cache format on
macOS and Linux: a regular, single-link `cache/shell-snapshots/<64 lowercase hex>.sh`
with OpenClaw's generated header and a minimum age of 30 days. The provider must
be enabled in config for apply. The safe risk ceiling excludes the action. Apply
checks the approved path, content identity, age, owner processes and open handles.
The original is retained for seven days and can be restored with `agentrinse undo`.

Database counts use SQLite immutable reads for OpenClaw 2026.11.6 (global schema
36 and agent schema 38) and 2026.11.10 (global schema 40 and agent schema 42).
The audit reads bounded, non-content columns and reports truncation. Outstanding
WAL or rollback data, unsupported schemas and changing files withhold logical
counts. The session `running` flag reflects stored status. A direct JSON
configuration can identify additional owner paths. Registered projects protect
their repository roots. Preparing and ready worktree templates protect their
source repository, Git common directory, worktree root and template path even
before a checkout exists. All three registries share the row budget.
External configs, includes, unresolved paths and non-SQLite state or agent
databases leave ownership incomplete. Explicit family engines take precedence
over the global default. Git and artifact cleanup stay protected when the
adapter cannot resolve ownership. External
registry and config references carry no measured byte total. The quick audit
only probes known top-level paths.

Source contracts: [database layout](https://github.com/openclaw/openclaw/blob/v2026.11.6/docs/reference/database-schemas/layout.md),
[managed worktrees](https://github.com/openclaw/openclaw/blob/v2026.11.6/docs/concepts/managed-worktrees.md),
[rolling logs](https://github.com/openclaw/openclaw/blob/v2026.11.6/docs/logging.md) and
[exec shell snapshots](https://github.com/openclaw/openclaw/blob/v2026.11.6/src/agents/shell-snapshot.ts).

### Grok Build

AgentRinse resolves an explicit adapter root first, then an absolute
`GROK_HOME`, then `$HOME/.grok`. A relative `GROK_HOME` degrades only the Grok
adapter.

The pinned source contract is Grok `0.2.112` at
`5da6962e4adb9c857f3def762542b52b4ec3e522`, with upstream `SOURCE_REV`
`2a818575225183d8ca915f5632a09b8067b5156a`. AgentRinse executes only Grok's
canonical executable at `$GROK_HOME/bin/grok` (`grok.exe` on Windows), and its
resolved target must remain inside the audited owner root. It never substitutes
an unrelated `grok` from `PATH`. The child receives a sanitized environment
with `GROK_HOME` rebound to the audited root. In pinned source `0.2.112`,
`--version` returns before memory tracing, user-guide extraction, crash
handling, crashed-session collection, or the agent runtime starts.

AgentRinse parses both the semantic version and build revision from
`grok --version`; the revision must match the public source commit or upstream
`SOURCE_REV`. The displayed alpha/stable channel is recorded but is not build
identity because Grok derives it from a local version cache. Exact
owner-bound, version-and-revision matches inventory the confirmed `sessions`,
`logs`, `memory`, `worktrees`, `marketplace-cache`, and `downloads` roots
separately. Missing, unsafe, non-executable, unreadable, unparseable, or
mismatched builds fall back to one directory-level owner-root finding.

The inspected source runs memory garbage collection during session
initialization. Its machine facts distinguish empty temporary workspace-memory
directories removed immediately, non-empty temporary directories removed after
seven days, and other
workspace-memory directories without session files after
`memory.gc.max_age_days`, which defaults to 30. Non-temporary workspace memory
is preserved when its `sessions` directory contains at least one entry.

This native sweep is not a tagged, user-invokable cleanup command. AgentRinse
therefore emits `grok-cleanup-owner-contract-unavailable`, reports the source
and installed version in its inventory and leaves memory management to Grok.

Quit Grok before previewing `agentrinse clean --remove-provider-files grok`.
On a matching build, AgentRinse can clean up the default
[structured instrumentation log](https://github.com/xai-org/grok-build/blob/5da6962e4adb9c857f3def762542b52b4ec3e522/crates/codegen/xai-grok-telemetry/src/instrumentation.rs#L250-L272)
at `logs/instrumentation.log` after 30 days. It checks the first JSON record,
rechecks the installed build and skips custom log paths. Sessions, memory,
trace exports and all other logs stay protected.

### Git

The Git adapter is disabled by default and requires an explicit repository
root. It uses `git worktree list --porcelain -z`, porcelain v2 status, local
ref containment, configured remote-tracking refs, operation markers, complete
filesystem measurement, mount inspection, and live process ownership.

Only clean, unlocked, branch-attached, pushed, old, fully measured linked
worktrees without submodules or reachability roots can produce
`worktree.quarantine`. The action is `recoverable`, so the default `safe`
ceiling excludes it. Quarantine retains a locked Git registration and recovery
ref until undo or purge.

Codex and Claude metadata roots, explicit config pins, and the closeout
current-worktree root are shared with artifact classification. A nested
artifact never remains eligible after one of those roots is added.

### Runtime

Runtime inventory is opt-in. It reports selected Codex, Claude, Cursor,
Copilot, OpenCode, and Grok executables found on `PATH`. Unknown installation
managers remain `unknown`; AgentRinse recommends the owning installer or
package manager and proposes no action.

With both the runtime and OpenClaw adapters enabled, runtime inventory also
reports the selected `openclaw` executable and its version.

For Claude's documented native macOS/Linux layout, AgentRinse inventories
regular files under `$HOME/.local/share/claude/versions` and marks the version
selected by `$HOME/.local/bin/claude`. It does not infer staging names or
remove superseded versions.

### Docker

The Docker adapter is disabled by default. When explicitly enabled, it probes
the selected Docker context and inventories images and containers through
structured CLI output. It also inventories cache records from the selected
healthy static builder when the installed Buildx version is within the
inspected `0.33.0` through `0.35.99` contract. Dynamic builders are rejected
because separate Buildx commands may select different workers. Static nodes
without stable worker IDs are also rejected.

When `DOCKER_HOST` selects an engine without `DOCKER_CONTEXT`, AgentRinse
preserves that host selection instead of adding `--context default`. It samples
the effective daemon and builder identity before and after collection and
discards results if either owner changes.

The cache facts include the context endpoint, daemon ID and version, selected
builder driver, stable worker IDs, record identity, type, size, mutability,
reclaimability, sharing, and conservative age evidence. Unsupported humanized
age text is retained but treated as recent evidence.

Numeric byte values remain exact measurements. Buildx humanized sizes are
rounded upstream, so AgentRinse preserves the displayed value and an
approximation in facts but omits exact measured and reclaimable-byte totals.
Missing optional record types remain inventoried and protected as unknown.

Daemon failure degrades only Docker. Missing, unsupported, or unhealthy Buildx
degrades only cache inventory; image and container inventory continues. Every
Docker resource is protected and no prune command exists. Buildx prune
re-resolves context and builder names in its own process and exposes no
conditional daemon/worker identity binding, so post-validation cannot prevent
the command from targeting a replacement owner.

### Owner Database Hooks

The `owner-db` adapter lets a database's owner compact its own local SQLite
database. AgentRinse never opens or writes the database. The owner exposes a
command that implements the `agentrinse-db-maintenance.v1` contract, and you
register that command in AgentRinse's own user configuration. AgentRinse
never reads hooks from project files.

```json
{
  "schemaVersion": 1,
  "ownerDatabaseHooks": [
    {
      "id": "gwt",
      "database": "/home/<user>/.local/state/gwt-finish/lifecycle.sqlite",
      "command": [
        "/home/<user>/dotfiles/bin/agent-worktree-ops/agent-worktree-finish",
        "maintenance"
      ],
      "timeoutMs": 600000,
      "minReclaimBytes": 268435456
    }
  ]
}
```

`id` must match `^[a-z0-9][a-z0-9.-]*$` and be unique. `database` and the first
`command` element must be absolute. `timeoutMs` defaults to 120,000 (maximum
600,000). The gwt apply can take minutes on a multi-gigabyte ledger, so give
it the maximum. `minReclaimBytes` defaults to 256 MiB. Set `"enabled": false` to keep a
registration without running it.

AgentRinse appends fixed arguments to the registered argv:

- `--report` must exit 0 and print one JSON object with `schema`, `owner`,
  `engine: "sqlite"`, `database` (`path`, `device`, `inode`, `bytes`,
  `fingerprint`), `journalMode`, `pageSize`, `freePages`, `reclaimableBytes`,
  `requiredFreeBytes`, `freeBytes`, `appliable`, `shrinks`, `blockers`, `steps`,
  `lock`, `pending`, and `rollback`. Unknown top-level keys make the report
  invalid.
- `--apply --expect <fingerprint>` must exit 0 and print one JSON object with
  `schema`, `owner`, `database`, `status` (`complete` or `stopped`),
  `fileBytesBefore`, `fileBytesAfter`, and `steps`. A non-zero exit is an owner
  refusal; AgentRinse records at most 2 KiB of its stderr.

`audit --allow-owner-db-maintenance` may propose `database.owner-maintenance`.
The action is `experimental`, so planning and apply also need
`--max-risk experimental`. Without the flag, findings are protected with
`owner-db-maintenance-not-authorized`. The safety checks are listed in
[Owner Database Maintenance Boundary](safety.md#owner-database-maintenance-boundary).
