import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { request } from "../api/request";
import { TrendInspector } from "../deck/TrendInspector";
import { CpuTrend } from "../contracts";
export function CpuTrendChart() {
	const fillId = useId();
	const [open, setOpen] = useState(false);
	const q = useQuery({
		queryKey: ["cpu-trend"],
		queryFn: async () =>
			CpuTrend.parse(await request("/api/vps/telemetry/cpu-trend")),
		refetchInterval: 10000,
	});
	const points = q.data?.points ?? [];
	const end = Date.parse(points.at(-1)?.timestamp ?? ""),
		start = end - 900000;
	const areas: string[] = [];
	let segment = "",
		firstX = "",
		lastX = "";
	function closeArea() {
		if (segment) areas.push(`${segment} L${lastX} 100 L${firstX} 100 Z`);
		segment = "";
	}
	let last = 0,
		path = "";
	for (const p of points) {
		const t = Date.parse(p.timestamp);
		if (p.percent == null || t < start) {
			last = 0;
			continue;
		}
		const x = ((t - start) / 9000).toFixed(3);
		if (!last || t - last >= 2500) {
			closeArea();
			firstX = x;
		}
		lastX = x;
		segment += `${(segment ? " L" : " M") + x} ${(100 - p.percent).toFixed(2)}`;
		path += `${(last && t - last < 2500 ? " L" : " M") + ((t - start) / 9000).toFixed(3)} ${(100 - p.percent).toFixed(2)}`;
		last = t;
	}
	closeArea();
	return (
		<div className="cpu-trend">
			<h4>
				15 min window{" "}
				{points.length > 0 && Number.isFinite(end) && (
					<time dateTime={points.at(-1)?.timestamp}>
						· ending {new Date(end).toISOString().slice(11, 19)} UTC
					</time>
				)}
			</h4>
			{q.isError && (
				<button type="button" onClick={() => q.refetch()}>
					{path
						? "Refresh failed · Retained samples · Retry"
						: "Trend unavailable · Retry"}
				</button>
			)}
			{!path && !q.isError && (
				<p>
					{q.isPending
						? "Loading CPU samples."
						: "No CPU samples in this window."}
				</p>
			)}
			{path && (
				<>
					<TrendInspector
						points={points.map((p) => ({
							t: Date.parse(p.timestamp),
							v: p.percent,
						}))}
						start={start}
						end={end}
						unit="%"
						floatingTooltip
					>
						<svg
							viewBox="0 0 100 100"
							width="100%"
							height="48"
							preserveAspectRatio="none"
							role="img"
							aria-label="CPU utilization from zero to 100 percent over the last fifteen minutes"
						>
							<title>CPU utilization over time (%)</title>
							<defs>
								<linearGradient id={fillId} x1="0" y1="0" x2="0%" y2="100%">
									<stop stopColor="var(--series-1)" stopOpacity=".36" />
									<stop
										offset="1"
										stopColor="var(--series-1)"
										stopOpacity=".06"
									/>
								</linearGradient>
							</defs>
							<path d={areas.join(" ")} fill={`url(#${fillId})`} />
							<path
								d={path}
								fill="none"
								vectorEffect="non-scaling-stroke"
								strokeWidth="2"
								stroke="var(--series-1)"
							/>
						</svg>
					</TrendInspector>
					<div className="ops-chart-axis">
						<span>15 min ago</span>
						<span>Utilization · 0–100%</span>
						<span>Latest</span>
					</div>
					<button
						type="button"
						aria-expanded={open}
						onClick={() => setOpen(!open)}
					>
						{open ? "Hide CPU samples" : "View CPU samples"}
					</button>
					{open && (
						<div className="table-wrap">
							<table>
								<caption>One-second CPU samples</caption>
								<thead>
									<tr>
										<th>UTC</th>
										<th>Utilization (%)</th>
									</tr>
								</thead>
								<tbody>
									{points.map((p) => (
										<tr key={p.timestamp}>
											<td>{p.timestamp}</td>
											<td>{p.percent?.toFixed(1) ?? "—"}</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
				</>
			)}
		</div>
	);
}
