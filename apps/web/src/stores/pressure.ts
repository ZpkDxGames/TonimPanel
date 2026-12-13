import { healthThresholds as limits } from "../health-thresholds";
export type Level = "Normal" | "Warning" | "Critical" | "Unavailable";
export function pressure(warn: number, crit: number, sustain = 0) {
	let level: Level = "Normal",
		candidate: Level = "Normal",
		since = 0;
	return (value: number | null, now: number): Level => {
		if (value == null) {
			level = candidate = "Unavailable";
			return level;
		}
		const next =
			value > crit ? "Critical" : value > warn ? "Warning" : "Normal";
		if (next !== candidate) {
			candidate = next;
			since = now;
		}
		if (level === "Unavailable") level = "Normal";
		const threshold = level === "Critical" ? crit : warn;
		const dropping =
			(level === "Critical" && next !== "Critical") ||
			(level === "Warning" && next === "Normal");
		if (
			dropping &&
			value > threshold * (1 - limits.clear.marginPercent / 100)
		) {
			since = now;
			return level;
		}
		if (
			now - since >=
			(dropping ? limits.clear.sustainedSeconds : sustain) * 1000
		)
			level = next;
		return level;
	};
}
