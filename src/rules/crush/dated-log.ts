// Crush uses lumberjack's default UTC backup format. Round-trip to reject
// normalized dates such as February 30 and 24:00.
export function crushLogTime(name: string): number | undefined {
  const match = /^crush-(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d\.\d{3})\.log$/u.exec(name);
  if (!match) return undefined;
  const iso = match[1] + ":" + match[2] + ":" + match[3] + "Z";
  const time = Date.parse(iso);
  return Number.isFinite(time) && new Date(time).toISOString() === iso ? time : undefined;
}
