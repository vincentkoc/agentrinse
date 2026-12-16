import type { Stats } from "node:fs";
import { lstat } from "node:fs/promises";

import { isErrno } from "./error-code.js";

export function isMissing(error: unknown): boolean {
  return isErrno(error, "ENOENT");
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
