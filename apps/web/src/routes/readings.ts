import { healthThresholds as config } from "../health-thresholds";
export const limits = {
	cpu: [config.cpu.warnAbovePercent, config.cpu.criticalAbovePercent],
	memory: [config.memory.warnAbovePercent, config.memory.criticalAbovePercent],
	duration: config.cpu.sustainedSeconds * 1000,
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
		return severity(
			-value,
			(-config.tps.warnBelow * rate) / config.tps.target,
			(-config.tps.criticalBelow * rate) / config.tps.target,
		);
	if (label.startsWith("MSPT"))
		return severity(
			value,
			(config.mspt.warnAbove * config.tps.target) / rate,
			(config.mspt.criticalAbove * config.tps.target) / rate,
		);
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
