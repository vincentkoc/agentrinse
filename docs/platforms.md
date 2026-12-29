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

Native Windows supports read-only audits.

Audit and plan evidence persists with verified current-user or local
Administrators ownership and explicit current-user, `SYSTEM`, and
Administrators access rules.

Process start identity, descriptor ownership, path semantics, and atomic
isolation have not reached the mutation proof bar. Doctor reports this
limitation and recommends WSL for supported artifact apply.

## Docker Isolation

When enabled, Docker uses the current CLI context and structured output.
Unavailable CLI, context, or daemon state degrades only Docker inventory.
Buildx is an optional sub-capability: supported healthy builders add
report-only cache records, while missing or unsupported Buildx preserves image
and container inventory. No current build removes a Docker resource.
