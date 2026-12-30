import { prWorktreeRule } from "../openclaw/pr-worktrees.js";
import { laneCacheRules } from "../openclaw/lane-caches.js";
import { goBuildCacheRule } from "./go-build-cache.js";

// Native evidence is described here so listing rules never wakes a service or inspects a guest.
export const ownerEvidence = [
  {
    id: "git.registration",
    owner: "Git and worktree allocator",
    inventory: "worktrees --root <container> --repo <owner> --project-roots",
    requires:
      "Correlate linked, standalone, missing and conflicting registrations. Supply uncommon or temporary containers explicitly. An allocator must verify release, HEAD, pins, holders and recovery.",
  },
  {
    id: "git.maintenance",
    owner: "Git",
    inventory: "storage --family git --repo <owner>",
    requires:
      "Pack metadata covers stable packs, temporary packs and sidecars. The owner checks count-objects garbage, in-flight writers, promisor objects, keep markers, refs and maintenance headroom.",
  },
  ...laneCacheRules,
  {
    id: "openclaw.pr-anchors",
    owner: "OpenClaw PR tooling",
    inventory: "storage --pr-anchor-root <directory> --measure",
    requires:
      "Verify wrapper creation, lifetime holds and live consumers with the owner. Names and modification times are review hints only.",
  },
  prWorktreeRule,
  goBuildCacheRule,
  {
    id: "codebase-memory.registration",
    owner: "Codebase Memory",
    inventory: "storage --rule codebase-memory.graphs",
    requires:
      "Direct file observations do not identify duplicate graphs. The graph owner's registry resolves canonical projects, protected graphs and duplicate candidates.",
  },
  {
    id: "agent.session-custody",
    owner: "Agent or terminal",
    inventory: "storage --at runtime.recovery=<path>",
    requires:
      "Agent sessions, archived transcripts, recovery data and tmux history stay with their owner. Current session and holder evidence is required separately.",
  },
  {
    id: "project.outputs",
    owner: "Build tool",
    inventory: "audit --config <config>",
    requires:
      "Configured artifacts cover node_modules, dist, dist-runtime, build, target, .next, .turbo, coverage and virtual environments. Git, process and protection gates apply.",
  },
  {
    id: "project.transforms",
    owner: "Vite and Jiti",
    inventory: "audit --config <config>",
    requires:
      "Inspect declared dependencies and physical project caches. The producer and donor determine ownership of customized locations and the experimental Vitest cache.",
  },
  {
    id: "project.copies",
    owner: "Git or producing service",
    inventory: "storage --at project.checkout-copy=<path>",
    requires:
      "Synthetic carriers, qualification clones, old service homes, backups and proof can be the only copy of source or recovery data.",
  },
  {
    id: "package.consumers",
    owner: "Package manager",
    inventory: "storage --at project.package-store=<path>",
    requires:
      "Use producer configuration for active toolchains, GOCACHE/GOMODCACHE/GOCACHEPROG, uv buckets, registry retention, pnpm generations, DLX, virtual stores, index registrations and shared donors.",
  },
  {
    id: "runtime.fixture-custody",
    owner: "Test or build producer",
    inventory: "storage --at runtime.temp=<path>",
    requires:
      "Inspect the exact per-user TMPDIR or system temporary child. Reconcile historical fixtures, independent Git objects and live holders with creation and teardown records.",
  },
  {
    id: "filesystem.mounts",
    owner: "Kernel",
    inventory: "storage --family mounts --volume <path>",
    requires:
      "Use the native mount table for APFS, Btrfs, AFP, SMB, autofs and tmpfs. An unmounted or remote volume cannot establish local reclaim.",
  },
  {
    id: "filesystem.apfs-snapshots",
    inventory: "storage --native-volume <mountpoint>",
    owner: "APFS volume owner",
    requires:
      "Use diskutil apfs list and listSnapshots for each mounted volume. Container free space, shared extents and nonpurgeable snapshots require native accounting.",
  },
  {
    id: "filesystem.btrfs-usage",
    inventory: "storage --native-volume <mountpoint>",
    owner: "Btrfs filesystem owner",
    requires:
      "On the mounted filesystem inspect btrfs filesystem usage, filesystem du, subvolumes and snapshots. Logical size, exclusive extents and allocator headroom differ.",
  },
  {
    id: "vm.guest-storage",
    owner: "Virtual machine owner",
    inventory: "storage --at runtime.virtual-disk=<path>",
    requires:
      "Supply an owner-verified backing file for host logical length and observed allocated blocks. Physical reclaim remains unknown. Guest filesystem usage, Btrfs superblocks, Parallels snapshot registrations and WSL VHDX discovery require owner evidence. The guest owner inspects an already running guest.",
  },
  {
    id: "container.volumes",
    owner: "Docker, Colima or OrbStack",
    inventory: "storage --at runtime.container-data=<path>",
    requires:
      "Builder cache records, volume attachment, stopped workloads, image ancestry and guest backing storage require the active native backend.",
  },
  {
    id: "linux.package-caches",
    owner: "APT, pacman and DNF",
    inventory: "storage --rule apt.archives --rule pacman.packages --rule dnf.cache --measure",
    requires:
      "Verify effective cache paths, active transfers, locks, signatures and rollback needs with the package manager. Filenames alone do not prove provenance or reclaim.",
  },
  {
    id: "linux.installations",
    owner: "Flatpak and snapd",
    inventory: "storage --rule flatpak.system --rule snapd.cache --rule snapd.snaps",
    requires:
      "Check installations, shared objects, pinned runtimes, active revisions and rollback requirements with the owner. Only root metadata is observed.",
  },
  {
    id: "linux.retention",
    inventory: "storage --rule systemd.journal --rule systemd.coredumps --measure",
    owner: "Linux administrator",
    requires:
      "Check journalctl --disk-usage, active journals, log rotation, dump retention and diagnostic needs on the selected host. Only the owner can establish retention or reclaim.",
  },
  {
    id: "linux.pressure",
    owner: "Linux administrator",
    requires:
      "Inspect mount and tmpfs capacity, open-deleted file holders, swap and memory pressure on the selected host.",
  },
  {
    id: "linux.apt-review",
    owner: "APT and dpkg",
    inventory: "apt-review [--package <name[:arch]>] [--usage]",
    requires:
      "Review the entire simulated removal set, including protected packages. Installed sizes are not reclaim estimates.",
  },
  {
    id: "apple.content-cache",
    owner: "macOS Content Caching",
    requires:
      "Check Active and CacheLimit with AssetCacheManagerUtil -j status. Only if active, check DataPath with AssetCacheManagerUtil -j settings. Keep CacheUsed, ActualCacheUsed and transfer totals separate. None establishes physical reclaim. Protect personal iCloud data.",
  },
  {
    id: "mobile.runtime-state",
    owner: "Xcode and mobile tool owners",
    requires:
      "Check installed runtimes, booted devices, archives, dSYMs, symbols, backups and available regeneration sources through their native owners.",
  },
  {
    id: "cloud.placeholders",
    owner: "Cloud storage provider",
    requires:
      "Placeholder, residency and sync ownership require the cloud provider. A local inventory must not hydrate files to infer reclaim.",
  },
  {
    id: "provider.maintenance",
    owner: "Provider or application",
    inventory: "adapters",
    requires:
      "Provider-owned maintenance, vacuum and compaction require an explicit supported producer action and current writer evidence. Credentials and application profiles stay opaque.",
  },
] as const;
