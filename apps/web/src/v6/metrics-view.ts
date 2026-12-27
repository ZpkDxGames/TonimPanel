import type { ArchiveRange } from "./live";
import type { Metric } from "./archive-data";
import type { VpsWindow } from "./vps-metrics-fixture";
export type ArchiveViewState = {
	range: ArchiveRange;
	metric: Metric;
	compare: boolean;
	part: "2" | "4" | "8";
};
export type MetricsViewState = {
	mode: "live" | "archive";
	range: VpsWindow["id"];
	compute: "cpu" | "load";
	network: "networkRx" | "networkTx";
	storage: "disk" | "diskRead" | "diskWrite";
	archive: ArchiveViewState;
};
export const initialMetricsView = (): MetricsViewState => ({
	mode: "live",
	range: "1min",
	compute: "cpu",
	network: "networkRx",
	storage: "disk",
	archive: { range: "1h", metric: "cpu", compare: false, part: "2" },
});
/** Counts describe supplied sample positions, not complete wall-clock collection. */
export function suppliedCoverage(
	count: number,
	total: number,
	unit: "readings" | "buckets",
) {
	if (!total)
		return (
			"No " + (unit === "buckets" ? "recorded buckets" : "supplied readings")
		);
	return `${count}/${total} measured ${unit}`;
}

/** A partial extremum is evidence only for the measured positions that supplied it. */
export function extremumLabel(label: string, known: number, measured: number) {
	return known < measured ? `${label} · ${known}/${measured}` : label;
}
