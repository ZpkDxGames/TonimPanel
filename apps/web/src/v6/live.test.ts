import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ApiAuditEvent, ApiInstanceSummary, ApiTelemetryHistory, InstanceRuntimeList, InstanceStorageList, InstanceWorldRuntime, Roster, WsConsoleBatch, WsVpsTelemetry,
} from '../contracts';
import { consoleModels, frameRow, gib, hostRows, instanceModel, liveSnapshot, playerModels, rosterEvents, hostLifecycleEvents, hostPressureEvent, tickMeasurement } from './live-adapters';
import { formatRate } from './telemetry';
import { detailReadScope } from "./live";
import {readInstances,totals} from './model';

const fixture = (name: string): unknown => JSON.parse(readFileSync(
  new URL('../../../../contracts/fixtures/' + name + '.json', import.meta.url), 'utf8',
));

describe('v6 canonical mappings', () => {
  it('converts bytes and distinct directional rates without filling nulls or guessing from total', () => {
    const sample = WsVpsTelemetry.parse(fixture('ws_vps_telemetry'));
    const row = frameRow(sample);
    expect(row.memory).toBeCloseTo(6.4);
    expect(row.load).toBe(.84);
    expect(row.disk).toBeCloseTo(42);
    expect(row.diskRead).toBe(1);
    expect(row.diskWrite).toBe(.5);
    expect(row.networkRx).toBe(.234375);
    expect(row.networkTx).toBe(.5859375);
    expect(formatRate(row.networkRx)).toBe('1.97 Mb/s');
    expect(row.players).toBeNull();
    sample.payload.network.rx_bps = null;
    expect(frameRow(sample).networkRx).toBeNull();
    expect(frameRow(sample).networkTx).toBe(row.networkTx);
  });

  it('marks an outage instead of drawing through it and caps the requested history', () => {
    const start = WsVpsTelemetry.parse(fixture('ws_vps_telemetry'));
    const end = { ...start, timestamp: new Date(Date.parse(start.timestamp) + 6000).toISOString() };
    expect(hostRows([start, end], null).map((row) => row.cpu)).toEqual([24.6, null, 24.6]);
    const long = ApiTelemetryHistory.parse(fixture('api_telemetry_history'));
    const latest = Date.parse(end.timestamp);
    expect(hostRows([end], long).every((row) => row.at >= latest - 1_800_000)).toBe(true);
  });

  it('uses server inventory and real capability fields, not preview names, disk or ping', () => {
    const raw = ApiInstanceSummary.parse(fixture('api_instance_summary'));
    const s = instanceModel(raw, 2_000_000);
    expect(s.id).toBe(raw.id);
    expect(s.address).toBe(raw.address);
    expect(s.allocated).toBe(gib(raw.resources.ram_allocated_bytes));
    expect(s.mspt).toBe(raw.game_metrics.mspt_avg);
    expect(s.ping).toBeNull();
    expect(s.disk).toBeNaN();
  });

  it('derives roster permissions by stable player UUID and honors disconnected protocol', () => {
    const roster = Roster.parse(fixture('api_players'));
    const [first] = playerModels('actual-id', roster);
    expect(first).toMatchObject({
      id: roster.online[0]?.id, serverId: 'actual-id', op: true, listed: true,
      world: '—', coords: '—',
    });
    expect(playerModels('actual-id', { ...roster, connected: false })).toEqual([]);
  });

  it('reports real count changes and lifecycle markers without inventing player identity', () => {
    const roster = Roster.parse(fixture('api_players'));
    const history = [
      { timestamp: '2026-12-12T16:20:01Z', count: 1 },
      { timestamp: '2026-12-12T16:20:02Z', count: 2 },
      { timestamp: '2026-12-12T16:21:02Z', count: 1 },
    ];
    expect(rosterEvents('actual', { ...roster, history })).toMatchObject([
      { serverId: 'actual', title: 'Online player count increased', category: 'Players' },
    ]);
    const rollup = ApiTelemetryHistory.parse(fixture('api_telemetry_history'));
    expect(hostLifecycleEvents(rollup)).toHaveLength(rollup.markers.length);
  });

  it('only raises pressure notices grounded in measured server samples', () => {
    const frame = WsVpsTelemetry.parse(fixture('ws_vps_telemetry'));
    expect(hostPressureEvent(frame, 'cpu', 'Normal')).toBeNull();
    frame.payload.cpu.total_percent = 92;
    expect(hostPressureEvent(frame, 'cpu', 'Critical')).toMatchObject({
      title: 'High host CPU', urgency: 'High',
      message: 'Critical: 92.0% in a server sample observed during this session.',
    });
    frame.payload.cpu.total_percent = null;
    expect(hostPressureEvent(frame, 'cpu', 'Critical')).toBeNull();
  });

  it('uses a reported TPS target and suppresses TPS warnings for unavailable instances', () => {
    const instance = ApiInstanceSummary.parse(fixture('api_instance_summary'));
    instance.status = 'online';
    instance.game_metrics.configured_tick_rate = 10;
    instance.game_metrics.tps = 7;
    expect(tickMeasurement(instance)).toEqual({ target: 10, tps: 7, deficit: 30 });
    instance.status = 'offline';
    expect(tickMeasurement(instance)).toBeNull();
  });

  it('never invents data before an authenticated frame is available', () => {
    const data = liveSnapshot({
      frame: null, history: [], instances: [], audit: [], logs: [], roster: null,
      instanceId: undefined, now: 42, stale: true,
    });
    expect(data.authoritative).toBe(true);
    expect(data.updatedAt).toBe(42);
    expect(data.host.cpu).toBeNaN();
    expect(data.host.memory).toBeNaN();
    expect(data.hostData?.uptimeSeconds).toBeNull();
    expect(data.servers).toEqual([]);
    expect(data.history).toEqual([]);
    expect(data.events).toEqual([]);
  });

  it('renders actual audit and console records without manufacturing successful operations', () => {
    const raw = ApiAuditEvent.parse(fixture('api_audit_event'));
    const batch = WsConsoleBatch.parse(fixture('ws_console_batch'));
    const logs = consoleModels(batch);
    expect(logs[0]?.message).toBe(batch.payload.lines[0]?.message);
    const snap = liveSnapshot({
      frame: null, history: [], instances: [], audit: [raw], logs, roster: null,
      instanceId: undefined, now: 42, stale: true,
    });
    expect(snap.events[0]?.message).toBe(raw.summary);
    expect(snap.events[0]?.serverId).toBe(raw.instance_id || 'vps');
    expect(snap.logs).toEqual(logs);
  });
});


describe('authoritative instance supplements',()=>{
  const now=Date.parse('2026-01-01T00:00:05Z');
  const java=ApiInstanceSummary.parse(fixture('api_instance_summary'));
  const velocity={...java,id:'velocity',software:'velocity' as const};
  const base={frame:null,history:[],audit:[],logs:[],roster:null,instanceId:undefined,now,stale:false};

  it('counts Bedrock once and shows only fresh UDP timing without JVM allocation',()=>{
    const bds=ApiInstanceSummary.parse(fixture('api_instance_bedrock_summary'));
    const runtime=InstanceRuntimeList.parse(fixture('api_instance_runtime'));
    const sample=runtime.instances.find(item=>item.instance_id===bds.id);
    const all=readInstances(liveSnapshot({...base,instances:[java,bds,velocity],runtime}));
    expect(all.find(item=>item.bedrock)).toMatchObject({players:4,capacity:20,ping:.81,tps:null,allocated:null,javaVersion:null});
    expect(totals(all).players).toBe((java.players.online??0)+4);
    expect(totals(all).slots).toBe((java.players.max??0)+20);
    expect(instanceModel(bds,now,sample,undefined,now+20_000).ping).toBeNull();
    expect(instanceModel({...bds,status:'offline'},now,sample).ping).toBeNull();
  });

  it('keeps advertised proxy slots distinct from game totals and expires its VPS RTT',()=>{
    const runtime=InstanceRuntimeList.parse(fixture('api_instance_runtime'));
    const v=runtime.instances.find(item=>item.instance_id==='velocity');
    const live=liveSnapshot({...base,instances:[java,velocity],runtime});
    const hosts=readInstances(live);
    expect(hosts.find(item=>item.proxy)).toMatchObject({players:0,capacity:50,ping:.26,javaVersion:'25.0.1'});
    expect(totals(hosts).players).toBe(java.players.online);
    expect(totals(hosts).slots).toBe(java.players.max);
    expect(instanceModel(velocity,now,v,undefined,now+20_000)).toMatchObject({players:null,capacity:null,ping:null});
    expect(instanceModel({...velocity,status:'offline'},now,v)).toMatchObject({players:null,capacity:null,ping:null});
  });

  it('uses allocated bytes, same filesystem free space, and never renders secret flags',()=>{
    const runtime=InstanceRuntimeList.parse(fixture('api_instance_runtime'));
    const [safe]=runtime.instances;
    if(!safe)throw Error('runtime fixture required');
    const raw=InstanceStorageList.parse({instances:[{instance_id:java.id,sampled_at:new Date(now).toISOString(),
      size_bytes:4*2**30,filesystem_available_bytes:12*2**30,worlds:[{name:'world',size_bytes:2*2**30},{name:'other',size_bytes:null}]}]});
    const live=liveSnapshot({...base,instances:[java],storage:raw});
    expect(readInstances(live)[0]).toMatchObject({disk:4,diskCapacity:16,freeDisk:12,worldSizes:[{name:'world',sizeGiB:2},{name:'other',sizeGiB:null}]});
    expect(instanceModel(java,now,{...safe,jvm_launch_flags:['-Xmx2048M','-XX:+UseG1GC','-Dsecret=private']})).toMatchObject({jvmLaunchFlags:['-Xmx2048M','-XX:+UseG1GC']});
    const unknown=InstanceStorageList.parse({instances:[{instance_id:java.id,sampled_at:null,size_bytes:0,filesystem_available_bytes:null,worlds:null}]});
    expect(readInstances(liveSnapshot({...base,instances:[java],storage:unknown}))[0]).toMatchObject({disk:0,diskCapacity:Number.NaN,worldSizes:null});
  });

  it('joins only current Paper snapshots and roster UUIDs; never invents session time',()=>{
    const runtime=InstanceWorldRuntime.parse(fixture('api_instance_runtime_details'));
    const [person]=runtime.players;
    if(!person)throw Error('player fixture required');
    const roster={connected:true,online:[{id:person.uuid,name:'Actual'},{id:'00000000-0000-4000-8000-000000000001',name:'Other'}],allowlist:[],operators:[],bans:[],history:[]};
    const options={...base,instances:[java],instanceId:java.id,roster,details:runtime};
    const live=liveSnapshot(options);
    expect(live.servers[0]?.worldRuntime).toMatchObject({complete:true,worlds:[{folder:'world',loadedChunks:128,players:1}]});
    expect(live.players).toMatchObject([{name:'Actual',ping:42,coords:'-12.25 / 70.00 / 8.50',since:Number.NaN},{name:'Other',ping:Number.NaN,world:'—'}]);
    expect(liveSnapshot({...options,now:now+20_000}).players[0]).toMatchObject({ping:Number.NaN,world:'—'});
    expect(liveSnapshot({...options,details:{...runtime,sampled_at:null}}).servers[0]?.worldRuntime).toBeNull();
    expect(liveSnapshot({...options,details:{...runtime,worlds_complete:false}}).servers[0]?.worldRuntime?.complete).toBe(false);
  });
});
describe("instance detail feed scopes", () => {
  it("keeps console preview and existing backup consumers but stops irrelevant detail feeds", () => {
    expect(detailReadScope(undefined)).toEqual({ console: true, backups: true });
    expect(detailReadScope("")).toEqual({ console: true, backups: true });
    expect(detailReadScope("overview")).toEqual({ console: true, backups: true });
    expect(detailReadScope("console")).toEqual({ console: true, backups: false });
    for (const tab of ["worlds", "backups"]) {
      expect(detailReadScope(tab)).toEqual({ console: false, backups: true });
    }
    for (const tab of ["players", "events", "files", "mods", "settings", "gamerules"]) {
      expect(detailReadScope(tab)).toEqual({ console: false, backups: false });
    }
  });
});
