import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BedrockConsole, BedrockTelemetry, bedrockCommand, commandResult, currentBedrockTelemetry } from './bedrockRuntimeContract';

const now = Date.parse('2026-01-01T00:00:03Z');
const fixture = (name: 'telemetry' | 'console' | 'command' | 'command_result'): unknown => JSON.parse(readFileSync(
  new URL(`../../../../contracts/fixtures/api_bedrock_${name}.json`, import.meta.url), 'utf8',
));
const telemetry = fixture('telemetry');

describe('Bedrock runtime', () => {
  it('preserves measured zero and missing metrics without enabling commands', () => {
    const value = BedrockTelemetry.parse(telemetry);
    expect(currentBedrockTelemetry(value, now)?.cpu_percent).toBe(2.5);
    expect(value.players_online).toBeNull();
    const zero = BedrockTelemetry.parse({...value, players_online: 0, players_max: 10});
    expect(currentBedrockTelemetry(zero, now)?.players_online).toBe(0);
    expect(value.commands_available).toBe(false);
    expect(BedrockTelemetry.safeParse({...value,commands_available:'true'}).success).toBe(false);
  });
  it('recognizes the native list request and distinguishes queue acceptance from unavailable', () => {
    expect(bedrockCommand.parse(fixture('command'))).toEqual({action: 'list'});
    expect(commandResult.parse(fixture('command_result')).accepted).toBe(true);
    expect(commandResult.parse({accepted: false}).accepted).toBe(false);
    expect(commandResult.safeParse({accepted: true}).success).toBe(false);
  });
  it('discards stale and future readings', () => {
    const value = BedrockTelemetry.parse(telemetry);
    expect(currentBedrockTelemetry(value, now+15000)).toBeUndefined();
    expect(currentBedrockTelemetry(value, now-3100)).toBeUndefined();
  });
  it('requires explicit availability for lifecycle lines', () => {
    expect(BedrockConsole.safeParse({lines:[]}).success).toBe(false);
    expect(BedrockConsole.parse(fixture('console')).lines).toHaveLength(1);
  });
});
