import { nativeError, unsupportedOperation } from "./native-error.js";

type NativeRename = (
  source: string,
  destination: string,
) => {
  result: number;
  errno: number;
  errnoNames: Record<string, number>;
};

type NativeRenameAt = (
  sourceDirectoryFd: number,
  source: string,
  destinationDirectoryFd: number,
  destination: string,
) => {
  result: number;
  errno: number;
  errnoNames: Record<string, number>;
};

const nativeRenamePromises = new Map<NodeJS.Platform, Promise<NativeRename>>();
const nativeExchangePromises = new Map<NodeJS.Platform, Promise<NativeRename>>();
const nativeRenameAtPromises = new Map<NodeJS.Platform, Promise<NativeRenameAt>>();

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

async function loadNativeRename(platform: NodeJS.Platform): Promise<NativeRename> {
  if (!["darwin", "linux"].includes(platform)) {
    throw unsupportedOperation(`atomic no-replace rename is unsupported on ${platform}`);
  }

  const { default: koffi } = await import("koffi");
  const libc = koffi.load(null);
  if (platform === "darwin") {
    const renameExclusive = libc.func(
      "int renamex_np(const char *source, const char *destination, unsigned int flags)",
    );
    return (source, destination) => ({
      result: renameExclusive(source, destination, 0x0000_0004) as number,
      errno: koffi.errno(),
      errnoNames: koffi.os.errno,
    });
  }

  let renameNoReplace: ReturnType<typeof libc.func>;
  try {
    renameNoReplace = libc.func(
      "int renameat2(int olddirfd, const char *source, int newdirfd, const char *destination, unsigned int flags)",
    );
  } catch (error) {
    throw unsupportedOperation(
      "the Linux C library does not expose renameat2 for atomic no-replace moves",
      { cause: error },
    );
  }
  return (source, destination) => ({
    result: renameNoReplace(-100, source, -100, destination, 0x0000_0001) as number,
    errno: koffi.errno(),
    errnoNames: koffi.os.errno,
  });
}

async function loadNativeExchange(platform: NodeJS.Platform): Promise<NativeRename> {
  if (!["darwin", "linux"].includes(platform)) {
    throw unsupportedOperation(`atomic path exchange is unsupported on ${platform}`);
  }

  const { default: koffi } = await import("koffi");
  const libc = koffi.load(null);
  if (platform === "darwin") {
    const renameSwap = libc.func(
      "int renamex_np(const char *source, const char *destination, unsigned int flags)",
    );
    return (source, destination) => ({
      result: renameSwap(source, destination, 0x0000_0002) as number,
      errno: koffi.errno(),
      errnoNames: koffi.os.errno,
    });
  }

  let renameExchange: ReturnType<typeof libc.func>;
  try {
    renameExchange = libc.func(
      "int renameat2(int olddirfd, const char *source, int newdirfd, const char *destination, unsigned int flags)",
    );
  } catch (error) {
    throw unsupportedOperation(
      "the Linux C library does not expose renameat2 for atomic path exchange",
      { cause: error },
    );
  }
  return (source, destination) => ({
    result: renameExchange(-100, source, -100, destination, 0x0000_0002) as number,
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
  if (platform === "darwin") {
    const renameExclusive = libc.func(
      "int renameatx_np(int sourceDirectoryFd, const char *source, int destinationDirectoryFd, const char *destination, unsigned int flags)",
    );
    return (sourceDirectoryFd, source, destinationDirectoryFd, destination) => ({
      result: renameExclusive(
        sourceDirectoryFd,
        source,
        destinationDirectoryFd,
        destination,
        0x0000_0004,
      ) as number,
      errno: koffi.errno(),
      errnoNames: koffi.os.errno,
    });
  }

  let renameNoReplace: ReturnType<typeof libc.func>;
  try {
    renameNoReplace = libc.func(
      "int renameat2(int sourceDirectoryFd, const char *source, int destinationDirectoryFd, const char *destination, unsigned int flags)",
    );
  } catch (error) {
    throw unsupportedOperation(
      "the Linux C library does not expose renameat2 for fd-relative no-replace moves",
      { cause: error },
    );
  }
  return (sourceDirectoryFd, source, destinationDirectoryFd, destination) => ({
    result: renameNoReplace(
      sourceDirectoryFd,
      source,
      destinationDirectoryFd,
      destination,
      0x0000_0001,
    ) as number,
    errno: koffi.errno(),
    errnoNames: koffi.os.errno,
  });
}

export async function prepareRenameNoReplace(
  platform: NodeJS.Platform = process.platform,
): Promise<(source: string, destination: string) => Promise<void>> {
  let nativeRenamePromise = nativeRenamePromises.get(platform);
  if (nativeRenamePromise === undefined) {
    nativeRenamePromise = loadNativeRename(platform);
    nativeRenamePromises.set(platform, nativeRenamePromise);
  }
  const nativeRename = await nativeRenamePromise;
  // Dispatch the prepared syscall before yielding to any other asynchronous work.
  return async (source, destination) => {
    const result = nativeRename(source, destination);
    if (result.result !== 0) {
      throw renameError(source, destination, result.errnoNames, result.errno);
    }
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
  let nativeRenameAtPromise = nativeRenameAtPromises.get(platform);
  if (nativeRenameAtPromise === undefined) {
    nativeRenameAtPromise = loadNativeRenameAt(platform);
    nativeRenameAtPromises.set(platform, nativeRenameAtPromise);
  }
  const nativeRenameAt = await nativeRenameAtPromise;
  const result = nativeRenameAt(sourceDirectoryFd, source, destinationDirectoryFd, destination);
  if (result.result !== 0) {
    throw renameError(source, destination, result.errnoNames, result.errno);
  }
}

export async function exchangePaths(
  source: string,
  destination: string,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  let nativeExchangePromise = nativeExchangePromises.get(platform);
  if (nativeExchangePromise === undefined) {
    nativeExchangePromise = loadNativeExchange(platform);
    nativeExchangePromises.set(platform, nativeExchangePromise);
  }
  const nativeExchange = await nativeExchangePromise;
  const result = nativeExchange(source, destination);
  if (result.result !== 0) {
    throw renameError(source, destination, result.errnoNames, result.errno);
  }
}
