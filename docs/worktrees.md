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

### Find checkouts that only hold dependency installs

```sh
agentrinse worktree-grades --repo "$PWD" --worktree "$PWD/.worktrees/old-task" --json |
  jq '.data.rows[] | select(.reasons | index("ignored-dependency-install"))'
```

A clean checkout often keeps a copied `node_modules` after its task ends.
When every ignored path is a `node_modules` directory, the grade reports
`ignored-dependency-install` instead of `ignored-worktree-content`. Both
reasons keep the checkout out of quarantine. The narrower reason tells you
that a reinstall can recreate the ignored content, so the checkout's owner
can remove it through its native route, such as `git worktree remove` or
`gwt rm`. Other reasons in the same row still apply.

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

Linked registrations can include `checkoutDevice`, either `same-as-common` or
`different-from-common`. AgentRinse compares the two directories' filesystem devices
when it verifies the linked checkout.
`summary.checkoutDevices` counts `sameAsCommon`, `differentFromCommon` and `unknown`
across the rows observed. The three counts add up to `registrations`. Conflicts
count as unknown. Missing,
protected, ambiguous or changed bindings omit the field and count as unknown.
Unvisited registrations are outside that denominator. The comparison works without
GWT input and survives redaction. It does not identify a physical disk, an APFS
space pool, alternates or caches, inspect holders, predict reclaim or authorize cleanup.
Moving a checkout does not move its shared Git directory.

With a supplied compact GWT ledger marked `present`, each registration also has
`gwtDirectoryBindings`: `same`, `device-only-difference`, `other-mismatch` or
`unknown`. This compares the saved checkout, admin, common and owner directory
paths, device numbers and inodes with fresh, stable observations. A device-only
difference requires all four paths and inodes to match and a bijective mapping
between saved and current device numbers **within that registration**. A known
path or inode difference is `other-mismatch`. Missing, legacy, malformed,
duplicate, withheld, changing or nonbijective evidence is `unknown`.

`summary.gwtDirectoryBindings` counts `same`, `deviceOnlyDifference`,
`otherMismatch` and `unknown` across its `registrations` observed rows. Unvisited
registrations are outside that denominator. JSON and human reports expose only
these observations, without raw device numbers or inodes, including after
redaction. This does not establish physical device continuity, a global device
conversion or the cause of a difference. Native review grades, report status,
selection and cleanup authority remain unchanged. Use the native owner workflow
to investigate a mismatch; the diagnostic cannot repair or approve it.

### Investigate repeated growth after fetches

In a partial clone, Git may receive a pack that references objects already
on disk. If Git finds one in an ordinary local pack, its
[index-pack step](https://github.com/git/git/blob/v2.56.0/builtin/index-pack.c#L1814-L1884)
can start `pack-objects` to put local objects into a pack with a `.promisor`
marker. That work happens during ingestion even with automatic maintenance
disabled. The output goes to the shared owner's `objects/pack` directory.
Moving a linked checkout to another disk leaves that directory in place.

In each repository, `packs.promisorPairs` counts matching `.pack` and `.idx` names
with and without a `.promisor` marker. A marker without both files counts under
`markersWithoutPair`. Incomplete directory coverage withholds the pair report.

When a standalone `multi-pack-index` exists, `markedPacksNewerThanMidx` counts
marked pairs whose pack file has a later modification time. Its byte counts
cover just the `.pack` names. A missing index leaves this comparison unknown.
If a mixed store grows during fetches, check which copy of each object the
index selects. Verify that selection again after any authorized index update.
[Git can reuse the existing index](https://github.com/git/git/blob/v2.54.0/midx-write.c#L1380-L1409)
and report success when the set of pack names is unchanged. Timestamps alone
cannot establish index membership, duplicate objects, a writer, or recoverable
space. Keep all pack files and sidecars.

For one affected owner, compare a marked pack's object IDs with the copies
selected by the multi-pack index. Run this in the main checkout.

```sh
agentrinse git-inventory --repo "$PWD" --promisor-index auto --redact --json
```

In a mixed store, `auto` samples the largest marked pack omitted from the
index, or the largest marked pack if all are listed. Size here means logical
pack bytes. Ties use the first basename in lexical order. Read
`packs.promisorIndex` in the repository result.

- `unindexedMarkedLogicalBytes` totals the logical bytes of all omitted marked
  packs. `secondLargestUnindexedMarkedPack` gives the second-largest one's `id`
  and `logicalBytes`, or `null` when fewer than two are omitted. Both byte counts
  are decimal strings. Ranking uses the same lexical tie-break as `auto`.
  With `auto` and at least two omitted marked packs, add the sample's
  `logicalBytes` and the second-largest pack's `logicalBytes`, then compare that
  sum with `unindexedMarkedLogicalBytes`. Do not add these sizes for a named
  sample because it may be the second-largest pack itself and need not be the
  largest. Logical sizes alone cannot establish overlap or reclaimable space.
- `selectedMarked` and `selectedUnmarked` count sample objects that the index
  maps to marked and unmarked packs. A nonzero unmarked count warrants
  investigating repeated fetch-time repacking before another fetch. Zero
  `selectedUnmarked` means only that no unmarked copies were selected for
  this sample. Newly arriving marked packs can still overlap history already
  stored in other marked packs. These counts identify neither the writer
  nor packs that are safe to delete.
- `unmapped` counts sample objects absent from the index. `sample.indexed`
  says whether the index lists the sampled pack itself. Neither count
  establishes which objects a particular Git command read.
- `not-mixed` skips the comparison. `unavailable` withholds the counts and
  gives a reason. Check overall coverage too. A changed store can lose the
  entire pack report.

To compare the same pack twice, keep the original `sample.id` privately
from a local run without `--redact`. Pass that `pack-<hash>.pack` basename
in place of `auto` on both runs. Redacted identifiers change between runs.

The optional check reads at most one standalone v1 or v2 multi-pack index
and one v2 pack index, each limited to 128 MiB. It verifies the index
checksums and compares their tables in memory. It checks every multi-pack
index offset against the size of its referenced pack, including objects
outside the sample. If an offset lands in or beyond the checksum trailer,
or a contributing pack changes during the check, it withholds the report.
The final metadata recheck includes every omitted marked pack contributing to
the byte total and ranking. It does not read any additional index or pack body.
It never reads Git object payloads or writes an index.
The sample cannot establish store-wide coverage, validate the pack contents,
prove the writer or predict space recovery.

### Check a commit without fetching missing objects

In a partial clone, an object lookup can trigger a lazy fetch. With
[Git 2.45 or newer](https://github.com/git/git/blob/v2.45.0/Documentation/RelNotes/2.45.0.txt#L109-L111),
disable that behavior for the read-only command. Set `commit` to the required
commit's full object ID.

```sh
git --no-lazy-fetch cat-file -e "${commit}^{commit}"
```

A successful probe verifies only the commit object. Stop the read-only probe
on absence, any other error or an unsupported flag. Never retry with the guard
removed. Git's
[promisor lookup](https://github.com/git/git/blob/v2.54.0/promisor-remote.c#L29-L45)
otherwise fetches missing objects with negotiation disabled.

When acquisition is needed and authorized, use the repository owner's workflow
for a normal negotiated fetch from the approved remote and ref, retaining the
existing filter. Command-scoped `-c fetch.negotiationAlgorithm=consecutive`
selects normal negotiation. Do not use `--refetch` for ordinary commit acquisition
or change global Git settings. Repeat the guarded probe after acquisition.

### Investigate temporary packs

- `maintenanceLockNamePresent` records whether AgentRinse saw `objects/maintenance.lock`, even after the entry budget ran out. `null` means unknown. A missing lock cannot rule out an active writer.
- `temporaryNames.packMetadataAge.over48h` counts files whose modification and metadata change times both exceed 48 hours. `singleLinkOver48h` narrows this to files with one link.
- `--pack-headers` counts empty files and checks up to 4,096 single-link `tmp_pack_*` files of exactly 12 bytes for a Git header. A declared object count cannot tell you how much data Git wrote. Check the read count and coverage. Unavailable stores can leave totals unknown.
- On macOS, `--apfs-private-pack-bytes` samples up to 256 same-owner, single-link temporary packs on local APFS. It starts with the largest allocations in each store. Compare private and allocated bytes in `packs.apfsPrivate` for the same files. A clone can share every block, leaving zero private bytes. An incomplete sample degrades the report.

## Compare Git with GWT

If your installation of `gwt` supports inventory output, pass it directly to
either command. In Bash or Zsh, check the root before starting the pipeline.
This also stops older GWT versions that return an empty root with a successful
exit status. Resolve a storage refusal before continuing.

```sh
(
  set -o pipefail || exit 1
  if ! worktree_root=$(gwt root) || [ -z "$worktree_root" ]; then
    printf '%s\n' 'GWT root unavailable. Resolve storage before continuing.' >&2
    exit 1
  fi

  gwt finish-status --all --read-only --inventory-json |
    agentrinse worktrees --root "$worktree_root" --gwt-status-stdin --measure --json || exit 1

  gwt finish-status --all --read-only --inventory-json |
    agentrinse git-inventory --repo "$PWD" --gwt-status-stdin --json || exit 1
)
```

The subshell stops if either pipeline fails. An explicit `--root` replaces the
default roots. Application-owned locations and repository-local directories
remain separate selections. Repeat `--root` for other reviewed locations or
add `--repo "$PWD" --project-roots` for the owner's local worktree directories.

A shared managed root can include empty groups and dependency stores. Rows
marked `empty-group` or `no-git-marker` remain unresolved and protected. For a
repository-scoped check, start from its durable owner and verify the registered
checkout's per-repository parent as `project_directory`. Use
`--root "$project_directory" --repo "$PWD" --gwt-status-stdin --json --redact`
in the guarded pipeline above. An `ok` result covers that selection only and
does not resolve other rows or authorize deletion.

In both commands, `summary.gwtEvidence` identifies the input format.
For `inventory-v1`, check `summary.gwtLedger` before interpreting zero paths.
A `present` ledger can be empty. An `absent` ledger means GWT found no ledger.
The report is then `degraded` and keeps its independent filesystem observations.
Check the selected host, account and GWT state directory before relying on
the counts. An absent ledger with records or an invalid marker is rejected.
Older projections without the marker, legacy arrays and runs without GWT input
report `null` for ledger availability.

With a present compact ledger, both commands report `summary.gwtHolderContracts`
over all supplied records, including paths outside the selected roots.
`enrolledRecords` counts rows whose `retirement_state` is `enrolled`.
`matching`, `nonmatching` and `unknown` add up to that denominator. They count
`automatic_removal_supported` values of `true`, `false` and omitted, respectively.
`true` means the current bounded holder contract was recorded at enrollment.
`false` means the recorded contract does not match.
Duplicate paths make every enrolled row in that group unknown, even when another
row is removed or report-only. Other retirement states do not enter the denominator.

These are recorded enrollment contracts. They do not establish current holders,
admission, scheduling or removal eligibility, and do not change native review or
cleanup decisions. Older producers can omit the boolean. No input, legacy input
and absent or unmarked ledgers report `null`. A present empty ledger reports zeros.
For this metric, `--redact` preserves only the counts. Human output adds one summary line when
enrolled records are present. Malformed booleans reject the input without echoing
their values.

In `worktrees`, `inventory-v1` supplies the lifecycle records.
`projectedOwners` counts owners within the selected roots. `finishedEvidence`
compares signoffs with HEAD and the enrollment lock. Use `git-inventory`
to check directory identity. Legacy status arrays supply only provisional
signoff information.

With a present compact inventory ledger, both commands can show optional
`lastRetention: { reason, checkedAt }` from supplied GWT `last_retention` metadata. The reason is `pr-not-merged` or `admission-deadline`.
`checkedAt` is the recorded positive, JSON-safe integer Unix timestamp in seconds.
Human output shows counts and the latest recorded timestamp for each reason.
It labels them historical and says current status is unverified. Recheck with
the native owner. This is not current PR state, cleanup eligibility, a scheduled
retry or removal authority.

The field requires a unique finished, released, unpinned enrollment record with
positive generation and no cancellation or removal evidence. `worktrees` matches
the observed HEAD, lock, branch, configured root and checkout identity at its
existing registration check. `git-inventory` uses its existing full native-review
binding. Conflicts and changed observations withhold history. `--redact` omits it.
Malformed optional compact metadata rejects the input without echoing values.
Older payloads omit the field. Legacy arrays ignore the new metadata because
they cannot bind a reused path to a recorded checkout. Grades, dispositions,
counts and filesystem selection are unchanged.

`summary.gwtPathCoverage` accounts for unique paths in supplied compact or legacy
GWT input. It is `null` when no GWT input was requested. An empty input reports
four zero counts.

- `suppliedPaths` counts unique supplied paths, counting duplicate records once.
- `representedPaths` counts paths with a report entry, including missing, historical
  and unresolved entries. An external registration alone does not count.
- `unrepresentedSelectedPaths` counts remaining paths lexically at or beneath a
  selected root, including paths beyond the inspection depth and unavailable
  or withheld project containers requested by `--project-roots`.
- `outsideSelectedPaths` counts remaining paths outside those roots.

`suppliedPaths = representedPaths + unrepresentedSelectedPaths + outsideSelectedPaths`.
Overlapping roots count each path once. These counts require no extra inspection
and disclose no omitted paths. A represented path still needs its own identity
and lifecycle checks. Coverage gaps alone leave selection, report status and
cleanup eligibility unchanged.

`summary.unreportedGwtLocks` separately counts observed present, registered-linked
checkouts with a native GWT lock and no row in supplied `inventory-v1` evidence.
It is `null` with legacy input or no GWT input. This observation can include
concurrent creation. It does not prove abandonment or authorize releasing locks.
Preserve the checkout and ask its native owner to reconcile the lifecycle evidence.
An incomplete scan can leave other checkouts unobserved.

For a protected checkout, `adminInspection` can show the HEAD recorded in a
Git administrative slot. AgentRinse leaves the checkout closed. This
observation cannot establish its identity. Records without a matching
registration appear in `unmatchedGwtPaths`.

Leave final cleanup to GWT. It checks owners, active users, pins, shared
dependencies, merge status and recovery needs before removing a checkout.
