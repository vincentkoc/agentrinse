# Find Git worktrees and measure their storage

Choose a read-only command based on where you want to start.

| Starting point                             | Command                                                   | What you get                                                            |
| ------------------------------------------ | --------------------------------------------------------- | ----------------------------------------------------------------------- |
| A directory full of checkouts              | `agentrinse worktrees --root "$HOME/worktrees" --measure` | Checkouts on disk, including ones Git no longer lists                   |
| A primary repository or bare Git directory | `agentrinse git-inventory --repo "$PWD"`                  | Git storage and all linked registrations, including missing directories |

A checkout can appear in one report and be absent from the other.
A directory can outlive its registration. Git can also keep administrative
files after someone removes the checkout.

## Find checkouts outside the usual directories

```sh
agentrinse worktrees --measure
agentrinse worktrees --repo "$PWD" --project-roots --measure
agentrinse worktrees --root /work/current --root /work/legacy --repo "$PWD" --json
```

AgentRinse checks `~/.codex/worktrees` by default. It also checks
`$CODEX_HOME/worktrees` and `$DOTFILES_WORKTREES_ROOT` when set.
The version on `main` adds `~/GIT/_Worktrees`. The first `--root` replaces the defaults. Repeat it for each directory.

Use `--repo` to include a repository even if none of its checkouts survive
in the selected directories. Add `--project-roots` from a primary checkout
to include its existing `.worktrees` and `.claude/worktrees` directories.
AgentRinse skips linked owners, symlinks, unknown filesystems and mount
boundaries when adding these directories.

The report lists registrations outside your chosen directories separately.
If several repositories claim the same path, it lists the owners and marks
the path unresolved. For OpenClaw, you can also [compare Git registrations
with a PR cleanup preview](storage.md#openclaw-pr-review-checkouts).

### Read a partial scan

Discovery checks direct children and one level of grouping, up to 50,000
entries. Discovery and measurement each get three minutes. A filesystem
call already in progress can finish later. Check the status and roots
before filtering results. Unvisited roots stay incomplete.

`--measure` counts logical file bytes, excluding Git metadata, symlinks and
nested mounts. The default `--max-entries` is 10,000 per checkout. Partial
measurements give a lower bound. For missing checkouts, the separate
administrative total covers direct regular files in the matching Git slot.

### Find older or detached checkouts

```sh
agentrinse worktrees --json | jq '.data.entries[] | select(.checkoutAge == "over-48h")'
agentrinse worktrees --json | jq '.data.entries[] | select(.detached == true)'
```

Both inventories use the directory creation time for `checkoutAge`.
Exactly 48 hours counts as `within-48h`. Missing, zero or future times
give `unknown`. The separate `directoryAgeDays` field uses modification
time. Neither age establishes inactivity. A missing `detached` field means
the HEAD mode is unknown.

For cleanup, [worktree quarantine](safety.md#recoverable-worktree-boundary)
checks both the newest file or directory change and the latest HEAD reflog
entry. Ignored files, unpushed commits and active sessions can each keep
an old checkout in place.

## Inspect Git storage

```sh
agentrinse git-inventory --repo-root /work/projects --repo /work/archive.git --json --redact
agentrinse git-inventory --repo "$PWD" --loose-objects --pack-headers
```

Repeat `--repo-root` to scan direct child repositories, including hidden ones.
Repeat `--repo` for individual owners. `--worktree-root` labels an additional
managed directory without restricting which registrations appear.

The report covers pack files, sidecars, temporary names and `objects/bitmap-ref-tips_*`.
`--loose-objects` adds loose object names that match the repository’s object format.
The default budget is one million entries across all stores. Raise `--max-entries`
up to five million if coverage is partial.

JSON byte totals are decimal strings. Name counts include hard links.
Global unique totals count each stable device and inode pair once. Shared
blocks, snapshots and open files can all affect the space a deletion would free.

### Investigate repeated growth after fetches

In each repository, `packs.promisorPairs` counts matching `.pack` and `.idx` names
with and without a `.promisor` marker. A marker without both files counts under
`markersWithoutPair`. Incomplete directory coverage withholds the pair report.

When a standalone `multi-pack-index` exists, `markedPacksNewerThanMidx` counts
marked pairs whose pack file has a later modification time. Its byte counts
cover just the `.pack` names. A missing index leaves this comparison unknown.
If a mixed store grows during fetches, check which copy of each object the
index selects. Verify that selection again after any authorized index update.
[Git can reuse the existing index](https://github.com/git/git/blob/v2.54.0/midx-write.c#L1302-L1319)
and report success when the set of pack names is unchanged. Timestamps alone
cannot establish index membership, duplicate objects, a writer, or recoverable
space. Keep all pack files and sidecars.

### Investigate temporary packs

- `maintenanceLockNamePresent` records whether AgentRinse saw `objects/maintenance.lock`, even after the entry budget ran out. `null` means unknown. A missing lock cannot rule out an active writer.
- `temporaryNames.packMetadataAge.over48h` counts files whose modification and metadata change times both exceed 48 hours. `singleLinkOver48h` narrows this to files with one link.
- `--pack-headers` counts empty files and checks up to 4,096 single-link `tmp_pack_*` files of exactly 12 bytes for a Git header. A declared object count cannot tell you how much data Git wrote. Check the read count and coverage. Unavailable stores can leave totals unknown.
- On macOS, `--apfs-private-pack-bytes` samples up to 256 same-owner, single-link temporary packs on local APFS. It starts with the largest allocations in each store. Compare private and allocated bytes in `packs.apfsPrivate` for the same files. A clone can share every block, leaving zero private bytes. An incomplete sample degrades the report.

## Compare Git with GWT

If your installation of `gwt` supports inventory output, pass it directly to
either command.

```sh
gwt finish-status --all --read-only --inventory-json |
  agentrinse worktrees --root "$(gwt root)" --gwt-status-stdin --measure --json

gwt finish-status --all --read-only --inventory-json |
  agentrinse git-inventory --repo "$PWD" --gwt-status-stdin --json
```

In `worktrees`, `summary.gwtEvidence` identifies `inventory-v1` input.
`projectedOwners` counts owners within the selected roots. `finishedEvidence`
compares signoffs with HEAD and the enrollment lock. Use `git-inventory`
to check directory identity. Legacy status arrays supply only provisional
signoff information.

For a protected checkout, `adminInspection` can show the HEAD recorded in a
Git administrative slot. AgentRinse leaves the checkout closed. This
observation cannot establish its identity. Records without a matching
registration appear in `unmatchedGwtPaths`.

Leave final cleanup to GWT. It checks owners, active users, pins, shared
dependencies, merge status and recovery needs before removing a checkout.
