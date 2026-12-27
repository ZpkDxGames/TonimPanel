import { memo, useMemo, useState } from "react";
import { useArchive, type ArchiveRange } from "./live";
import type { Rollup } from "./live-adapters";
import { formatRate } from "./telemetry";
import { fmt } from "./model";
import { useGraph } from "./Overlays";
import { TelemetryChart } from "./TelemetryChart";
import { Picker, SegmentedControl, tone } from "./UI";
import { Icon } from "./Icon";
import { stats } from "./vps-metrics-fixture";
import {
	archiveCSV,
	archiveMarkers,
	seriesFor,
	type Metric,
} from "./archive-data";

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
}: {
	enabled: boolean;
}) {
	const [range, setRange] = useState<ArchiveRange>("1h"),
		[metric, setMetric] = useState<Metric>("cpu"),
		[compare, setCompare] = useState(false),
		[part, setPart] = useState("2");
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
	const summary = stats(rows),
		end = (rows.at(-1)?.at ?? 0) + (data?.bucket_seconds ?? 0) * 1000;
	const format = (v: number | null) =>
		metric.startsWith("network") ? formatRate(v) : fmt(v, unit, 1);
	const n = Math.max(1, Math.floor(rows.length / Number(part))),
		windows = [rows.slice(-2 * n, -n), rows.slice(-n)],
		sides = windows.map(stats);
	return (
		<section className="panel history-studio" aria-label="Historical metrics">
			<header className="studio-head">
				<div>
					<small className="studio-kicker">
						<Icon name="chart" size={13} /> Host archive
					</small>
					<h2>Historical readings</h2>
					<p>Completed buckets from the local collector.</p>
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
					<small>{data.bucket_seconds / 60} min buckets · local time</small>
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
					<div className="studio-workbench">
						<div className="studio-trace" style={tone(color)}>
							<header>
								<div>
									<small className="studio-kicker">
										{label} · bucket means
									</small>
									<strong>{format(summary.average)}</strong>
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
								{when(rows[0]?.at ?? end)} to {when(end)} · mean of available
								bucket means
							</small>
						</div>
						<aside className="studio-evidence">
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
									<dt>Measured peak</dt>
									<dd>
										{summary.peak === null
											? "Not collected"
											: format(summary.peak)}
									</dd>
								</div>
								<div>
									<dt>Measured low</dt>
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
											if (["2", "4", "8"].includes(v)) setPart(v);
										}}
									/>
									{sides.map((x, i) => (
										<p key={i ? "later" : "earlier"}>
											{i ? "Later" : "Earlier"} {x.total} buckets{" "}
											<b>{format(x.average)}</b>
											<small>
												{x.count} measured · starts{" "}
												{when(windows[i]?.[0]?.at ?? end)}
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
