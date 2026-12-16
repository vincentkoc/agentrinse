import { sep } from "node:path";

export function gooseLogTime(relativePath: string): number | undefined {
  const [logs, component, day, name, extra] = relativePath.split(sep);
  if (logs !== "logs" || component !== "cli" || !day || !name || extra !== undefined)
    return undefined;
  const match = /^(\d{4})(\d\d)(\d\d)_(\d\d)(\d\d)(\d\d)\.log$/u.exec(name);
  if (!match || day !== `${match[1]}-${match[2]}-${match[3]}`) return undefined;
  const iso = `${day}T${match[4]}:${match[5]}:${match[6]}.000Z`;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== iso) return undefined;
  // Local timestamps carry no offset. Allow for UTC-12 so an old mtime
  // cannot qualify a file earlier than 30 days after its encoded time.
  return ms + 12 * 60 * 60 * 1000;
}
