import { win32 } from "node:path";

// Windows paths compare case-insensitively and accept either separator. These
// helpers always use win32 semantics so tests can simulate Windows elsewhere.

function stripExtendedPrefix(path: string): string {
  if (/^\\\\\?\\UNC\\/iu.test(path)) return `\\\\${path.slice(8)}`;
  if (path.startsWith("\\\\?\\")) return path.slice(4);
  return path;
}

function trimTrailingSeparators(path: string): string {
  let end = path.length;
  while (end > 0 && (path[end - 1] === "\\" || path[end - 1] === "/")) end -= 1;
  return path.slice(0, end);
}

/** Normalizes a Windows path for comparison: extended prefix removed, separators unified, case folded. */
export function windowsPathKey(path: string): string {
  const normalized = win32.normalize(stripExtendedPrefix(path).replaceAll("/", "\\"));
  const root = win32.parse(normalized).root;
  const trimmed = normalized.length > root.length ? normalized.replace(/\\+$/u, "") : normalized;
  // ASCII-only case folding: Unicode uppercasing can expand characters and merge distinct names.
  return trimmed.replace(/[a-z]/gu, (letter) => letter.toUpperCase());
}

export function sameWindowsPath(left: string, right: string): boolean {
  return windowsPathKey(left) === windowsPathKey(right);
}

/** True when candidate is root or lies below it, comparing Windows paths case-insensitively. */
export function isWindowsPathInside(root: string, candidate: string): boolean {
  const rootKey = windowsPathKey(root);
  const candidateKey = windowsPathKey(candidate);
  if (candidateKey === rootKey) return true;
  const prefix = rootKey.endsWith("\\") ? rootKey : `${rootKey}\\`;
  return candidateKey.startsWith(prefix);
}

/** True for drive-letter paths such as D:\\projects and UNC paths; rejects drive-relative and rooted-relative paths. */
export function isFullyQualifiedWindowsPath(path: string): boolean {
  const stripped = stripExtendedPrefix(path);
  return /^[a-zA-Z]:[\\/]/u.test(stripped) || /^\\\\[^\\/]+[\\/][^\\/]+/u.test(stripped);
}

export function windowsDriveRoot(path: string): string | undefined {
  const stripped = stripExtendedPrefix(win32.resolve(path));
  const root = win32.parse(stripped).root;
  return root === "" ? undefined : root;
}

/**
 * Compares a path with its resolved form. Windows resolves drive-letter case and
 * separator spelling, so only a real alias (junction, symlink, or mount point)
 * should count as a difference there.
 */
export async function sameCanonicalPath(
  resolved: string,
  original: string,
  platform: NodeJS.Platform = process.platform,
): Promise<boolean> {
  if (platform !== "win32") return resolved === original;
  if (!sameWindowsPath(resolved, original)) return false;
  const normalize = (path: string) =>
    trimTrailingSeparators(win32.normalize(stripExtendedPrefix(path)));
  if (normalize(resolved) === normalize(original)) return true;
  // The paths differ only by case. A case-sensitive directory, for example one
  // created from WSL, can make those different entries, so require the same file.
  const { lstat } = await import("node:fs/promises");
  try {
    const [left, right] = await Promise.all([
      lstat(resolved, { bigint: true }),
      lstat(original, { bigint: true }),
    ]);
    return left.dev === right.dev && left.ino === right.ino && left.ino !== 0n;
  } catch {
    return false;
  }
}
