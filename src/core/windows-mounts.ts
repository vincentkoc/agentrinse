import { listWindowsVolumePaths, type WindowsVolumePaths } from "./windows-native.js";
import { isWindowsPathInside, sameWindowsPath, windowsPathKey } from "./windows-paths.js";

export type WindowsMountBoundaryResult =
  | { status: "clear"; paths: [] }
  | { status: "blocked"; paths: string[] }
  | { status: "unknown"; paths: []; reason: string };

/**
 * Reports volume mount points strictly inside the target. Every drive root and
 * every NTFS directory mount point is a mounted volume path, so a multi-drive
 * machine is covered without assuming a single drive letter.
 */
export async function findWindowsMountBoundaries(
  target: string,
  listVolumePaths: () => Promise<WindowsVolumePaths> = listWindowsVolumePaths,
): Promise<WindowsMountBoundaryResult> {
  try {
    const volumes = await listVolumePaths();
    if (volumes.status === "unknown") {
      return { status: "unknown", paths: [], reason: volumes.reason };
    }
    const paths = volumes.paths
      .filter((path) => isWindowsPathInside(target, path) && !sameWindowsPath(target, path))
      .sort((left, right) => windowsPathKey(left).localeCompare(windowsPathKey(right)));
    return paths.length === 0 ? { status: "clear", paths: [] } : { status: "blocked", paths };
  } catch (error) {
    return {
      status: "unknown",
      paths: [],
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
