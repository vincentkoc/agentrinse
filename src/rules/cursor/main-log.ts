import { lstat } from "node:fs/promises";
import { join, sep } from "node:path";

export function cursorLaunchTime(folder: string): number | undefined {
  const parts = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)$/u.exec(folder);
  if (!parts) return undefined;
  const iso = `${parts[1]}-${parts[2]}-${parts[3]}T${parts[4]}:${parts[5]}:${parts[6]}.000Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && new Date(ms).toISOString() === iso ? ms : undefined;
}

export function cursorMainLogTime(relativePath: string): number | undefined {
  const [logs, folder, name, extra] = relativePath.split(sep);
  if (logs !== "logs" || !folder || name !== "main.log" || extra !== undefined) return undefined;
  const time = cursorLaunchTime(folder);
  // Launch names use local time. Allow for UTC-12 when computing minimum age.
  return time === undefined ? undefined : time + 12 * 60 * 60 * 1000;
}

export function hasCursorHeader(prefix: string): boolean {
  const match =
    /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}\.\d{3}) \[(?:trace|debug|info|warning|error)\] /u.exec(
      prefix,
    );
  if (!match) return false;
  const iso = match[1] + "T" + match[2] + "Z";
  const time = Date.parse(iso);
  return Number.isFinite(time) && new Date(time).toISOString() === iso;
}

// A symlink, empty folder or future timestamp cannot stand in for a newer
// launch. Recheck the retained log even after the candidate has moved.
export async function newestCursorLaunch(directory: string, names: readonly string[], now: Date) {
  const latest = names
    .filter((name) => (cursorLaunchTime(name) ?? Infinity) <= now.getTime())
    .sort()
    .at(-1);
  if (!latest) return undefined;
  const folder = join(directory, latest);
  if (!(await lstat(folder)).isDirectory()) return undefined;
  try {
    const log = await lstat(join(folder, "main.log"));
    return log.isFile() && log.nlink === 1 ? latest : undefined;
  } catch (error) {
    // During purge the candidate may be the newest remaining launch and
    // its log is already in quarantine. An empty folder proves nothing.
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}
