import type { Rollup } from "./live-adapters";
import { gib, mib } from "./live-adapters";
export type Metric = "cpu" | "memory" | "networkRx" | "networkTx";
export function seriesFor(h: Rollup, metric: Metric) {
	return h.points.map((p) => ({
		at: Date.parse(p.timestamp),
		aggregated: true,
		value:
			metric === "cpu"
				? p.cpu_avg_percent
				: metric === "memory"
					? gib(p.ram_used_avg_bytes)
					: mib(metric === "networkRx" ? p.net_rx_avg_bps : p.net_tx_avg_bps),
		minimum: metric === "cpu" ? p.cpu_min_percent : null,
		maximum:
			metric === "cpu"
				? p.cpu_max_percent
				: metric === "memory"
					? gib(p.ram_used_max_bytes)
					: null,
	}));
}
export function archiveMarkers(h: Rollup) {
	const first = Date.parse(h.points[0]?.timestamp ?? ""),
		end =
			Date.parse(h.points.at(-1)?.timestamp ?? "") + h.bucket_seconds * 1000;
	return h.markers
		.map((m, index) => ({
			id: m.timestamp + ":" + m.kind + ":" + index,
			at: Date.parse(m.timestamp),
			kind: m.kind,
			label: m.label,
			instance: m.instance_id,
		}))
		.filter((m) => m.at >= first && m.at < end);
}
export function archiveCSV(h: Rollup) {
	return [
		[
			"bucket_start_utc",
			"bucket_seconds",
			"cpu_mean_pct",
			"cpu_min_pct",
			"cpu_max_pct",
			"ram_mean_bytes",
			"ram_max_bytes",
			"rx_mean_bytes_s",
			"tx_mean_bytes_s",
		].join(","),
		...h.points.map((p) =>
			[
				new Date(p.timestamp).toISOString(),
				h.bucket_seconds,
				p.cpu_avg_percent,
				p.cpu_min_percent,
				p.cpu_max_percent,
				p.ram_used_avg_bytes,
				p.ram_used_max_bytes,
				p.net_rx_avg_bps,
				p.net_tx_avg_bps,
			]
				.map((x) => x ?? "")
				.join(","),
		),
	].join("\r\n");
}
