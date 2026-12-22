import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { readProjectFile } from "../../core/project-file.js";

const day = 86400;

// Read only the latest existing local sample. Never run the survey or retain paths or host IDs.
export async function oldUsage(root: string, now = Math.floor(Date.now() / 1000)) {
  const path = join(root, "var/log/popularity-contest");
  const { dev } = await lstat(path);
  const buffer = await readProjectFile(path, dev, { maxBytes: 4 * 1024 * 1024 });
  if (!buffer) return null;
  const lines = buffer.toString("utf8").trimEnd().split("\n");
  const start = Number(/^POPULARITY-CONTEST-0 TIME:(\d+) /u.exec(lines.shift() ?? "")?.[1]);
  const end = Number(/^END-POPULARITY-CONTEST-0 TIME:(\d+)$/u.exec(lines.pop() ?? "")?.[1]);
  if (!lines.length || !(start >= now - 8 * day && start <= end && end <= now)) return null;
  const seen = new Set<string>();
  const old = new Set<string>();
  for (const line of lines) {
    const row = /^(\d+) (\d+) ([a-z0-9][a-z0-9+.-]+) (.+)$/u.exec(line);
    if (!row || seen.has(row[3]!) || Number(row[1]) > end || Number(row[2]) > end) return null;
    const [, access, change, name, evidence] = row;
    seen.add(name!);
    if (
      /^\/(?:usr\/)?(?:bin|games)\/[^/ ]+ <OLD>$/u.test(evidence!) &&
      Number(access) > 0 &&
      Number(change) > 0 &&
      Math.max(Number(access), Number(change)) < start - 30 * day
    )
      old.add(name!);
  }
  return old;
}
