import { TrendInspector } from "./TrendInspector";
import { useId } from "react";

export type TrendSample = {
	t: number;
	iso?: string;
	v: number | null;
};

export function AreaTrend({
	points,
	unit,
	domain = [0, 100],
	ariaLabel,
	basisLabel,
	windowMs = 900000,
	stale,
	isLoading,
	isError,
	onRetry,
}: {
	points: readonly TrendSample[];
	unit: string;
	domain?: readonly [number, number];
	ariaLabel: string;
	basisLabel: string;
	windowMs?: number;
	stale?: boolean;
	isLoading?: boolean;
	isError?: boolean;
	onRetry?: () => void;
}) {
	const gradId = useId();
	const end = points.at(-1)?.t ?? 0;
	const start = end - windowMs;
	const [min, max] = domain;
	const span = Math.max(1, max - min);

	const areas: string[] = [];
	let segment = "";
	let firstX = "";
	let lastX = "";
	let lastT = 0;
	let linePath = "";

	function closeArea() {
		if (segment) {
			areas.push(`${segment} L${lastX} 100 L${firstX} 100 Z`);
			segment = "";
		}
	}

	for (const p of points) {
		if (p.v == null || !Number.isFinite(p.t) || p.t < start) {
			closeArea();
			lastT = 0;
			continue;
		}
		const x = ((100 * (p.t - start)) / Math.max(1, windowMs)).toFixed(3);
		const normalized = Math.max(0, Math.min(1, (p.v - min) / span));
		const y = (100 - normalized * 100).toFixed(2);
		if (!lastT || p.t - lastT >= 2500) {
			closeArea();
			firstX = x;
		}
		lastX = x;
		segment += `${segment ? " L" : " M"}${x} ${y}`;
		linePath += `${lastT && p.t - lastT < 2500 ? " L" : " M"}${x} ${y}`;
		lastT = p.t;
	}
	closeArea();

	return (
		<div className="dk-trend" data-stale={stale ? "true" : undefined}>
			<div className="dk-trend-head">
				<span>{basisLabel}</span>
				{stale && <span className="retained-age">Retained window</span>}
			</div>
			{isError ? (
				<div>
					<p>Trend unavailable.</p>
					{onRetry && (
						<button type="button" className="dk-btn" onClick={onRetry}>
							Retry trend
						</button>
					)}
				</div>
			) : (
				<>
					{!linePath && (
						<p>
							{isLoading
								? "Loading samples…"
								: "No samples collected in this window."}
						</p>
					)}
					<TrendInspector points={points} start={start} end={end} unit={unit}>
						<svg
							viewBox="0 0 100 100"
							width="100%"
							height="76"
							preserveAspectRatio="none"
							role="img"
							aria-label={ariaLabel}
						>
							<title>{ariaLabel}</title>
							<defs>
								<linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
									<stop stopColor="var(--dk-bright)" stopOpacity="0.32" />
									<stop
										offset="1"
										stopColor="var(--dk-bright)"
										stopOpacity="0.02"
									/>
								</linearGradient>
							</defs>
							{areas.length > 0 && (
								<path d={areas.join(" ")} fill={`url(#${gradId})`} />
							)}
							{linePath && (
								<path
									d={linePath}
									fill="none"
									vectorEffect="non-scaling-stroke"
									strokeWidth="2"
									stroke="var(--dk-bright)"
								/>
							)}
						</svg>
					</TrendInspector>
					<div className="dk-trend-foot">
						<div className="dk-trend-axis">
							<span>{windowMs / 60000} min ago</span>
							<span>·</span>
							<span>{`${min}–${max}${unit}`}</span>
							<span>·</span>
							<span>Latest</span>
						</div>
						<details>
							<summary>View as table</summary>
							<div className="table-wrap">
								<table>
									<caption>{basisLabel}</caption>
									<thead>
										<tr>
											<th>UTC</th>
											<th>{`Value (${unit})`}</th>
										</tr>
									</thead>
									<tbody>
										{points.slice(-120).map((p) => (
											<tr key={p.iso ?? p.t}>
												<td>{p.iso ?? new Date(p.t).toISOString()}</td>
												<td>{p.v == null ? "—" : p.v.toFixed(1)}</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						</details>
					</div>
				</>
			)}
		</div>
	);
}
