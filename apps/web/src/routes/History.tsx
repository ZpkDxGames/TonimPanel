import { useQuery } from "@tanstack/react-query";
import { memo, useEffect, useMemo, useState } from "react";
import {
	Area,
	ComposedChart,
	Brush,
	CartesianGrid,
	ReferenceLine,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import {
	Card,
	SegmentedControl,
	Skeleton,
	Banner,
	DataTable,
	EmptyState,
} from "../ui";
import { healthThresholds } from "../health-thresholds";
import { useStream, retryNow } from "../stores/telemetry";
import { request } from "../api/request";
import {
	ApiTelemetryHistory,
	type ApiTelemetryHistoryPointsItem,
} from "../contracts";
import { chartHistory, historyTick } from "./historyModel";
type Point = ReturnType<typeof ApiTelemetryHistoryPointsItem.parse>;
const metrics = {
	CPU: {
		unit: "%",
		divisor: 1,
		series: [
			["cpu_avg_percent", "Average"],
			["cpu_min_percent", "Minimum"],
			["cpu_max_percent", "Maximum"],
		],
	},
	RAM: {
		unit: "GiB",
		divisor: 2 ** 30,
		series: [
			["ram_used_avg_bytes", "Average"],
			["ram_used_max_bytes", "Maximum"],
		],
	},
	Network: {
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
		[mode, setMode] = useState("Live"),
		[table, setTable] = useState(false);
	const [samples, append] = useState<Point[]>([]);
	const [hidden, hide] = useState<string[]>([]);
	const live = mode === "Live";
	const sample = useStream((s) => (s.stale ? null : s.sample));
	useEffect(() => {
		if (!sample || document.hidden) return;
		const p = sample.payload;
		append((prev) => [
			...prev.slice(-299),
			{
				timestamp: sample.timestamp,
				cpu_avg_percent: p.cpu.total_percent,
				cpu_min_percent: null,
				cpu_max_percent: null,
				ram_used_avg_bytes: p.memory.used_bytes,
				ram_used_max_bytes: null,
				net_rx_avg_bps: p.network.rx_bps,
				net_tx_avg_bps: p.network.tx_bps,
			},
		]);
	}, [sample]);
	const q = useQuery({
		queryKey: ["history", range],
		queryFn: async () =>
			ApiTelemetryHistory.parse(
				await request(`/api/vps/telemetry/history?range=${range}`),
			),
		refetchInterval: 60000,
	});
	const { points } = useMemo(
		() =>
			chartHistory(
				live ? samples : (q.data?.points ?? []),
				live ? 2 : (q.data?.bucket_seconds ?? 0),
			),
		[live, q.data, samples],
	);
	const wide = mode === "24h" || mode === "7d";
	const memory = sample?.payload.memory.total_bytes;
	return (
		<div className="metrics-view">
			<div className="metrics-head">
				<h1>VPS metrics</h1>
				<SegmentedControl
					label="Time range"
					options={["Live", "15m", "1h", "6h", "24h", "7d"]}
					value={mode}
					change={(v) => {
						setMode(v);
						setRange(v === "Live" ? "15m" : v);
						hide([]);
					}}
				/>
			</div>
			<small>
				{live
					? "Live samples since opening this view · Last 5 minutes"
					: `${q.data?.bucket_seconds ?? "—"} s buckets`}{" "}
				· UTC · Missing readings leave gaps
			</small>
			{live && !sample ? (
				<Banner detail="Waiting for fresh telemetry." retry={retryNow}>
					Stream unavailable
				</Banner>
			) : !live && q.isError ? (
				<Banner retry={() => q.refetch()} detail="History request failed.">
					History unavailable
				</Banner>
			) : !live && q.isPending ? (
				<Skeleton />
			) : !points.length ? (
				<EmptyState>No samples in this range.</EmptyState>
			) : (
				<>
					{(Object.keys(metrics) as (keyof typeof metrics)[]).map(
						(name, index) => {
							const config = metrics[name],
								series = config.series.filter(
									([key]) =>
										!live || (!key.includes("_max_") && !key.includes("_min_")),
								);
							const limit =
								name === "CPU"
									? healthThresholds.cpu.warnAbovePercent
									: name === "RAM" && memory
										? (memory * healthThresholds.memory.warnAbovePercent) /
											100 /
											config.divisor
										: null;
							return (
								<Card className="metric-plot" key={name + mode}>
									<div className="metrics-head">
										<h2>
											{name} · {config.unit}
										</h2>
										<div>
											{series.map(([key, title], i) => (
												<button
													type="button"
													aria-pressed={!hidden.includes(key)}
													key={key}
													onClick={() =>
														hide((old) =>
															old.includes(key)
																? old.filter((k) => k !== key)
																: [...old, key],
														)
													}
												>
													<i
														style={{
															background: `var(--viz-${index + i + 1})`,
														}}
													/>
													{live && name !== "Network" ? "Current" : title}
												</button>
											))}
										</div>
									</div>
									{points.some((p) => series.some(([k]) => p[k] != null)) ? (
										<ResponsiveContainer width="100%" height={215}>
											<ComposedChart syncId="host-time" data={points}>
												<CartesianGrid
													vertical={false}
													stroke="var(--border-default)"
												/>
												<XAxis
													dataKey="timeMs"
													type="number"
													domain={["dataMin", "dataMax"]}
													tickFormatter={(v) => historyTick(Number(v), wide)}
													minTickGap={34}
													stroke="var(--text-secondary)"
												/>
												<YAxis
													width={54}
													domain={[0, name === "CPU" ? 100 : "auto"]}
													stroke="var(--text-secondary)"
													tickFormatter={(v) =>
														Number(Number(v).toFixed(1)).toString()
													}
												/>
												<Tooltip
													isAnimationActive={false}
													labelFormatter={(v) =>
														`${historyTick(Number(v), true)} UTC`
													}
													formatter={(v) =>
														`${Number(v).toFixed(2)} ${config.unit}`
													}
													cursor={{ stroke: "var(--text-secondary)" }}
													contentStyle={{
														background: "var(--surface-3)",
														border: "1px solid var(--border-strong)",
														borderRadius: "var(--radius-md)",
														backdropFilter: "blur(12px)",
													}}
												/>
												{limit != null && (
													<ReferenceLine
														y={limit}
														stroke="var(--warn)"
														strokeDasharray="4 4"
														ifOverflow="extendDomain"
														label={{
															value: "Warning",
															fill: "var(--text-secondary)",
															position: "insideTopRight",
														}}
													/>
												)}
												{!live &&
													q.data?.markers.map((m) => (
														<ReferenceLine
															key={m.timestamp + m.instance_id + m.kind}
															x={Date.parse(m.timestamp)}
															stroke="var(--crit)"
															label={m.kind}
														/>
													))}
												{series.map(([key], i) => (
													<defs key={key}>
														<linearGradient
															id={key}
															x1="0"
															y1="0"
															x2="0"
															y2="1"
														>
															<stop
																offset="0%"
																stopColor={`var(--viz-${index + i + 1})`}
																stopOpacity={0.28}
															/>
															<stop
																offset="100%"
																stopColor={`var(--viz-${index + i + 1})`}
																stopOpacity={0}
															/>
														</linearGradient>
													</defs>
												))}
												{series.map(([key, title], i) => (
													<Area
														key={key}
														name={
															live && name !== "Network" ? "Current" : title
														}
														dataKey={(p: Point) =>
															p[key] == null ? null : p[key] / config.divisor
														}
														stroke={`var(--viz-${index + i + 1})`}
														strokeWidth={2}
														strokeDasharray={i ? "5 3" : undefined}
														fill={`url(#${key})`}
														hide={hidden.includes(key)}
														connectNulls={false}
														isAnimationActive={false}
														dot={points.length === 1}
													/>
												))}
												{!live && index === 0 && points.length > 2 && (
													<Brush
														dataKey="timeMs"
														height={24}
														travellerWidth={10}
														stroke="var(--accent)"
														fill="var(--surface-2)"
														tickFormatter={(v) => historyTick(Number(v), wide)}
													/>
												)}
											</ComposedChart>
										</ResponsiveContainer>
									) : (
										<EmptyState>No {name} measurements.</EmptyState>
									)}
								</Card>
							);
						},
					)}
					{!live &&
						q.data?.markers.map((m) => (
							<p key={m.timestamp + m.label}>
								{m.timestamp} · {m.label}
							</p>
						))}
					<button
						type="button"
						aria-expanded={table}
						onClick={() => setTable(!table)}
					>
						{table ? "Hide" : "Show"} data table
					</button>
					{table && (
						<DataTable>
							<thead>
								<tr>
									<th>UTC</th>
									{Object.values(metrics).flatMap((c) =>
										c.series.map(([key]) => <th key={key}>{key}</th>),
									)}
								</tr>
							</thead>
							<tbody>
								{points.map((p) => (
									<tr key={p.timestamp}>
										<td>{p.timestamp}</td>
										{Object.values(metrics).flatMap((c) =>
											c.series.map(([k]) => <td key={k}>{p[k] ?? "—"}</td>),
										)}
									</tr>
								))}
							</tbody>
						</DataTable>
					)}
				</>
			)}
		</div>
	);
}
export default memo(History);
