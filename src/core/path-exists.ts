import type { Stats } from "node:fs";
import { lstat } from "node:fs/promises";

export function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

// A dangling symlink still occupies the path. Only ENOENT proves absence.
export async function pathExists(
  path: string,
  inspect: (path: string) => Promise<Stats> = lstat,
): Promise<boolean> {
  try {
    await inspect(path);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}
