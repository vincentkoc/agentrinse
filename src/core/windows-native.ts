import { win32 } from "node:path";

import { unsupportedOperation } from "./native-error.js";

// Minimal Win32 surface used by native Windows cleanup. Bindings load lazily so
// importing this module never touches Windows libraries on other platforms.

type NativeFunction = (...args: unknown[]) => unknown;

export const WINDOWS_FILE_ATTRIBUTE_DIRECTORY = 0x0000_0010;
const FILE_ATTRIBUTE_REPARSE_POINT = 0x0000_0400;
const INVALID_FILE_ATTRIBUTES = 0xffff_ffff;

const GENERIC_READ = 0x8000_0000;
const GENERIC_WRITE = 0x4000_0000;
const FILE_SHARE_READ = 0x0000_0001;
const FILE_SHARE_WRITE = 0x0000_0002;
const FILE_SHARE_DELETE = 0x0000_0004;
const OPEN_EXISTING = 3;
const OPEN_ALWAYS = 4;
const FILE_ATTRIBUTE_NORMAL = 0x0000_0080;
const FILE_FLAG_BACKUP_SEMANTICS = 0x0200_0000;
const FILE_FLAG_OPEN_REPARSE_POINT = 0x0020_0000;
const FSCTL_GET_REPARSE_POINT = 0x0009_00a8;
const MAXIMUM_REPARSE_DATA_BUFFER_SIZE = 16 * 1024;
const ERROR_NO_MORE_FILES = 18;
const STILL_ACTIVE = 259;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x0000_1000;

export const WINDOWS_ERROR_FILE_NOT_FOUND = 2;
export const WINDOWS_ERROR_PATH_NOT_FOUND = 3;
export const WINDOWS_ERROR_ACCESS_DENIED = 5;
export const WINDOWS_ERROR_SHARING_VIOLATION = 32;
export const WINDOWS_ERROR_FILE_EXISTS = 80;
export const WINDOWS_ERROR_DIR_NOT_EMPTY = 145;
export const WINDOWS_ERROR_ALREADY_EXISTS = 183;
export const WINDOWS_ERROR_INVALID_PARAMETER = 87;
export const WINDOWS_ERROR_MORE_DATA = 234;
const ERROR_NOT_A_REPARSE_POINT = 4390;

// Name-surrogate reparse tags redirect path lookup: symlinks, junctions, and mount points.
const REPARSE_TAG_NAME_SURROGATE = 0x2000_0000;

export type WindowsReparseKind =
  | { kind: "none" }
  | { kind: "name-surrogate"; tag: number }
  | { kind: "other-reparse"; tag: number }
  | { kind: "missing" }
  | { kind: "unknown"; reason: string };

type Bindings = Record<
  | "getLastError"
  | "getFileAttributes"
  | "createFile"
  | "closeHandle"
  | "deviceIoControl"
  | "removeDirectory"
  | "deleteFile"
  | "setFileAttributes"
  | "moveFile"
  | "findFirstVolume"
  | "findNextVolume"
  | "findVolumeClose"
  | "getVolumePathNames"
  | "openProcess"
  | "getProcessTimes"
  | "getExitCodeProcess"
  | "rmStartSession"
  | "rmEndSession"
  | "rmRegisterResources"
  | "rmGetList",
  NativeFunction
>;

let bindings: Promise<Bindings> | undefined;

async function loadBindings(): Promise<Bindings> {
  if (process.platform !== "win32") {
    throw unsupportedOperation(`Win32 APIs are unavailable on ${process.platform}`);
  }
  const { default: koffi } = await import("koffi");
  const kernel32 = koffi.load("kernel32.dll");
  const restartManager = koffi.load("rstrtmgr.dll");
  koffi.struct("AGENTRINSE_FILETIME", {
    dwLowDateTime: "uint32_t",
    dwHighDateTime: "uint32_t",
  });
  return {
    getLastError: kernel32.func("uint32_t __stdcall GetLastError()"),
    getFileAttributes: kernel32.func("uint32_t __stdcall GetFileAttributesW(const char16_t *path)"),
    createFile: kernel32.func(
      "intptr_t __stdcall CreateFileW(const char16_t *path, uint32_t access, uint32_t share, void *security, uint32_t disposition, uint32_t flags, intptr_t template)",
    ),
    closeHandle: kernel32.func("bool __stdcall CloseHandle(intptr_t handle)"),
    deviceIoControl: kernel32.func(
      "bool __stdcall DeviceIoControl(intptr_t handle, uint32_t code, void *inBuffer, uint32_t inSize, _Out_ uint8_t *outBuffer, uint32_t outSize, _Out_ uint32_t *returned, void *overlapped)",
    ),
    removeDirectory: kernel32.func("bool __stdcall RemoveDirectoryW(const char16_t *path)"),
    setFileAttributes: kernel32.func(
      "bool __stdcall SetFileAttributesW(const char16_t *path, uint32_t attributes)",
    ),
    deleteFile: kernel32.func("bool __stdcall DeleteFileW(const char16_t *path)"),
    moveFile: kernel32.func(
      "bool __stdcall MoveFileExW(const char16_t *source, const char16_t *destination, uint32_t flags)",
    ),
    findFirstVolume: kernel32.func(
      "intptr_t __stdcall FindFirstVolumeW(_Out_ char16_t *name, uint32_t length)",
    ),
    findNextVolume: kernel32.func(
      "bool __stdcall FindNextVolumeW(intptr_t handle, _Out_ char16_t *name, uint32_t length)",
    ),
    findVolumeClose: kernel32.func("bool __stdcall FindVolumeClose(intptr_t handle)"),
    getVolumePathNames: kernel32.func(
      "bool __stdcall GetVolumePathNamesForVolumeNameW(const char16_t *volume, _Out_ char16_t *paths, uint32_t length, _Out_ uint32_t *returned)",
    ),
    openProcess: kernel32.func(
      "intptr_t __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)",
    ),
    getProcessTimes: kernel32.func(
      "bool __stdcall GetProcessTimes(intptr_t handle, _Out_ AGENTRINSE_FILETIME *creation, _Out_ AGENTRINSE_FILETIME *exit, _Out_ AGENTRINSE_FILETIME *kernel, _Out_ AGENTRINSE_FILETIME *user)",
    ),
    getExitCodeProcess: kernel32.func(
      "bool __stdcall GetExitCodeProcess(intptr_t handle, _Out_ uint32_t *exitCode)",
    ),
    rmStartSession: restartManager.func(
      "uint32_t __stdcall RmStartSession(_Out_ uint32_t *session, uint32_t flags, _Out_ char16_t *key)",
    ),
    rmEndSession: restartManager.func("uint32_t __stdcall RmEndSession(uint32_t session)"),
    rmRegisterResources: restartManager.func(
      "uint32_t __stdcall RmRegisterResources(uint32_t session, uint32_t fileCount, const char16_t **files, uint32_t applicationCount, void *applications, uint32_t serviceCount, void *services)",
    ),
    rmGetList: restartManager.func(
      "uint32_t __stdcall RmGetList(uint32_t session, _Inout_ uint32_t *needed, _Inout_ uint32_t *count, _Out_ uint8_t *info, _Inout_ uint32_t *rebootReasons)",
    ),
  };
}

export function preloadWindowsNative(): Promise<unknown> {
  return native();
}

async function native(): Promise<Bindings> {
  bindings ??= loadBindings().catch((error: unknown) => {
    bindings = undefined;
    throw error;
  });
  loaded = await bindings;
  return bindings;
}

function isInvalidHandle(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  const handle = typeof value === "bigint" ? value : BigInt(Number(value));
  return (
    handle === 0n || handle === -1n || handle === 0xffff_ffffn || handle === 0xffff_ffff_ffff_ffffn
  );
}

/** Converts a path to the extended-length form so long paths and trailing dots survive unchanged. */
export function toExtendedWindowsPath(path: string): string {
  const resolved = win32.resolve(path);
  if (resolved.startsWith("\\\\?\\")) return resolved;
  if (resolved.startsWith("\\\\")) return `\\\\?\\UNC\\${resolved.slice(2)}`;
  return `\\\\?\\${resolved}`;
}

export class WindowsNativeError extends Error {
  override readonly name = "WindowsNativeError";
  constructor(
    message: string,
    readonly win32Code: number,
  ) {
    super(`${message} (Win32 error ${win32Code})`);
  }
}

export async function readWindowsReparseKind(path: string): Promise<WindowsReparseKind> {
  const api = await native();
  const nativePath = toExtendedWindowsPath(path);
  const attributes = api.getFileAttributes(nativePath) as number;
  if (attributes === INVALID_FILE_ATTRIBUTES) {
    const code = api.getLastError() as number;
    if (code === WINDOWS_ERROR_FILE_NOT_FOUND || code === WINDOWS_ERROR_PATH_NOT_FOUND) {
      return { kind: "missing" };
    }
    return { kind: "unknown", reason: `GetFileAttributesW failed with Win32 error ${code}` };
  }
  if ((attributes & FILE_ATTRIBUTE_REPARSE_POINT) === 0) return { kind: "none" };

  const handle = api.createFile(
    nativePath,
    0,
    FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
    null,
    OPEN_EXISTING,
    FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
    0,
  );
  if (isInvalidHandle(handle)) {
    return {
      kind: "unknown",
      reason: `could not open reparse point (Win32 error ${api.getLastError() as number})`,
    };
  }
  try {
    const buffer = Buffer.alloc(MAXIMUM_REPARSE_DATA_BUFFER_SIZE);
    const returned = [0];
    const ok = api.deviceIoControl(
      handle,
      FSCTL_GET_REPARSE_POINT,
      null,
      0,
      buffer,
      buffer.length,
      returned,
      null,
    ) as boolean;
    if (!ok) {
      const code = api.getLastError() as number;
      if (code === ERROR_NOT_A_REPARSE_POINT) return { kind: "none" };
      return {
        kind: "unknown",
        reason: `FSCTL_GET_REPARSE_POINT failed with Win32 error ${code}`,
      };
    }
    const tag = buffer.readUInt32LE(0);
    return (tag & REPARSE_TAG_NAME_SURROGATE) !== 0
      ? { kind: "name-surrogate", tag }
      : { kind: "other-reparse", tag };
  } finally {
    api.closeHandle(handle);
  }
}

export async function windowsEntryIsDirectory(path: string): Promise<boolean | undefined> {
  const api = await native();
  const attributes = api.getFileAttributes(toExtendedWindowsPath(path)) as number;
  if (attributes === INVALID_FILE_ATTRIBUTES) {
    const code = api.getLastError() as number;
    // Only confirmed absence counts as gone; any other failure must fail closed.
    if (code === WINDOWS_ERROR_FILE_NOT_FOUND || code === WINDOWS_ERROR_PATH_NOT_FOUND) {
      return undefined;
    }
    throw new WindowsNativeError("could not classify " + path, code);
  }
  return (attributes & WINDOWS_FILE_ATTRIBUTE_DIRECTORY) !== 0;
}

/** Removes a directory entry (junction, mount point, directory symlink, or empty directory) without touching any target. */
export async function removeWindowsDirectoryEntry(path: string): Promise<void> {
  const api = await native();
  if (!(api.removeDirectory(toExtendedWindowsPath(path)) as boolean)) {
    throw new WindowsNativeError(
      `could not remove directory ${path}`,
      api.getLastError() as number,
    );
  }
}

/** Removes a file, including a file symlink, without touching any link target. */
export async function removeWindowsFileEntry(path: string): Promise<void> {
  const api = await native();
  if (!(api.deleteFile(toExtendedWindowsPath(path)) as boolean)) {
    throw new WindowsNativeError(`could not remove file ${path}`, api.getLastError() as number);
  }
}

const FILE_ATTRIBUTE_READONLY = 0x0000_0001;

/** Clears the read-only attribute on the entry itself; reparse points are opened as links, not followed. */
export async function clearWindowsReadOnlyAttribute(path: string): Promise<void> {
  const api = await native();
  const nativePath = toExtendedWindowsPath(path);
  const attributes = api.getFileAttributes(nativePath) as number;
  if (attributes === INVALID_FILE_ATTRIBUTES) return;
  if ((attributes & FILE_ATTRIBUTE_READONLY) === 0) return;
  const next = (attributes & ~FILE_ATTRIBUTE_READONLY) >>> 0;
  if (!(api.setFileAttributes(nativePath, next === 0 ? FILE_ATTRIBUTE_NORMAL : next) as boolean)) {
    throw new WindowsNativeError(
      `could not clear the read-only attribute on ${path}`,
      api.getLastError() as number,
    );
  }
}

export type WindowsMoveResult = { ok: true } | { ok: false; win32Code: number };

/** MoveFileExW with no flags: never replaces an existing destination and never copies across volumes. */
let loaded: Bindings | undefined;

export function moveWindowsPathNoReplaceSync(
  source: string,
  destination: string,
): WindowsMoveResult {
  const api = loaded;
  if (api === undefined) {
    throw unsupportedOperation("Win32 rename binding is not loaded");
  }
  const ok = api.moveFile(
    toExtendedWindowsPath(source),
    toExtendedWindowsPath(destination),
    0,
  ) as boolean;
  return ok ? { ok: true } : { ok: false, win32Code: api.getLastError() as number };
}

export async function moveWindowsPathNoReplace(
  source: string,
  destination: string,
): Promise<WindowsMoveResult> {
  loaded = await native();
  return moveWindowsPathNoReplaceSync(source, destination);
}

export type WindowsExclusiveFile = { release(): Promise<void> };

/** Opens a file with no sharing, which the kernel releases if the process exits. */
export async function openWindowsExclusiveFile(
  path: string,
): Promise<WindowsExclusiveFile | { busy: true } | { error: WindowsNativeError }> {
  const api = await native();
  const handle = api.createFile(
    toExtendedWindowsPath(path),
    GENERIC_READ | GENERIC_WRITE,
    0,
    null,
    OPEN_ALWAYS,
    FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT,
    0,
  );
  if (isInvalidHandle(handle)) {
    const code = api.getLastError() as number;
    if (code === WINDOWS_ERROR_SHARING_VIOLATION) return { busy: true };
    return { error: new WindowsNativeError(`could not open ${path} exclusively`, code) };
  }
  let released = false;
  return {
    async release() {
      if (released) return;
      released = true;
      api.closeHandle(handle);
    },
  };
}

export type WindowsDirectoryGuard = { close(): Promise<void> };

/**
 * Opens a directory without FILE_SHARE_DELETE, so it cannot be renamed or
 * replaced by a junction while the handle is held. Fails if the path is a
 * reparse point or cannot be pinned.
 */
export async function pinWindowsDirectory(path: string): Promise<WindowsDirectoryGuard> {
  const api = await native();
  const kind = await readWindowsReparseKind(path);
  if (kind.kind !== "none") {
    throw new WindowsNativeError(`refusing to pin ${path} because it is not a real directory`, 0);
  }
  const handle = api.createFile(
    toExtendedWindowsPath(path),
    GENERIC_READ,
    FILE_SHARE_READ | FILE_SHARE_WRITE,
    null,
    OPEN_EXISTING,
    FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
    0,
  );
  if (isInvalidHandle(handle)) {
    throw new WindowsNativeError(`could not pin directory ${path}`, api.getLastError() as number);
  }
  let closed = false;
  return {
    async close() {
      if (closed) return;
      closed = true;
      api.closeHandle(handle);
    },
  };
}

/** Returns whether the entry itself is read-only. Unknown state counts as read-only. */
export async function windowsEntryIsReadOnly(path: string): Promise<boolean> {
  const api = await native();
  const attributes = api.getFileAttributes(toExtendedWindowsPath(path)) as number;
  if (attributes === INVALID_FILE_ATTRIBUTES) return true;
  return (attributes & FILE_ATTRIBUTE_READONLY) !== 0;
}

/** Returns the link count of a file, or undefined when it cannot be read. */
export async function readWindowsLinkCount(path: string): Promise<number | undefined> {
  const { lstat } = await import("node:fs/promises");
  try {
    return (await lstat(path)).nlink;
  } catch {
    return undefined;
  }
}

export type WindowsDirectoryUse = "free" | "busy" | "unknown";

/**
 * Checks whether a directory can be opened with no sharing. Windows refuses with
 * a sharing violation while any other handle to the directory is open, including
 * a process whose current directory is that directory, whatever share mode that
 * handle used.
 */
export async function probeWindowsDirectoryDeleteAccess(
  path: string,
): Promise<WindowsDirectoryUse> {
  const api = await native();
  const handle = api.createFile(
    toExtendedWindowsPath(path),
    GENERIC_READ,
    0, // no sharing: any other open handle, including one that shares delete, conflicts
    null,
    OPEN_EXISTING,
    FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
    0,
  );
  if (isInvalidHandle(handle)) {
    const code = api.getLastError() as number;
    return code === WINDOWS_ERROR_SHARING_VIOLATION ? "busy" : "unknown";
  }
  api.closeHandle(handle);
  return "free";
}

export type WindowsProcessStart =
  | { status: "alive"; created: string }
  | { status: "dead" }
  | { status: "unknown"; reason: string };

export async function readWindowsProcessStart(pid: number): Promise<WindowsProcessStart> {
  const api = await native();
  const handle = api.openProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
  if (isInvalidHandle(handle)) {
    const code = api.getLastError() as number;
    if (code === WINDOWS_ERROR_INVALID_PARAMETER) return { status: "dead" };
    return { status: "unknown", reason: `OpenProcess failed with Win32 error ${code}` };
  }
  try {
    const exitCode = [0];
    if ((api.getExitCodeProcess(handle, exitCode) as boolean) && exitCode[0] !== STILL_ACTIVE) {
      return { status: "dead" };
    }
    const creation: Record<string, number> = {};
    const exit: Record<string, number> = {};
    const kernel: Record<string, number> = {};
    const user: Record<string, number> = {};
    if (!(api.getProcessTimes(handle, creation, exit, kernel, user) as boolean)) {
      return {
        status: "unknown",
        reason: `GetProcessTimes failed with Win32 error ${api.getLastError() as number}`,
      };
    }
    return {
      status: "alive",
      created: `${creation.dwHighDateTime ?? 0}:${creation.dwLowDateTime ?? 0}`,
    };
  } finally {
    api.closeHandle(handle);
  }
}

export type WindowsVolumePaths =
  | { status: "complete"; paths: string[] }
  | { status: "unknown"; reason: string };

function decodeMultiString(buffer: Buffer, bytes: number): string[] {
  return buffer
    .toString("utf16le", 0, Math.min(bytes, buffer.length))
    .split("\u0000")
    .filter((value) => value !== "");
}

/** Lists every mounted path of every volume, including drive letters and NTFS directory mount points. */
export async function listWindowsVolumePaths(): Promise<WindowsVolumePaths> {
  const api = await native();
  const volumes: string[] = [];
  const nameBuffer = Buffer.alloc(1024 * 2);
  const search = api.findFirstVolume(nameBuffer, 1024);
  if (isInvalidHandle(search)) {
    return {
      status: "unknown",
      reason: `FindFirstVolumeW failed with Win32 error ${api.getLastError() as number}`,
    };
  }
  try {
    volumes.push(nameBuffer.toString("utf16le").split("\u0000")[0] ?? "");
    for (;;) {
      nameBuffer.fill(0);
      if (!(api.findNextVolume(search, nameBuffer, 1024) as boolean)) {
        const code = api.getLastError() as number;
        if (code === ERROR_NO_MORE_FILES) break;
        return { status: "unknown", reason: `FindNextVolumeW failed with Win32 error ${code}` };
      }
      volumes.push(nameBuffer.toString("utf16le").split("\u0000")[0] ?? "");
    }
  } finally {
    api.findVolumeClose(search);
  }

  const paths: string[] = [];
  for (const volume of volumes) {
    if (volume === "") continue;
    let length = 1024;
    let listed = false;
    for (let attempt = 0; attempt < 4 && !listed; attempt += 1) {
      const buffer = Buffer.alloc(length * 2);
      const returned = [0];
      if (api.getVolumePathNames(volume, buffer, length, returned) as boolean) {
        paths.push(...decodeMultiString(buffer, (returned[0] ?? 0) * 2));
        listed = true;
        break;
      }
      const code = api.getLastError() as number;
      if (code !== WINDOWS_ERROR_MORE_DATA) {
        return {
          status: "unknown",
          reason: `GetVolumePathNamesForVolumeNameW failed with Win32 error ${code}`,
        };
      }
      length = Math.max(length * 2, returned[0] ?? 0);
    }
    if (!listed) return { status: "unknown", reason: "volume path list kept growing" };
  }
  return { status: "complete", paths };
}

export type WindowsRestartManagerResult =
  | { status: "complete"; pids: number[] }
  | { status: "unknown"; reason: string };

// RM_PROCESS_INFO: RM_UNIQUE_PROCESS (DWORD + FILETIME), WCHAR[256], WCHAR[64],
// RM_APP_TYPE, ULONG, DWORD, BOOL.
const RM_PROCESS_INFO_SIZE = 4 + 8 + 256 * 2 + 64 * 2 + 4 + 4 + 4 + 4;

/** Uses the Restart Manager to list processes that hold any of the given files or directories open. */
export async function listWindowsResourceHolders(
  paths: readonly string[],
  expired: () => boolean = () => false,
): Promise<WindowsRestartManagerResult> {
  const api = await native();
  const session = [0];
  const key = Buffer.alloc(33 * 2);
  const started = api.rmStartSession(session, 0, key) as number;
  if (started !== 0) {
    return { status: "unknown", reason: `RmStartSession failed with Win32 error ${started}` };
  }
  const handle = session[0] ?? 0;
  try {
    const batchSize = 256;
    for (let index = 0; index < paths.length; index += batchSize) {
      if (expired()) return { status: "unknown", reason: "Restart Manager scan timed out" };
      const batch = paths.slice(index, index + batchSize);
      const registered = api.rmRegisterResources(
        handle,
        batch.length,
        batch,
        0,
        null,
        0,
        null,
      ) as number;
      if (registered !== 0) {
        return {
          status: "unknown",
          reason: `RmRegisterResources failed with Win32 error ${registered}`,
        };
      }
    }
    let capacity = 16;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      if (expired()) return { status: "unknown", reason: "Restart Manager scan timed out" };
      const needed = [0];
      const count = [capacity];
      const reasons = [0];
      const info = Buffer.alloc(capacity * RM_PROCESS_INFO_SIZE);
      const result = api.rmGetList(handle, needed, count, info, reasons) as number;
      if (result === WINDOWS_ERROR_MORE_DATA) {
        capacity = Math.max((needed[0] ?? 0) + 8, capacity * 2);
        continue;
      }
      if (result !== 0) {
        return { status: "unknown", reason: `RmGetList failed with Win32 error ${result}` };
      }
      const pids: number[] = [];
      const found = Math.min(count[0] ?? 0, capacity);
      for (let index = 0; index < found; index += 1) {
        pids.push(info.readUInt32LE(index * RM_PROCESS_INFO_SIZE));
      }
      return { status: "complete", pids };
    }
    return { status: "unknown", reason: "Restart Manager process list kept growing" };
  } finally {
    api.rmEndSession(handle);
  }
}
