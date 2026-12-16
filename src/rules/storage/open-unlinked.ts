import { runBoundedCommand } from "../../core/bounded-command.js";
import { mountIndex, readStorageMounts, sameStorageMount } from "../../core/storage-mounts.js";
import { observeStoragePath } from "../../core/storage-observation.js";

const limits = { maxOutputBytes: 512 * 1024, timeoutMs: 3_000 };
const nonnegativeInteger = /^\d+$/u;

// lsof emits one NUL-terminated field set per process or descriptor. A process
// may list one inode multiple times, including as both an FD and a mapped file.
export function observedUnlinkedFiles(stdout: string, device: bigint) {
  const sizes = new Map<bigint, bigint | null>();
  let inProcess = false;
  for (const line of stdout.split("\n")) {
    if (!line.endsWith("\0")) continue;
    const [first = "", ...fields] = line.slice(0, -1).split("\0");
    if (first.startsWith("p")) {
      inProcess = /^p[1-9]\d*$/u.test(first);
      continue;
    }
    if (!inProcess || !first.startsWith("f")) continue;

    const values = new Map(fields.map((field) => [field.slice(0, 1), field.slice(1)]));
    const { t, D = "", i = "", k, s = "" } = Object.fromEntries(values);
    if (
      values.size !== fields.length ||
      t !== "REG" ||
      k !== "0" ||
      !/^0x[0-9a-f]+$/iu.test(D) ||
      BigInt(D) !== device ||
      !/^[1-9]\d*$/u.test(i) ||
      !nonnegativeInteger.test(s)
    ) {
      continue;
    }

    const inode = BigInt(i);
    const size = BigInt(s);
    const previous = sizes.get(inode);
    // Skip inodes that changed size during the observation.
    sizes.set(inode, previous === undefined || previous === size ? size : null);
  }

  let files = 0;
  let bytes = 0n;
  for (const size of sizes.values()) {
    if (size === null) continue;
    files++;
    bytes += size;
  }
  return { observedFiles: files, logicalBytes: bytes.toString() };
}

export async function inspectOpenUnlinkedVolume(
  path: string,
  platform: NodeJS.Platform,
  readMounts = readStorageMounts,
  run = runBoundedCommand,
  uid = process.getuid?.(),
) {
  const unavailable = {
    path,
    status: "unavailable" as const,
    observedFiles: null,
    logicalBytes: null,
  };
  if (platform !== "darwin" || uid === undefined || uid === 0) return unavailable;

  const mounts = await readMounts(platform);
  const mount = mounts && mountIndex(mounts).get(path);
  if (!mounts || !mount || mount.filesystem !== "apfs" || mount.access !== "local")
    return unavailable;
  const before = await observeStoragePath(path, mounts);
  if (!before.stats?.isDirectory()) return unavailable;

  try {
    // A specific local mount and current UID bound collection. File names,
    // command names and environments are excluded from the field selection.
    const result = await run(
      "/usr/sbin/lsof",
      ["-nP", "-a", "-u", String(uid), "+L1", "-F0pftDiks", "--", path],
      limits,
    );
    if (result.stderr.trim()) return unavailable;
    const current = await readMounts(platform);
    const active = current && mountIndex(current).get(path);
    if (!current || !active || !sameStorageMount(mount, active)) return unavailable;
    const after = await observeStoragePath(path, current);
    if (
      !after.stats?.isDirectory() ||
      before.stats.dev !== after.stats.dev ||
      before.stats.ino !== after.stats.ino
    ) {
      return unavailable;
    }
    const observed = observedUnlinkedFiles(result.stdout, before.stats.dev);
    if (!observed.observedFiles) return unavailable;
    return { path, status: "lower-bound" as const, ...observed };
  } catch {
    return unavailable;
  }
}
