import { readGraphColors, type GraphColors } from './graph-colors';
import { readAccentColor } from './color-scheme';
import { usageBand } from './telemetry';
import { CAPACITY } from './vps-metrics-fixture';
import type { Server, Snapshot, Status, Event } from './fixtures';
import { clamp } from './orbit-chart-math';
import { hostCPU, measured, measuredSum } from './data-trust';
import type { usePilotFeed } from './live';
export type SampledInstance = Server & {
  proxy: boolean;
  diskCapacity: number;
  freeDisk: number;
  allocated: number | null;
  mspt: number | null;
  cpuPerCore?: number | null;
  telemetryStale?: boolean;
};
const tiers: Record<string, { allocation: number; mspt?: number }> = {
  survival: { allocation: 5, mspt: 33 },
  towny: { allocation: 4, mspt: 25 },
  lobby: { allocation: 2.5, mspt: 13 },
  velocity: { allocation: 1.5 },
};
export const states: Record<Status, string> = {
  online: 'Running',
  degraded: 'Degraded',
  offline: 'Stopped',
  crashed: 'Crashed',
  starting: 'Starting',
  stopping: 'Stopping',
  restarting: 'Restarting',
};
export const clock = (at: number) =>
  new Intl.DateTimeFormat('en', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(at);
export function readInstances(snapshot: Snapshot): SampledInstance[] {
  if(snapshot.authoritative)return snapshot.servers.map(server=>({
    ...server,
    cpuPerCore: server.cpu,
    cpu: hostCPU(server.cpu, snapshot.hostData?.vcpus),
    telemetryStale: snapshot.instanceReadingsStale === true || snapshot.hostData?.stale === true,
    proxy:server.software.toLowerCase()==='velocity',
    diskCapacity:server.threshold??(Number.isFinite(server.disk)&&server.filesystemAvailableGiB!=null?server.disk+server.filesystemAvailableGiB:Number.NaN),
    freeDisk:server.filesystemAvailableGiB??Number.NaN,
    allocated:server.allocated??null,mspt:server.mspt??null,
  }));
  const t = snapshot.updatedAt / 2400;
  const freeDisk = CAPACITY.diskGiB * 1.073741824 * Math.max(0, 1 - snapshot.host.disk / 100);
  return snapshot.servers.map((server) => {
    const proxy = server.software.toLowerCase() === 'velocity',
      spec = tiers[server.id],
      active = server.state === 'online' || server.state === 'degraded';
    const delta = Math.sin(t * 0.57 + Object.keys(tiers).indexOf(server.id) * 1.3);
    const vary = (v: number | null, factor: number, min = 0, max = Infinity) =>
      v == null || !Number.isFinite(v) ? null : active ? clamp(v + delta * factor, min, max) : v;
    return {
      ...server,
      freeDisk,
      diskCapacity: server.threshold ?? server.disk + freeDisk,
      proxy,
      allocated: spec?.allocation ?? null,
      mspt:
        proxy || !active || server.tps == null || spec?.mspt == null
          ? null
          : clamp(spec.mspt + delta * 2, 0, 100),
      players: active ? server.players : proxy ? null : 0,
      cpu: active ? vary(server.cpu, 2, 0, 100) : 0,
      memory: active ? vary(server.memory, 0.15) : 0,
      ping: active ? vary(server.ping, proxy ? 8 : 2) : null,
      tps: proxy || !active ? null : vary(server.tps, 0.17, 0, 20),
    };
  });
}

export function resourceWarnings(s: SampledInstance) {
  if (s.telemetryStale) return [];
  return [
    usageBand(s.cpu) === 'critical' && 'CPU',
    usageBand(s.memory, s.allocated ?? 0) === 'critical' && 'RAM',
    usageBand(s.disk, s.diskCapacity) === 'critical' && 'Disk',
    !s.proxy && !s.bedrock && measured(s.tps) && s.tps < 19 && 'Low TPS',
    !s.proxy && !s.bedrock && measured(s.mspt) && s.mspt > 40 && 'High MSPT',
  ].filter(Boolean);
}

export function healthUnknown(s: SampledInstance): boolean {
  if (s.telemetryStale) return true;
  if (s.state !== 'online') return false;
  if (!measured(s.cpu) || !measured(s.memory) || !measured(s.disk) ||
      !measured(s.diskCapacity) || s.diskCapacity <= 0) return true;
  if (s.proxy || s.bedrock) return !measured(s.ping);
  return !measured(s.tps) || !measured(s.mspt);
}
export const healthyInstance = (s: SampledInstance) =>
  s.state === 'online' && !healthUnknown(s) && !resourceWarnings(s).length &&
  (s.proxy || s.bedrock || ((s.tps ?? 0) >= 19 && (s.mspt ?? Infinity) <= 40));

export function totals(all: SampledInstance[]) {
  const worlds = all.filter(s => !s.proxy);
  const paper = worlds.filter(s => s.software.toLowerCase() === 'paper' && !s.bedrock);
  const rates = paper.filter(s => !s.telemetryStale && measured(s.tps) &&
    (s.state === 'online' || s.state === 'degraded')).map(s => s.tps ?? 0);
  const stale = all.some(s => s.telemetryStale);
  return {
    worlds: worlds.length,
    players: stale ? null : measuredSum(worlds.map(s => s.players)),
    slots: stale ? null : measuredSum(worlds.map(s => s.capacity)),
    ram: stale ? null : measuredSum(all.map(s => s.memory)),
    healthy: all.filter(healthyInstance).length,
    unverified: all.filter(healthUnknown).length,
    tps: rates.length ? rates.reduce((a, b) => a + b) / rates.length : null,
    tpsContributors: rates.length,
    paperCount: paper.length,
  };
}
export type Workspace = { data: Snapshot; all: SampledInstance[]; pilot?: ReturnType<typeof usePilotFeed>; scopeLabel?: string };
export const fmt = (v: number | null | undefined, unit = '', n = 0) => (typeof v!=='number'||!Number.isFinite(v) ? '—' : v.toFixed(n) + unit);
export const ago = (at: number) => {
  const minutes = Math.max(0, Math.floor((Date.now() - at) / 60000));
  return minutes < 1
    ? 'Just now'
    : minutes < 60
      ? minutes + ' min ago'
      : Math.floor(minutes / 60) + ' hr ago';
};
export const eventId = (e: Event) => typeof e.id + ':' + e.id;
export const eventTarget = (id: string) => (id === 'vps' ? '#metrics' : '#server/' + id);
export const destinations = [
  ['overview', 'Network', 'home'],
  ['fleet', 'Fleet details', 'server'],
  ['players', 'Players', 'users'],
  ['metrics', 'Host resources', 'chart'],
  ['activity', 'Host processes', 'activity'],
  ['events', 'Events', 'activity'],
  ['services', 'Host services', 'system'],
  ['preferences', 'Settings', 'settings'],
  ['recovery', 'Recovery centre', 'shield'],
  ['chat', 'Network chat', 'chat'],
] as const;
export const options = {
  navigation: [
    ['sidebar', 'Sidebar'],
    ['compact', 'Rail'],
  ],
  theme: [
    ['system', 'System'],
    ['dark', 'Dark'],
    ['light', 'Light'],
  ],
  treatment: [
    ['balanced', 'Balanced'],
    ['mono', 'Mono'],
    ['colorful', 'Colorful'],
  ],
  cadence: [
    ['1s', '1s'],
    ['2s', '2s'],
    ['5s', '5s'],
    ['paused', 'Paused'],
  ],
  density: [
    ['comfortable', 'Comfortable'],
    ['compact', 'Compact'],
  ],
  chartCurve: [
    ['smooth', 'Smooth'],
    ['linear', 'Linear'],
  ],
  motion: [
    ['system', 'System'],
    ['reduce', 'Reduced'],
  ],
} as const;
export type Selection = { [K in keyof typeof options]: (typeof options)[K][number][0] };
export const switches = {
  toasts: 'Notifications',
  autoScrollConsole: 'Auto-scroll console',
  confirmDestructive: 'Confirm destructive actions',
  alertSound: 'Critical alert sound',
};
export type Prefs = Selection & Record<keyof typeof switches, boolean> & { graphColors: GraphColors; accentColor: string | null };
export const defaults: Prefs = {
  navigation: 'sidebar',
  theme: 'dark',
  treatment: 'balanced',
  cadence: '2s',
  motion: 'system',
  density: 'comfortable',
  chartCurve: 'smooth',
  graphColors: {},
  accentColor: null,
  toasts: true,
  autoScrollConsole: true,
  confirmDestructive: true,
  alertSound: false,
};
export const interval = { '1s': 1000, '2s': 2000, '5s': 5000, paused: 0 };
export const prefsKey = 'orbit-react-prefs',
  readKey = 'orbit-preview-alerts-read-v1',
  sessionKey = 'orbit-react-signedout';
export function restore(key: string, session = false) {
  try {
    return JSON.parse((session ? sessionStorage : localStorage).getItem(key) ?? 'null');
  } catch {
    return null;
  }
}
export function save(key: string, value: unknown, session = false) {
  try {
    (session ? sessionStorage : localStorage).setItem(key, JSON.stringify(value));
  } catch {
    /* Use in-memory state when storage is blocked. */
  }
}
export function readPrefs(): Prefs {
  const saved: unknown = restore(prefsKey);
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return { ...defaults };
  const raw: Record<string, unknown> = { ...saved };
  if (typeof raw.cadence === 'number')
    raw.cadence = (
      { 1000: '1s', 2000: '2s', 2400: '2s', 5000: '5s', 10000: '5s' } as Record<number, string>
    )[raw.cadence];
  if (raw.navigation === 'top') raw.navigation = 'sidebar';
  if (raw.cadence === '10s') raw.cadence = '5s';
  const valid = Object.entries(raw).filter(([k, v]) =>
    Object.hasOwn(options, k)
      ? options[k as keyof Selection].some(([id]) => id === v)
      : Object.hasOwn(switches, k) && typeof v === 'boolean',
  );
  return { ...defaults, ...Object.fromEntries(valid), graphColors: readGraphColors(raw.graphColors), accentColor: readAccentColor(raw.accentColor) };
}
export type LoginProfile = { displayName: string; email: string; avatarUrl?: string };
export function loginProfile(): LoginProfile {
  const supplied = (window as Window & { tonimProfile?: LoginProfile }).tonimProfile;
  if (supplied && typeof supplied.displayName === 'string' && typeof supplied.email === 'string') {
    const { displayName, email, avatarUrl } = supplied;
    return {
      displayName,
      email,
      avatarUrl:
        typeof avatarUrl === 'string' &&
        /^(data:image\/(png|jpe?g|webp|gif);base64,|blob:)/i.test(avatarUrl)
          ? avatarUrl
          : undefined,
    };
  }
  return { displayName: 'Alex Morgan', email: 'No Gmail account connected' };
}
export function address(instance: Server) {
  if(Object.hasOwn(instance,'address'))return instance.address??'Address unavailable';
  const id=instance.id;
  const ports: Record<string, number> = {
    survival: 25566,
    towny: 25567,
    lobby: 25568,
    velocity: 25565,
  };
  return 'mc.example.test:' + ports[id];
}
export const running = (s: Server) => s.state === 'online' || s.state === 'degraded';
export const busy = (s: Server) => ['starting', 'stopping', 'restarting'].includes(s.state);

// A build-time mapping opts a specific preview slot into the authenticated daemon vault.
export function vaultId(slot: string) {
  const value = document.querySelector<HTMLMetaElement>(
    'meta[name="tonim-vault-' + slot + '"]',
  )?.content;
  return value && /^[a-zA-Z0-9_-]+$/.test(value) ? value : '';
}
