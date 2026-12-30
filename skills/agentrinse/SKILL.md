---
name: agentrinse
description: Inventory agent storage, Git object stores and worktrees with the installed AgentRinse CLI. Use for a read-only disk census, an explanation of cleanup coverage, or a review of a separately requested cleanup plan.
---

# AgentRinse

Check `agentrinse --version` and the selected command's `--help`. Ask for a repository parent or durable repository when the scope is unknown. Keep raw paths, configuration and native lifecycle reports private.

## Audit Git storage

Run `agentrinse git-inventory --repo-root "$REPOSITORY_PARENT" --redact --json`. The parent selects direct child owners, including hidden repositories and bare clones. Repeat `--repo-root` or name an individual owner with `--repo`. All native registrations of those owners matter, including missing checkouts and checkouts outside conventional worktree roots.

Read optional registration `checkoutDevice` and `summary.checkoutDevices` to compare verified checkout directory devices with their common Git directories at scan time. The summary counts same, different and unknown across observed registrations. Omission means unknown. This works without GWT input and with redaction. It does not identify physical disks, APFS space pools or reclaim, and moving a checkout leaves shared Git storage in place.

For many unpacked objects, add `--loose-objects`. It counts regular names against Git’s object format without opening object contents. For partial results, compare `fanoutsComplete` with `fanoutsObserved` to see how many directories stayed stable during their scan.

If fetches repeatedly grow a mixed Git store, run `agentrinse git-inventory --repo "$OWNER" --promisor-index auto --redact --json` on the affected owner. Check `packs.promisorIndex.coverage`. If `selectedUnmarked` is positive, investigate fetch-time repacking before fetching again. Use the same known marked pack basename instead of `auto` for a before-and-after comparison. This sample grants no repair or cleanup authority. Keep all packs and sidecars.

Use `--pack-headers` when temporary pack names dominate disk usage. Read the empty and header-only counts alongside unknown, withheld and budget-skipped counts. Complete name classification can report zero read attempts because only exact 12-byte files are eligible. A short, partial or damaged file can contain the only surviving copy of object data. A recognized header proves only what occupies those first 12 bytes. Leave content validation and retained-copy proof to Git's owning repository.

On macOS, add `--apfs-private-pack-bytes` for a bounded native metadata sample of eligible temporary pack files on local APFS. Compare each owner's `packs.apfsPrivate.observedPrivateBytes` with `measuredAllocatedBytes` for those same files. Read coverage and omitted counts before using the result. Shared APFS blocks can produce measured zero. Keep reclaimable bytes and authorization with the native owner.

Check the envelope status, per-owner coverage and entry budget first. A repository can retain verified counts while listing changed sections in `changedSections`. Retry those sections when the repository is quiet. Compare temporary filenames with unique inodes, mixed links and unobserved links. Allocated file blocks can share physical extents. A temporary name, lock, orphan-looking sidecar or Git-prunable registration supplies inventory evidence. Reclaimable bytes remain unknown.

When the checkout allocator supports it, stream its read-only inventory projection directly into the CLI using `gwt finish-status --all --read-only --inventory-json | agentrinse git-inventory --repo-root "$REPOSITORY_PARENT" --gwt-status-stdin`. Add `--worktree-root "$MANAGED_CONTAINER"` for a custom container. Legacy finish-status arrays establish reported signoff only. The native allocator must check current holders, protected history, recovery and retirement before a closeout.

Use `temporaryNames.packMetadataAge` to rank selected owners by observed allocation of older temporary packs. `over48h` requires both modification and metadata change times to be older than 48 hours at scan start. Compare `singleLinkOver48h` with the existing alias and coverage evidence. An older single-link temporary pack still needs owner and holder proof.

## Review linked worktrees older than two days

Run `agentrinse worktrees --json` privately. Check the envelope status, roots and problems, then list `.data.entries[] | select(.checkoutAge == "over-48h")` with owner, lifecycle and disposition. The default includes `~/.codex/worktrees/<project>/<worktree>`, `~/GIT/_Worktrees`, `$CODEX_HOME/worktrees` and `$DOTFILES_WORKTREES_ROOT`. Direct and grouped checkouts both count. Add `--repo "$OWNER" --project-roots` for repository-local containers. Repeated `--root` replaces defaults.

`checkoutAge` uses the linked checkout directory's birth time at scan start. Exactly 48 hours is `within-48h`. Keep `unknown` and absent fields separate, including older builds without this field. `directoryAgeDays` floors mtime age and cannot establish creation age. `git-inventory` also reports `checkoutAge` on reciprocal registrations of selected owners, including external paths. Age screening is independent of detached or missing registrations, ownership, activity and quarantine policy. Never retire by age alone.

Screen detached HEAD separately with `.data.entries[] | select(.detached == true)`, including recent checkouts. Both inventories report `summary.detached`, `summary.attached` and `summary.unknownHeadMode` for linked checkout observations. An omitted `detached` leaves HEAD mode unknown. Missing registrations have separate counts. `adminInspection.detached` describes an unverified admin slot.

## Grade selected linked checkouts

When a full Git audit times out, run `agentrinse worktree-grades --repo "$OWNER" --worktree "$CHECKOUT" --redact --json` on macOS or Linux. Use the canonical absolute owner and checkout paths. Repeat `--worktree` for up to 64 selections. Supply the same `--config` and provider home as the original audit. The report includes the full native registration count and one row per input in order. Check `graded`, `unknown` and each row's protection reasons. Retry smaller batches if the configured deadline expires. A grade is read-only evidence. It cannot authorize retirement or serve as input to a cleanup plan.

The same age and HEAD-mode fields appear on reverified `.data.rows[]` selections, including rows whose grade stays unknown. Identify redacted rows by zero-based `index`. Check `.data.summary` for observed age and HEAD mode across those selections.

Use `config policy` for the installed policy catalog. For a 72-hour worktree preview, render a separate profile with `config render --set '/worktrees/minAgeMinutes=4320'` and pass the same file with `--config` to the preview and any separately authorized plan or apply. Use `storage.reviewAgeMinutes` for read-only cache screening.

For OpenClaw review backlogs, use `worktrees --repo "$OWNER" --project-roots --openclaw-pr-gc-stdin --measure --redact --json < gc-dry.txt` with native `scripts/pr gc --dry-run` output. Read the reported PR state, local review grade, and byte coverage separately. Raw output lacks owner and completion proof. An omitted PR has unknown state. Ignored patches and local proof scripts need owner review; native GC may also retire PR-only branches.

A global native GC reevaluates PRs during the run. Freeze exact PR numbers and use the owner's `scripts/pr gc --pr N` route only after current holds and ignored files have been checked for that separately approved PR. Use `agentrinse openclaw-pr-gc-diff --repo "$OWNER" --preview gc-dry.txt --apply-log gc-apply.txt --json` to compare captured logs. A reported live process working directory or unavailable holder scan preserves the checkout at that check. Verify checkout absence, Git registration and branch tips separately when the log reports a refusal or an unexpected PR.

## Pick the scope

For macOS disk pressure unexplained by directory totals, run `agentrinse storage --open-unlinked /System/Volumes/Data --json --redact`. Read `openUnlinkedEvidence` as a same-user lower bound on logical bytes and keep physical reclaim unknown. An unavailable result cannot establish absence. The probe takes no action on holders.

For a reviewed task-local Go build cache, use `agentrinse storage --go-build-cache "$REVIEWED_GOCACHE" --max-entries 50000 --json --redact`. Read the `go.build-task-local` area's measurement. The selected physical path must match the standard Go disk-cache layout. Fuzz and executable output directories stay opaque. Verify the effective cache configuration, ownership and holders with the native owner.

For OpenClaw lane caches, run `agentrinse storage --family openclaw --measure --json --redact`. It covers Crabbox sync staging and both generations of PR dependency storage. Use the reported review age for the selected rule (48 hours by default). A live lane can hold an old donor. Use Crabbox's staging receipts and OpenClaw's native PR lifetime checks to verify current use before any separately authorized cleanup. Keep recent, held and unresolved entries.

For a project's experimental Vitest transform location, run `agentrinse storage --project "$PROJECT" --rule project.unverified-transform --measure --json --redact`. Even when `fileBytes.files` is zero, check `measurement.fileBytes` for the combined total across the root and indexed Vitest directories. Count that total once. Check `measurement.lanes`, `measurement.extent` and `measurement.reason`. A shared entry limit can leave a lower bound even with complete direct coverage. Verify the producer and live consumers separately before any cleanup.

For temporary OpenClaw PR wrapper copies, supply a reviewed physical root with `agentrinse storage --pr-anchor-root "$REVIEWED_TEMP" --max-entries 50000 --json --redact`. Read `prAnchors.layouts` and `directoryMtimeReview` for legacy and v3 counts. `prAnchors.v3NodeModules` counts immediate dependency member types, including unknown, without opening directories or reading link targets. Confirm projection provenance separately. Keep retained locations separate. Under pressure, start with counts only. For private roots, add `--measure` for a lower bound on exported source file bytes when resources permit. Even `--max-entries 1000000` can be partial. Treat `parent-churn` as a stale listing. Check `coverage`, `excluded` and `measurement.reason`. Keep wrappers and donors pending native creation, lifetime and holder checks even when a wrapper is absent from the ledger.

On macOS, count shared temporary wrappers separately with `agentrinse storage --pr-anchor-root /private/tmp --max-entries 50000 --json --redact`. Use the literal physical path as an ordinary user without other path selectors, rules or `--measure`. This counts only your direct mode 0700 matches. Treat missing counts as unknown.

- Use `worktrees --root "$CONTAINER"` for physical checkouts without a known owner registration. Read `unresolvedReason` to distinguish an observed empty group from one containing files or an incomplete inspection. Use `storage-rules` and `storage` for developer caches, staging areas and volume evidence.
- For a bounded provider audit, use `audit --no-state --quick --providers codex,claude --phase-timeout 5s --json --redact`. Quick scans skip size measurement.
- Use documented read-only provider and allocator commands for ownership and activity. Keep provider SQLite databases, their schemas and WAL files, and session transcripts out of ad hoc cleanup queries. If the owner cannot establish activity, keep the candidate protected.
- Keep a disk census read-only. For an explicitly requested cleanup, inspect a fresh scoped plan and its protection reasons. Use only the documented owner and recovery path for an authorized action. Native Windows supports audit only.
