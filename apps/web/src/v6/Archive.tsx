import { memo, useMemo } from "react";
import { useArchive } from "./live";
import type { Rollup } from "./live-adapters";
import { formatRate } from "./telemetry";
import { fmt } from "./model";
import { useGraph } from "./Overlays";
import { TelemetryChart } from "./TelemetryChart";
import { Picker, SegmentedControl, tone } from "./UI";
import { Icon } from "./Icon";
import { stats } from "./vps-metrics-fixture";
import { archiveCSV, archiveMarkers, seriesFor } from "./archive-data";

import {
	extremumLabel,
	suppliedCoverage,
	type ArchiveViewState,
} from "./metrics-view";
const ranges = [
	["15m", "15 min"],
	["1h", "1 hour"],
	["6h", "6 hours"],
	["24h", "24 hours"],
	["7d", "7 days"],
] as const;
const metrics = {
	cpu: ["Host CPU", "%", "accent"],
	memory: ["Host RAM", " GiB", "memory"],
	networkRx: ["Receive", "", "survival"],
	networkTx: ["Transmit", "", "towny"],
} as const;
const when = (v: number) =>
	new Date(v).toLocaleString(undefined, {
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
function Export({ data }: { data: Rollup }) {
	function save() {
		const url = URL.createObjectURL(
			new Blob([archiveCSV(data)], { type: "text/csv;charset=utf-8" }),
		);
		const a = document.createElement("a");
		a.href = url;
		a.download = "host-history-" + data.range + ".csv";
		a.click();
		setTimeout(() => URL.revokeObjectURL(url), 500);
	}
	return (
		<button type="button" className="button" onClick={save}>
			Export CSV
		</button>
	);
}
export const Archive = memo(function Archive({
	enabled,
	view,
	onViewChange,
}: {
	enabled: boolean;
	view: ArchiveViewState;
	onViewChange(next: ArchiveViewState): void;
}) {
	const { range, metric, compare, part } = view;
	const setRange = (range: ArchiveViewState["range"]) =>
		onViewChange({ ...view, range });
	const setMetric = (metric: ArchiveViewState["metric"]) =>
		onViewChange({ ...view, metric });
	const setCompare = (compare: boolean) => onViewChange({ ...view, compare });
	const setPart = (part: ArchiveViewState["part"]) =>
		onViewChange({ ...view, part });
	const query = useArchive(range, enabled),
		data = enabled && !query.isError ? query.data : undefined;
	const pending = enabled && query.isPending;
	const [label, unit, color] = metrics[metric],
		graph = useGraph(
			"host:" + metric,
			label,
			color,
			metric === "cpu" || metric === "memory",
		);
	const rows = useMemo(
			() => (data ? seriesFor(data, metric) : []),
			[data, metric],
		),
		markers = useMemo(() => (data ? archiveMarkers(data) : []), [data]);
	const firstRow = rows.at(0);
	const summary = stats(rows),
		end = (rows.at(-1)?.at ?? 0) + (data?.bucket_seconds ?? 0) * 1000;
	const format = (v: number | null) =>
		metric.startsWith("network") ? formatRate(v) : fmt(v, unit, 1);
	const n = Math.max(1, Math.floor(rows.length / Number(part))),
		windows = [rows.slice(-2 * n, -n), rows.slice(-n)],
		sides = windows.map(stats);
	return (
		<section
			className="panel history-studio atlas-metrics-archive"
			aria-label="Historical metrics"
		>
			<header className="studio-head">
				<div>
					<small className="studio-kicker">
						<Icon name="chart" size={13} /> Host archive
					</small>
					<h2>Historical readings</h2>
					<p>
						Completed buckets from the local collector. No live measurements are
						substituted.
					</p>
				</div>
				<div className="studio-actions">
					<Picker
						label="Archive window"
						value={range}
						items={ranges.map(([k, v]) => [k, v])}
						change={(v) => {
							const known = ranges.find(([k]) => k === v);
							if (known) setRange(known[0]);
						}}
					/>
					{data && <Export data={data} />}
				</div>
			</header>
			<div className="studio-toolbar">
				<SegmentedControl
					label="Historical signal"
					value={metric}
					change={setMetric}
					options={[
						["cpu", "CPU"],
						["memory", "RAM"],
						["networkRx", "Receive"],
						["networkTx", "Transmit"],
					]}
				/>
				{data && (
					<small>
						{query.isFetching ? "Refreshing · " : ""}
						{data.bucket_seconds / 60} min buckets · local time
					</small>
				)}
			</div>
			{!data ? (
				<div className="studio-placeholder" aria-busy={pending}>
					<Icon name="chart" size={24} />
					<strong>
						{!enabled
							? "Archive requires a live collector"
							: query.isError
								? "History unavailable"
								: "Loading history"}
					</strong>
					<small>
						{!enabled
							? "Preview data is never substituted for stored measurements."
							: query.isError
								? "The selected window could not be verified."
								: "Reading the selected window…"}
					</small>
					{enabled && query.isError && (
						<button
							type="button"
							className="button"
							onClick={() => void query.refetch()}
						>
							Try again
						</button>
					)}
				</div>
			) : (
				<>
					<div className="studio-workbench atlas-archive-workbench">
						<div
							className="studio-trace atlas-archive-trace"
							style={tone(color)}
						>
							<header>
								<div>
									<small className="studio-kicker">
										{label} · bucket means
									</small>
									<strong>
										{summary.count
											? format(summary.average)
											: "No measured values"}
									</strong>
									<small>
										{suppliedCoverage(summary.count, summary.total, "buckets")}
									</small>
								</div>
								{graph.button}
							</header>
							<TelemetryChart
								key={metric + range}
								graph={graph}
								series={metric}
								label={"Archived " + label}
								unit={unit}
								points={rows}
								windowEnd={end}
								markers={markers.slice(-100)}
								capacity={null}
							/>
							<small>
								{firstRow
									? when(firstRow.at) + " to " + when(end)
									: "No recorded window"}{" "}
								· mean of available bucket means
							</small>
						</div>
						<aside className="studio-evidence atlas-archive-evidence">
							<small className="studio-kicker">Reading evidence</small>
							<dl>
								<div>
									<dt>Coverage</dt>
									<dd>
										{summary.count} / {rows.length} buckets
									</dd>
								</div>
								<div>
									<dt>Missing</dt>
									<dd>{rows.length - summary.count}</dd>
								</div>
								<div>
									<dt>
										{extremumLabel(
											"Measured peak",
											summary.peakCount,
											summary.count,
										)}
									</dt>
									<dd>
										{summary.peak === null
											? "Not collected"
											: format(summary.peak)}
									</dd>
								</div>
								<div>
									<dt>
										{extremumLabel(
											"Measured low",
											summary.lowCount,
											summary.count,
										)}
									</dt>
									<dd>
										{summary.low === null
											? "Not collected"
											: format(summary.low)}
									</dd>
								</div>
							</dl>
							<button
								type="button"
								className="link"
								aria-expanded={compare}
								onClick={() => setCompare(!compare)}
							>
								{compare ? "Hide comparison" : "Compare periods"}{" "}
								<Icon name="arrow" size={13} />
							</button>
							{compare && (
								<div className="studio-comparison">
									<Picker
										label="Comparison span"
										value={part}
										items={[
											["2", "Half window"],
											["4", "Quarter window"],
											["8", "Eighth window"],
										]}
										change={(v) => {
											if (v === "2" || v === "4" || v === "8") setPart(v);
										}}
									/>
									{sides.map((x, i) => (
										<p key={i ? "later" : "earlier"}>
											{i ? "Later" : "Earlier"} {x.total} buckets{" "}
											<b>{format(x.average)}</b>
											<small>
												{x.count} measured · starts{" "}
												{windows[i]?.[0]
													? when(windows[i][0].at)
													: "no supplied bucket"}
											</small>
										</p>
									))}
								</div>
							)}
						</aside>
					</div>
					<details className="studio-markers">
						<summary>
							<Icon name="activity" size={14} /> Recorded markers{" "}
							<b>{markers.length}</b>
						</summary>
						{markers.length ? (
							<ul>
								{markers.slice(-100).map((m) => (
									<li key={m.id}>
										<time>{when(m.at)}</time> {m.label}
										{m.instance ? " · " + m.instance : ""}
									</li>
								))}
							</ul>
						) : (
							<p>No recorded restart or crash marker in this window.</p>
						)}
						{markers.length > 100 && <p>Showing the latest 100 markers.</p>}
					</details>
					<footer className="studio-footer">
						<small>
							Gaps are unmeasured, not zero. Storage usage and load are
							live-only.
						</small>
						<button
							className="link"
							type="button"
							disabled={query.isFetching}
							onClick={() => void query.refetch()}
						>
							Refresh archive
						</button>
					</footer>
				</>
			)}
		</section>
	);
});
