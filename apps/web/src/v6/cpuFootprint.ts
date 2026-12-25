import { z } from "zod";

export const CPU_FOOTPRINT_MAX_AGE_MS = 6000;
const percent = z.number().min(0).max(100).nullable();
export const CpuFootprint = z.object({
	sampled_at: z.iso.datetime({ offset: true }).nullable(),
	window_seconds: z.number().positive().nullable(),
	host_percent: percent,
	instances: z.array(z.object({
		instance_id: z.string().min(1),
		cpu_percent: percent,
	})),
	untracked_percent: percent,
	complete: z.boolean(),
});

export function alignedCpuFootprint(
	sample: z.infer<typeof CpuFootprint> | undefined,
	instanceIds: readonly string[],
	now: number,
) {
	const at = sample?.sampled_at ? Date.parse(sample.sampled_at) : Number.NaN;
	const age = now - at;
	if (!sample || !sample.window_seconds || !Number.isFinite(age) || age < -3000 || age >= CPU_FOOTPRINT_MAX_AGE_MS) return null;
	const instances = new Map(sample.instances.map(({ instance_id, cpu_percent }) => [instance_id, cpu_percent]));
	if (instances.size !== sample.instances.length) return null;
	const total = [...instances.values()].reduce<number>((sum, v) => sum + (v ?? 0), 0);
	const exactInventory = instanceIds.length === instances.size && new Set(instanceIds).size === instanceIds.length;
	const reconciles = sample.host_percent != null && sample.untracked_percent != null &&
		Math.abs(total + sample.untracked_percent - sample.host_percent) < 0.000001;
	const complete =
		exactInventory && reconciles && sample.complete && sample.host_percent !== null && sample.untracked_percent !== null
		&& instanceIds.every((id) => instances.has(id))
		&& [...instances.values()].every((value) => value !== null);
	return {
		host: sample.host_percent,
		instances,
		windowSeconds: sample.window_seconds,
		complete,
		untracked: complete ? sample.untracked_percent : null,
	};
}

export function cpuIdlePercent(used: number | null): number | null {
	return used !== null && Number.isFinite(used) && used >= 0 && used <= 100 ? 100 - used : null;
}
