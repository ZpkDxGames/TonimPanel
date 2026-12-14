import { useQuery } from "@tanstack/react-query";
import { memo, useState } from "react";
import {
	CartesianGrid,
	Line,
	LineChart,
	ReferenceLine,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import { request } from "../api/request";
import { ApiTelemetryHistory } from "../contracts";

const metrics = {
	CPU: {
		question: "How has CPU load changed?",
		unit: "%",
		divisor: 1,
		series: [
			["cpu_avg_percent", "Average"],
			["cpu_min_percent", "Minimum"],
			["cpu_max_percent", "Maximum"],
		],
	},
	RAM: {
		question: "How much RAM was in use?",
		unit: "GiB",
		divisor: 2 ** 30,
		series: [
			["ram_used_avg_bytes", "Average"],
			["ram_used_max_bytes", "Maximum"],
		],
	},
	Network: {
		question: "How much traffic crossed the interface?",
		unit: "KiB/s",
		divisor: 1024,
		series: [
			["net_rx_avg_bps", "Receive"],
			["net_tx_avg_bps", "Transmit"],
		],
	},
} as const;
function History() {
	const [range, setRange] = useState("15m"),
		[table, setTable] = useState(false);
	const [metric, setMetric] = useState<keyof typeof metrics>("CPU");
	const config = metrics[metric];
	const [hidden, setHidden] = useState<string[]>([]);
	const q = useQuery({
		queryKey: ["history", range],
		queryFn: async () =>
			ApiTelemetryHistory.parse(
				await request(`/api/vps/telemetry/history?range=${range}`),
			),
		refetchInterval: 60000,
	});
	const points = q.data?.points ?? [],
		marks = q.data?.markers ?? [];
	return (
		<section className="card">
			<h2>{config.question}</h2>
			<label>
				Historical metric
				<select
					value={metric}
					onChange={(e) => {
						setMetric(e.target.value as keyof typeof metrics);
						setHidden([]);
					}}
				>
					{Object.keys(metrics).map((k) => (
						<option key={k}>{k}</option>
					))}
				</select>
			</label>
			<p>
				{config.series.map((x) => x[1]).join(" / ")} in {config.unit} per{" "}
				{q.data?.bucket_seconds ?? "—"}-second bucket.
			</p>
			<label>
				History range
				<select
					value={range}
					onChange={(e) => {
						setRange(e.target.value);
					}}
				>
					{["15m", "1h", "6h", "24h", "7d"].map((v) => (
						<option key={v}>{v}</option>
					))}
				</select>
			</label>
			{q.isError ? (
				<button type="button" onClick={() => q.refetch()}>
					History unavailable · Retry
				</button>
			) : q.isPending ? (
				<p>Loading history…</p>
			) : (
				<>
					{!points.some((p) =>
						config.series.some(([key]) => p[key] != null),
					) && <p>No completed {metric} measurements for this range.</p>}
					<fieldset>
						<legend>Visible series</legend>
						{config.series.map(([key, name]) => (
							<button
								type="button"
								key={key}
								aria-pressed={!hidden.includes(key)}
								onClick={() =>
									setHidden((v) =>
										v.includes(key) ? v.filter((x) => x !== key) : [...v, key],
									)
								}
							>
								{name}
							</button>
						))}
					</fieldset>
					<ResponsiveContainer width="100%" height={250}>
						<LineChart data={points}>
							<CartesianGrid vertical={false} stroke="var(--chart-grid)" />
							<XAxis
								dataKey="timestamp"
								tickFormatter={(v) => String(v).slice(11, 16)}
								stroke="var(--text-2)"
							/>
							<YAxis
								domain={[0, metric === "CPU" ? 100 : "auto"]}
								unit={config.unit}
								stroke="var(--text-2)"
							/>
							<Tooltip
								contentStyle={{
									background: "var(--bg-raised)",
									borderColor: "var(--line-default)",
									color: "var(--text-1)",
								}}
							/>
							{config.series.map(([k, name], i) => (
								<Line
									key={k}
									hide={hidden.includes(k)}
									dataKey={(p: (typeof points)[number]) =>
										p[k] == null ? null : p[k] / config.divisor
									}
									name={`${name} (${config.unit})`}
									stroke={`var(--series-${i + 1})`}
									strokeWidth={i === 0 ? 2 : 1.5}
									strokeDasharray={
										i === 2 ? "2 3" : i === 1 ? "6 3" : undefined
									}
									dot={false}
									connectNulls={false}
									isAnimationActive={false}
								/>
							))}
							{marks.map((m) => (
								<ReferenceLine
									key={m.timestamp + m.label}
									x={
										[...points]
											.reverse()
											.find((p) => p.timestamp <= m.timestamp)?.timestamp
									}
									stroke="var(--warn)"
									label={m.kind}
								/>
							))}
						</LineChart>
					</ResponsiveContainer>
					{marks.map((m) => (
						<p key={m.timestamp + m.kind}>
							{m.timestamp} · {m.label}
						</p>
					))}
					<button
						type="button"
						aria-expanded={table}
						onClick={() => setTable(!table)}
					>
						{table ? "Hide table" : "View as table"}
					</button>
					{table && (
						<div className="table-wrap">
							<table>
								<caption>
									{metric} ({config.unit})
								</caption>
								<thead>
									<tr>
										{["UTC", ...config.series.map((x) => x[1])].map((k) => (
											<th key={k}>{k}</th>
										))}
									</tr>
								</thead>
								<tbody>
									{points.map((p) => (
										<tr key={p.timestamp}>
											<td>{p.timestamp}</td>
											{config.series.map(([key]) => (
												<td key={key}>
													{p[key] == null
														? "—"
														: (p[key] / config.divisor).toFixed(1)}
												</td>
											))}
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
				</>
			)}
		</section>
	);
}

export default memo(History);
