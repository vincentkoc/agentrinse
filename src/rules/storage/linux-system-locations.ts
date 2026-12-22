import { locations } from "./location.js";

const system = { platform: "linux", base: "system", optIn: true } as const;

function measured(owner: string, reason: string, paths: Record<string, string>) {
  return locations(owner, "retained", reason, paths, { ...system, measureTree: true });
}

export const linuxSystemLocations = [
  ...measured("APT", "Downloaded package archives and partial transfers", {
    "apt.archives": "var/cache/apt/archives",
  }),
  ...measured("pacman", "Cached packages and signatures", {
    "pacman.packages": "var/cache/pacman/pkg",
  }),
  ...measured("DNF", "Repository metadata and cached packages", {
    "dnf.cache": "var/cache/dnf",
  }),
  ...measured("systemd-journald", "Persistent system and user journals", {
    "systemd.journal": "var/log/journal",
  }),
  ...measured("systemd-coredump", "External process dumps", {
    "systemd.coredumps": "var/lib/systemd/coredump",
  }),
  ...locations(
    "Flatpak",
    "retained",
    "System installations, runtimes and shared repository",
    { "flatpak.system": "var/lib/flatpak" },
    system,
  ),
  ...locations(
    "snapd",
    "retained",
    "Download cache and installed revision images",
    {
      "snapd.cache": "var/lib/snapd/cache",
      "snapd.snaps": "var/lib/snapd/snaps",
    },
    system,
  ),
];
