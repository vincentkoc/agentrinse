import { parseLogTime } from "../log-time.js";

// The updater writes UTC, so reject normalized dates and invalid clock fields.
export function deepAgentsUpdateTime(name: string): number | undefined {
  const parts = /^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)-update\.log$/u.exec(name);
  if (!parts) return undefined;
  return parseLogTime(
    `${parts[1]}-${parts[2]}-${parts[3]}T${parts[4]}:${parts[5]}:${parts[6]}.000Z`,
  );
}
