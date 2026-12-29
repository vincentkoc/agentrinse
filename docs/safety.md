# Safety Model

AgentRinse is designed around refusal. A resource becomes cleanable only after
its scope, identity, inactivity, and effect are positively known.

## Safe Artifact Mutation Boundary

Only `artifacts.remove` mutates:

- the project root is explicitly configured and is a strict descendant of the
  audited home, never the home itself
- the artifact name is selected from the fixed supported-name enum
- the project and artifact are canonical real directories inside the physical
  audited home, with no symlink aliases in their paths
- the newest descendant exceeds the configured age threshold and the complete
  artifact exceeds the size threshold
- the complete measurement fits within the entry budget
- the tree contains only directories, regular files, and skipped symlinks;
  sockets, pipes, devices, and other special entries are blocked
- no file inside the artifact is Git-tracked (including case-only path differences) or contains nested version-control metadata
- same-user process ownership is proven idle
- the action risk is `safe`

Provider state and Docker resources remain report-only except for the explicit
offline Codex database and exact provider-file boundaries below.

Docker Buildx cache findings pin the inspected context endpoint, daemon ID,
builder, and worker IDs. They still emit no action: the later `buildx prune`
process would re-resolve mutable context and builder names and cannot require
those identities to match. Revalidation followed by an unbound owner command
would leave a deletion race, so AgentRinse refuses it.

Read-only collection also samples the effective owner before and after each
inventory window. This preserves `DOCKER_HOST` selection and discards image,
container, or cache results when the daemon or builder identity changes.

## Recoverable Provider File Boundary

`provider.file-quarantine` is a reusable `recoverable` executor for one exact
provider-owned regular file. No provider adapter emits it until a separate
owner-specific policy proves that the selected log or cache file is
disposable.

The action records and revalidates:

- an immutable provider-owned `policyId`
- the provider and canonical owner root
- the canonical path and exact relative path beneath that root
- regular-file and non-symlink type
- a single-link inode with no hard-link alias
- device, inode, full mode, mtime, and byte size
- a descriptor-bound streamed SHA-256 content digest and complete identity
  fingerprint
- stopped provider processes and no open file descriptor
- same-filesystem AgentRinse recovery storage
- unexpired plan authorization immediately before the atomic move

Apply refuses unless the policy registry binds that `policyId` to the
configured provider root and exact relative-path contract. It then opens the
physical provider root and every relative directory component with pinned
`openat` descriptors and `O_NOFOLLOW`, ties permission sealing to the validated
inode, temporarily removes write bits while repeating identity and liveness
checks, atomically moves the same inode with fd-relative no-replace rename,
restores the recorded mode, fsyncs both pinned directories, and persists the
moved identity.
Provider liveness matches provider-specific native executables, application
helpers, package markers, and interpreted or wrapped command lines. Incomplete
or unparseable process evidence fails closed, and process listing requests
untruncated command lines. The descriptor scan excludes only AgentRinse's own
validated file handle. If the final name changes inside the pinned parent at
rename time, AgentRinse atomically moves that unexpected inode back and records
a rolled-back action. Replacing an intermediate directory with a symlink cannot
redirect mutation outside the approved provider root.
Undo and purge use only the durable manifest and refuse ambiguous paths,
changed content, active providers, open descriptors, or cross-owned paths.
Undo keeps the restored inode write-sealed through directory sync and complete
content verification, then restores its recorded mode through the same
descriptor as the final mutation. Purge atomically renames the payload to a
deterministic owner-only claim path, verifies the claimed descriptor and inode,
then truncates the contents through a validated writable descriptor. The empty,
write-sealed inode remains as a durable purge proof, preventing pathname
rebinding from deleting unrelated content. Interrupted permission repair and
purge claims remain durable recovery states.
Directories, sessions, transcripts, databases, credentials, configuration,
plugins, and caches without an explicit file-level owner contract are not
accepted.

[Immediate removal](automation.md#remove-files-from-one-provider) is a
separate destructive choice. It stages the selected files using the same
checks, verifies every manifest against the fresh run under the apply lock
and purges only that set. Configuration, pins, provider activity, open files
and plan expiry are checked again before truncation. This bypasses the
normal recovery wait. No saved plan authorizes immediate removal.

The registered Claude owner contracts are:

- `debug/*.txt`: one direct regular debug file
- `cache/changelog.md`: the exact rebuildable changelog cache

Both require a minimum age of 30 days. Regular plans keep a seven-day backup. JSONL, nested paths, neighboring or undocumented cache files,
recent files, incomplete directory enumeration, active Claude processes, and
open descriptors remain protected.

The registered Zed owner contract is the single exact `Zed.log.old` regular
file. Its owner root is `$HOME/Library/Logs/Zed` for the native macOS default
or `logs` beneath an explicit or non-macOS Zed data root. It also requires a
minimum age of 30 days. Regular plans keep a seven-day backup. AgentRinse
does not enumerate the log directory. The active `Zed.log`, ACP logs,
neighboring files, databases, threads, crash reports, settings, credentials,
extensions, recent files, active Zed processes, and open descriptors remain
protected.

The Copilot rule accepts a direct process log only when both the timestamp
in its name and its last modification are at least 30 days old. It excludes
nested extension logs, session files and all other log names. The same
identity, offline and recovery checks apply.

## Native Provider Retention Reporting

Claude native retention is report-only. AgentRinse inventories project
sessions, debug data, `paste-cache`, and `image-cache`, then reports Claude's
documented `cleanupPeriodDays` startup sweep.

The user `settings.json` read is pinned to one direct regular file, capped at
1 MiB, and checked for stable device, inode, mode, timestamps, and size before
and after reading. AgentRinse reports a valid user value but does not call it
globally effective because higher-precedence settings are outside this
inspection. Only empty or retention-only user settings objects are validated;
additional fields preserve any observed cleanup period but make whole-file
validity unverified. Missing user settings retain the documented 30-day default
signal. Malformed, unreadable, changing, symlinked, oversized, invalid, or
unverified settings downgrade the finding to unknown confidence. AgentRinse
does not substitute the default or emit a cleanup action in that state.

Copilot native maintenance is also report-only. AgentRinse records the
local-only session-prune contract and the process-log startup retention
introduced in Copilot CLI `1.0.52`, but does not execute the installed CLI to
prove support. These findings remain unknown-confidence and emit no action.
Synced sessions, named sessions, the current session, extension logs, and
Copilot configuration remain protected.

Grok native maintenance is report-only. AgentRinse invokes `--version` only on
the canonical executable beneath the audited `$GROK_HOME`; its resolved target
must stay inside that root, so another `grok` on `PATH` cannot authorize
inventory. The child environment is stripped to the audited `GROK_HOME` plus
required Windows system roots. In pinned source `0.2.112`, version dispatch
returns before memory tracing, documentation extraction, crash handling,
crashed-session collection, or runtime startup. The installed semantic version
and build revision are compared with the pinned source snapshot. Exact owner-bound
version-and-revision matches expose separate confirmed owner roots and the
native session-start memory GC facts. The alpha/stable label is recorded but is
not treated as source identity. Missing, unsafe, non-executable, unreadable,
malformed, or mismatched builds collapse to one owner-root finding.
The upstream memory sweep is not exposed as a tagged, user-invokable command,
so AgentRinse emits
`grok-cleanup-owner-contract-unavailable` and never runs it. Grok sessions,
logical memory, configuration, credentials, plugins, skills, logs, worktrees,
caches, and runtime assets remain protected.

## Recoverable Codex Database Boundary

`database.vacuum` is `experimental` and excluded by every lower risk ceiling.
It is limited to the exact current Codex SQLite filenames, expected SQLx
migration versions, and required tables.

The audit and apply boundaries require:

- explicit `--allow-offline-vacuum`
- at least 512 MiB and 25 percent free pages
- a successful SQLite quick check
- all Codex CLI, desktop, and app-server processes stopped
- no open descriptor for the database, WAL, or SHM paths
- no non-empty WAL; zero-length WAL and SHM companions are identity-tracked
  and moved into the rollback set
- enough free space for the second database plus a safety margin
- macOS or Linux with `sqlite3`, `lsof`, POSIX record locks, and atomic path
  exchange

Apply builds a sibling file with `VACUUM INTO`; it never runs in-place
`VACUUM`. The output is created inside an owner-only temporary directory. It
verifies the full integrity check, schema digest, complete SQLx
migration/checksum ledger, tables, migration version, and incremental
auto-vacuum mode and fsyncs the file. Immediately before mutation, AgentRinse
holds nonblocking whole-file POSIX record locks on the source and compacted
inodes and temporarily removes their write bits. It then repeats owner and
descriptor checks, verifies the locked main and sidecar identities, and
atomically exchanges the paths. Both inodes remain read-only and locked until
the original and its tracked sidecars are retained, directories are synced,
and the installed manifest is durable. Locks are released before the recorded
write modes are restored, preventing a waiting writer from following the old
inode through the exchange.

Undo is available only while the installed compacted identity is unchanged.
The identity includes a streamed SHA-256 digest of the complete main database
file. AgentRinse verifies both content digests, locks both inodes, repeats
owner, descriptor, and digest checks, and atomically exchanges them before
removing the displaced compacted copy. Once Codex reopens and writes the
database, automatic rollback is refused.
Expired original files are purged only after both copies pass full integrity
checks and the same sealed exclusion boundary revalidates the canonical
database, sidecars, and offline owner state. Normal post-vacuum writes disable
automatic undo but do not block purge while the canonical database still
matches the pinned Codex schema contract.

## Owner Database Maintenance Boundary

`database.owner-maintenance` is `experimental` and excluded by every lower risk
ceiling. The database owner performs the maintenance. AgentRinse does not open
or write the database and keeps no rollback copy.

Hooks are registered only in AgentRinse's user configuration. Project files
cannot add or change them. AgentRinse runs the registered argv with `execFile`
and no shell, from `/`, with only `PATH`, `HOME`, and `LANG` in the environment,
a per-hook timeout, and a 1 MiB stdout limit.

Before every report and again immediately before apply, AgentRinse checks:

- the executable is absolute, a regular file (not a symlink), executable, owned
  by the current user or root, and not writable by group or other users
- the executable's directory is a real directory owned by the current user or
  root and not writable by group or other users
- the database is absolute, a regular file (not a symlink), owned by the
  current user, and not writable by group or other users
- no non-empty `<database>-journal` (`database-hot-journal`) and no non-empty
  `<database>-wal` (`database-wal-not-empty`)
- the owner report matches the strict contract schema
- the reported path equals the registered path, and the reported device,
  inode, and bytes equal AgentRinse's own `lstat` before and after the report
  (`owner-db-identity-mismatch`)
- when the steps include `vacuum`, AgentRinse measures free space itself and
  requires the larger of `requiredFreeBytes` and twice the database size
  (`owner-db-free-space-insufficient`)
- no owner blockers (`owner-db-blocker`), `appliable: true`, and
  `reclaimableBytes` at least `minReclaimBytes`
  (`database-compaction-not-needed`)
- explicit `audit --allow-owner-db-maintenance`
  (`owner-db-maintenance-not-authorized`)

A timeout, non-zero exit, oversize output, or invalid JSON protects only that
hook with `unknown` confidence. The rest of the audit continues. Reports run
inside the audit collection phase, so `audit.phaseTimeoutMs` also bounds them;
a cancelled phase kills the running report. Apply is not cancelled mid-call.

Apply also requires the same hook digest (a SHA-256 of the normalized
registration), device, inode, bytes, and owner fingerprint as the plan, and an
unchanged policy digest. Any difference skips the action as stale. AgentRinse
then runs `--apply --expect <fingerprint>`, validates the result, measures the
file itself, and journals the owner status, byte counts, steps, bounded stderr,
and the owner's rollback argv. An owner refusal is recorded as `failed`.

Undo does not run the owner's rollback. `show run` and `undo` print the
recorded rollback argv as manual guidance. See
[Owner Database Maintenance](recovery.md#owner-database-maintenance).

## Recoverable Worktree Boundary

`worktree.quarantine` is the only whole-worktree mutation. It is
`recoverable`, excluded by the default `safe` risk ceiling, and requires:

- a linked, branch-attached, unlocked, clean worktree
- no stash labeled for the worktree's branch and no stash with unknown branch ownership;
  recognized stashes on other branches do not block that checkout. Stash-store subjects
  without a recognized branch prefix, impossible branch labels, and detached stashes are
  held separately as `stash-ownership-unknown`. Labels are compared as literal short
  branch names: `task` and `refs/heads/task` name different branches. This classification
  uses Git's subject convention; a manually customized subject can imitate a valid label
  and cannot authenticate branch ownership.
  Failed stash inspection also blocks cleanup. These checks run again immediately
  before quarantine and fresh or resumed purge removal, including finish mode.
  Stashes remain untouched, and the checks do not prevent rollback or undo.
- no ignored content; ignored files have a distinct hard blocker because
  whole-worktree quarantine would move data outside the active checkout
- configured remote reachability with no unpushed commit
- no Git operation, submodule, provider/session root, user pin, or live process
- complete filesystem measurement with no special entry or mount boundary
- age of both the newest measured entry and the last HEAD reflog entry at or above the configured threshold
- macOS or Linux

Apply performs a fresh provider and Git audit under the mutation lock. It
creates an exact recovery ref, atomically renames the worktree into an
owner-only sibling quarantine directory, repairs the Git registration, locks
it, and records a post-repair identity. Cross-device fallback is forbidden.

Quarantine reclaims zero disk bytes. The run records moved bytes separately as
pending purge.

Undo refuses an occupied destination or any drift in content, filesystem
identity, process ownership, mount state, Git cleanliness, registration, or
recovery ref. It unlocks, renames, repairs, verifies, then deletes only the
recorded recovery ref.

Purge is a separate destructive action. It repeats the quarantine checks and
uses `git worktree remove` without `--force`. Changed or dirty quarantine state
is never purged.

Only `clean --remove-finished-worktrees --apply` combines the two actions.
GitHub lookups are read-only and limited to this option. A merged PR must
match the source repository, branch and exact HEAD, even for a squash.
A pushed branch alone, a closed unmerged PR, an open PR or incomplete
evidence keeps the checkout. Purge verifies the selected manifests and
rechecks completion, local state, remote identity and authorization before
Git removes the isolated worktree. Cancellation or expiry stops removal.

If removal stops, inspect the run. Use `agentrinse undo <run-id>` for
worktrees still in locked quarantine. If a crash interrupted isolation,
`agentrinse purge --run <run-id>` previews the run. An applied purge
can return an interrupted one-shot entry to locked quarantine, but cannot
reuse its original confirmation to finish that removal. Check all entries
before authorizing a purge. Already purged worktrees have no undo window.

A probe failure never counts as a clean worktree. If `git status` or any other
inspection command exits non-zero, times out, is killed, or reads an unreadable
repository, the worktree stays `unknown` with `git-inspection-incomplete`.
Status output without its branch header is also incomplete, so empty output
cannot look clean. A nested repository inside a worktree appears as untracked
or ignored content and blocks quarantine. An artifact walk that exhausts its
entry budget blocks with `ARTIFACT_MEASUREMENT_TRUNCATED`, even when a nested
`.git` lies beyond the scanned entries.

Repository campaigns remain fail-closed without becoming all-or-nothing.
Each explicit Git repository probes and collects independently: a failed
repository emits diagnostics and no resources, while healthy repositories
continue. Provider metadata is collected once and still protects every
matching worktree. A missing or malformed provider reachability source remains
global protection.

The worktree that starts a closeout is an exact `git-worktree` root, not an
ancestor root for nested linked worktrees. Its rebuildable artifacts remain
protected by a separate subtree-scoped `build-artifact` root. Provider roots
retain overlap semantics, so a provider path inside a worktree protects the
enclosing worktree.

## Authorization

Apply requires a saved content-addressed plan and interactive confirmation or
`--yes`. Machine-readable JSON mode requires `--yes` and never prompts on
stdout. The plan records:

- the audit and config digests
- the exact home, project root, artifact path, and filesystem identity
- measured bytes, newest descendant mtime, and recursive metadata fingerprint
- the risk ceiling
- creation and expiration timestamps

Apply rejects invalid schemas, changed plan content, changed configuration,
future-dated plans, expired plans, duplicate targets, duplicate action IDs,
and inconsistent byte totals.

## Revalidation

After acquiring the exclusive lock, every action rechecks:

1. configured root and exact supported artifact name
2. lexical and realpath containment
3. directory and non-symlink type
4. device, inode, and root mtime identity
5. complete byte measurement, newest descendant mtime, and deterministic
   recursive metadata fingerprint including ctime
6. absence of sockets, pipes, devices, or other special filesystem entries
7. configured minimum size and newest-descendant age
8. current working directory ownership
9. same-user process cwd and file-descriptor ownership
10. absence of root or nested filesystem mount boundaries
11. current provider session roots and user pins, including Git refs bound to
    enclosing worktrees. Changes to non-pin configuration require a new plan.
    A second configuration read detects changes during the protection refresh.
12. unexpired plan authorization after refreshing protection and immediately
    before an exclusive move that cannot overwrite an existing isolation path

Any uncertainty produces `skipped-stale`. Apply never widens the action or
substitutes another target.

On Linux, AgentRinse reads same-user working directories, executable paths, and
open descriptors from `/proc`. A running executable protects its containing
artifact or worktree even when its working directory and descriptors are elsewhere.
Each source is inspected independently, so an unavailable executable link cannot
hide a known directory or descriptor holder, and vice versa. Deleted proc links
retain their original path for protection; literal names ending in ` (deleted)`
remain protected too. These are observations during the scan,
not a frozen process snapshot or complete coverage of file mappings.
If inspection is incomplete without a known holder, AgentRinse falls back to
`lsof`; if neither path can prove the target idle, cleanup remains blocked.

Missing aggregate `cwd`, `exe`, or `fd` entries need a fresh PID status check.
An exited main thread can hide those entries while other threads still hold the
target; default Linux `lsof` can omit that zombie leader too. Empty fallback
output therefore cannot clear this coverage gap. A freshly vanished PID is
ignored, as is ordinary disappearance of an individual descriptor.

Fresh same-user `State: Z` with `Threads: 1` qualifies a sole zombie whose
resources have been released. `Kthread: 1` with `Threads: 1` qualifies missing
kernel-thread `cwd`/`exe` links only; descriptor-directory errors remain protected.
Process names, UID alone, and an empty descriptor list are not substitutes for
these kernel fields. Known holders still win over either qualification.
Permission-only failures still consult bounded `lsof` for positive holders.
Target-only selection can hide unreadable-file diagnostics, so empty output
cannot clear either missing or permission-gapped procfs coverage.

An unexplained missing source can block every target in that scan, including on
root-run Linux hosts whose kernels do not expose `Kthread`, or hosts with
credential-restricted same-user processes. The diagnostic names
the PID and unavailable sources. Inspect that process and its native procfs
visibility, then rerun after the owner resolves the condition; there is no force
override. These distinctions follow the Linux [proc link contract](https://man7.org/linux/man-pages/man5/proc_pid_exe.5.html),
[kernel status fields](https://github.com/torvalds/linux/blob/v6.12/fs/proc/array.c),
and [exit ordering](https://github.com/torvalds/linux/blob/v6.12/kernel/exit.c).
The fallback limitation follows lsof's [Linux process collector](https://github.com/lsof-org/lsof/blob/master/lib/dialects/linux/dproc.c)
and [file selection](https://github.com/lsof-org/lsof/blob/master/lib/proc.c).

## Isolation and Removal

An unchanged target is atomically renamed to a unique tombstone in the same
parent directory. The moved inode, recursive fingerprint, special-entry count,
mount boundaries, and process ownership are verified again before recursive
removal.

- authorization is checked again immediately before recursive removal
- mount boundaries are checked again immediately before removal
- the final inode check and production recursive removal run synchronously,
  without yielding to another JavaScript task
- expiration before isolation is `skipped-stale`
- expiration after isolation restores the original path and is `rolled-back`
- failure before removal restores the original path when possible
- a removal failure is `partially-applied`, even if the remaining tree is
  moved back, because some children may already be gone
- failure to verify postconditions after removal is `partially-applied`
- the journal records the last known recovery path
- successful removal verifies that both original and tombstone paths are gone

The concurrency contract covers ordinary tools and stale observations, not a
hostile process running as the same OS user. A same-user attacker can modify
the user's project and AgentRinse state directly; defending that boundary
requires OS isolation outside this package.

The operation is safe-class because supported artifacts are rebuildable. It is
not presented as undoable.

## State and Concurrency

Run journals use owner-only atomic writes, file fsync, directory fsync, and
same-directory rename. Each action transition is persisted before the next
mutation.

Execution errors are journaled separately from persistence errors. If deletion
succeeds but persisting `applied` fails, the durable action remains
`applying`; AgentRinse never rewrites the completed mutation as a failed one.

One global apply lock prevents concurrent runs. The record includes PID,
process start identity where available, hostname, command, plan ID, and run
ID. AgentRinse can recover a local lock only after proving the recorded process
is gone or the PID was reused. Age alone is never evidence. Recovery and
ordinary release both verify the lock token and inode before unlinking.

SIGINT is cooperative. AgentRinse completes any active isolation/removal
critical section, persists its exact outcome, and marks the run interrupted at
the next safe checkpoint.

The state directory is rejected if it is inside a planned cleanup target.
Quarantine manifests are schema-validated by doctor and retain the exact
original path, quarantine path, pre-move identity, post-move identity, TTL,
and last recovery state. Worktree entries also retain their recovery ref and
Git repair state.

## Hard Invariants

- discovery and planning never mutate
- unknown state is protected
- a failed, timed-out or partial probe never counts as clean or empty
- `/` and ancestors of the real home cannot be audit roots
- symlinks are not followed
- no process is killed
- no `sudo`
- no generic force flag
- no wildcard or unfiltered prune
- no `git worktree remove --force`
- no cross-device worktree copy-and-delete fallback
- no unsupported provider database mutation or logical row deletion
- no provider sessions, transcripts, credentials, configuration, plugins,
  skills, memories, branches, stashes, or Docker volumes are removed
- no action removes the current working directory or an ancestor
- failed and interrupted work remains visible in the durable journal
