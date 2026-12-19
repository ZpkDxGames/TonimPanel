import { Select } from "../components/primitives/Select";
import { useQuery } from "@tanstack/react-query";
import { memo, useMemo, useState } from "react";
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
import {
	chartHistory,
	historyAxisTicks,
	historyTick,
	latestHistoryMeasurement,
} from "./historyModel";

const metrics = {
	CPU: {
		question: "How has host CPU utilization changed?",
		unit: "%",
		divisor: 1,
		series: [
			["cpu_avg_percent", "Average"],
			["cpu_min_percent", "Minimum"],
			["cpu_max_percent", "Maximum"],
		],
	},
	RAM: {
		question: "How much host OS RAM was in use?",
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
	const history = useMemo(
		() => chartHistory(q.data?.points ?? [], q.data?.bucket_seconds ?? 0),
		[q.data],
	);
	const { points, domain } = history;
	const latest = latestHistoryMeasurement(
		points,
		config.series.map(([key]) => key),
	);
	const marks = q.data?.markers ?? [];
	const wideRange = range === "24h" || range === "7d";
	return (
		<section className="tp-panel ops-history">
			<h2>{config.question}</h2>
			<label htmlFor="history-metric">
				Historical metric
				<Select
					id="history-metric"
					label="Historical metric"
					value={metric}
					onValue={(value) => {
						if (Object.hasOwn(metrics, value)) {
							setMetric(value as keyof typeof metrics);
							setHidden([]);
						}
					}}
					options={Object.keys(metrics).map((value) => ({
						value,
						label: value,
					}))}
				/>
			</label>
			<p>
				{config.series.map((x) => x[1]).join(" / ")} in {config.unit} per{" "}
				{q.data?.bucket_seconds ?? "—"}-second bucket. Times are UTC.
			</p>
			<label htmlFor="history-range">
				History range
				<Select
					id="history-range"
					label="History range"
					value={range}
					onValue={setRange}
					options={["15m", "1h", "6h", "24h", "7d"].map((value) => ({
						value,
						label: value,
					}))}
				/>
			</label>
			{q.isError ? (
				<button type="button" onClick={() => q.refetch()}>
					History unavailable · Retry
				</button>
			) : q.isPending ? (
				<p>Loading history…</p>
			) : (
				<>
					{latest ? (
						<p>
							Latest {metric} recorded bucket:{" "}
							<time dateTime={latest.timestamp}>
								{historyTick(latest.timeMs, true)} UTC
							</time>
							.
							{latest.timeMs !== points.at(-1)?.timeMs &&
								" More recent data is missing."}
							{" Gaps mean no measurement."}
						</p>
					) : (
						<p>No completed {metric} measurements for this range.</p>
					)}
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
					{domain && (
						<ResponsiveContainer width="100%" height={250}>
							<LineChart data={points}>
								<CartesianGrid vertical={false} stroke="var(--chart-grid)" />
								<XAxis
									dataKey="timeMs"
									type="number"
									scale="linear"
									domain={[...domain]}
									ticks={historyAxisTicks(
										domain,
										q.data.bucket_seconds,
										wideRange ? 4 : 6,
									)}
									minTickGap={20}
									tickFormatter={(value) =>
										historyTick(Number(value), wideRange)
									}
									stroke="var(--text-2)"
								/>
								<YAxis
									domain={[0, metric === "CPU" ? 100 : "auto"]}
									unit={config.unit}
									stroke="var(--text-2)"
								/>
								<Tooltip
									isAnimationActive={false}
									labelFormatter={(value) =>
										`${historyTick(Number(value), true)} UTC`
									}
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
										dot={({ index, cx, cy }) =>
											cx !== undefined &&
											cy !== undefined &&
											points[index]?.[k] != null &&
											points[index - 1]?.[k] == null &&
											points[index + 1]?.[k] == null ? (
												<circle
													cx={cx}
													cy={cy}
													r={3}
													fill={`var(--series-${i + 1})`}
													data-history-isolated=""
												/>
											) : null
										}
										connectNulls={false}
										isAnimationActive={false}
									/>
								))}
								{marks.map((m) => {
									const at = Date.parse(m.timestamp);
									if (!(at >= domain[0] && at <= domain[1])) return null;
									return (
										<ReferenceLine
											key={m.timestamp + m.kind + m.instance_id + m.label}
											x={at}
											stroke="var(--warn)"
											label={m.kind}
										/>
									);
								})}
							</LineChart>
						</ResponsiveContainer>
					)}
					{marks.map((m) => (
						<p key={m.timestamp + m.kind + m.instance_id + m.label}>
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
									Host {metric === "RAM" ? "OS RAM" : metric} ({config.unit})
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
