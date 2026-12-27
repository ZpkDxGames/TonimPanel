import type { z } from 'zod';
import type {
  ApiAuditEvent,
  ApiInstanceSummary,
  ApiTelemetryHistory,
  InstanceRuntimeList,
  InstanceStorageList,
  InstanceWorldRuntime,
  Roster,
  V6Backups,
  WsConsoleBatch,
  WsVpsTelemetry,
} from '../contracts';
import type { Level } from '../stores/pressure';
import { healthThresholds } from '../health-thresholds';
import type { Backup, Event, Log, Player, Sample, Server, Snapshot } from './fixtures';

export type Frame = z.infer<typeof WsVpsTelemetry>;
export type Instance = z.infer<typeof ApiInstanceSummary>;
export type RuntimeListing=z.infer<typeof InstanceRuntimeList>;
type InstanceRuntime=RuntimeListing["instances"][number];
export type StorageListing=z.infer<typeof InstanceStorageList>;
export type WorldRuntime=z.infer<typeof InstanceWorldRuntime>;
const liveWindow=15_000;
function freshAt(timestamp:string|null|undefined, now:number):number|null {
 const at=timestamp?Date.parse(timestamp):Number.NaN;
 return Number.isFinite(at)&&now-at<liveWindow&&at-now<=3_000 ? at : null;
}
const safeLaunchFlag=(flag:string)=>/^-Xm[sx][0-9]{1,8}M$/.test(flag)||['-XX:+UseG1GC','-XX:+ParallelRefProcEnabled','-XX:+AlwaysPreTouch'].includes(flag);

export type InstanceStorage=StorageListing["instances"][number];
function proxyReading(raw:Instance,runtime:InstanceRuntime|undefined,now:number){
 const status=runtime?.proxy_status;
 if(raw.software.toLowerCase()!=='velocity'||!status||!['online','degraded'].includes(raw.status))return null;
 const at=freshAt(status.sampled_at,now);
 // Use the backend sample only while current. A missing Java roster is never inferred from it.
 if(at===null)return null;
 return {at,online:status.online,max:status.max,ping:status.loopback_ping_ms};
}
export type PlayerRoster = z.infer<typeof Roster>;
export type BackupInventory = z.infer<typeof V6Backups>;
export type Audit = z.infer<typeof ApiAuditEvent>;
export type Rollup = z.infer<typeof ApiTelemetryHistory>;
export type ConsoleBatch = z.infer<typeof WsConsoleBatch>;
export type HostRow = {
  at: number;
  cpu: number | null;
  load: number | null;
  memory: number | null;
  disk: number | null;
  diskRead: number | null;
  diskWrite: number | null;
  networkRx: number | null;
  networkTx: number | null;
  players: number | null;
  rollup?: { cpuMin: number | null; cpuMax: number | null; memoryMax: number | null };
};

export function mib(bytes: number | null): number | null {
  return bytes === null ? null : bytes / 2 ** 20;
}

export function gib(bytes: number | null): number | null {
  return bytes === null ? null : bytes / 2 ** 30;
}

export function usage(used: number | null, total: number | null): number | null {
  return used !== null && total !== null && total > 0 ? (100 * used) / total : null;
}

export function frameRow(frame: Frame): HostRow {
  const p = frame.payload;
  return {
    at: Date.parse(frame.timestamp),
    cpu: p.cpu.total_percent,
    load: p.cpu.load_avg[0] ?? null,
    memory: gib(p.memory.used_bytes),
    disk: usage(p.disk.used_bytes, p.disk.total_bytes),
    diskRead: mib(p.disk.read_bps),
    diskWrite: mib(p.disk.write_bps),
    networkRx: mib(p.network.rx_bps),
    networkTx: mib(p.network.tx_bps),
    players: p.instances_summary?.total_players ?? null,
  };
}

export function hostRows(history: readonly Frame[], rollup: Rollup | null): HostRow[] {
  const live = history.map(frameRow);
  const start = live[0]?.at ?? Number.POSITIVE_INFINITY;
  const coarse = (rollup?.points ?? [])
    .filter((point) => Date.parse(point.timestamp) < start)
    .map((point): HostRow => ({
      at: Date.parse(point.timestamp),
      cpu: point.cpu_avg_percent,
      rollup: { cpuMin: point.cpu_min_percent, cpuMax: point.cpu_max_percent, memoryMax: gib(point.ram_used_max_bytes) },
      load: null,
      memory: gib(point.ram_used_avg_bytes),
      disk: null,
      diskRead: null,
      diskWrite: null,
      networkRx: mib(point.net_rx_avg_bps),
      networkTx: mib(point.net_tx_avg_bps),
      players: null,
    }));
  const latest = live.at(-1)?.at ?? coarse.at(-1)?.at;
  const output: HostRow[] = [];
  let previous: HostRow | undefined;
  for (const row of [...coarse, ...live]) {
    if (latest !== undefined && row.at < latest - 1_800_000) continue;
    // The daemon's historical API returns completed minute aggregates. Insert a
    // missing marker for a hole instead of drawing a fabricated transition.
    const spacing = row.at < start && previous && previous.at < start
      ? (rollup?.bucket_seconds ?? 60) * 1_000
      : previous && previous.at >= start ? 1_000 : 60_000;
    if (previous && row.at - previous.at > spacing * 3) {
      output.push({
        at: previous.at + spacing, cpu: null, load: null, memory: null,
        disk: null, diskRead: null, diskWrite: null, networkRx: null, networkTx: null,
        players: null,
      });
    }
    output.push(row);
    previous = row;
  }
  return output.slice(-1801);
}

export function instanceModel(raw: Instance, updatedAt: number, runtime?: InstanceRuntime, storage?:InstanceStorage, now=updatedAt): Server {
  const proxy=raw.software.toLowerCase()==='velocity';
  const bedrock=raw.edition==="bedrock";
  const sample=runtime?.bedrock_status;
  const localRTT=bedrock && raw.status==="online" && sample && freshAt(sample.sampled_at,now)!==null ? sample.loopback_ping_ms : null;
  const reading=proxyReading(raw,runtime,now);
  return {
    id: raw.id,
    name: raw.name,
    bedrock,
    runtimeIssue:bedrock?raw.status_reason:null,
    software: bedrock ? "Bedrock" : raw.software.charAt(0).toUpperCase() + raw.software.slice(1),
    version: raw.version,
    state: raw.status,
    address: raw.address,
    disk:gib(storage?.size_bytes??null)??Number.NaN,
    storageSampleAt:storage?.sampled_at?Date.parse(storage.sampled_at):null,
    filesystemAvailableGiB:gib(storage?.filesystem_available_bytes??null),
    worldSizes:storage?.worlds?.map(world=>({name:world.name,sizeGiB:gib(world.size_bytes)}))??null,
    players: proxy ? reading?.online??null : raw.players.online,
    capacity: proxy ? reading?.max??null : raw.players.max,
    cpu: raw.resources.cpu_percent,
    memory: gib(raw.resources.ram_used_bytes),
    allocated: bedrock ? null : gib(raw.resources.ram_allocated_bytes),
    tps: raw.game_metrics.tps,
    mspt: raw.game_metrics.mspt_avg,
    loadedChunks: raw.game_metrics.loaded_chunks,
    ping: bedrock ? localRTT : reading?.ping??null,
    proxySampleAt:reading?.at??null,
    javaVersion:runtime?.java_version??null,
    jvmLaunchFlags:runtime?.jvm_launch_flags.filter(safeLaunchFlag)??[],
    boot: raw.pid !== null ? updatedAt - raw.uptime_seconds * 1_000 : undefined,
    uptimeSeconds: raw.pid !== null ? raw.uptime_seconds : null,
    pid: raw.pid,
    runtime: raw.runtime_driver,
  };
}

export function playerModels(id: string, roster: PlayerRoster | null, details?:WorldRuntime|null): Player[] {
  if (!roster?.connected) return [];
  const ops = new Set(roster.operators.map((p) => p.id));
  const listed = new Set(roster.allowlist.map((p) => p.id));
  const detailByID=new Map(details?.players.map(item=>[item.uuid,item]));
  return roster.online.map((p) => {
    const detail=detailByID.get(p.id);
    return {
      id:p.id,name:p.name,serverId:id,op:ops.has(p.id),listed:listed.has(p.id),
      world:detail?.world_folder??'—',
      coords:detail?[detail.x,detail.y,detail.z].map(value=>value.toFixed(2)).join(' / '):'—',
      ip:'—',ping:detail?.ping_ms??Number.NaN,since:Number.NaN,
    };
  });
}

export function backupModels(id: string, inventory: BackupInventory | null): Backup[] {
  return (inventory?.items ?? []).map((item) => ({
    serverId: id, name: item.name, world: item.world, label: item.label || undefined,
    verified: item.verified_at, sha: item.sha256,
    size: item.size >= 2 ** 30 ? (item.size / 2 ** 30).toFixed(2) + ' GiB'
      : item.size >= 2 ** 20 ? (item.size / 2 ** 20).toFixed(2) + ' MiB' : item.size + ' B',
    at: Date.parse(item.timestamp),
  }));
}

export function auditModel(raw: Audit): Event {
  const action = raw.action.replace(/[._]+/g, ' ').trim();
  const title = raw.action === 'auth.login'
    ? raw.outcome === 'success' ? 'Owner signed in' : 'Owner sign-in rejected'
    : raw.action === 'auth.logout' ? 'Owner signed out'
    : raw.action === 'auth.revoke' ? 'Owner session revocation'
    : action ? action[0]?.toUpperCase() + action.slice(1) : 'Panel operation';

  return {
    id: `audit:${raw.id}:${raw.timestamp}`,
    ...(raw.operation_id ? {operation:{id:raw.operation_id,action:raw.action,stage:raw.outcome}} : {}),
    category: /backup/.test(raw.action) ? 'Backups' : /player/.test(raw.action) ? 'Players' : 'Operations',
    urgency: raw.outcome === 'failure' ? 'High' : 'Low',
    level: raw.outcome === 'failure' ? 'warn' : raw.outcome === 'success' && !/^instance\.(command|start|stop|restart|kill)$/.test(raw.action) ? 'good' : 'info',
    title,
    message: raw.summary,
    ...(raw.outcome==='success' && /^instance\.(command|start|stop|restart|kill)$/.test(raw.action) ? {acceptance:raw.action==='instance.command'?'Command accepted; in-game execution not verified.':'Request accepted; final runtime state is reported separately.'}:{}),
    at: Date.parse(raw.timestamp),
    serverId: raw.instance_id || 'vps',
  };
}

export function rosterEvents(id: string, roster: PlayerRoster | null): Event[] {
  const history = roster?.connected ? roster.history : [];
  const changes: Event[] = [];
  for (let i = 1; i < history.length; i++) {
    const previous = history[i - 1], current = history[i];
    if (!previous || !current || previous.count === current.count) continue;
    const at = Date.parse(current.timestamp);
    const elapsed = at - Date.parse(previous.timestamp);
    if (elapsed <= 0 || elapsed > 10_000) continue;
    changes.push({
      id: `roster:${id}:${current.timestamp}`, serverId: id, category: 'Players',
      urgency: 'Low', level: 'info',
      title: current.count > previous.count ? 'Online player count increased' : 'Online player count decreased',
      message: `Management protocol samples changed from ${previous.count} to ${current.count} online. Individual events were not reported.`,
      at,
    });
  }
  return changes.slice(-20);
}

export function hostLifecycleEvents(rollup: Rollup | null): Event[] {
  return (rollup?.markers ?? []).map((marker) => ({
    id: `marker:${marker.timestamp}:${marker.kind}:${marker.instance_id}`,
    serverId: marker.instance_id || 'vps', category: 'Operations',
    urgency: marker.kind === 'crash' ? 'High' : 'Low',
    level: marker.kind === 'crash' ? 'warn' : 'info',
    title: marker.kind === 'crash' ? 'Unclean service exit' : 'Panel service restart',
    message: marker.label,
    at: Date.parse(marker.timestamp),
  }));
}

export const pressureKeys = ['cpu', 'ram', 'disk'] as const;
type PressureKey = (typeof pressureKeys)[number];
export function hostPressureEvent(frame: Frame, key: PressureKey, level: Level): Event | null {
  if (level !== 'Warning' && level !== 'Critical') return null;
  const { cpu, memory, disk } = frame.payload;
  const value = key === 'cpu' ? cpu.total_percent
    : key === 'ram' ? usage(memory.used_bytes, memory.total_bytes) : usage(disk.used_bytes, disk.total_bytes);
  if (value === null) return null;
  const label = key === 'cpu' ? 'High host CPU' : key === 'ram' ? 'Host memory pressure' : 'Host disk usage';
  return {
    id: `pressure:${key}:${frame.timestamp}:${level}`, serverId: 'vps', category: 'Performance',
    urgency: level === 'Critical' ? 'High' : 'Medium', level: 'warn', title: label,
    message: `${level}: ${value.toFixed(1)}% in a server sample observed during this session.`,
    at: Date.parse(frame.timestamp),
  };
}

export function tickMeasurement(instance: Instance) {
  const { tps, configured_tick_rate: configured } = instance.game_metrics;
  if (tps === null || (instance.status !== 'online' && instance.status !== 'degraded')) return null;
  const target = configured && configured > 0 ? configured : healthThresholds.tps.target;
  return { tps, target, deficit: Math.max(0, 100 * (target - tps) / target) };
}
export const tickPressureLimits = {
  warning: 100 * (healthThresholds.tps.target - healthThresholds.tps.warnBelow) / healthThresholds.tps.target,
  critical: 100 * (healthThresholds.tps.target - healthThresholds.tps.criticalBelow) / healthThresholds.tps.target,
} as const;

export function consoleModels(batch: ConsoleBatch): Log[] {
  return batch.payload.lines.map((line) => ({
    id: `${batch.payload.instance_id}:${line.timestamp}:${line.seq}`,
    serverId: batch.payload.instance_id,
    level: line.level === 'FATAL' || line.level === 'ERROR' ? 'ERROR' : line.level === 'WARN' ? 'WARN' : 'INFO',
    message: line.message,
    at: Date.parse(line.timestamp),
  }));
}

export function liveSnapshot(options: {
  frame: Frame | null;
  history: HostRow[];
  instances: Instance[];
  audit: Audit[];
  logs: Log[];
  roster: PlayerRoster | null;
  inventory?: BackupInventory | null;
  rollup?: Rollup | null;
  pressure?: Event[];
  incidents?: Snapshot['incidents'];
  observedSignals?: Snapshot['observedSignals'];
  runtime?:RuntimeListing|null;
  storage?:StorageListing|null;
  details?:WorldRuntime|null;
  instanceId: string | undefined;
  now: number;
  stale: boolean;
  instancesStale?: boolean;
}): Snapshot {
  const { frame, instances, history, roster, instanceId, audit, logs, inventory, rollup, pressure, runtime, storage, details, now, stale } = options;
  const latest = frame ? frameRow(frame) : null;
  const detailsAt=freshAt(details?.sampled_at,now);
  const freshDetails=detailsAt!==null&&instances.some(server=>server.id===instanceId&&server.software.toLowerCase()==='paper'&&['online','degraded'].includes(server.status))?details:null;
  const selectedWorlds=freshDetails&&detailsAt!==null?{
    at:detailsAt,complete:freshDetails.worlds_complete,
    worlds:freshDetails.worlds.map(world=>({folder:world.folder,dimension:world.dimension,loadedChunks:world.loaded_chunks,players:world.players})),
  }:null;
  const runtimeByID=new Map(runtime?.instances.map(item=>[item.instance_id,item]));
  const storageByID=new Map(storage?.instances.map(item=>[item.instance_id,item]));
  function network(row: HostRow) {
    return row.networkRx === null || row.networkTx === null ? null : row.networkRx + row.networkTx;
  }
  const snapshotHistory: Sample[] = history.map((row) => ({
    at: row.at, cpu: row.cpu, memory: row.memory, network: network(row), players: row.players,
  }));
  return {
    authoritative: true,
    incidents:options.incidents,
    observedSignals:options.observedSignals,
    instanceReadingsStale: options.instancesStale,
    updatedAt: latest?.at ?? now,
    host: {
      cpu: latest?.cpu ?? Number.NaN,
      memory: latest?.memory ?? Number.NaN,
      disk: latest?.disk ?? Number.NaN,
      network: latest ? network(latest) ?? Number.NaN : Number.NaN,
    },
    hostData: {
      rows: history, vcpus: frame?.payload.cpu.core_count || null,
      ramGiB: gib(frame?.payload.memory.total_bytes ?? null),
      availableRamGiB: gib(frame?.payload.memory.available_bytes ?? null),
      diskGiB: gib(frame?.payload.disk.total_bytes ?? null),
      freeDiskGiB: frame?.payload.disk.total_bytes != null && frame.payload.disk.used_bytes != null
        && frame.payload.disk.total_bytes >= frame.payload.disk.used_bytes
        ? gib(frame.payload.disk.total_bytes - frame.payload.disk.used_bytes) : null,
      swapGiB: gib(frame?.payload.memory.swap_total_bytes ?? null),
      uptimeSeconds: frame?.payload.uptime_seconds ?? null,
      hostname: frame?.payload.hostname ?? null, stale,
    },
    servers:instances.map(instance=>({
      ...instanceModel(instance,latest?.at??now,runtimeByID.get(instance.id),storageByID.get(instance.id),now),
      worldRuntime:instance.id===instanceId?selectedWorlds:null,
    })),
    history: snapshotHistory,
    events: [...audit.map(auditModel), ...hostLifecycleEvents(rollup ?? null), ...(pressure ?? []),
      ...(instanceId ? rosterEvents(instanceId, roster) : [])].sort((a, b) => b.at - a.at),
    players: instanceId ? playerModels(instanceId,roster,freshDetails) : [],
    logs, backups: instanceId ? backupModels(instanceId, inventory ?? null) : [],
  };
}
