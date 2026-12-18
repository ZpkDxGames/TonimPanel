/** Matches the familiar Java chat format, not a daemon-provided category. */
export function looksLikeChat(message: string) {
	return /(?:^|\s)<[A-Za-z0-9_]{1,16}>\s/.test(message);
}
const levels = ["INFO", "WARN", "ERROR", "FATAL", "DEBUG"];

/** In Chat mode all severity buttons are visually off; selecting one enters that severity alone. */
export function nextHiddenSeverities(hidden: string[], chatOnly: boolean, level: string) {
	if (chatOnly) return levels.filter((candidate) => candidate !== level);
	return hidden.includes(level) ? hidden.filter((candidate) => candidate !== level) : [...hidden, level];
}
