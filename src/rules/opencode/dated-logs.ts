import { parseLogTime } from "../log-time.js";

// OpenCode v1.4.4 packages/opencode/src/util/log.ts writes the UTC timestamp
// without colons or fractional seconds. Reject normalized dates like February 30.
export function openCodeLogTime(name: string): number | undefined {
  const parts = /^(\d{4}-\d\d-\d\dT)(\d\d)(\d\d)(\d\d)\.log$/u.exec(name);
  if (!parts) return undefined;
  return parseLogTime(`${parts[1]}${parts[2]}:${parts[3]}:${parts[4]}.000Z`);
}

// OpenCode keeps the newest ten by name. The cutoff must also work
// after the candidate has moved, when it no longer appears in the listing.
export const keepDatedLogs = 10;
export function newestDatedLogs(logs: readonly string[], now: number) {
  return logs
    .filter((name) => (openCodeLogTime(name) ?? Infinity) <= now)
    .sort()
    .slice(-keepDatedLogs);
}
