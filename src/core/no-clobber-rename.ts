import type { LibraryHandle } from "koffi";

import { nativeError, unsupportedOperation } from "./native-error.js";
import {
  moveWindowsPathNoReplaceSync,
  WINDOWS_ERROR_ACCESS_DENIED,
  WINDOWS_ERROR_ALREADY_EXISTS,
  WINDOWS_ERROR_DIR_NOT_EMPTY,
  WINDOWS_ERROR_FILE_EXISTS,
  WINDOWS_ERROR_FILE_NOT_FOUND,
  WINDOWS_ERROR_PATH_NOT_FOUND,
  WINDOWS_ERROR_SHARING_VIOLATION,
} from "./windows-native.js";

type RenameResult = {
  result: number;
  errno: number;
  errnoNames: Record<string, number>;
};

type NativeRename = (source: string, destination: string) => RenameResult;
type NativeRenameAt = (
  sourceDirectoryFd: number,
  source: string,
  destinationDirectoryFd: number,
  destination: string,
) => RenameResult;

function bindByPlatform<T>(load: (platform: NodeJS.Platform) => Promise<T>) {
  const bindings = new Map<NodeJS.Platform, Promise<T>>();
  return (platform: NodeJS.Platform) => {
    let binding = bindings.get(platform);
    if (!binding) {
      binding = load(platform);
      bindings.set(platform, binding);
    }
    return binding;
  };
}

const nativeMove = bindByPlatform((platform) => loadNativeRename(platform, "move"));
const nativeSwap = bindByPlatform((platform) => loadNativeRename(platform, "exchange"));
const nativeMoveAt = bindByPlatform(loadNativeRenameAt);

const WINDOWS_ERROR_NOT_SAME_DEVICE = 17;

function windowsMoveErrorCode(code: number): string {
  if (code === WINDOWS_ERROR_FILE_NOT_FOUND || code === WINDOWS_ERROR_PATH_NOT_FOUND)
    return "ENOENT";
  if (code === WINDOWS_ERROR_FILE_EXISTS || code === WINDOWS_ERROR_ALREADY_EXISTS) return "EEXIST";
  if (code === WINDOWS_ERROR_DIR_NOT_EMPTY) return "ENOTEMPTY";
  if (code === WINDOWS_ERROR_ACCESS_DENIED) return "EACCES";
  if (code === WINDOWS_ERROR_SHARING_VIOLATION) return "EBUSY";
  if (code === WINDOWS_ERROR_NOT_SAME_DEVICE) return "EXDEV";
  return "EIO";
}

function windowsRenameError(source: string, destination: string, win32Code: number) {
  const code = windowsMoveErrorCode(win32Code);
  return Object.assign(
    new Error(
      `atomic no-replace rename failed from ${source} to ${destination}: ${code} (Win32 error ${win32Code})`,
    ),
    { code, path: source, dest: destination, syscall: "rename", win32Code },
  );
}

function renameError(
  source: string,
  destination: string,
  errnoNames: Record<string, number>,
  errno: number,
) {
  return nativeError(
    `atomic no-replace rename failed from ${source} to ${destination}`,
    { path: source, dest: destination, syscall: "rename" },
    errnoNames,
    errno,
  );
}

function linuxRenameAt(libc: LibraryHandle, operation: string) {
  try {
    return libc.func(
      "int renameat2(int olddirfd, const char *source, int newdirfd, const char *destination, unsigned int flags)",
    );
  } catch (error) {
    throw unsupportedOperation(`the Linux C library does not expose renameat2 for ${operation}`, {
      cause: error,
    });
  }
}

// Linux resolves ordinary paths relative to AT_FDCWD. The two platforms
// agree on the swap flag but use different values for exclusive moves.
const AT_FDCWD = -100;
const RENAME_SWAP = 0x0000_0002;
const DARWIN_EXCLUSIVE = 0x0000_0004;
const LINUX_NOREPLACE = 0x0000_0001;

async function loadNativeRename(
  platform: NodeJS.Platform,
  operation: "move" | "exchange",
): Promise<NativeRename> {
  const exchange = operation === "exchange";
  if (platform !== "darwin" && platform !== "linux") {
    const label = exchange ? "atomic path exchange" : "atomic no-replace rename";
    throw unsupportedOperation(`${label} is unsupported on ${platform}`);
  }

  const { default: koffi } = await import("koffi");
  const libc = koffi.load(null);
  if (platform === "darwin") {
    const rename = libc.func(
      "int renamex_np(const char *source, const char *destination, unsigned int flags)",
    );
    const flags = exchange ? RENAME_SWAP : DARWIN_EXCLUSIVE;
    return (source, destination) => ({
      result: rename(source, destination, flags) as number,
      errno: koffi.errno(),
      errnoNames: koffi.os.errno,
    });
  }

  const rename = linuxRenameAt(libc, exchange ? "atomic path exchange" : "atomic no-replace moves");
  const flags = exchange ? RENAME_SWAP : LINUX_NOREPLACE;
  return (source, destination) => ({
    result: rename(AT_FDCWD, source, AT_FDCWD, destination, flags) as number,
    errno: koffi.errno(),
    errnoNames: koffi.os.errno,
  });
}

async function loadNativeRenameAt(platform: NodeJS.Platform): Promise<NativeRenameAt> {
  if (!["darwin", "linux"].includes(platform)) {
    throw unsupportedOperation(
      `atomic fd-relative no-replace rename is unsupported on ${platform}`,
    );
  }

  const { default: koffi } = await import("koffi");
  const libc = koffi.load(null);
  const rename =
    platform === "darwin"
      ? libc.func(
          "int renameatx_np(int sourceDirectoryFd, const char *source, int destinationDirectoryFd, const char *destination, unsigned int flags)",
        )
      : linuxRenameAt(libc, "fd-relative no-replace moves");
  const flags = platform === "darwin" ? DARWIN_EXCLUSIVE : LINUX_NOREPLACE;
  return (sourceDirectoryFd, source, destinationDirectoryFd, destination) => ({
    result: rename(sourceDirectoryFd, source, destinationDirectoryFd, destination, flags) as number,
    errno: koffi.errno(),
    errnoNames: koffi.os.errno,
  });
}

function checkRename(source: string, destination: string, result: RenameResult) {
  if (result.result !== 0) throw renameError(source, destination, result.errnoNames, result.errno);
}

export async function prepareRenameNoReplace(
  platform: NodeJS.Platform = process.platform,
): Promise<(source: string, destination: string) => Promise<void>> {
  if (platform === "win32") {
    // Load the Win32 binding up front so the move itself does not yield.
    const { preloadWindowsNative } = await import("./windows-native.js");
    await preloadWindowsNative();
    return async (source, destination) => {
      const moved = moveWindowsPathNoReplaceSync(source, destination);
      if (!moved.ok) throw windowsRenameError(source, destination, moved.win32Code);
    };
  }
  const rename = await nativeMove(platform);
  // Dispatch the prepared syscall before yielding to any other asynchronous work.
  return async (source, destination) => {
    checkRename(source, destination, rename(source, destination));
  };
}

export async function renameNoReplace(
  source: string,
  destination: string,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  const move = await prepareRenameNoReplace(platform);
  await move(source, destination);
}

export async function renameAtNoReplace(
  sourceDirectoryFd: number,
  source: string,
  destinationDirectoryFd: number,
  destination: string,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  const rename = await nativeMoveAt(platform);
  checkRename(
    source,
    destination,
    rename(sourceDirectoryFd, source, destinationDirectoryFd, destination),
  );
}

export async function exchangePaths(
  source: string,
  destination: string,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  const exchange = await nativeSwap(platform);
  checkRename(source, destination, exchange(source, destination));
}
