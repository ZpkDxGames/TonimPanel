import { healthThresholds } from "../health-thresholds";
import { pressure, type Level } from "../stores/pressure";
import { gib } from "../fleet/fleetModel";
import type { InstanceSummary, TabLoadPoint } from "./instanceModel";

export function memoryReadout({
	resources,
	pid,
}: Pick<InstanceSummary, "resources" | "pid">) {
	return {
		rss: gib(pid === null ? null : resources.ram_used_bytes),
		heap: gib(resources.ram_allocated_bytes),
	};
}
export function processLoad() {
	const { warnAbovePercent, criticalAbovePercent, sustainedSeconds } =
		healthThresholds.cpu;
	const read = pressure(
		warnAbovePercent,
		criticalAbovePercent,
		sustainedSeconds,
	);
	let last = 0,
		process: number | null = null;
	return (pid: number | null, at: number, cpu: number | null): Level => {
		if (pid !== process || at - last > 5000 || at < last) read(null, at);
		last = at;
		process = pid;
		return read(pid === null ? null : cpu, at);
	};
}
export function loadSeries(samples: readonly TabLoadPoint[], cpu: boolean) {
	const points = samples.map((p) => ({
		t: p.at,
		v: cpu ? p.cpuPercent : p.rssMiB === null ? null : p.rssMiB / 1024,
	}));
	const peak = Math.max(0, ...points.map((p) => p.v ?? 0));
	const max = cpu
		? Math.max(100, Math.ceil(peak / 25) * 25)
		: Math.max(1, Math.ceil(peak));
	const label = cpu
		? "Process CPU · 100% per logical core"
		: "Process RSS · resident memory";
	const unit = cpu ? "%" : "GiB";
	return { points, max, label, unit };
}
