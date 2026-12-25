import { plotWindow } from './fixtures';
import type { Snapshot } from './fixtures';
import type { ChartPoint } from './orbit-chart-math';

const minute = 60_000;
export const WINDOWS = [
  { id: '30s', label: '30s', interval: 1000, ms: 30000 },
  { id: '1min', label: '1 min', interval: 2000, ms: minute },
  { id: '5min', label: '5 min', interval: 5000, ms: 5 * minute },
  { id: '30min', label: '30 min', interval: 15000, ms: 30 * minute },
] as const;
export type VpsWindow = (typeof WINDOWS)[number];
export const CAPACITY = { vcpus: 4, ramGiB: 24, diskGiB: 160, swapGiB: 4 };
export type VpsKey =
  'cpu' | 'load' | 'memory' | 'disk' | 'diskRead' | 'diskWrite' | 'networkRx' | 'networkTx';
type Row = { at: number } & Record<VpsKey, number | null>;
const round = (value: number) => Math.round(value * 100) / 100;
const positive = (value: number) => round(Math.max(0, value));
function seed(at: number): Row {
  const t = at / minute;
  const signal = Math.sin(t / 7.5) + Math.cos(t / 31) * 0.52;
  const event = (Math.sin(t / 19) + 1) ** 4;
  const diskWave = Math.min(86, Math.max(58, 68 + Math.sin(t / 106) * 3 + Math.sin(t / 59) * 1.4));
  return {
    at,
    cpu: round(40 + signal * 12 + event * 0.75),
    load: positive(1.5 + signal * 0.28 + event * 0.054),
    memory: positive(10.55 + Math.sin(t / 35) * 0.87 + Math.cos(t / 12) * 0.24),
    disk: round(diskWave),
    diskRead: positive(0.9 + Math.sin(t / 9) * 0.48 + event * 0.16),
    diskWrite: positive(1.1 + Math.cos(t / 11) * 0.61 + event * 0.22),
    networkRx: positive(2.15 + signal * 0.52 + event * 0.066),
    networkTx: positive(1.55 + Math.cos(t / 13) * 0.45 + event * 0.034),
  };
}
export function hostWindow(snapshot: Snapshot, window: VpsWindow): Row[] {
  const to = snapshot.updatedAt;
  const latest = seed(to);
  const start = to - window.ms;
  const first = Math.ceil(start / window.interval) * window.interval;
  const recentLoad = seed(to - minute).load ?? 0;
  const shortHistory = plotWindow(snapshot.history, to, window.ms / 1000).filter((p) => p.at < to);
  const firstActual = shortHistory[0];
  const match = firstActual ? seed(firstActual.at) : null;
  const split = (network: number | null, at: number) => {
    const share = 0.59 + Math.sin(at / minute / 8) * 0.055;
    return network === null
      ? { networkRx: null, networkTx: null }
      : { networkRx: round(network * share), networkTx: round(network * (1 - share)) };
  };
  const rows = new Map<number, Row>();
  const cutoff = firstActual?.at ?? to;
  for (let at = first; at < cutoff; at += window.interval) {
    const row = seed(at);
    // Smooth the transition into the actual shared preview history without interleaving two sources.
    const bridge = firstActual && match ? 1 / (1 + (cutoff - at) / (8 * minute)) : 0;
    const cpu = positive(
      (row.cpu ?? 0) + bridge * ((firstActual?.cpu ?? match?.cpu ?? 0) - (match?.cpu ?? 0)),
    );
    const memory = positive(
      (row.memory ?? 0) + bridge * ((firstActual?.memory ?? match?.memory ?? 0) - (match?.memory ?? 0)),
    );
    const aggregate = (row.networkRx ?? 0) + (row.networkTx ?? 0);
    const matchAggregate = (match?.networkRx ?? 0) + (match?.networkTx ?? 0);
    const network = positive(
      aggregate + bridge * ((firstActual?.network ?? matchAggregate) - matchAggregate),
    );
    rows.set(at, { ...row, cpu, memory, ...split(network, at) });
  }
  // The recent window shares the actual demo data with Overview. It does not
  // alternate that history with independently generated host readings.
  for (const point of shortHistory)
    rows.set(point.at, {
      ...seed(point.at),
      cpu: point.cpu,
      memory: point.memory,
      ...split(point.network, point.at),
    });
  // Preserve unavailable directional counters independently of aggregate network.
  // Fixed five-minute timestamps keep outages in the same place as the display advances.
  for (const [at, row] of rows)
    if (Math.floor(at / (5 * minute)) % 7 === 1) {
      rows.set(at, { ...row, networkRx: null, networkTx: null });
    }
  if (!Array.from(rows.values()).some((r) => r.networkRx === null)) {
    const marks = Array.from(rows.values()).filter((r) => r.at < to - 2 * minute);
    const gap = marks.find((r) => Math.floor(r.at / minute) % 4 === 2) ?? marks.at(0);
    if (gap) rows.set(gap.at, { ...gap, networkRx: null, networkTx: null });
  }
  const share = 0.59 + Math.sin(to / minute / 8) * 0.055;
  rows.set(to, {
    ...latest,
    cpu: snapshot.host.cpu,
    memory: snapshot.host.memory,
    disk: snapshot.host.disk,
    load: round(recentLoad * 0.6 + (snapshot.host.cpu / 100) * CAPACITY.vcpus * 0.4),
    networkRx: round(snapshot.host.network * share),
    networkTx: round(snapshot.host.network * (1 - share)),
  });
  return Array.from(rows.values()).sort((a, b) => a.at - b.at);
}
export function seriesPoints(rows: Row[], key: VpsKey): ChartPoint[] {
  return rows.map((row) => ({ at: row.at, value: row[key] }));
}
export function stats(points: readonly ChartPoint[]) {
  const n = points.flatMap(({ value }) => (value === null ? [] : [value]));
  const lows = points.flatMap(p => p.value === null ? [] : p.aggregated ? p.minimum == null ? [] : [p.minimum] : [p.value]);
  const highs = points.flatMap(p => p.value === null ? [] : p.aggregated ? p.maximum == null ? [] : [p.maximum] : [p.value]);
  return {
    latest: points.at(-1)?.value ?? null,
    average: n.length ? n.reduce((a, b) => a + b, 0) / n.length : null,
    low: lows.length ? Math.min(...lows) : null,
    peak: highs.length ? Math.max(...highs) : null,
    count: n.length,
    total: points.length,
  };
}
export function uptimeText(ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return 'Unavailable';
  const minutes = Math.floor(ms / minute);
  return (
    Math.floor(minutes / 1440) + 'd ' + (Math.floor(minutes / 60) % 24) + 'h ' + (minutes % 60) + 'm'
  );
}
export const fictitiousBoot = (anchor: number) => anchor - ((3 * 24 + 7) * 60 + 22) * minute;
