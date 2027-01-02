# Storage inventory

Run `agentrinse storage-rules` to find the stable ID and inspection method for a location. Run `agentrinse storage --json --redact` to inventory the default locations on this host. Both commands are read-only. The inventory reports what the process could observe, including missing paths, withheld mounts and incomplete measurements.

The [REA storage audit](rea-storage-audit.md) maps REA's tooling and cleanup history to storage owners and inventory rules.

A `direct` observation counts immediate regular files and directories. A `retained` observation checks only the root unless an allowlisted tree rule is named with `--measure`. Image observations report logical size and allocated blocks. Byte counts are decimal strings. Use `--measure` on a catalog entry with `treeMeasurement: true` for a bounded traversal of its eligible descendants. An overridden package store can live elsewhere. Use its producer to resolve the effective path.

The shared storage scan budget defaults to 20,000 entries. For larger inventories, set `--max-entries` to an integer from 1 to 1,000,000. With `--measure`, direct catalog scans run before recursive catalog cache measurements. OpenClaw cache inventory lists Crabbox staging and both PR dependency namespaces before recursively measuring their entries. Discovery and measurement charge the same budget. A discovered entry can be listed even when its measurement hits the cap. Higher budgets can take longer. Use `--rule` to focus on one location.

| Owner                         | Source and scope                                                                                                                                                                                                                                                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| npm and pnpm                  | [npm cache](https://docs.npmjs.com/cli/v11/commands/npm-cache/) and [pnpm store](https://pnpm.io/settings#storedir). Installed versions, execution trees and content stores have different owners and may share files.                                                                                                                     |
| Go, uv, Cargo, Gradle, Bun    | [Go caching](https://go.dev/cmd/go/#hdr-Build_and_test_caching), [uv storage](https://docs.astral.sh/uv/reference/storage/), [Cargo home](https://doc.rust-lang.org/cargo/guide/cargo-home.html), [Gradle directories](https://docs.gradle.org/current/userguide/directory_layout.html), [Bun cache](https://bun.sh/docs/pm/global-cache). |
| Homebrew, SwiftPM, Xcode      | [Homebrew cache](https://docs.brew.sh/Manpage#environment), [Swift Package Manager](https://www.swift.org/documentation/package-manager/). DerivedData is distinct from persistent simulator devices.                                                                                                                                      |
| Playwright and Puppeteer      | [Playwright browser management](https://playwright.dev/docs/browsers) and [Puppeteer configuration](https://pptr.dev/guides/configuration). These browsers may support many projects.                                                                                                                                                      |
| Codebase Memory, Codex, Trash | [Codebase Memory configuration](https://github.com/DeusData/codebase-memory-mcp/blob/main/docs/CONFIGURATION.md). Graph databases stay closed. Mixed agent and recovery roots are retained without enumerating their contents.                                                                                                             |
| OrbStack                      | [OrbStack storage](https://docs.orbstack.dev/architecture). The host image and swap file have a logical size and allocated blocks. Guest filesystem type and free space require a separate guest observation.                                                                                                                              |

## Select locations

| To inspect                                                          | Command                                                               |
| ------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Rules, including the evidence a native owner must supply            | `agentrinse storage-rules --json`                                     |
| One known cache and its eligible descendants                        | `agentrinse storage --rule npm.content --measure --max-entries 50000` |
| Immediate Codex database and sidecar files by metadata              | `agentrinse storage --rule codex.database-files`                      |
| System-owned macOS or Linux locations by root metadata              | `agentrinse storage --system`                                         |
| A package rescue archive at its actual path                         | `agentrinse storage --at npm.rescue=/work/rescue`                     |
| Vendored source and an experimental transform cache under a project | `agentrinse storage --project /work/project`                          |

Repeat `--rule`, `--at` or `--project` for additional locations. Combine them with `--system` to include system locations. These selectors restrict the location list. `--family` further limits the owners shown. For an unclassified retained root, use `--retained-root /absolute/path`.

For a virtual disk, supply the absolute backing-file path verified by its owner:

```sh
agentrinse storage --at runtime.virtual-disk=/work/vm/guest.raw --json --redact
```

A qualified regular file reports `fileBytes.logicalBytes` from its logical length and `fileBytes.allocatedBytes` from the observed block count multiplied by 512. Both are decimal byte strings. The location stays `retained` with `stat-only` coverage, with or without `--measure`. AgentRinse does not open the image or traverse a supplied directory. Symlinks, unavailable paths and nonlocal mounts have no file totals. Sparse images can have a much larger logical length than allocated bytes. Physical reclaim and guest filesystem usage remain unknown.

[Podman machine list](https://docs.podman.io/en/latest/markdown/podman-machine-list.1.html) and [machine inspect](https://docs.podman.io/en/latest/markdown/podman-machine-inspect.1.html) describe machines and their resources. Their output does not guarantee a backing-file path. Have the VM owner verify the exact path without starting a guest or inferring it from the machine name.

On macOS, run `agentrinse storage --rule pnpm.manager --measure` to count files inside pnpm's installed package manager versions. Without `--measure`, the rule counts only immediate files and directories. The `pnpm.store-mac` rule covers the separate package store. Shared files can contribute to the totals even when removing one installation would free no space.

Use `agentrinse storage --rule go.module-downloads --measure` to measure the default Go module proxy cache at `~/go/pkg/mod/cache/download`. The explicit rule counts eligible download-cache files by metadata and keeps extracted module trees outside the measurement. Use Go's effective configuration to identify an overridden module cache. The measured totals do not establish ownership or reclaim.

Credential caches require explicit selection and expose root metadata only. The Codex database rule counts immediate matching regular files once per inode and leaves databases closed. Project inspection preserves vendor trees and experimental transform directories even when they are large.

`agentrinse storage --rule rustup.downloads --json --redact` counts immediate regular files in the default `~/.rustup/downloads` whose names contain exactly 64 lowercase hexadecimal characters. It counts each inode once and skips partial downloads, lock files, directories, and symlinks. The report uses file metadata without opening downloads. Filename matches alone cannot verify contents, current use, or reclaimable space. An overridden `RUSTUP_HOME` is outside this rule. See the [Rustup download implementation](https://github.com/rust-lang/rustup/blob/1.29.1/src/dist/download.rs).

To measure Vitest transforms in a project, supply the project, rule and measurement flag together.

```sh
agentrinse storage --project /work/project --rule project.unverified-transform --measure --max-entries 600000 --json --redact
```

Vitest can store every transform in a directory named after an indexed configuration, leaving only metadata at the cache root. The rule counts regular files named with 40 lowercase hexadecimal characters under `node_modules/.experimental-vitest-cache` and one level below it in directories such as `0-vitest.config.ts` or `1-test-vitest-vitest.unit.config.ts`. Other directories, deeper files, metadata and symlinks stay unmeasured. Ordinary `--project` and explicit `--at` observations still inspect only root metadata.

Read `measurement.fileBytes` for the combined total. It includes the direct files reported in `fileBytes` and counts hard links once. Compare `measurement.lanes.complete` with `measurement.lanes.matched`. A complete root scan can still have incomplete directory counts. When `measurement.reason` is `entry-limit`, the total is a lower bound. Every name consumes the shared budget, which defaults to 20,000 entries and permits up to 1,000,000. The scan cannot establish producer ownership or reclaimable space.

### REA provider storage

Use `agentrinse storage-rules` to list the `rea.` rules on macOS and Linux. Name each location with `--rule`. For example, inspect the macOS Kuna export cache and Evidence store with:

```sh
agentrinse storage --rule rea.kuna-macos --rule rea.evidence-macos --json --redact
```

REA's settings can point these stores elsewhere. The rules observe literal defaults without reading the running shell's REA or XDG settings. Kuna exports, Evidence, and legacy data remain opaque. For an override, inspect the exact path with `--retained-root`. [REA cache configuration](https://github.com/morluto/rea/blob/b16b710d45ac41369ba757077062473e96c1d583/src/filesystem/cacheDirectory.ts), [REA cache and state ownership](https://github.com/morluto/rea/blob/b16b710d45ac41369ba757077062473e96c1d583/docs/getting-started/installation.md#diagnose-update-and-remove).

Use `--measure` with `rea.process-helper`, `rea.hopper-releases`, or the corresponding `rea.build-computer-macos` or `rea.build-computer-linux` rule. Measurement counts file metadata within the shared entry budget. The report keeps the cache retained and leaves physical reclaim unknown.

### REA build output

Select a checkout and rule to measure its build output.

```sh
agentrinse storage --project /work/rea --rule rea.project-dist --measure --json --redact
```

This selects `dist/` under the supplied project. The report retains the directory and counts files within the shared entry budget. Symlinks and nested mounts are excluded. The rule leaves compiled code and archives unopened. `--at rea.project-dist=/work/output` observes the supplied root only. [REA build scripts](https://github.com/morluto/rea/blob/b16b710d45ac41369ba757077062473e96c1d583/package.json).

### macOS Content Caching

`agentrinse storage-rules` lists `apple.content-cache` as guidance for the Mac owner. AgentRinse never queries the service, scans its cache or offers cleanup. An inactive Mac can retain the default directory, and an active cache can [use another volume](https://support.apple.com/guide/deployment/advanced-content-caching-settings-depc8f669b20/web).

Check `Active` and `CacheLimit` in `AssetCacheManagerUtil -j status`. Only if active, read `DataPath` in `AssetCacheManagerUtil -j settings`. Keep `CacheUsed`, `ActualCacheUsed` and transfer totals separate. None tells you how many physical bytes you could free. Protect personal iCloud content and keep raw output private.

### Homebrew cask staging

Use the rule for the installed macOS prefix.

```sh
agentrinse storage --rule homebrew.caskroom-arm64 --measure --json --redact
agentrinse storage --rule homebrew.caskroom-intel --measure --json --redact
```

The arm64 rule covers `/opt/homebrew/Caskroom` and the Intel rule covers
`/usr/local/Caskroom`. Homebrew can reinstall the previous cask's staged
package during [upgrade rollback](https://github.com/Homebrew/brew/blob/142391037ac305937eb8125cf460398ad743b91e/Library/Homebrew/cask/installer.rb#L727-L736).
Keep this installed staging in retained storage. `homebrew.downloads` covers
the separate download cache. `--system` alone or with `--measure` checks only
the Caskroom roots. A named Caskroom measurement counts eligible files in the
tree within the shared budget and reports allocated bytes. Physical reclaim
remains unknown.

### Linux system storage

On Linux, `agentrinse storage --system` checks the roots below by metadata alone, even with `--measure`. Name a measurable rule to count files, for example:

```sh
agentrinse storage --rule apt.archives --rule systemd.journal --measure --json --redact
```

| Rule                                                                                        | Default location                               | Classified names with `--measure`                                                                                    |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| [`apt.archives`](https://manpages.debian.org/stable/apt/apt-get.8.en.html)                  | `/var/cache/apt/archives`                      | Direct `.deb` files. The lock and files under `partial/` are unclassified.                                           |
| [`pacman.packages`](https://man.archlinux.org/man/pacman.conf.5.en)                         | `/var/cache/pacman/pkg`                        | Direct [package archives](https://man.archlinux.org/man/makepkg.conf.5.en) including `.pkg.tar.zst`, not signatures. |
| [`dnf.cache`](https://github.com/rpm-software-management/dnf/blob/master/dnf/const.py.in)   | `/var/cache/dnf`                               | DNF 4 `<repository>/packages/*.rpm`. Repository metadata stays unclassified.                                         |
| [`systemd.journal`](https://man7.org/linux/man-pages/man8/systemd-journald.service.8.html)  | `/var/log/journal`                             | `.journal` and `.journal~` files at the root or in a machine ID directory with an optional namespace.                |
| [`systemd.coredumps`](https://man7.org/linux/man-pages/man8/systemd-coredump.8.html)        | `/var/lib/systemd/coredump`                    | Direct `core.*` names ending in `.zst`, `.xz` or `.lz4`.                                                             |
| [`flatpak.system`](https://docs.flatpak.org/en/latest/flatpak-command-reference.html)       | `/var/lib/flatpak`                             | Root only. Installed applications, runtimes and repository objects stay opaque.                                      |
| [`snapd.cache`, `snapd.snaps`](https://github.com/canonical/snapd/blob/master/dirs/dirs.go) | `/var/lib/snapd/cache`, `/var/lib/snapd/snaps` | Root only. Download cache and revision images can share files.                                                       |

Read `measurement.linuxFiles` alongside `measurement.fileBytes`. Hidden filenames and dot-only stems are not matches. The breakdown splits the same observed tree into `classified` single-link filename matches and `unclassified` regular files, counting each device and inode once per tree. It reports counts, logical bytes and observed allocated bytes without opening file contents or listing filenames. Skipped symlinks, protected entries, unreadable subdirectories (such as APT’s `partial/`), nested mounts and budget limits can leave a lower bound. Failed revalidation withholds totals. For `systemd.coredumps`, a complete, revalidated measurement also reports `largestMatch` logical and observed allocated bytes for the single largest singly linked filename match, ranked by observed allocated bytes then logical bytes. It includes no filename, process name or identifier; treat it as owner-review context, not a reclaim estimate.

These rules check literal defaults, not overridden paths or per-user installations. A cached `.deb` is not evidence that the package is installed or unused. Ask the native owner about active transfers, journal retention, diagnostic needs and rollback before making decisions. Filename matches cannot prove ownership, inactivity or physical reclaim. The inventory never starts a package manager or system service.

## Mounted filesystems

`agentrinse storage --family mounts --volume /absolute/path` identifies the covering filesystem using the kernel mount table. AFP, SMB, NFS and automount paths stay opaque. To collect counters from an **already mounted local filesystem**, specify its exact mountpoint.

```sh
# macOS, APFS startup volume
agentrinse storage --native-volume /

# Linux, when /mnt/data is a Btrfs mountpoint
agentrinse storage --native-volume /mnt/data
```

APFS reports snapshot counts, purgeability and container capacity. Btrfs reports device, allocated and unallocated bytes. A changed mount or failed probe yields `unavailable`. Missing APFS capacity or purgeability yields `partial` and preserves the known counts. Native counters describe the selected filesystem. Inspect an OrbStack guest from inside the running guest to obtain its counters. Sparse images, shared extents and snapshots prevent a physical reclaim estimate.

Files can remain open after their last directory entry is removed. On macOS, select an exact local APFS mountpoint to check the regular files still visible to the current user:

```sh
agentrinse storage --open-unlinked /System/Volumes/Data --json --redact
```

Read `data.openUnlinkedEvidence`. `lower-bound` reports observed logical bytes once per inode. `unavailable` means the probe could not verify any matching files. macOS can omit processes or mapped files, and files can change during the scan. The report omits filenames and process names, leaves allocated and reclaimable bytes unknown, and takes no action on holders.

## Homebrew download filenames

On macOS, use `agentrinse storage --rule homebrew.downloads --measure --json --redact` to split immediate regular download files by name. Read `measurement.downloadFiles` alongside the existing whole-tree measurement. `bottleName` counts singly linked files with a Homebrew platform-tagged bottle suffix, including numbered rebuilds. `unclassified` counts other observed regular file identities, including multiply linked files. The per-group totals include file counts, logical bytes, and observed allocated bytes.

The breakdown shares the tree scan's entry budget and keeps cache contents opaque. Skipped links, mount boundaries, or budget limits can yield a lower bound or unknown totals. Subdirectories stay outside the filename breakdown. Use the native owner to establish provenance, recoverability, and physical reclaim. [Homebrew bottle naming](https://github.com/Homebrew/brew/blob/142391037ac305937eb8125cf460398ad743b91e/Library/Homebrew/bottle.rb#L39-L66)

## Git pack storage

Pass one or more durable repository roots explicitly. For example, `agentrinse storage --family git --repo /work/projects/one --repo /work/projects/two --json`. Bare common directories also work. A linked checkout reports that it needs its durable owner. The inventory reads metadata for direct regular files in the owner's `objects/pack` directory. It does not read objects, follow alternates, or run Git maintenance.

The report separates ordinary packs, indexes, sidecars, `tmp_pack_*` names, `tmp_idx_*` names and other names starting with `tmp`. Names alone do not establish that an operation ended or a file is disposable. Per-repository figures count observed names. Global figures count each device/inode once, including hardlinked files across owners. Conflicting names with stable metadata use an ambiguous group. The inventory rechecks temporary names after listing. When a file changes, the unique totals omit its inode and the per-repository totals omit each observed alias. If Git replaces a pack directory during that check, its listed names are withheld, while stable ordinary aliases independently observed in other owners still count. Check `changedFilesOmitted` for the number of omitted inodes and `changedNamesOmitted` for the affected names in each repository. Allocated bytes can include shared extents. [Git repository layout](https://git-scm.com/docs/gitrepository-layout)

To match checkouts with Git registrations or inspect temporary packs, see [Git worktrees and storage](worktrees.md).

## OpenClaw Crabbox staging

`agentrinse storage --family crabbox` checks `~/.cache/openclaw/crabbox-sync`. Supply `--crabbox-root /absolute/staging/root` to replace the default. The controller directory is retained separately. The inventory counts the direct mirror index, then checks at most 256 owner-matching v2 `staging.json` receipts bounded to 32 KiB apiece. It does not inspect source payloads, controller databases, mirror slots or active jobs.

A matched receipt reports its state, users and mirror timing. A durable mirror with a manifest can report an idle prepared or preserved state. A usable timestamp, matching user state and absence of a hold, disposal or recovery lock are required for the separate reusable-mirror receipt classification. This is preliminary receipt evidence. Unknown, missing, legacy and malformed receipts provide no cleanup authorization. Use the producer's staging inspection for live ownership and release decisions. [OpenClaw staging producer](https://github.com/openclaw/openclaw/blob/6136262f59d0c3803aca0c911df2511ec97846fa/scripts/crabbox-staging.mts)

A receipt can retain lease IDs after settlement. The report includes their count and leaves live holders unverified. The 48-hour review window uses the validated mirror last-use timestamp in milliseconds. Future or absent timestamps cannot establish the window. The current staging root and its literal payload must match their receipt identities on the same local mount. When present, stable identity fields bind the physical path, birth time and volume. A changed device number is accepted when the inode, canonical path, birth time and native volume UUID still match for both directories. Receipts with only a device number require the original device. The receipt and both directories are checked again after measurement. A replacement or relocation invalidates the observed bytes. File modification times never establish mirror eligibility.

The summary groups reported idle mirrors separately from recovery locks, unresolved writers, other holds, disposal, incomplete preparation and unknown entries. It compares only the idle mirrors' recorded logical payload sizes with the 8 GiB budget. An older receipt may have no size. If the known total already exceeds the budget, the status is `over`. Otherwise missing sizes or incomplete coverage leave the status `unknown`. The 24-hour idle signal is independent of the configurable review clock. These signals describe the wrapper's policy. They do not establish that an installed version has run cleanup.

For idle mirrors, AgentRinse checks whether the recorded source directory is missing only when the mirror key matches the path and the path names a checkout in a default managed worktree root on the same local mount. It never opens the checkout or prints the source path. Linked or out-of-scope paths report `unknown`. From a trusted OpenClaw checkout with the same sync root, run `node scripts/crabbox-wrapper.mjs staging inspect` for the owner's assessment. Preserve recovery locks and unresolved copies.

### Crabbox WebVNC logs

Run `agentrinse storage --rule crabbox.webvnc-logs` on macOS or `agentrinse storage --rule crabbox.webvnc-logs-linux` on Linux. These opt-in rules count immediate bridge log files in the default controller's `state/webvnc` directory by metadata alone. They omit filenames, PID files, nested directories and linked paths. The rules check these defaults even when `XDG_STATE_HOME` or Linux `XDG_CONFIG_HOME` points Crabbox elsewhere. Crabbox owns log retention and live bridge state.

## Measure nested cache trees

Use `agentrinse storage --family developer --rule npm.content --measure --max-entries 50000` to count nested regular files in an eligible cache. Repeat `--rule` to select additional catalog locations. Developer cache measurement is opt-in at both the CLI and catalog-rule level. Provider data, graph databases, simulator state, installed package-manager binaries, recovery roots and VM images retain their dedicated inspection boundaries.

For Crabbox, request `--family crabbox --measure` or supply `--crabbox-root /path/to/staging --measure`. The inventory visits ordinary files and directories by metadata inside receipt-verified capsules. It reads only the fixed receipt contents. Protected agent and VCS directories, credential roots, symlinks, special entries and nested mounts are excluded. A failed identity check leaves the capsule unmeasured. Per-root results label complete, lower-bound and unknown measurements. File hardlinks count once within each measured tree. Do not add these numbers across overlapping selections or treat allocated bytes as physical reclaim.

### Task-local Go build cache

Use `agentrinse storage --go-build-cache "$REVIEWED_GOCACHE" --max-entries 50000 --json --redact` on macOS or Linux for a literal, physical, task-local build cache. Resolve the path and check the effective producer separately. This selector uses its own standard Go layout and leaves supplied `--at` locations metadata-only.

The scan requires a physical, current-user directory with its `README` and all 256 lowercase hex shards. It counts metadata for regular, single-link `-a` and `-d` files in the shard matching their SHA-256 name prefix. Top-level Go control files are excluded from byte totals. Optional `fuzz` and native executable output directories stay opaque and make the total a lower bound. Links, mixed layouts, mount boundaries, changed bindings, or budget exhaustion withhold byte totals. Check `areas[].measurement` for `go.build-task-local`.

AgentRinse reads directory entries and file metadata only. It uses the existing shared entry budget, leaves module caches and siblings untouched, and never launches Go. Allocated bytes may include shared extents. Verify the effective `GOCACHE` and `GOCACHEPROG`, current activity, and cleanup authorization separately. [Go build-cache layout](https://github.com/golang/go/blob/go1.26.4/src/cmd/go/internal/cache/cache.go#L95-L118)

## OpenClaw review lanes

Run `agentrinse storage --family openclaw --measure --json --redact` to inspect both `~/.cache/openclaw/crabbox-sync` and `~/.cache/openclaw/pr-dependencies`. Plain `storage` discovers both. To select just one, use `--rule crabbox.staging` or `--rule openclaw.pr-dependencies`.

The PR dependency report covers direct legacy entries and the installations, installation stages and retirement stages under `v3`. Unknown directories receive a shallow observation. The lifetime database, leases and metadata lock stay closed. Size measurement is optional and bounded by `--max-entries`; excluded links, protected directories, mounts and budget limits can make totals incomplete.

`data.prDependencies.observedCounts` groups the final validated directories by kind. Counts are `null` when a namespace is missing, unavailable, changed, incomplete or has excluded entries, or a measured directory changes. A complete empty inventory reports zero counts. Directory counts can remain available when only optional size measurement runs out of budget. The producing tool must separately verify installation ownership and cleanup eligibility.

The report marks `lifecycleEvidence: not-inspected` and `retentionAssessment: unknown`. The PR wrapper owns the evidence of settled installations, holds, retention policy and collection progress. AgentRinse leaves that evidence uninspected. Directory counts and age cannot establish excess retention. Live holders remain unverified and reclaimable bytes remain unknown.

`directoryMtimeReview: older-than-48-hours` means the directory's own modification time is over two days old. A running lane can reuse a donor through a symlink without changing that time. For Crabbox, compare the separate receipt-backed `lastUseReview` when present. Before pruning, use the producing tool to verify lane references, leases, locks and live holders. Preserve unresolved entries. The inventory creates no cleanup actions.

### Temporary OpenClaw PR wrappers

Supply a reviewed, physical temporary directory to inventory materialized copies of the PR wrapper. Repeat the option for other directories. You can explicitly select a dedicated temporary directory used by the wrapper. AgentRinse never selects one from `TMPDIR`, a profile or a family alone. Symlink components and macOS Data-volume aliases block inspection. Roots that overlap retained, image or file-group locations are rejected, including areas declared by `--at`, `--retained-root` or `--project`.

```sh
agentrinse storage --pr-anchor-root "$REVIEWED_TEMP" --max-entries 50000 --json --redact
agentrinse storage --pr-anchor-root "$REVIEWED_TEMP" --measure --max-entries 1000000 --json --redact
```

On macOS, run `agentrinse storage --pr-anchor-root /private/tmp --max-entries 50000 --json --redact` separately for the shared temporary directory. This counts direct matches for the current non-root user and never lists their contents. Use the literal path alone. Aliases such as `/tmp`, other path or rule selectors and `--measure` are rejected. The directory must be local, root-owned and mode 01777. Symlinks in the path, nested mounts and changes to the listing or counted identities withhold the counts. The report omits mount paths.

`data.prAnchors.layouts` counts immediate, user-owned directories that match three historical templates. They must have mode 0700 with no special bits. The suffix represents six random alphanumeric characters.

| Field       | Template                             |
| ----------- | ------------------------------------ |
| `legacy`    | `openclaw-pr-anchor.XXXXXX`          |
| `legacyPid` | `openclaw-pr-anchor.<pid>.XXXXXX`    |
| `v3`        | `openclaw-pr-anchor-v3.<pid>.XXXXXX` |

`data.prAnchors.v3NodeModules` counts the type at the literal immediate `node_modules` path of each observed v3 directory. It reports `directory`, `symlink`, `absent`, `other` and `unknown`. The lookup uses one shared budget entry per attempt, before optional source measurement. A failed or skipped lookup counts as unknown. The scan never lists dependency directories or reads link targets. Confirm projection provenance, ownership and cleanup eligibility through the native owner.

The report groups directory mtimes by the strict 48-hour cutoff and omits paths, PIDs and filenames. `coverage` describes parent enumeration and the v3 member lookups. `excluded` counts withheld observations. A change during enumeration yields `changed` and withholds the counts. For private roots, `parent-churn` means the same parent changed after enumeration. The listing may be stale. Counts retain only observations that passed revalidation. Replacing the parent or changing a measured directory invalidates the totals. Missing ledger entries, old mtimes and PID-shaped names cannot establish that a lane has finished. Keep the wrappers and their dependency targets until the owner verifies creation, lifetime holds and current users.

For a large parent, start with counts only and `--max-entries 50000`. The default is 20,000. Under disk or memory pressure, keep the smaller limit. Reserve the 1,000,000 maximum for a separate measurement when resources permit. Even that cap can cover only part of the tree.

On macOS, private-root scans compare mount paths across Data-volume and case aliases. A mount at a matching wrapper or its immediate v3 `node_modules` path withholds the counts. With `--measure`, a nested mount under any selected private root withholds the scan results.

With `--measure`, `measurement.anchorsObserved` counts directories that passed the executable `scripts/pr` marker check. `measurement.fileBytes` counts observed regular files by device and inode across all selected roots. Only the `scripts`, `src`, `packages`, `config` and `test` trees qualify. Hidden paths, protected state, dependencies, symlinks and nested mounts stay outside the measurement. No wrapper or ledger contents are read. The result is always a **lower bound** with degraded status. The shared entry budget covers nonmatches and marker checks, and `measurement.reason` reports `entry-limit` if exhausted. Physical reclaim remains unknown.

## Preview the impact of retiring a Debian development tool

Before removing a build tool from a shared development machine, check whether APT would also remove another toolchain or editor. For example, to review an older compiler, compare APT's existing autoremove list with the additional packages that would go with `clang-16`. This does not establish which project installed the compiler, or whether a build script still uses it.

```sh
agentrinse apt-review
agentrinse apt-review --package clang-16
agentrinse apt-review --usage --json --redact
```

This is a separate, report-only command for Linux hosts with standard Debian APT and dpkg tools. Neither `storage` nor `audit` runs it. A cached installer is not evidence of an installed package.

- **Autoremove** shows packages in [APT's simulation](https://manpages.debian.org/stable/apt/apt-get.8.en.html), not every automatic dependency. A protected row is a reason to stop, not permission to remove the other rows. Retain boot and fallback images. An image name matching the running release does not establish which other kernel can boot.
- **Package impact** compares a second simulation for one installed package plus autoremove. Only the additional removals count toward its installed size. Check other manual packages before deciding. Use `name:architecture` for co-installed architectures. Held, essential, protected, important, required and kernel targets are refused.
- **Residual configuration** lists already removed packages, not the original installed size. No configuration contents are read.
- **Usage** optionally reads the latest existing local `popularity-contest` sample, at most eight days old. It never runs the survey. Only unambiguous, manually selected packages with a sampled program marked `<OLD>` and old access and change timestamps are shown. Mount access-time policies, upgrades, background jobs and incomplete sampling mean this cannot prove disuse. Usage does not affect either simulation. Missing evidence is not zero use.

The command runs fixed system tools without a shell, downloads or elevated privileges. The preview always simulates removal, not purging configuration, even if the system defaults to purge. A bundled APT configuration clears installation hooks and external solver and planner overrides, and disables cache and planner-log writes. Custom APT setups may disagree with this preview. Changes in dpkg records or automatic marks during review, unsupported simulation records, errors or incomplete evidence withhold results. Simulations do not lock the database; run them on an idle system and verify with APT before deciding. Sizes use `Installed-Size` in KiB, not promised reclaim. No removal plan or recovery record is created. Use `--redact` to omit package names.

Exit codes: `0` for a completed preview (including an empty list), `1` for unavailable or inconsistent package evidence, `2` for an invalid or ambiguous selection, `5` for a protected target, and `6` outside Linux. Missing optional usage evidence degrades the JSON report without invalidating a successful preview.

## Verify reclaim with free space

On APFS, `cp -c`, Finder duplicates, package managers and agent tools can create clones that share blocks with their source. Tools such as `du` count every clone, so a reclaim estimate can far exceed the space that removal releases. In one fleet cleanup, `du` reported about 20 times the freed space. AgentRinse byte totals have the same limit: logical and allocated bytes are not physical reclaim.

Use free space, not summed sizes, to measure reclaim. Record `df -k` for the volume before and after a cleanup. On macOS, use the Data volume, for example `df -k /System/Volumes/Data`. Report the difference as the result. Snapshots, purgeable space and other writers can also change free space, so take both samples close together.

## Agent temporary checkouts

Agent campaigns can leave large `$TMPDIR/<project>-*` checkouts and copies after their session ends. They can be a significant candidate class, but these properties do not make a root disposable:

- its location under `TMPDIR`
- an old modification time
- a missing process or terminal pane
- a project-shaped name

Before removal, prove two separate facts with the producer or an independent check:

- **Holder:** no process has the root as its working directory or holds files open in it, and no lock, lease or registration claims it.
- **Consumer:** no session, worktree registration, symlink or build output still depends on its contents. Unpushed commits, stashes, ignored files and nested repositories block removal.

If either proof is missing, keep the root. AgentRinse has no `TMPDIR` inventory rule and never selects a root from `TMPDIR` alone. Use `agentrinse worktrees` for registered checkouts and `agentrinse storage --retained-root /absolute/path` to observe a reviewed root.

## Add a storage location

The [package-store rules](../src/rules/storage/package-stores.ts) include `npm.content` as a worked example. Give a new literal location its own stable ID, owner, home-relative path, scope and public source. Set `measureTree` only for a known owner tree that supports metadata-only traversal. Retained trees require a named rule in addition to `--measure`. Add a temporary-fixture test for the location, symlink and native mount boundaries. Keep receipt parsing in its producer's rule module.

## OpenClaw PR review checkouts

For a primary OpenClaw checkout, `worktrees --repo "$OWNER" --project-roots`
identifies direct `.worktrees/pr-N` directories and native registrations. The
rule recognizes the official GitHub HTTPS and SSH origin spellings used by
OpenClaw’s own PR tool. Other repositories retain generic worktree inventory.

Import an existing native preview without rerunning it:

```sh
agentrinse worktrees --repo "$OWNER" --project-roots --openclaw-pr-gc-stdin --measure --redact --json < gc-dry.txt
```

For a fresh preview, use this grouping in a trusted OpenClaw checkout. The first
and last lines record the physical owner and success of the native command:

```sh
(
  cd "$OWNER" &&
  printf 'agentrinse-openclaw-pr-gc-v1 %s\n' "$(pwd -P)" &&
  scripts/pr gc --dry-run &&
  printf '%s\n' agentrinse-openclaw-pr-gc-complete
) | agentrinse worktrees --repo "$OWNER" --project-roots --openclaw-pr-gc-stdin --measure --json
```

AgentRinse reads the supplied preview. It never runs the project script. The
native preview itself can query GitHub and temporarily acquire and release PR
operation refs. To preview a single PR, add `--pr 123` to the native command.
Use a canonical absolute primary checkout for `OWNER`.

`openClawPrWorktrees` reports the native claim and a separate local review grade
for each PR. Plain stdout supplies reported counts and corroboration, including
structured skip diagnostics. It has no owner or completion marker. A missing
row supplies no PR state. Native GC can omit open or indeterminate PRs. Failed
templates use a different owner contract and stay unknown. Input is bounded to
4 MiB and 20,000 lines; mixed mutation output, malformed rows and conflicts
withhold all positive review grades.

A positive owner-review grade requires a completed owner-bound preview, a
reciprocal checkout, matching native registration and current lock evidence.
For up to 512 corroborated unlocked candidates, a bounded Git names-only check
includes both ignored and ordinary untracked material. An ignored patch or
local proof script can survive a clean Git status while being lost on removal.
Any observed material, timeout, output limit or changed evidence withholds the
grade. Per-row sizes count observed logical file bytes under `--measure`;
partial and unavailable rows remain explicit. Reclaimable bytes stay unknown.

The preview and grade are evidence for an owner’s review. Recheck current
tracked changes, holders, recovery, branch ancestry and source preservation
with the native owner before any separately authorized cleanup. Real PR GC can
also remove PR-only local branches after removing a registered checkout.
After a real GC run, verify checkout absence, registration removal and branch
outcomes separately. Branch retirement can fail after the checkout and its
registration are already gone. Supply only dry-run output to the importer.

### Compare a frozen preview with a native run

A global GC reevaluates PRs while it runs. A PR can merge after the preview and
enter that run. For a separately authorized cleanup, freeze the specific PR
numbers, recheck each checkout's holds and ignored material, then use the
owner's single-PR route for that number: `scripts/pr gc --pr 123 --dry-run`
followed by `scripts/pr gc --pr 123` only if the current evidence still permits it.
Preserve the original preview and capture both native output streams for each run.

```sh
agentrinse openclaw-pr-gc-diff --repo "$OWNER" --preview gc-dry.txt --apply-log gc-apply.txt --json
```

The report compares logs offline, using only numeric PR IDs and the three
native branch forms. `outsideAttempts` includes reported removals and branch
operations for PRs outside the preview's MERGED/CLOSED selection. Failed-template
removals are a separate native operation. Check `actionKindDrift` for changed
cleanup kinds and `selectedUnreported` for selected PRs absent from this log. `possibleOutsideAttempts`
includes ambiguous `cleanup incomplete` rows. A known dirty/locked refusal
remains separate. A branch refusal can follow checkout removal and deletion
of another branch. Check the physical checkout, native Git registration and
original branch refs independently. Neither a listing nor an absence in a log
grants approval or establishes current filesystem state.

Plain output has unverified completeness. For a bounded, separately authorized
single-PR run, use the owner-framed preview above and capture the native exit
status to distinguish a completed invocation from a partial log:

```sh
(
  cd "$OWNER" || exit 1
  printf 'agentrinse-openclaw-pr-apply-v1 %s\n' "$(pwd -P)"
  rc=0
  LC_ALL=C scripts/pr gc --pr 123 2>&1 || rc=$?
  printf 'agentrinse-openclaw-pr-apply-exit %s\n' "$rc"
  exit "$rc"
) > gc-apply.txt
```

A damaged-worktree-metadata refusal has no PR number. Both reports count
these diagnostics separately; the comparison stays incomplete and the preview
cannot qualify a checkout for owner review. Check each affected checkout,
registration and branch independently.

The frame records the operator's capture. It cannot authenticate its producer.
Files must be local, single-link regular files outside protected storage, with
at most 4 MiB and 20,000 lines each. Supply physical paths on macOS or Linux.
Malformed, mixed, duplicate and truncated logs report incomplete evidence.
