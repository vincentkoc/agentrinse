export function hasContinueHeader(prefix: string): boolean {
  const match =
    /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d\.\d{3}) \[[a-f0-9]{8}\] \[(?:error|warn|info|http|verbose|debug|silly)\]: /u.exec(
      prefix,
    );
  if (!match) return false;
  // The CLI prints local time. Use UTC only to validate the calendar fields.
  const iso = `${match[1]}T${match[2]}Z`;
  const time = Date.parse(iso);
  return Number.isFinite(time) && new Date(time).toISOString() === iso;
}
