export function nativeError(
  message: string,
  operation: { path: string; dest?: string; syscall: string },
  errnoNames: Record<string, number>,
  errno: number,
) {
  const code = Object.entries(errnoNames).find(([, value]) => value === errno)?.[0] ?? "EIO";
  return Object.assign(new Error(`${message}: ${code}`), { code, errno, ...operation });
}

export function unsupportedOperation(message: string, options?: ErrorOptions) {
  return Object.assign(new Error(message, options), { code: "ENOTSUP" });
}
