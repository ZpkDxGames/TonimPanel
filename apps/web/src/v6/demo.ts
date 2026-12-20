import type {Server,Event,Log,Player,Backup,Snapshot} from './fixtures';
const at = Date.now();
const servers: Server[] = [
  {
    id: 'survival',
    disk: 18.4,
    name: 'Survival',
    software: 'Paper',
    version: '26.3',
    state: 'online',
    players: 12,
    capacity: 40,
    cpu: 32,
    memory: 3.2,
    tps: 19.9,
    ping: 36,
  },
  {
    id: 'towny',
    disk: 12.6,
    name: 'Towny',
    software: 'Paper',
    version: '26.3',
    state: 'online',
    players: 6,
    capacity: 30,
    cpu: 21,
    memory: 2.6,
    tps: 20,
    ping: 31,
  },
  {
    id: 'lobby',
    disk: 3.1,
    name: 'Lobby',
    software: 'Paper',
    version: '26.3',
    state: 'online',
    players: 3,
    capacity: 40,
    cpu: 12,
    memory: 1.4,
    tps: 20,
    ping: 23,
  },
  {
    id: 'velocity',
    disk: 0.8,
    name: 'Velocity',
    software: 'Velocity',
    version: '4.4',
    state: 'degraded',
    players: null,
    capacity: null,
    cpu: 9,
    memory: 0.8,
    tps: null,
    ping: 94,
  },
];
// Bound memory by elapsed time and count. Thin older readings before chart rendering.

const history = Array.from({ length: 361 }, (_, i) => ({
  at: at - (360 - i) * 5000,
  cpu: 29 + 9 * Math.sin(i / 4.2) + 6 * Math.cos(i / 2.8) + (i % 7) * 1.7,
  memory: 9.2 + Math.sin(i / 7.4) + 0.45 * Math.cos(i / 2.4),
  network: 3.6 + Math.sin(i / 4.6) * 1.2,
  players: 14 + Math.round(6 + 4 * Math.sin(i / 8)),
}));
const events: Event[] = [
  {
    id: 1,
    category: 'Network',
    urgency: 'Medium',
    serverId: 'velocity',
    level: 'warn',
    title: 'Proxy latency elevated',
    message: 'Velocity reported 94 ms in the latest sample.',
    at: at - 143000,
  },
  {
    id: 2,
    category: 'Backups',
    urgency: 'Low',
    serverId: 'towny',
    level: 'good',
    title: 'Backup verified',
    message: 'The most recent Towny snapshot passed verification.',
    at: at - 1140000,
  },
  {
    id: 3,
    category: 'Players',
    urgency: 'Low',
    serverId: 'survival',
    level: 'info',
    title: 'Survival reached 12 players',
    message: 'Online headcount passed the last sample.',
    at: at - 2210000,
  },
  {
    id: 4,
    serverId: 'survival',
    category: 'Achievements',
    urgency: 'Low',
    level: 'good',
    actor: 'Juno',
    title: 'Juno earned Into Fire',
    message: 'Juno picked up a blaze rod in the Nether.',
    at: at - 235000,
  },
  {
    id: 5,
    serverId: 'survival',
    category: 'Players',
    urgency: 'Low',
    level: 'info',
    actor: 'Arden',
    title: 'Arden joined',
    message: 'Arden connected to the overworld. The world now has 12 players.',
    at: at - 420000,
  },
  {
    id: 6,
    serverId: 'towny',
    category: 'Players',
    urgency: 'Low',
    level: 'info',
    actor: 'Aspen',
    title: 'Aspen left',
    message: 'Aspen disconnected after 38 minutes. Six players remained online.',
    at: at - 500000,
  },
  {
    id: 7,
    serverId: 'vps',
    category: 'Performance',
    urgency: 'High',
    level: 'warn',
    title: 'High CPU load',
    message: 'Host CPU utilization exceeded 90% for 45 seconds, peaking at 96% across four vCPUs.',
    at: at - 630000,
  },
  {
    id: 8,
    serverId: 'survival',
    category: 'Performance',
    urgency: 'High',
    level: 'warn',
    title: 'Tick rate dropped to 15.8 TPS',
    message: 'The rolling average fell below 18 TPS for 30 seconds during chunk generation.',
    at: at - 655000,
  },
  {
    id: 9,
    serverId: 'survival',
    category: 'Performance',
    urgency: 'Medium',
    level: 'warn',
    title: 'Low memory headroom',
    message: 'Heap use reached 4.6 of 5.0 GiB. Less than 10% remained available before collection.',
    at: at - 690000,
  },
  {
    id: 10,
    serverId: 'lobby',
    category: 'Network',
    urgency: 'Medium',
    level: 'warn',
    title: 'Unstable player ping',
    message: 'Player round-trip latency ranged from 24 to 182 ms over one minute.',
    at: at - 900000,
  },
  {
    id: 11,
    serverId: 'velocity',
    category: 'Network',
    urgency: 'Low',
    level: 'info',
    title: 'Proxy connection restored',
    message: 'The upstream connection to Lobby recovered after two retries.',
    at: at - 1580000,
  },
  {
    id: 12,
    serverId: 'lobby',
    category: 'Players',
    urgency: 'Low',
    level: 'info',
    actor: 'Mica',
    title: 'Mica joined',
    message: 'Mica connected through Velocity.',
    at: at - 1800000,
  },
];
events.sort((a, b) => b.at - a.at);
const logs: Log[] = servers.flatMap((s) =>
  Array.from({ length: 36 }, (_, i) => ({
    id: s.id + '-' + i,
    serverId: s.id,
    level: i % 11 === 0 ? 'WARN' : 'INFO',
    message:
      i % 11 === 0
        ? 'Connection took longer than expected.'
        : i % 7 === 0
          ? 'Saved all chunks.'
          : i % 5 === 0
            ? 'Player joined the server.'
            : i % 3 === 0
              ? 'Scheduled task finished.'
              : 'Tick complete.',
    at: at - (37 - i) * 1700,
  })),
);
const players: Player[] = servers.flatMap((s) =>
  Array.from({ length: Math.min(5, s.players ?? 0) }, (_, i) => ({
    serverId: s.id,
    name: ['Arden', 'Cinder', 'Juno', 'Mica', 'Rowan'][i] ?? 'Player',
    world: ['Overworld', 'Overworld', 'Nether', 'The End', 'Overworld'][i] ?? 'Overworld',
    coords: [124 + i * 39, 64 + i, -220 + i * 10].join(' / '),
    ip: '192.0.2.' + (10 + i),
    op: i === 1,
    listed: i % 2 === 0,
    ping: 22 + i * 6,
    since: at - (i + 1) * 420000,
  })),
);
const backups: Backup[] = servers
  .filter((s) => s.id !== 'velocity')
  .flatMap((s) =>
    ['automatic', 'manual'].map((label, i) => ({
      serverId: s.id,
      name: s.id + '-' + label + '.tar.gz',
      size: i ? '328 MB' : '341 MB',
      at: at - (i + 1) * 2820000,
    })),
  );
export const initial: Snapshot = {
  updatedAt: at,
  servers,
  history,
  events,
  logs,
  players,
  backups,
  host: { cpu: 42, memory: 10.7, disk: 68, network: 4.1 },
};
export function advance(snapshot: Snapshot): Snapshot {
  const n = (Date.now() - at) / 2400,
    time = Date.now();
  const cpu = 37 + Math.sin(n * 0.49) * 11 + Math.cos(n * 0.8) * 4,
    memory = 10.6 + Math.sin(n * 0.24) * 0.55,
    network = 4.1 + Math.cos(n * 0.45) * 0.85;
  const fresh: Log[] =
    Math.floor(time / 15000) > Math.floor(snapshot.updatedAt / 15000)
      ? snapshot.servers
          .filter((s) => !s.deleted && (s.state === 'online' || s.state === 'degraded'))
          .map((s) => ({
            id: s.id + '-' + time,
            serverId: s.id,
            at: time,
            level: 'INFO',
            message: s.id === 'velocity' ? 'Proxy heartbeat received.' : 'Tick complete.',
          }))
      : [];
  return {
    ...snapshot,
    logs: fresh.length ? [...snapshot.logs, ...fresh].slice(-600) : snapshot.logs,
    updatedAt: time,
    host: { ...snapshot.host, cpu, memory, network },
    history: [
      ...snapshot.history.filter((p) => p.at >= time - 1800000).slice(-1800),
      {
        at: time,
        cpu,
        memory,
        network,
        players: snapshot.servers.reduce(
          (sum, s) =>
            sum + (!s.deleted && ['online', 'degraded'].includes(s.state) ? (s.players ?? 0) : 0),
          0,
        ),
      },
    ],
  };
}
