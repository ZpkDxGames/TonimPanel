import type { Roster } from "../contracts";
export function PlayerTrend({
	data,
}: {
	data: ReturnType<typeof Roster.parse> | undefined;
}) {
	if (!data?.connected) return <small>Not connected</small>;
	const points = data.history;
	const end = Date.parse(points.at(-1)?.timestamp ?? "");
	if (points.length < 2) return <small>Waiting for history</small>;
	const peak = Math.max(...points.map((p) => p.count));
	const path = points
		.map((p, i) => {
			const at = Date.parse(p.timestamp);
			const prev = points[i - 1];
			const cmd = !prev || at - Date.parse(prev.timestamp) > 5000 ? "M" : "L";
			return `${cmd + (100 - (end - at) / 9000)} ${25 - (23 * p.count) / Math.max(1, peak)}`;
		})
		.join(" ");
	return (
		<div className="trend">
			<svg
				role="img"
				aria-label="Player count over 15 minutes"
				viewBox="0 0 100 28"
			>
				<title>Players · 15 min · peak {peak}</title>
				<path d={path} stroke="currentColor" fill="none" strokeWidth={1.5} />
				<circle
					cx="99"
					cy={25 - (23 * (points.at(-1)?.count ?? 0)) / Math.max(1, peak)}
					r="1"
					fill="currentColor"
				/>
			</svg>
			<details>
				<summary>View as table</summary>
				<table>
					<caption>Players · 15 minutes</caption>
					<thead>
						<tr>
							<th>Time</th>
							<th>Count</th>
						</tr>
					</thead>
					<tbody>
						{points.map((p) => (
							<tr key={p.timestamp}>
								<td>{new Date(p.timestamp).toLocaleTimeString()}</td>
								<td>{p.count}</td>
							</tr>
						))}
					</tbody>
				</table>
			</details>
		</div>
	);
}
