export type GaugeState =
	| "nominal"
	| "warn"
	| "crit"
	| "unknown"
	| "stopped"
	| "transition";

export function Gauge({
	value,
	centerText,
	label,
	caption,
	size = "md",
	state = "nominal",
}: {
	value: number | null;
	centerText?: string;
	label: string;
	caption: string;
	size?: "sm" | "md";
	state?: GaugeState;
}) {
	const px = size === "sm" ? 72 : 96;
	const strokeWidth = size === "sm" ? 7 : 9;
	const r = (px - strokeWidth * 2) / 2;
	const cx = px / 2;
	const dashed = state === "unknown" || state === "stopped";
	const clamped =
		value == null || !Number.isFinite(value)
			? null
			: Math.max(0, Math.min(100, value));
	const display =
		centerText ??
		(state === "transition"
			? "…"
			: clamped == null
				? "—"
				: `${clamped.toFixed(0)}%`);
	const arcStroke =
		state === "crit"
			? "var(--crit)"
			: state === "warn" || state === "transition"
				? "var(--warn)"
				: "var(--dk-bright)";

	return (
		<figure className="dk-gauge">
			<svg
				width={px}
				height={px}
				viewBox={`0 0 ${px} ${px}`}
				role="img"
				aria-label={`${label}: ${display}. ${caption}`}
			>
				<title>{`${label}: ${display} (${caption})`}</title>
				<circle
					cx={cx}
					cy={cx}
					r={r}
					fill="none"
					stroke="var(--dk-control-edge)"
					strokeOpacity={dashed ? 0.65 : 0.45}
					strokeWidth={strokeWidth}
					strokeDasharray={dashed ? "4 4" : undefined}
				/>
				{!dashed && state === "transition" && (
					<circle
						className="dk-gauge-arc"
						cx={cx}
						cy={cx}
						r={r}
						fill="none"
						stroke={arcStroke}
						pathLength={100}
						strokeDasharray="28 72"
						strokeLinecap="round"
						strokeWidth={strokeWidth}
						transform={`rotate(-90 ${cx} ${cx})`}
					/>
				)}
				{!dashed && state !== "transition" && clamped != null && (
					<circle
						className="dk-gauge-arc"
						cx={cx}
						cy={cx}
						r={r}
						fill="none"
						stroke={arcStroke}
						pathLength={100}
						strokeDasharray={`${clamped} 100`}
						strokeLinecap="round"
						strokeWidth={strokeWidth}
						transform={`rotate(-90 ${cx} ${cx})`}
					/>
				)}
				<text
					x={cx}
					y={cx + (size === "sm" ? 4 : 5)}
					textAnchor="middle"
					fill="var(--dk-ink)"
					fontSize={size === "sm" ? "13" : "16"}
					fontWeight="650"
					className="dk-num"
				>
					{display}
				</text>
			</svg>
			<figcaption className="dk-gauge-copy">
				<span className="dk-gauge-label">{label}</span>
				<span
					className="dk-gauge-caption"
					data-state={
						state === "crit" ? "crit" : state === "warn" ? "warn" : undefined
					}
				>
					{caption}
				</span>
			</figcaption>
		</figure>
	);
}
