import { readlink } from "node:fs/promises";
import { join } from "node:path";

export function isQwenLog(name: string): boolean {
  return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.txt$/iu.test(name);
}

export function hasQwenHeader(prefix: string): boolean {
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z) \[(?:DEBUG|INFO|WARN|ERROR)\] /u.exec(
    prefix,
  );
  if (!match) return false;
  const time = Date.parse(match[1]!);
  return Number.isFinite(time) && new Date(time).toISOString() === match[1];
}

// The writer uses a direct relative symlink. Never follow the alias or
// infer its target from mtime when the link cannot be read.
export async function latestQwenLog(directory: string): Promise<string | undefined> {
  try {
    const target = await readlink(join(directory, "latest"));
    if (!isQwenLog(target)) throw new Error("Qwen latest log is not a direct debug filename");
    return target.toLowerCase();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}
