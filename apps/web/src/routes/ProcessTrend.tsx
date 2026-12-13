import { useEffect, useState } from "react";

type Point = { at: number; value: number | null };
export function ProcessTrend({
	label,
	unit,
	at,
	value,
}: {
	label: string;
	unit: string;
	at: number;
	value: number | null;
}) {
	const [points, setPoints] = useState<Point[]>([]);
	useEffect(() => {
		if (document.hidden) return;
		setPoints((old) => {
			const last = old.at(-1);
			if (last && at - last.at < 2000 && value !== null) return old;
			return [...old.slice(-29), { at, value }];
		});
	}, [at, value]);
	const available = points.flatMap((p) => (p.value === null ? [] : [p.value]));
	const peak = Math.max(0, ...available);
	const max = Math.max(1, peak);
	const start = points[0]?.at ?? at;
	const span = Math.max(1, (points.at(-1)?.at ?? at) - start);
	const segments = points.flatMap((p, i) => {
		const prev = points[i - 1];
		if (
			!prev ||
			prev.value === null ||
			p.value === null ||
			p.at - prev.at > 5000
		)
			return [];
		return [
			<line
				key={p.at}
				x1={(100 * (prev.at - start)) / span}
				x2={(100 * (p.at - start)) / span}
				y1={26 - (24 * prev.value) / max}
				y2={26 - (24 * p.value) / max}
				stroke="currentColor"
				strokeWidth={1.6}
			/>,
		];
	});
	const question = `Recent ${label} (${unit})`;
	return (
		<div className="trend">
			{segments.length ? (
				<>
					<svg viewBox="0 0 100 28" role="img" aria-label={question}>
						<title>
							{question} · peak {peak.toFixed(1)} {unit}
						</title>
						{segments}
					</svg>
					<details>
						<summary>View as table</summary>
						<table>
							<caption>{question}</caption>
							<thead>
								<tr>
									<th>Local time</th>
									<th>{unit}</th>
								</tr>
							</thead>
							<tbody>
								{points.map((p) => (
									<tr key={p.at}>
										<td>{new Date(p.at).toLocaleTimeString()}</td>
										<td>{p.value?.toFixed(1) ?? "—"}</td>
									</tr>
								))}
							</tbody>
						</table>
					</details>
				</>
			) : (
				<small>{value === null ? "Unavailable" : "Waiting for history"}</small>
			)}
		</div>
	);
}
