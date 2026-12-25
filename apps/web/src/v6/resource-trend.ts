import { chartPaths, normalizePoints, type ChartPoint } from './orbit-chart-math';

export const RESOURCE_TREND_SECONDS = 15 * 60;

export function resourceTrend(points: readonly ChartPoint[], capacity: number | null, percent: boolean) {
  const rows = normalizePoints(points);
  const values = rows.flatMap(p => p.value === null ? [] : [p.value]);
  const peak = values.length ? Math.max(...values) : null;
  const max = percent ? 100 : Math.max(1, Number.isFinite(capacity) ? capacity ?? 0 : 0, peak ?? 0);
  const first = rows[0]?.at ?? 0;
  const last = rows.at(-1);
  const span = Math.max(1, (last?.at ?? first) - first);
  const coordinates = new Map(rows.flatMap(p => p.value === null || p.value > max ? [] : [[p.at, {
    x: rows.length === 1 ? 197 : 3 + 194 * (p.at - first) / span,
    y: 49 - 45 * p.value / max,
  }] as const]));
  const observedFirst = values[0];
  const observedLast = values.at(-1);
  // A latest marker requires a real latest sample, not a stale previous point.
  return {
    peak,
    count: values.length,
    maximum: max,
    delta: values.length >= 2 && observedFirst !== undefined && observedLast !== undefined ? observedLast - observedFirst : null,
    latest: last?.value !== null && last ? coordinates.get(last.at) : undefined,
    path: chartPaths(rows, coordinates, 49, 'linear'),
  };
}
