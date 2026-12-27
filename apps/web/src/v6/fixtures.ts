import type { HostRow } from './live-adapters';
export type Series = 'cpu' | 'memory' | 'network' | 'players';
export type Status =
  'online' | 'degraded' | 'offline' | 'crashed' | 'starting' | 'stopping' | 'restarting';
export type Sample = {
  at: number;
  cpu: number | null;
  memory: number | null;
  network: number | null;
  players: number | null;
};
export type Server = {
  bedrock?: boolean;
  runtimeIssue?: string | null;
  disk: number;
  threshold?: number;
  artwork?: string;
  deleted?: boolean;
  boot?: number;
  address?: string;
  allocated?: number | null;
  mspt?: number | null;
  loadedChunks?: number | null;
  uptimeSeconds?: number | null;
  pid?: number | null;
  runtime?: string;
  javaVersion?: string | null;
  jvmLaunchFlags?: readonly string[];
  proxySampleAt?: number | null;
  storageSampleAt?: number | null;
  filesystemAvailableGiB?: number | null;
  worldSizes?: readonly {name:string;sizeGiB:number|null}[] | null;
  worldRuntime?: {
    at:number;
    complete:boolean;
    worlds: readonly {folder:string;dimension:string;loadedChunks:number;players:number}[];
  } | null;
  id: string;
  name: string;
  software: string;
  version: string;
  state: Status;
  players: number | null;
  capacity: number | null;
  cpu: number | null;
  memory: number | null;
  tps: number | null;
  ping: number | null;
};
export const categories = [
  'Players',
  'Achievements',
  'Performance',
  'Network',
  'Backups',
  'Operations',
] as const;
export type Event = {
  acceptance?: string;
  operation?: {id:number; action:string; stage:'requested'|'success'|'failure'};
  actor?: string;
  category: (typeof categories)[number];
  urgency: 'Low' | 'Medium' | 'High';
  id: string | number;
  serverId: string;
  level: 'warn' | 'good' | 'info';
  title: string;
  message: string;
  at: number;
};
export type Log = {
  id: string;
  serverId: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
  at: number;
};
export type Player = {
  id?: string;
  world: string;
  coords: string;
  ip: string;
  op: boolean;
  listed: boolean;
  skin?: string;
  serverId: string;
  name: string;
  ping: number;
  since: number;
};
export type Backup = {
  world?: string;
  label?: string;
  verified?: string;
  sha?: string;
  serverId: string;
  name: string;
  size: string;
  at: number;
};
export type Snapshot = {
  authoritative?: true;
  incidents?: readonly import('./incidents').Incident[];
  observedSignals?: readonly string[];
  instanceReadingsStale?: boolean;
  hostData?: {
    rows: HostRow[];
    hostname: string | null;
    vcpus: number | null;
    ramGiB: number | null;
    availableRamGiB: number | null;
    diskGiB: number | null;
    freeDiskGiB: number | null;
    swapGiB: number | null;
    uptimeSeconds: number | null;
    stale: boolean;
  };
  updatedAt: number;
  servers: Server[];
  history: Sample[];
  events: Event[];
  logs: Log[];
  players: Player[];
  backups: Backup[];
  host: { cpu: number; memory: number; disk: number; network: number };
};

export function recent<T extends { at: number }>(rows: T[], end: number, seconds = 1800) {
  const start = end - seconds * 1000;
  const keep = rows.filter((p) => p.at >= start && p.at <= end).slice(-1801);
  if (keep[0] && keep[0].at > start) keep.unshift({ ...keep[0], at: start });
  return keep;
}
export function plotWindow<T extends { at: number }>(rows: T[], end: number, seconds: number) {
  const subset = recent(rows, end, seconds);
  const step = Math.ceil(subset.length / 150);
  return subset.filter((_, i) => i % step === 0 || i === subset.length - 1);
}
