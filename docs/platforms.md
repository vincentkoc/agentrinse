# Platform Support

AgentRinse separates read-only inventory from mutation capability. A platform
can audit successfully while apply remains unavailable or blocked by missing
ownership proof.

## Requirements

- Node.js 22.12.0 or newer
- Git
- `lsof`
- `sqlite3` for offline Codex database maintenance
- `lockf` on macOS or `flock` from `util-linux` on Linux
- local filesystem state directory with owner read/write access

Docker and Buildx are optional and isolated to the Docker adapter. Mole is an
optional external macOS handoff.

Run `agentrinse doctor` to verify the current machine without mutating it.

## macOS

macOS is Tier 1 for `1.2.0`.

- provider, Git, Docker, and configured artifact inventory
- `lsof` process ownership proof
- safe configured artifact apply
- recoverable linked-worktree quarantine, undo, and purge
- recoverable exact Claude debug-log and changelog-cache quarantine
- recoverable exact Zed `Zed.log.old` quarantine after 30 days
- experimental recoverable offline Codex database compaction
- optional Mole detection through `mo --version`
- external `mo purge --dry-run` and `mo clean --dry-run` suggestions from the
  closeout profile

Mole remains external. AgentRinse does not embed, invoke, or parse Mole
cleanup.

## Linux

Linux is Tier 2 for `1.2.0`.

- provider, Git, Docker, and configured artifact inventory
- same-user `/proc` working-directory, executable-path, and descriptor ownership inspection
- `lsof` fallback when procfs is incomplete or restricted
- safe configured artifact apply
- recoverable linked-worktree quarantine, undo, and purge
- recoverable exact Claude debug-log and changelog-cache quarantine
- recoverable exact Zed `Zed.log.old` quarantine after 30 days
- experimental recoverable offline Codex database compaction

If neither `/proc` nor `lsof` can prove a target idle, apply skips it.

Stale-lock recovery uses the kernel-held `lockf` utility on macOS and `flock`
from `util-linux` on Linux. A crashed recovery process releases the mutex
automatically.

## WSL

WSL follows the Linux contract for paths and processes inside the WSL
filesystem. Do not use `1.2.0` to mutate Windows-mounted project trees unless
doctor and a disposable canary prove path identity, ownership, rename, and
mount behavior for that exact setup.

## Native Windows

Native Windows phase 1 supports read-only audits plus cleanup of explicitly
configured rebuildable artifacts and idle linked Git worktrees. Both use the
same preview, plan authorization, revalidation, journal, quarantine, undo, and
explicit purge flow as macOS and Linux.

- Isolation and quarantine moves use `MoveFileExW` without replacement or
  cross-volume copy flags, so an existing destination is never overwritten and
  a move across drives fails instead of copying.
- Process ownership uses the Windows Restart Manager over the target and every
  entry below it. An incomplete scan leaves the target blocked.
- Apply-lock process identity uses the process creation time, and stale-lock
  recovery uses an exclusive file handle that the kernel releases on exit.
- Junctions, directory and file symlinks, and mount points are never followed.
  Measurement skips them, removal deletes the link itself, and worktree purge
  moves them aside before `git worktree remove` and restores them if removal
  fails. Other reparse tags, such as cloud placeholders, block cleanup.
- Volume boundaries come from every mounted volume path, including drive
  letters and NTFS directory mount points, so targets on any drive are checked.
  Worktree quarantine stays beside the worktree on the same volume.
- Path comparisons ignore drive-letter case and separator spelling, while a
  resolved path that differs by more than case is still treated as an alias.

Audit and plan evidence persists with verified current-user or local
Administrators ownership and explicit current-user, `SYSTEM`, and
Administrators access rules.

Later phases remain unavailable on native Windows: provider-file cleanup,
Codex and owner database maintenance, runtime cleanup, and provider retention
quarantine. Those commands stay blocked or report-only.

## Docker Isolation

When enabled, Docker uses the current CLI context and structured output.
Unavailable CLI, context, or daemon state degrades only Docker inventory.
Buildx is an optional sub-capability: supported healthy builders add
report-only cache records, while missing or unsupported Buildx preserves image
and container inventory. No current build removes a Docker resource.
