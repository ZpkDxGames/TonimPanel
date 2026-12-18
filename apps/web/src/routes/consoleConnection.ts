import type { Stream } from "../stores/telemetry";

export function consoleConnection(
	{ status, transport, stale }: Pick<Stream, "status" | "transport" | "stale">,
	enabled: boolean,
) {
	const phase =
		status === "connected" && transport === "WebSocket"
			? stale
				? "stale"
				: "live"
			: status;
	const message =
		phase === "live"
			? "Console connected"
			: phase === "stale"
				? "Console feed is stale"
				: phase === "connecting"
					? "Connecting to console…"
					: phase === "reconnecting" && transport === "HTTPS polling" && !stale
						? "Reconnecting console. Host metrics are still available."
						: phase === "reconnecting"
							? "Reconnecting to console…"
							: "Console disconnected";
	return {
		phase,
		writable: enabled && phase === "live",
		canRetry:
			phase === "stale" || phase === "reconnecting" || phase === "disconnected",
		message,
		commandHint:
			phase !== "live"
				? "Console connection required"
				: enabled
					? "Enter command"
					: "Server is not ready",
	};
}
