import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { request } from "../api/request";
import { CpuTrend } from "../contracts";
export function CpuTrendChart() {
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
	let last = 0,
		path = "";
	for (const p of points) {
		const t = Date.parse(p.timestamp);
		if (p.percent == null || t < start) {
			last = 0;
			continue;
		}
		path += `${(last && t - last < 2500 ? " L" : " M") + ((t - start) / 9000).toFixed(3)} ${(100 - p.percent).toFixed(2)}`;
		last = t;
	}
	return (
		<div className="cpu-trend">
			<h4>CPU trend · last 15 min</h4>
			{q.isError ? (
				<button type="button" onClick={() => q.refetch()}>
					Trend unavailable · Retry
				</button>
			) : (
				<>
					<svg
						viewBox="0 0 100 100"
						width="100%"
						height="48"
						preserveAspectRatio="none"
						role="img"
						aria-label="CPU utilization from zero to 100 percent over the last fifteen minutes"
					>
						<title>CPU utilization over time (%)</title>
						<path
							d={path}
							fill="none"
							vectorEffect="non-scaling-stroke"
							strokeWidth="2"
							stroke="var(--series-1)"
						/>
					</svg>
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
