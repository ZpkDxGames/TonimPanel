// Local calendar grouping follows the operator's timezone, not UTC midnight.
export function localDay(value: number | string): string {
  const at = new Date(value);
  if (!Number.isFinite(at.getTime())) return 'unknown';
  return [at.getFullYear(), at.getMonth() + 1, at.getDate()].join('-');
}
const longDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
export function dayLabel(value: number | string, now = new Date()): string {
  const day = localDay(value);
  if (day === 'unknown') return 'Date unavailable';
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  return day === localDay(now.getTime()) ? 'Today' : day === localDay(yesterday.getTime()) ? 'Yesterday' : longDate.format(new Date(value));
}
// A player moving between servers may temporarily occur in two independent
// rosters. Stable player ID, rather than display name, deduplicates the count.
export function rosterSummary(rows: readonly { fresh: boolean; ids: readonly string[] }[]) {
  const unique = new Set(rows.flatMap(row => row.fresh ? row.ids : []));
  const reporting = rows.filter(row => row.fresh).length;
  return { count: unique.size, reporting, total: rows.length, complete: rows.length > 0 && reporting === rows.length };
}
