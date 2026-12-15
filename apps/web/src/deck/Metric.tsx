export function Metric({
	label,
	value,
	unit,
	caption,
	state,
}: {
	label: string;
	value: string | number | null;
	unit?: string;
	caption?: string;
	state?: "nominal" | "warn" | "crit";
}) {
	const display =
		value === null || value === ""
			? "—"
			: unit
				? `${value}\u00A0${unit}`
				: String(value);

	return (
		<div className="dk-metric">
			<span className="dk-metric-label">{label}</span>
			<strong className="dk-metric-value dk-num">{display}</strong>
			{caption && (
				<span
					className="dk-metric-caption"
					data-state={
						state === "crit" ? "crit" : state === "warn" ? "warn" : undefined
					}
				>
					{caption}
				</span>
			)}
		</div>
	);
}
