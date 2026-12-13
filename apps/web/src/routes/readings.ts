export const limits = {
	cpu: [75, 90],
	memory: [80, 92],
	duration: 30000,
} as const;
export function severity(value: number | null, warn: number, critical: number) {
	return value === null
		? ""
		: value > critical
			? "Critical"
			: value > warn
				? "Warning"
				: "";
}
export function tickSeverity(
	label: string,
	value: number | null,
	rate: number | null,
) {
	if (!rate || value === null) return "";
	if (label === "TPS")
		return severity(1 - value / rate, 0.05 + Number.EPSILON, 0.25);
	if (label.startsWith("MSPT")) return severity(value, 800 / rate, 1000 / rate);
	return "";
}
export function sustained(
	previous: { from: number; last: number; level: string },
	at: number,
	level: string,
) {
	const from =
		level === previous.level && at - previous.last <= 5000 ? previous.from : at;
	return { from, last: at, level };
}
