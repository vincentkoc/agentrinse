export function ompLog(name: string) {
  const parts = /^omp\.(\d{4}-\d\d-\d\d)\.([1-9]\d{0,6})\.log(?:\.[1-9]\d{0,8})?$/u.exec(name);
  if (!parts) return undefined;
  const iso = parts[1] + "T00:00:00.000Z";
  const date = Date.parse(iso);
  const pid = Number(parts[2]);
  if (!Number.isFinite(date) || new Date(date).toISOString() !== iso || pid > 4194304)
    return undefined;
  // Local calendar days can end 36 hours after midnight UTC in UTC-12.
  return { pid, dayEnd: date + 36 * 60 * 60 * 1000 };
}
