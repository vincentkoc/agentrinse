import type { FileTotals } from "../core/storage-observation.js";
import type { inventoryStorage } from "./storage.js";

type StorageReport = Awaited<ReturnType<typeof inventoryStorage>>;

function formatFileTotals(label: string, totals: FileTotals) {
  return `  ${label}  ${totals.files} files  ${totals.logicalBytes} logical / ${totals.allocatedBytes} observed allocated bytes`;
}

function formatNativeVolume(
  volume: NonNullable<StorageReport["data"]["nativeVolumeEvidence"]>[number],
) {
  const label = `Native volume ${volume.path}  ${volume.filesystem ?? "unknown"}  ${volume.status}`;
  if (!("data" in volume) || !volume.data) return label;
  const data = volume.data;
  if ("snapshots" in data)
    return `${label}  ${data.snapshots} snapshots (${data.purgeable} purgeable, ${data.nonPurgeable} non-purgeable, ${data.purgeabilityUnknown} unknown), container bytes ${data.containerFreeBytes ?? "unknown"} free / ${data.containerBytes ?? "unknown"} total`;
  return `${label}  device bytes ${data.allocatedBytes} allocated / ${data.unallocatedBytes} unallocated / ${data.deviceBytes} total`;
}

export function formatStorageReport(view: StorageReport["data"], status: StorageReport["status"]) {
  const anchors = view.prAnchors;
  const measured = anchors?.measurement;
  const unlinked = view.openUnlinkedEvidence;
  const nodeModules = anchors?.v3NodeModules;
  const prCounts = view.prDependencies?.observedCounts;
  const present = view.areas.filter((a) => a.coverage !== "missing");
  return (
    [
      "Storage inventory (" +
        status +
        "). " +
        present.length +
        " observed/withheld locations, " +
        (view.areas.length - present.length) +
        " missing. Physical reclaim is unknown.",
      ...view.reportedMounts.map((m) => m.filesystem + "  " + m.access + "  " + m.path),
      ...(view.omittedMounts ? ["Additional mount records omitted: " + view.omittedMounts] : []),
      ...view.volumeEvidence.map(
        (v) =>
          "Volume " + v.path + "  " + (v.coveringMount?.filesystem ?? "unknown") + " (mount table)",
      ),
      ...(view.nativeVolumeEvidence ?? []).map(formatNativeVolume),
      ...(unlinked
        ? [
            "Open unlinked files  " +
              unlinked.path +
              "  " +
              (unlinked.status === "lower-bound"
                ? unlinked.observedFiles +
                  " files, " +
                  unlinked.logicalBytes +
                  " logical bytes (same-user lower bound)"
                : "unavailable"),
          ]
        : []),
      ...view.gitPacks.repositories.map(
        (r) =>
          "Git pack store  " +
          r.coverage +
          "  " +
          r.path +
          (r.changedNamesOmitted ? `  (${r.changedNamesOmitted} changed names omitted)` : ""),
      ),
      ...Object.entries(view.gitPacks.byKind).map(
        ([kind, g]) =>
          "Git " +
          kind +
          ": " +
          g.files +
          " files, " +
          g.logicalBytes +
          " logical / " +
          g.allocatedBytes +
          " allocated bytes",
      ),
      ...view.crabbox.flatMap((r) => [
        "Crabbox staging  " +
          r.coverage +
          "  " +
          r.root +
          "  mirror index: " +
          r.mirrorIndex +
          "; review age: " +
          r.reviewAgeMinutes +
          " minutes; receipts omitted: " +
          r.receiptsOmitted +
          "; withheld entries: " +
          r.excluded,
        ...(r.entries.length
          ? [
              "  " +
                Object.entries(r.summary.counts)
                  .map(([reason, count]) => count + " " + reason)
                  .join(", "),
              `  Idle mirrors  ${r.summary.ageReached} at least 24 hours old, ${r.summary.missingSources} missing source directories`,
              `  Reported idle payload  ${r.summary.knownIdlePayloadBytes ?? "unknown"} logical bytes, ${r.summary.idleWithoutSize} without size, 8 GiB budget ${r.summary.budgetStatus}`,
              "  Check ownership in the trusted OpenClaw checkout with the same sync root using node scripts/crabbox-wrapper.mjs staging inspect",
            ]
          : []),
        ...r.entries.map(
          (e) =>
            "  " +
            e.classification +
            (e.retention ? "  " + e.retention : "") +
            (e.hold ? "  hold " + e.hold : "") +
            (e.sourceDirectory === "missing" ? "  source directory missing" : "") +
            (e.idleAgeReached ? "  idle at least 24 hours" : "") +
            (e.reportedPayloadBytes === undefined
              ? ""
              : "  " + e.reportedPayloadBytes + " reported payload bytes") +
            "  " +
            e.path +
            "  directory mtime: " +
            e.directoryMtimeReview +
            ("lastUseReview" in e && e.lastUseReview ? "  " + e.lastUseReview : "") +
            (e.measurement
              ? "  " +
                e.measurement.extent +
                ("fileBytes" in e.measurement && e.measurement.fileBytes
                  ? "  " + e.measurement.fileBytes.allocatedBytes + " observed allocated bytes"
                  : " bytes unknown")
              : ""),
        ),
      ]),
      ...(anchors
        ? [
            `OpenClaw PR anchors  ${anchors.coverage}  ${anchors.excluded} excluded  live holders unverified`,
            ...(anchors.layouts && anchors.directoryMtimeReview
              ? [
                  `  legacy ${anchors.layouts.legacy}  legacy with PID ${anchors.layouts.legacyPid}  v3 ${anchors.layouts.v3}`,
                  `  directory mtime older than 48 hours ${anchors.directoryMtimeReview["older-than-48-hours"]}  within 48 hours ${anchors.directoryMtimeReview["within-48-hours"]}  unknown ${anchors.directoryMtimeReview.unknown}`,
                ]
              : []),
            ...(nodeModules
              ? [
                  `  v3 node_modules directory ${nodeModules.directory}  symlink ${nodeModules.symlink}  absent ${nodeModules.absent}  other ${nodeModules.other}  unknown ${nodeModules.unknown}`,
                ]
              : []),
            ...(measured
              ? [
                  `  source files only  ${measured.anchorsObserved} anchors  lower bound${measured.reason ? " (" + measured.reason + ")" : ""}  ${measured.fileBytes.logicalBytes} logical / ${measured.fileBytes.allocatedBytes} observed allocated bytes`,
                ]
              : []),
          ]
        : []),
      ...(view.prDependencies
        ? [
            "OpenClaw PR dependency directory counts  " +
              (prCounts
                ? [
                    "installations " + prCounts.installation,
                    "installation stages " + prCounts["installation-stage"],
                    "retirement stages " + prCounts["retirement-stage"],
                    "unrecognized directories " + prCounts["unrecognized-directory"],
                  ].join(", ")
                : "unknown (incomplete or changed inventory)"),
            "  Retention unknown. The PR wrapper's lifecycle evidence and collection status were not inspected.",
          ]
        : []),
      ...(view.prDependencies?.namespaces.flatMap((ns) => [
        "OpenClaw PR dependencies  " +
          ns.coverage +
          "  " +
          ns.path +
          "  live lane holds unverified; review age: " +
          view.prDependencies!.reviewAgeMinutes +
          " minutes; " +
          ns.otherEntries +
          " other entries, " +
          ns.excluded +
          " excluded",
        ...ns.entries.map(
          (entry) =>
            "  " +
            entry.kind +
            "  " +
            entry.path +
            "  directory mtime: " +
            entry.directoryMtimeReview +
            (entry.measurement
              ? "  " +
                entry.measurement.extent +
                (entry.measurement.fileBytes
                  ? "  " + entry.measurement.fileBytes.allocatedBytes + " observed allocated bytes"
                  : " bytes unknown")
              : ""),
        ),
      ]) ?? []),
      ...present.map(
        (a) =>
          a.rule +
          "  " +
          a.coverage +
          "  " +
          a.path +
          (a.directExtent === "unknown" ? "  direct bytes unknown" : "") +
          (a.directDirectories === undefined
            ? ""
            : `  ${a.directDirectories} direct directories, ${a.excluded} excluded`) +
          (a.directExtent === "lower-bound" ? "  lower bound" : "") +
          (a.fileBytes
            ? (a.measurement?.lanes ? "  flat files only  " : "  ") +
              a.fileBytes.logicalBytes +
              " logical / " +
              a.fileBytes.allocatedBytes +
              " allocated bytes on observed files"
            : ""),
      ),
      ...present
        .filter((a) => a.measurement)
        .map(
          (a) =>
            "Measured " +
            a.rule +
            (a.measurement?.lanes
              ? `  combined including flat files  ${a.measurement.lanes.complete}/${a.measurement.lanes.matched} lanes complete  `
              : "  ") +
            a.measurement!.extent +
            (a.measurement?.lanes && a.measurement.reason
              ? " (" + a.measurement.reason + ")"
              : "") +
            "  " +
            (a.measurement!.fileBytes
              ? a.measurement!.fileBytes!.logicalBytes +
                " logical / " +
                a.measurement!.fileBytes!.allocatedBytes +
                " observed allocated bytes"
              : "bytes unknown"),
        ),
      ...present.flatMap(({ rule, measurement }) => {
        const brew = measurement?.downloadFiles;
        const files = brew ?? measurement?.linuxFiles;
        if (!files) return [];
        const label = brew ? "Homebrew direct download files" : rule + " filenames";
        const matches = brew?.bottleName ?? measurement?.linuxFiles?.classified;
        const largest = measurement?.linuxFiles?.largestMatch;
        return [
          `${label}  ${files.extent}${files.excluded ? `  ${files.excluded} excluded` : ""}`,
          ...(matches && files.unclassified
            ? [
                formatFileTotals(brew ? "bottle-name" : "classified", matches),
                formatFileTotals("unclassified", files.unclassified),
              ]
            : []),
          ...(largest
            ? [
                `  largest revalidated filename match  ${largest.logicalBytes} logical / ${largest.allocatedBytes} observed allocated bytes  not a reclaim estimate`,
              ]
            : []),
        ];
      }),
      "Default directory observations cover direct children. Snapshots, clones, hardlinks and guest allocation can share bytes.",
    ].join("\n") + "\n"
  );
}
