import { describe, expect, it } from 'vitest';
import { BedrockConsole, BedrockTelemetry, currentBedrockTelemetry } from './bedrockRuntimeContract';

const now = Date.parse('2026-12-19T12:00:00Z');
const telemetry = {
  state:'online', cpu_percent:0, memory_bytes:null, memory_limit_bytes:null,
  players_online:0, players_max:null, sampled_at:'2026-12-19T12:00:00Z',
  commands_available:false,
};
describe('Bedrock runtime', () => {
  it('preserves measured zero and missing metrics without enabling commands', () => {
    const value = BedrockTelemetry.parse(telemetry);
    expect(currentBedrockTelemetry(value, now)?.cpu_percent).toBe(0);
    expect(value.memory_bytes).toBeNull();
    expect(value.commands_available).toBe(false);
    expect(BedrockTelemetry.safeParse({...value,commands_available:'true'}).success).toBe(false);
  });
  it('discards stale and future readings', () => {
    const value = BedrockTelemetry.parse(telemetry);
    expect(currentBedrockTelemetry(value, now+15000)).toBeUndefined();
    expect(currentBedrockTelemetry(value, now-3100)).toBeUndefined();
  });
  it('requires explicit availability for lifecycle lines', () => {
    expect(BedrockConsole.safeParse({lines:[]}).success).toBe(false);
    expect(BedrockConsole.parse({available:true,lines:[{id:'1',at:null,text:'service started'}]}).lines).toHaveLength(1);
  });
});
