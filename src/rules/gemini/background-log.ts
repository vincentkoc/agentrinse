export function geminiBackgroundPid(name: string): number | undefined {
  const pid = /^background-([1-9]\d{0,6})\.log$/u.exec(name)?.[1];
  return pid === undefined ? undefined : Number(pid);
}
