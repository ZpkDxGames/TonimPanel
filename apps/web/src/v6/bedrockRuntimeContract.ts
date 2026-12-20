import { z } from 'zod';

const timestamp = z.iso.datetime({ offset: true });
const count = z.number().int().nonnegative().safe().nullable();
export const BedrockTelemetry = z.object({
  state: z.string().nullable(),
  cpu_percent: z.number().nonnegative().nullable(),
  memory_bytes: count,
  memory_limit_bytes: count,
  players_online: count,
  players_max: count,
  sampled_at: timestamp.nullable(),
  commands_available: z.boolean(),
});
export const BedrockConsole = z.object({
  available: z.boolean(),
  lines: z.array(z.object({ id: z.union([z.string(), z.number().int().safe()]), at: timestamp.nullable(), text: z.string().max(4000) })).max(500),
});
export const bedrockCommand = z.object({ action: z.literal('list') }).strict();
export const commandResult = z.discriminatedUnion('accepted', [
  z.object({ accepted: z.literal(true), request_id: z.string().min(1) }),
  z.object({ accepted: z.literal(false) }),
]);
export const maxSampleAge = 15_000;
export function currentBedrockTelemetry(value: z.infer<typeof BedrockTelemetry> | undefined, now: number) {
  const age = now - Date.parse(value?.sampled_at ?? '');
  return Number.isFinite(age) && age >= -3000 && age < maxSampleAge ? value : undefined;
}
