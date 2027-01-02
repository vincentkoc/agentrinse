import { locations } from "../storage/location.js";

export const reaStorageLocations = [
  ...locations(
    "REA",
    "retained",
    "Legacy cache and state may include native helpers, recovery state or retained analysis.",
    {
      "rea.legacy-cache": ".rea/cache",
      "rea.legacy-state": ".rea/state",
    },
    { optIn: true },
  ),
  ...locations(
    "REA",
    "retained",
    "Kuna project exports can be used by active sessions. A custom cache root needs separate review.",
    { "rea.kuna-macos": "Library/Caches/rea/kuna" },
    { optIn: true, platform: "darwin" },
  ),
  ...locations(
    "REA",
    "retained",
    "Kuna project exports can be used by active sessions. A custom cache root needs separate review.",
    { "rea.kuna-linux": ".cache/rea/kuna" },
    { optIn: true, platform: "linux" },
  ),
  ...locations(
    "REA",
    "retained",
    "Retained Evidence and caller results must stay available to their investigations.",
    { "rea.evidence-macos": "Library/Caches/rea/evidence" },
    { optIn: true, platform: "darwin" },
  ),
  ...locations(
    "REA",
    "retained",
    "Retained Evidence and caller results must stay available to their investigations.",
    { "rea.evidence-linux": ".cache/rea/evidence" },
    { optIn: true, platform: "linux" },
  ),
  ...locations(
    "REA",
    "retained",
    "Native helper binaries may be in use by a running inspection.",
    { "rea.process-helper": "Library/Caches/rea/process-helper" },
    { optIn: true, platform: "darwin", measureTree: true },
  ),
  ...locations(
    "REA",
    "retained",
    "Verified Hopper archives can support reinstall and should be reviewed through REA.",
    { "rea.hopper-releases": ".cache/rea/hopper-releases" },
    { optIn: true, platform: "linux", measureTree: true },
  ),
  ...locations(
    "REA",
    "retained",
    "Desktop build archives can support another machine or a pending build.",
    { "rea.build-computer-macos": "Library/Caches/rea/build-computer" },
    { optIn: true, platform: "darwin", measureTree: true },
  ),
  ...locations(
    "REA",
    "retained",
    "Desktop build archives can support another machine or a pending build.",
    { "rea.build-computer-linux": ".cache/rea/build-computer" },
    { optIn: true, platform: "linux", measureTree: true },
  ),
];
