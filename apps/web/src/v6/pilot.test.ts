import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BedrockPilot } from '../contracts';

const report = BedrockPilot.parse(JSON.parse(readFileSync(
  new URL('../../../../contracts/fixtures/api_bedrock_pilot.json',import.meta.url),'utf8',
)));
describe('Bedrock pilot status', () => {
  it.each([
    {id: 'other'}, {version:'preview'}, {auto_updates:'enabled'}, {pid:1234},
    {observed_at:'invalid'}, {cpu_percent:-1}, {rss_bytes:-1}, {rtt_ms:null},
    {players:{online:11,max:10}}, {players:{online:null,max:10}}, {status:'offline'},
  ])('rejects untrusted or inconsistent worker fields %j', patch => {
    expect(BedrockPilot.safeParse({...report,...patch}).success).toBe(false);
  });
  it('distinguishes a zero-player observation from unavailable discovery', () => {
    const empty = BedrockPilot.parse({...report, players:{online:0,max:10}});
    const missing = BedrockPilot.parse({...report, status:'degraded',players:{online:null,max:null},rtt_ms:null});
    expect(empty.players.online).toBe(0);
    expect(missing.players.online).toBeNull();
  });
});
