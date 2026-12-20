import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ApiAuditEvent, ApiInstanceSummary, ApiTelemetryHistory, Roster, WsConsoleBatch, WsVpsTelemetry,
} from '../contracts';
import { consoleModels, frameRow, gib, hostRows, instanceModel, liveSnapshot, playerModels, rosterEvents, hostLifecycleEvents, hostPressureEvent, tickMeasurement } from './live-adapters';
import { formatRate } from './telemetry';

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
