# Changelog

All notable changes to AgentRinse will be documented in this file.

The project follows semantic versioning after its first supported release.

## [Unreleased]

### Added

- Add native Windows phase 1 cleanup for explicitly configured rebuildable artifacts and idle linked Git worktrees, with no-replace isolation moves, Restart Manager ownership proof, process start identity, crash-safe stale-lock recovery, and quarantine, undo, and purge. Junctions, symlinks, and mount points are never followed, and volume mount points on any drive block cleanup.

- Report the total logical bytes and second-largest omitted marked pack in `git-inventory --promisor-index`, without reading another index or pack body.

- Report per-registration GWT directory binding comparisons and counts in `git-inventory`, distinguishing device-only differences from other mismatches or unknown evidence without changing native closeout decisions.

### Fixed

- Withhold `git-inventory --promisor-index` counts when a multi-pack index offset falls outside the referenced pack's object data or that pack changes during the check, even for objects outside the sample.

## [1.8.0] - 2026-12-31

### Added

- Report `ignored-dependency-install` for a linked checkout whose only ignored content is `node_modules` directories, so stale checkouts holding just a dependency install stand out from ones holding other ignored files. Both reasons still keep the checkout out of quarantine.

- Inventory Claude Code session folders under its private temp root (`/private/tmp/claude-<uid>` on macOS, `/tmp/claude-<uid>` on Linux, or `CLAUDE_CODE_TMPDIR`) with size, idle time and Claude process status. The `claude.task-output` rule can quarantine background task output from a session folder idle for seven days.

- Count recorded GWT holder contracts in both worktree inventories, including unknown enrollment evidence without implying removal eligibility.

- Show whether verified linked checkout directories share a filesystem device with their common Git directory in `git-inventory`, with explicit unknown counts.

- Show the last recorded GWT retention reason in worktree inventories without implying current PR status or cleanup authority.

- Find native checks for macOS Content Caching in `storage-rules` without scanning the cache.

- Treat running Antigravity CLI (`agy`) and Antigravity app processes as owners of the Gemini root, so they block Gemini CLI log cleanup. The Gemini adapter also reports the `antigravity-cli` and `antigravity` folders without proposing changes.

### Fixed

- Report logical length and observed allocated bytes for an explicitly supplied regular virtual-disk file without opening it or estimating reclaim.

- Protect Linux artifacts and worktrees while their executables are running, even when their working directories and open files are elsewhere. Block cleanup when missing or restricted process information leaves ownership uncertain.
- Run Linux checks and package smoke tests in isolated containers while preserving cleanup refusals for restricted process information. Pin Git to test both supported multi-pack-index formats.

## [1.7.0] - 2026-12-29

### Added

- Inspect default REA provider caches, retained Evidence, and legacy state by selecting their storage rules.

- Measure the compiled output of a selected REA checkout with `storage --project … --rule rea.project-dist --measure`.

- Measure REA's default Hopper release archives, macOS helpers, and desktop build caches with a named storage rule.

### Changed

- Explain why marked packs can still grow and how to check for a local commit without downloading it.

### Fixed

- Count files under installed pnpm versions on macOS with `storage --rule pnpm.manager --measure`. The default scan still checks only immediate entries.

- Distinguish a missing GWT ledger from an empty one in `worktrees` and `git-inventory`. Both commands report degraded coverage when GWT explicitly reports no ledger.

## [1.6.0]

### Added

- Report observed native GWT locks missing from supplied lifecycle inventory while preserving the checkout and its lock for owner review.

- Account for supplied GWT paths in worktree reports, including paths outside the selected roots and paths left unrepresented within them, without inspecting additional locations.

- Report validated OpenClaw PR dependency directory counts and make uninspected lifecycle evidence and unknown retention status explicit. Incomplete or changed inventories withhold counts.

- Add a landing page with installation steps, cleanup previews and action-specific recovery guidance.

- See which Git stores mix marked and unmarked pack pairs and how many marked pack bytes are newer than the multi-pack index. Use `git-inventory --promisor-index auto` on one owner to check which copies the index selects for one marked pack without opening pack contents.

## [1.5.0]

### Added

- Preview which other packages APT would remove with a development tool, separately from existing autoremove candidates, with `apt-review`.

- Document installing AgentRinse in persistent Agentworks accounts and Asylum images.

- See which OpenClaw Crabbox mirrors are idle, held or recovering, compare reported idle bytes with the cache budget and inspect WebVNC log sizes without opening the logs.

- Document how to verify reclaim on APFS with free space instead of `du`, and the holder and consumer proof required before removing agent temporary checkouts under `TMPDIR`.

- Inspect Linux package caches, journals and core dumps with `storage`. Report the size of the largest revalidated dump filename match without naming the process.

### Fixed

- Treat Git status output without a branch header as an incomplete worktree inspection, so empty output can never look clean. Add tests that failed, timed-out and killed Git probes, unreadable repositories, nested repositories and truncated artifact walks all block cleanup.

- Keep a linked worktree out of quarantine and purge when Git has a stash labeled for its branch or a stash whose branch ownership is unknown. Reject impossible branch labels and distinguish literal names such as `task` and `refs/heads/task`. Recheck stashes at the final quarantine and removal boundaries, including resumed and finish-mode purge; recognized other-branch labels remain allowed and undo remains available. Customized valid-looking labels cannot authenticate branch ownership.

## [1.4.0]

### Added

- Clean up timestamped Deep Agents Code update logs in the OS cache, separate from profiles and thread logs.

- Clean up Mistral Vibe’s rotated application log while preserving the current log and session history.

- Clean up dated Kilo Code CLI logs while keeping the newest ten, including under `XDG_DATA_HOME`.

- Clean up old numbered Continue CLI logs with a verified timestamp, session ID and level.

- Clean up nanobot gateway log rotations, including those for individual workspace instances.

- Remove old DeepSeek Harness startup failure reports after checking their timestamp, UUID and generated warning.

- Clean up old oh-my-pi logs and their rotations after confirming the recorded process has exited.

- Clean up Grok Build’s old instrumentation log after checking the installed version, revision and first log entry. Sessions and memory stay protected.

- Clean up old Cursor desktop logs while keeping the latest launch, all workspace files and chat databases.

- Kimi Code users can clear old global log rotations while keeping current logs and session files.

- Clean up old rotated logs for a single Crush project. The current log and project database stay in place.

- Goose users can clear old CLI logs with matching directory and file dates. Other logs and files in the same directories stay in place.

- Qwen Code users can clear old debug logs while keeping the latest log and project histories.

- Clean up Cline CLI’s default diagnostic log after 30 days. Custom log paths and session history stay protected.

- T3 Code users can clear rotated server traces after 30 days. Active traces, provider events and terminal history stay protected.

- Gemini CLI users can clear background command logs after 30 days. Live processes, chats and project histories stay protected.

- Pi users can clear old `fd` and `ripgrep` installer archives while keeping the installed tools and session history.

- Hermes Agent users can preview and remove numbered log backups after 30 days. Current logs and sessions stay in place.

- Copilot CLI process logs can now enter recoverable cleanup after 30 days. Session history, extension logs and recent files stay in place.

- `clean --remove-finished-worktrees` previews old, clean and idle linked worktrees. With `--apply`, it confirms and permanently removes only checkouts with a merged GitHub PR at the exact source branch and commit. Squash merges count. Branches stay.

- `clean --remove-provider-files <id>` previews one provider’s eligible logs and caches. Confirm `--apply` to free the space immediately. Earlier backups stay in place.

- `storage --rule go.module-downloads --measure` inventories the default Go module proxy cache separately from extracted modules.

- OpenCode cleanup keeps the ten newest dated CLI logs and considers older ones after 30 days. The shared server log, snapshots and database stay protected.

- `storage --go-build-cache <path>` inventories the standard layout of a selected task-local Go build cache from its immediate shard file metadata. Fuzz and executable directories stay opaque, and mixed or incomplete scans withhold byte totals.

- `git-inventory` reports metadata age and allocated bytes for observed temporary pack inodes, including the single-link subset older than 48 hours.

- `git-inventory --apfs-private-pack-bytes` reports bounded per-owner native APFS private allocation for temporary packs on macOS.

- `storage` reports metadata for immediate hash-named Rustup downloads under the default download directory.

- `worktrees` and `git-inventory` flag verified linked checkouts older than 48 hours by directory birth time. The default managed roots include `~/GIT/_Worktrees` alongside nested Codex checkouts and configured roots. Age does not authorize cleanup.

- `storage --open-unlinked <mountpoint>` reports a same-user lower bound for open unlinked regular files on a local macOS APFS volume. This reports logical bytes and leaves allocated and reclaimable bytes unknown.

- `storage --pr-anchor-root <path>` counts legacy and v3 OpenClaw wrapper directories without disclosing their paths. Retained locations are excluded and changes to busy temporary directories degrade coverage. On macOS, select `/private/tmp` alone for counts of your direct matches. The v3 census also counts immediate `node_modules` member types without following links or listing dependencies. Private roots support optional `--measure` for a lower bound on source file bytes. On macOS, private roots with mount boundaries reported through Data-volume or case aliases are withheld. The inventory leaves wrapper cleanup to OpenClaw.

- `storage --rule homebrew.downloads --measure` breaks out immediate bottle-shaped filenames from unclassified Homebrew downloads under the existing measurement budget.

- macOS storage inventory reports both standard Homebrew Caskroom paths as retained. A named rule and `--measure` can report staged allocation that may be needed for upgrade rollback.

- Register an owner's database maintenance command in `ownerDatabaseHooks` to let it compact its own SQLite database. `audit --allow-owner-db-maintenance` proposes an experimental action. AgentRinse checks the command, file identity and free space itself, never opens the database and shows the owner's rollback command instead of running it.

- `storage --project <path> --rule project.unverified-transform --measure` reports bounded metadata totals for flat hash-named files in a project's Vitest filesystem transform location. It creates no cleanup actions.

- `git-inventory` reports bounded, observation-only `adminInspection` for selected protected admin-backlink registrations; an observed admin-slot `HEAD` does not identify or authorize the protected checkout.

### Changed

- Storage inventories accept an explicit entry budget of up to 1,000,000. The default remains 20,000.

- Protected admin-backlink rows now enter existing registration counts and may join matching stdin lifecycle rows for display. Counter definitions are unchanged, but values can change. Allocator lifecycle/signoff fields remain non-authoritative; these rows remain retained and ineligible for native closeout or cleanup.

- The README compares 24 agent integrations and shows which cleanup actions you can undo. It also explains how to extend the rules and schedule cleanup with cron. The [Git inventory guide](docs/worktrees.md) explains missing registrations and disk usage.

### Fixed

- On Linux, provider cleanup now checks individual files with `lsof` when `/proc` is incomplete. Open files and files with unknown ownership stay protected.

- `storage --project <path> --rule project.unverified-transform --measure` now counts transforms in indexed Vitest directories, including caches with zero transforms at the root. The report keeps direct counts separate and flags incomplete scans.

- `storage --family openclaw --measure` discovers Crabbox staging and both PR dependency namespaces before spending the shared entry budget on their recursive measurements.
- `git-inventory` checks the exact maintenance lock path even after the shared entry budget is exhausted.
- `storage --measure` inventories direct catalog locations before recursively measuring cache trees within the same entry budget.
- `storage --family git` withholds changed temporary pack files and their observed hardlink aliases from per-owner and unique byte totals.
- `git-inventory --pack-headers` reports temporary pack name coverage and header read attempts separately in text output.
- Running commands that encounter `EPIPE` on stdout exit quietly with status 1 or their more specific failure status.
- `worktrees`, `git-inventory` and `worktree-grades` report detached and attached HEADs for reverified linked checkouts, separately from checkout age and missing registrations.
- Checkout age stays unknown when a linked checkout changes identity or becomes inaccessible during registration verification.
- Worktree inventory preserves grouped and direct checkouts when a selected root is nested inside another root.
- `worktrees` accepts compact GWT inventory JSON and displays the recorded owner counts and matching HEAD and lock evidence within selected roots.
- `worktrees` retains completed observations and skips additional root and registration probes after the discovery deadline.
- Codex and Claude workspace metadata reads are bounded and cooperate with audit cancellation. Unproven metadata keeps cleanup protected.
- Ownership and database handle checks now report unknown when `lsof` returns an `err` or `NOFD` descriptor or a process without file records. The report omits diagnostic names and unverified holders. Matching holders remain visible when `lsof` exits 1 with valid file records and no diagnostics.

## [1.3.0] - 2026-11-27

### Added

- `openclaw-pr-gc-diff` compares a frozen native preview and apply log, including PRs acted on outside the preview and partial branch cleanup.

- `worktrees --project-roots` recognizes OpenClaw PR review checkouts. `--openclaw-pr-gc-stdin` correlates native preview rows, current registrations, locks and untracked or ignored material with bounded logical size measurements.

- `config policy` lists effective cleanup and inventory rules. `config render --set` builds reusable profiles for worktrees, individual provider files, Codex compaction, named build artifacts, and system or application storage. OpenClaw and Crabbox storage review clocks can be set independently.

### Fixed

- OpenClaw PR GC reports count native damaged-metadata refusals without attributing them to a PR. These refusals leave preview and apply coverage incomplete.

- OpenClaw PR GC reports distinguish a native process working-directory hold from partial cleanup when comparing preview and apply output.

- `clean --profile closeout` displays audit diagnostics in its terminal summary.
- OpenClaw inventory recognizes configured workspaces directly under the profile directory and reports `MEMORY.md` and `memory/` separately.
- OpenClaw inventory supports the 2026.11.10 shared and agent SQLite schemas. Verified worktrees, templates and registered project roots stay protected while unrelated targets can proceed.

## [1.2.0] - 2026-11-27

### Added

- `agentrinse storage --family openclaw` reports Crabbox sync staging and legacy and v3 PR dependency caches together. It flags directories modified more than 48 hours ago for review and preserves live lane dependencies.

## [1.1.0] - 2026-11-27

### Added

- `worktree-grades` grades up to 64 named linked checkouts for one durable Git owner. It checks full-roster membership, provider protections and configured pins, and reports any unresolved selections without saving a plan.
- `git-inventory --pack-headers` distinguishes stable empty and header-only temporary pack files from unknown contents, with bounded reads and explicit coverage.

### Fixed

- `doctor` verifies saved plan configurations against the values recorded when the plan was created. Plans from older releases remain readable after new configuration defaults are added.
- A cancelled or timed-out Git worktree audit stops the active Git command and skips remaining checkouts. Its partial report retains observations completed before the deadline.

## [1.0.0] - 2026-11-27

AgentRinse can now inventory Git object stores, worktrees and developer caches
without creating a cleanup plan. Its reports distinguish observed disk usage
from reclaimable bytes and identify incomplete measurements. Cleanup still
requires a scoped plan and fresh ownership evidence. Native Windows supports
read-only audits. This release requires Node.js 22.12.0 or newer.

### Changed

- Artifact discovery skips recursive process inspection for resources already excluded by filesystem, retention, or Git evidence. Findings identify which check ruled out that probe.
- Artifact scans retain nested agent state (including named OpenClaw profiles) and exclude its contents from measurement. Apply records the identities and change times of inspected directories, then checks them again after the final ownership refresh.
- Test suites and smoke commands dispose of the exact temporary directories they create on successful and failed runs.

- Built-in cleanup rules now live under their resource owner. Contributors can add supported file-quarantine and project-artifact rules with a JSON descriptor and a fixture, then verify them with `pnpm rules:verify`.
- Planning from a saved audit and applying a provider-file action now respect a disabled provider and the currently registered rule.

### Added

- `git-inventory` reports linked registrations and direct Git storage across repository parents. It deduplicates file identities, separates temporary names from shared allocations, and can compare native GWT enrollment evidence. The npm package includes an operator skill at `skills/agentrinse/SKILL.md`.

- The text output of `storage-rules` names each storage owner and marks cache trees that support `--measure`.

- `storage-rules` lists fixed locations, operator-supplied roots and native-owner checks. Storage inventory includes developer caches, installed tools, desktop data, opt-in system and credential locations, and protected Codex database file totals.

- `worktrees --repo <owner> --project-roots` includes repository-local `.worktrees` and `.claude/worktrees` containers in the checkout inventory and optional measurement. Derived containers with mount boundaries are withheld.

- Configured projects that declare Vite or Jiti can report the Vite dependency cache, Vite bundled configuration scratch, and Jiti filesystem transform cache. These findings share one manifest read and mount query per project and propose no removal.

- Projects can opt into pytest, mypy and Ruff cache removal by exact name. Each cache must contain a valid CACHEDIR.TAG declaration at audit and apply time.
- `agentrinse storage` reports bounded direct cache metadata, protected storage locations, sparse VM disk sizes and kernel mount types. Shared filesystem extents carry no physical reclaim estimate.
- Storage inventory groups Git pack and temporary filenames across explicit durable owners. OpenClaw Crabbox source staging reports bounded v2 receipt evidence independently of controller and payload data.
- Opt-in storage measurement counts nested metadata in selected developer caches and receipt-verified Crabbox capsules, identifying excluded or budget-limited bytes. Historical lease counts remain separate from live-holder evidence.
- Crabbox storage reports verify staging and payload identities across measurement. Relocated, replaced, linked and mounted entries report incomplete coverage.

- `agentrinse worktrees` inventories linked checkouts, standalone repositories,
  missing registrations, logical worktree sizes and direct Git administrative
  file bytes. Optional GWT completion records separate native-closeout review
  from active, pinned, unresolved and already removed checkouts.

- Opt-in OpenClaw inventory classifies sessions, memory, credentials, worktrees,
  logs and caches. Configured owner paths and registered checkouts protect Git
  and artifact targets. Verified generated shell snapshots older than 30 days
  can enter recoverable quarantine.

### Fixed

- Git inventory counts loose objects that arrived before their fanout directory was scanned. It withholds entries when the directory is replaced or changes during that scan.

- Worktree inventory explains unresolved entries, including empty groups, groups containing files and Git inspection failures.

- Git inventory keeps independently verified pack, loose-object and worktree counts when an unrelated index or fetch update changes the common directory. Changed inventory sections are withheld. A change to the repository configuration triggers a fresh object-format check before loose names are counted.

- The npm package now declares Node.js 22.12.0 as its minimum, matching the requirement of its Commander dependency.

- Crabbox mirror inventory recognizes UUID-backed receipts after macOS renumbers a mounted filesystem. Device-only receipts still require their recorded device.

- Direct storage inventory distinguishes an uninspected cache from a verified empty directory. Partial direct file totals are labelled as lower bounds and include directory and exclusion counts.

- External worktree registrations claimed by multiple Git owners report unresolved ownership and list all claimants regardless of repository argument order.

- Process holders, session roots, and artifact project scopes now recognize child names such as `..cache` when checking path containment.

- Claude project registrations now identify whether the workspace, a parent directory, or a project inside it is registered. All three matches retain their existing protection.

- Artifact plans and cleanup summaries identify logical byte counts. Completed totals use the actions that contributed reclaimed bytes. Sparse files and shared blocks can yield a smaller change in available disk space.

- Tests no longer inherit the host Git signing, LFS, or credential config, which made
  worktree and Git fixtures slow enough to hit the 10-second timeout under a full
  suite on a many-core Mac. Those integration tests now allow 30 seconds, worktree
  fixtures default to idle process and mount probes unless a test injects its own,
  Vitest is capped at 8 workers, and the real SQLite compact/restore fixture stubs
  open-handle inspection the same way it already stubs process inspection.

- Full audits now honor the configured total and per-phase time budgets and
  report incomplete inventory when a deadline expires. Unresolved provider
  ownership keeps dependent artifact and worktree actions out of cleanup plans.

- In fleet campaigns, one worktree's Git inspection failure (for example a
  `git status` timeout) no longer drops every worktree in that repository.
  The failed worktree is reported as inspection-incomplete and stays
  protected, its siblings are still inspected, and repository-level discovery
  failures still fail the whole repository.

- Git worktree inspection no longer fails a whole repository with `stdout maxBuffer length
  exceeded` on large indexes. `git ls-files -z --stage` printed over 4 MiB at about 40k tracked
  files, so no worktree of such a repository was inventoried. Git output is now capped at 64 MiB.

- Recognize Codex local project roots and validate local thread assignments.
  Unsupported assignments or incomplete workspace metadata keep the existing
  protection for unknown provider state.

- An artifact project root equal to the audited home is now refused, at
  discovery (`ARTIFACT_PROJECT_IS_HOME`) and again at apply-time revalidation.
  A home-level root would otherwise make home-level directories with supported
  names, such as `~/.cache`, eligible as "artifacts". Project roots must be
  strict descendants of the home.

- `apply` and `clean --apply` now honor `audit.processOwnershipTimeoutMs` for
  the process-ownership probes they repeat during artifact revalidation and in
  the artifact and worktree executors. These probes previously used a fixed
  10-second budget, so on a loaded macOS host, where `lsof +D` can take longer,
  every artifact removal was skipped or rolled back even when the audit used a
  larger budget. A timeout still leaves ownership unknown and never permits
  action. `undo` and `purge` are unchanged.

### Safety

- Artifact removal refreshes provider session roots and user pins immediately
  before isolation, and skips a saved plan when protection changed, cannot be
  inspected, policy changed, or the plan expires during the refresh. Git ref
  pins use the artifact’s enclosing worktrees. The final identity checks and
  exclusive move preserve a replacement artifact or existing isolation path.

## [0.9.1] - 2026-10-29

### Fixed

- Linux process-ownership scans no longer abort with `ENOENT lstat /proc/<pid>`
  when a process exits mid-scan. procfs lists an exiting PID with an unknown
  file type, which made the typed directory listing fail as a whole; the scan
  now lists names only and skips a PID that has disappeared, while an entry
  that cannot be read for any other reason still falls back to `lsof` and
  fails closed. (#84)
- Claude native version inventory no longer drops every version when one
  version file is removed while the directory is listed (for example during
  `claude update`). A vanished entry is skipped; any other inspection error
  still reports `CLAUDE_RUNTIME_INSPECTION_FAILED`. (#86)

### Dependencies

- development: oxlint 1.89.0 → 1.90.0, oxfmt 0.74.0 → 0.75.0. (#87)

## [0.9.0] - 2026-10-28

### Added

- `audit --quick --providers <ids>` runs stateless selected-provider inventory
  without recursive byte measurement or action-oriented maintenance collection
  and reports per-phase timing in NDJSON.
- `audit.gitTimeoutMs` and `audit.processOwnershipTimeoutMs` bound each Git
  audit/discovery command and each macOS `lsof` probe (default 10 seconds,
  max 120). A timeout stays unknown and never permits action. (#59)
- `audit.deadlineMs` (default 180 seconds, max 600) and `audit.phaseTimeoutMs`
  (default 30 seconds, max 120) bound a whole clean/audit pass and each phase.
  When the deadline elapses the pass stops and the summary marks results as
  incomplete or unproven. (#63)

### Changed

- `clean --json` writes progress events to stderr so stdout stays valid JSON.
  (#63)
- process ownership checks are deferred until a worktree passes the cheaper
  main/dirty/age/lock/platform gates, so excluded worktrees no longer spawn
  `lsof`. (#63)

### Safety

- directory measurement now bounds enumeration and pending paths before the
  entry budget is exhausted, checks cancellation inside iteration, and closes
  interrupted iterators.
- Claude debug-log discovery now enforces its entry limit during cancellable
  iteration instead of after full directory enumeration.
- quick inventory applies cooperative per-phase deadlines, preserves resources
  reported before a collection cutoff as protected unknown findings, ignores
  late results, strips candidate actions, and rejects persistence and
  offline-vacuum options.
- an ownership probe failure for one path is now isolated to that path instead
  of failing the whole audit. (#59)
- artifact cleanup now protects Git-tracked files (including case-only path
  matches) and files inside nested repositories. (#60)
- artifact measurement no longer descends into nested `.git`, `.hg`, `.svn`,
  or `.jj` directories, so a large nested repository cannot exhaust the entry
  budget and hide the nested-VCS protection behind truncation. (#64)
- authoritative protection roots (such as the current worktree) now take
  precedence over uncertain blocks from failed Git, mount, or process probes.
  (#64, #68)
- if deferring ownership checks would leave no protection root, the audit
  fails closed. (#63)

### Dependencies

- runtime: koffi 3.1.6 → 3.3.4 (#54, then a patch bump), zod 4.4.3 → 4.6.7
  (#54); JSON schemas regenerated for the Zod update (#67).
- development: vitest 5.0.5, vite 8.3.5, oxlint 1.89.0, oxfmt 0.74.0,
  publint 0.3.25, @types/node 24.19.2 (#61, #66, then vite 8.3.5);
  source-map-js 1.2.2 (#62).

### Maintenance

- CI also runs `pnpm check` on Node 22. (#74)
- worktree recovery is split into validation, undo and purge modules with
  added refusal-path tests; module-internal exports are private. (#76-#80)

## [0.8.2] - 2026-08-25

### Fixed

- `doctor` now validates cleanup-plan config sidecars against their matching
  plan instead of misclassifying valid sidecars as malformed plans.

## [0.8.1] - 2026-08-23

### Fixed

- macOS process ownership now bounds target-selected `lsof` scans and stops
  retrying after the first incomplete scan in an audit pass.

### Safety

- structured `lsof` output is NUL-delimited, size-capped, and rejected when
  malformed; deadline and output-limit failures kill only the exact child and
  settle without waiting for child exit.

## [0.8.0] - 2026-08-21

### Added

- Added explicit multi-repository cleanup campaigns with
  `clean --profile fleet --repo <root>... --max-risk safe|recoverable`,
  deterministic Git common-directory deduplication, and fleet-specific action,
  quarantine-byte, blocker, unknown-state, and diagnostic summaries.

### Safety

- Git worktree reachability now uses bounded upstream, remote, and configured
  pin checks instead of enumerating every containing ref. Current-worktree
  protection is exact for worktrees and subtree-scoped for artifacts, ignored
  content has its own hard blocker, failed fleet repositories remain isolated,
  and empty applies create no lock or journal.
- Private state directories are now preflighted as a complete batch before any
  permission repair, with one verified Windows ACL update for the full batch.

## [0.7.0] - 2026-08-07

### Added

- stateless JSON and NDJSON audits for an exact provider allowlist, including
  shell completion and configured-root support

### Safety

- `audit --no-state` rejects output and state paths before discovery and never
  resolves or writes the AgentRinse state layout
- provider-scoped audits suppress Git, Docker, runtime, and artifact discovery,
  reject relative configured roots, and omit candidate actions so redirected
  output cannot authorize cleanup

## [0.6.0] - 2026-07-29

### Added

- recoverable quarantine for the exact Zed `Zed.log.old` rotated application
  log after 30 days, with a seven-day undo window before purge
- Zed log-root discovery for the native macOS log directory, explicit
  user-data roots, and absolute Flatpak/XDG data roots on Linux
- report-only OpenCode maintenance findings for the native snapshot Git
  garbage-collection schedule and the separate append-only server log
- exact Cursor global `state.vscdb` inventory with backup, WAL, and SHM
  companion diagnostics
- report-only Cursor owner-command findings for orphaned agent KV garbage
  collection and user-selected old-chat deletion
- owner-bound, version-and-revision-gated Grok `0.2.112` inventory with
  installed/source evidence and native session-start memory-GC guidance
- version-gated Docker Buildx cache inventory with selected context, daemon,
  builder, worker, size, type, sharing, and conservative age facts
- isolated Buildx diagnostics that preserve image and container inventory when
  the cache capability is missing, unsupported, or unhealthy
- effective `DOCKER_HOST` selection and before/after owner checks that discard
  inventory when the daemon or selected builder changes
- conservative unknown last-use handling and per-record diagnostics that keep
  malformed Buildx output from suppressing valid sibling records
- separate exact and humanized cache-size evidence so rounded Buildx output is
  never published as an exact measured or reclaimable byte count
- fail-closed rejection for dynamic Buildx builders whose separate inventory
  commands cannot be bound to the same worker
- fail-closed rejection for builder nodes that expose no stable worker ID
- protected unknown-type cache findings and complete Docker human-size suffix
  parsing without promoting rounded values to exact measurements

### Safety

- Zed cleanup never enumerates the log directory and excludes the active
  `Zed.log`, ACP logs, neighboring files, databases, threads, crash reports,
  settings, credentials, extensions, active Zed processes, and open
  descriptors
- OpenCode findings are pinned to the inspected `1.18.9` source contract,
  remain unknown-confidence until the installed version is proven, and never
  invoke Git or remove logs
- Cursor databases, chat history, workspace state, backups, and companions
  remain protected; AgentRinse never invokes either command-palette operation
- Grok sessions, memory, logs, worktrees, configuration, credentials, plugins,
  skills, caches, and runtime assets remain protected; AgentRinse falls back to
  one owner-root finding when the canonical executable cannot be bound or its
  version/revision mismatches, and never invokes the native sweep
- Grok version inspection uses only the canonical executable inside the audited
  owner root, a sanitized `GROK_HOME`, and the pinned early-return version path
- Docker images, containers, networks, volumes, and build cache remain
  protected because Buildx prune cannot condition mutation on the revalidated
  daemon and worker identity

## [0.5.0] - 2026-07-28

### Added

- `agent-cache` resource identity for provider-owned disposable cache artifacts
- recoverable `provider.file-quarantine` execution, undo, purge, run-journal,
  manifest, and JSON Schema contracts for exact provider-owned regular files
- streamed content identity, provider-process and descriptor refusal,
  single-link inode enforcement, same-filesystem atomic moves, unexpected-inode
  rollback, crash reconciliation, and permission preservation for
  provider-file recovery
- descriptor-bound hashing, write-sealed restore verification, durable
  permission-repair recovery, nonblocking and size-bounded inspection, and
  deterministic purge claims that reclaim content through the validated
  descriptor while retaining an empty proof inode
- `openat`-pinned provider roots and parent directories, fd-relative atomic
  rename and sync, untruncated provider command-line inspection, and published
  JSON Schema branches that bind every action adapter to its target provider
- provider liveness detection for native, helper, interpreted, and wrapped
  command lines, with fail-closed incomplete process evidence
- recoverable quarantine for direct Claude `debug/*.txt` files older than 30
  days, with a seven-day undo window before purge
- recoverable quarantine for the exact Claude `cache/changelog.md` file after
  30 days, without matching neighboring or undocumented cache files
- report-only Claude native retention findings for sessions, debug data, paste
  cache, and image cache, including the documented default and any valid user
  `cleanupPeriodDays`
- report-only Copilot native maintenance findings for local session pruning and
  the versioned direct process-log startup sweep

### Fixed

- native Windows audit and plan commands can persist private state without
  attempting unsupported directory-handle sync, while enforcing and verifying
  explicit owner, `SYSTEM`, and Administrators ACLs
- Claude discovery and provider-file authorization now share explicit root,
  absolute `CLAUDE_CONFIG_DIR`, and `$HOME/.claude` precedence and fail closed
  on relative environment values
- Copilot discovery now honors explicit root, absolute `COPILOT_HOME`, and
  `$HOME/.copilot` precedence and fails closed on relative environment values

### Safety

- no provider adapter emits the new action until a provider-specific owner
  contract registers a policy ID, configured owner root, and exact relative
  path contract for disposable log or cache files
- directories, symlinks, sessions, transcripts, databases, credentials,
  configuration, and ambiguous recovery state remain outside this boundary
- Claude cleanup excludes JSONL, nested paths, recent files, undocumented
  caches, active Claude processes, open descriptors, and incomplete directory
  enumeration
- malformed, unreadable, changing, symlinked, oversized, invalid, and
  whole-file-unverified Claude settings make native retention uncertain instead
  of assuming the default or emitting an action

## [0.4.0] - 2026-07-25

### Added

- experimental `database.vacuum` actions for the current Codex state, logs,
  goals, and memories SQLite contracts
- explicit `audit --allow-offline-vacuum` discovery and matching
  `plan`/`apply --max-risk experimental` authorization
- free-page diagnostics, current SQLx migration/table checks, owner-process
  and exact descriptor refusal, non-empty WAL refusal, and tracked zero-WAL/SHM
  rollback
- `VACUUM INTO` compaction with full integrity proof, fsync, SQLite-compatible
  POSIX exclusion locks, temporary write-permission sealing, atomic path
  exchange, seven-day retained originals, strict locked undo, and expiry purge
- peak-space preflight, operation-specific long SQLite timeouts, and honest
  retained-backup versus reclaimed-byte accounting
- database backup manifests and generated JSON Schema

### Changed

- rewrote the public README around a faster product explanation, scannable
  agent coverage and command tables, install and closeout examples, and the
  shipped mutation, safety, and recovery boundaries, with visual integration
  icons matching TokenJuice

### Safety

- compaction never deletes SQLite rows and never runs in place
- unsupported filenames, migrations, tables, active Codex processes, open
  descriptors, non-empty WAL state, insufficient disk, integrity failures,
  and changed post-vacuum state fail closed

## [0.3.0] - 2026-07-24

### Added

- recoverable `worktree.quarantine` actions for fully proven inactive linked
  worktrees on macOS and Linux
- same-filesystem atomic quarantine with recovery refs, locked repaired Git
  registrations, durable manifests, and post-repair identity snapshots
- `agentrinse undo <run-id>` with exact destination, content, process, mount,
  Git state, and recovery-ref revalidation
- preview-first `agentrinse purge`, including expired-entry and explicit-run
  selection
- separate immediate-reclaim and pending-quarantine byte accounting
- quarantine schema validation in `doctor`
- recovery for interrupted pre-move, recovery-ref-created, and moved
  quarantine transitions
- fail-closed `undo` reconciliation for partial quarantine and purge-isolation
  transitions
- exact AgentRinse lock ownership checks and rollback of interrupted purge
  isolation failures
- unconditional selection and terminal finalization for already-started purge
  transitions
- mutation-time Git operation checks, moved-registration refusal, and reserved
  quarantine-container protection
- provider and pin protection refresh at the atomic quarantine boundary
- registered-worktree container refusal and symmetric relocated-registration
  checks during purge finalization
- atomic worktree-lock ownership handoff that preserves foreign locks and
  recovers interrupted AgentRinse lock claims
- mutation-locked purge protection refresh for path, resource, Git-ref,
  provider-managed, active-session, recent-session, and unknown-provider roots,
  including containing heads/remotes and exact tags, repeated at the
  permanent-removal boundary
- packaged end-to-end quarantine, undo, and clean purge smoke proof
- Homebrew distribution through `vincentkoc/tap`

### Safety

- the default `safe` risk ceiling excludes whole-worktree mutation
- quarantine requires an explicit `recoverable` ceiling, a clean pushed
  branch, complete measurement, no ignored or status-suppressed paths, no
  submodules, no live process, no pin or provider root, and at least the
  configured age
- detached, locked, dirty, busy, recent, unpushed, unknown-remote, prunable,
  cross-device, mounted, or incompletely inspected worktrees fail closed
- purge atomically isolates and revalidates the worktree before using
  `git worktree remove` without `--force`
- purge reloads current pins and provider metadata under the mutation lock;
  any matching or unknown protection root refuses permanent removal
- native Windows worktree mutation remains blocked

## [0.2.0] - 2026-07-24

### Added

- path, resource-id, and Git-ref pins with optional expiry
- Codex and Claude workspace roots derived from metadata without reading
  transcript bodies
- repository-scoped `clean --profile closeout` with persisted audit, plan,
  exact derived config, optional safe apply, compact JSON, and external Mole
  dry-run suggestions
- opt-in report-only inventory for selected agent executables and Claude
  native installed versions

### Safety

- malformed or unreadable provider metadata protects all affected Git
  worktrees instead of being treated as empty
- worktree and session roots suppress nested artifact actions

## [0.1.0] - 2026-07-24

### Added

- TypeScript npm package and `agentrinse` CLI
- MIT license and repository safety policy
- versioned audit, finding, resource, diagnostic, plan, action, and run
  contracts
- symlink-safe size measurement
- report-only adapters for Codex, Claude, Cursor, GitHub Copilot, Zed,
  OpenCode, and Grok Build
- opt-in report-only Git worktree and Docker adapters
- explicit rebuildable artifact discovery for configured project roots
- content-addressed cleanup plans with bounded authorization windows
- locked apply runs with immediate identity, size, path, and process
  revalidation
- same-parent atomic isolation before recursive artifact removal
- durable per-action run journals and partial-apply recovery paths
- versioned JSON Schemas
- packaged audit, plan, and apply smoke test
- configuration initialization and validation
- environment doctor, run history, record inspection, and owned stale-lock
  recovery
- versioned JSON envelopes, NDJSON audit events, and non-executable redacted
  audit output
- bash, zsh, and fish completion generation
- cooperative SIGINT handling with durable interrupted-run journals
- runtime guards for every destructive synthetic fixture

### Safety

- provider state, Git worktrees, Docker resources, branches, stashes,
  credentials, plugins, skills, memories, and Docker volumes remain
  report-only
- only exact configured rebuildable artifact directories can be removed
- unknown process ownership, symlinks, path drift, inode drift, size drift,
  expired plans, changed configuration, and concurrent runs fail closed
- no process killing, `sudo`, generic force flag, wildcard deletion, or
  unfiltered Docker prune

## [0.0.0] - 2026-07-24

### Added

- reserved the public `agentrinse` npm package name
- linked the package to the public source repository
- documented that the reservation release is unsupported for operational
  cleanup
