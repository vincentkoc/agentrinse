// dsh escapes the colons in toISOString() and appends a randomUUID().
export function dshReportTime(name: string) {
  const match =
    /^startup-(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2}\.\d{3}Z)-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.log$/u.exec(
      name,
    );
  if (!match) return undefined;
  const iso = match[1] + ":" + match[2] + ":" + match[3];
  const time = Date.parse(iso);
  return Number.isFinite(time) && new Date(time).toISOString() === iso ? time : undefined;
}
