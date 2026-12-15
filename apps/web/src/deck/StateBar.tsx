import { formatStateLegend, type StateCounts } from "../fleet/fleetModel";

export function StateBar({ counts }: { counts: StateCounts }) {
	const total =
		counts.online +
		counts.crashed +
		counts.degraded +
		counts.starting +
		counts.stopping +
		counts.restarting +
		counts.offline;
	const transitional = counts.starting + counts.stopping + counts.restarting;
	const segments: { key: string; count: number; tone: string }[] = [
		{ key: "crashed", count: counts.crashed, tone: "crashed" },
		{ key: "degraded", count: counts.degraded, tone: "warn" },
		{ key: "transitional", count: transitional, tone: "warn" },
		{ key: "online", count: counts.online, tone: "online" },
		{ key: "offline", count: counts.offline, tone: "idle" },
	].filter((s) => s.count > 0);

	const legend = formatStateLegend(counts, total);

	return (
		<div className="dk-statebar">
			<div className="dk-statebar-track" aria-hidden="true">
				{segments.map((seg) => (
					<span
						key={seg.key}
						className="dk-statebar-seg"
						data-tone={seg.tone}
						style={{ flexGrow: seg.count }}
					/>
				))}
			</div>
			<p className="dk-statebar-legend">{legend}</p>
		</div>
	);
}
