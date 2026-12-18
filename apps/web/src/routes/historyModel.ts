import type { z } from "zod";
import type { ApiTelemetryHistoryPointsItem } from "../contracts";

type Bucket = z.infer<typeof ApiTelemetryHistoryPointsItem>;
type Field = Exclude<keyof Bucket, "timestamp">;
export type ChartBucket = Bucket & { timeMs: number };
const noReadings = {
	cpu_avg_percent: null,
	cpu_min_percent: null,
	cpu_max_percent: null,
	ram_used_avg_bytes: null,
	ram_used_max_bytes: null,
	net_rx_avg_bps: null,
	net_tx_avg_bps: null,
};

export function chartHistory(buckets: readonly Bucket[], seconds: number) {
	const ordered = buckets
		.map((bucket) => ({ ...bucket, timeMs: Date.parse(bucket.timestamp) }))
		.filter((bucket) => Number.isFinite(bucket.timeMs))
		.sort((a, b) => a.timeMs - b.timeMs);
	const points: ChartBucket[] = [];
	const step = seconds * 1000;
	for (const bucket of ordered) {
		const prior = points.at(-1);
		if (prior?.timeMs === bucket.timeMs) continue;
		if (prior && step > 0 && bucket.timeMs - prior.timeMs > step) {
			const timeMs = prior.timeMs + step;
			points.push({
				...noReadings,
				timestamp: new Date(timeMs).toISOString(),
				timeMs,
			});
		}
		points.push(bucket);
	}
	const start = points[0]?.timeMs;
	const last = points.at(-1)?.timeMs;
	return {
		points,
		domain:
			start === undefined || last === undefined
				? undefined
				: ([start, last + Math.max(step, 1_000)] as const),
	};
}

export function latestHistoryMeasurement(
	points: readonly ChartBucket[],
	fields: readonly Field[],
) {
	for (let index = points.length - 1; index >= 0; index--) {
		const bucket = points[index];
		if (bucket && fields.some((field) => bucket[field] !== null)) return bucket;
	}
	return undefined;
}

export function historyTick(timeMs: number, wideRange: boolean) {
	const value = new Date(timeMs);
	if (!Number.isFinite(value.getTime())) return "—";
	const date = value.toISOString();
	return wideRange ? date.slice(5, 16).replace("T", " ") : date.slice(11, 16);
}

export function historyAxisTicks(
	domain: readonly [number, number],
	seconds: number,
	count: number,
) {
	const [start, end] = domain;
	const step = Math.max(1, seconds) * 1000;
	const buckets = Math.max(1, Math.round((end - start) / step));
	const intervals = Math.max(1, Math.min(buckets, count - 1));
	return Array.from({ length: intervals + 1 }, (_, i) =>
		i === intervals
			? end
			: start + Math.round((buckets * i) / intervals) * step,
	);
}
