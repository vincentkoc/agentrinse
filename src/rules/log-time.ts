// Date.parse normalizes invalid calendar fields such as February 30 and 24:00.
// Require an exact round trip before using a log timestamp as evidence.
export function parseLogTime(iso: string): number | undefined {
  const time = Date.parse(iso);
  return Number.isFinite(time) && new Date(time).toISOString() === iso ? time : undefined;
}
