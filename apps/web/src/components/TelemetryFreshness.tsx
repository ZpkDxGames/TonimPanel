import { useEffect, useState } from "react";
import { type Stream, useStream } from "../stores/telemetry";

export function ageLabel(seconds: number) {
	const s = Math.max(0, Math.floor(seconds));
	return s < 60
		? `${s}s`
		: s < 3600
			? `${Math.floor(s / 60)}m ${s % 60}s`
			: `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m ${s % 60}s`;
}
export function signalKind(
	status: Stream["status"],
	stale: boolean,
	sampled: boolean,
	transport: Stream["transport"],
) {
	if (!sampled) return "unavailable";
	if (stale) return "retained";
	if (transport === "HTTPS polling") return "polling";
	return status === "connected" && transport === "WebSocket"
		? "live"
		: "retained";
}
export function useSignalKind() {
	const status = useStream((s) => s.status),
		stale = useStream((s) => s.stale),
		sampled = useStream((s) => s.sample !== null),
		transport = useStream((s) => s.transport);
	return signalKind(status, stale, sampled, transport);
}
export function useClock(active = true) {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		if (!active) return;
		setNow(Date.now());
		const id = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(id);
	}, [active]);
	return now;
}
export function ReadingAge({
	timestamp,
	prefix = "Retained",
}: {
	timestamp: string;
	prefix?: string;
}) {
	const now = useClock();
	return (
		<span className="tp-reading-age">
			{prefix} · {ageLabel((now - Date.parse(timestamp)) / 1000)} ago
		</span>
	);
}
export function SignalStatus({ showAge = true }: { showAge?: boolean }) {
	const kind = useSignalKind(),
		timestamp = useStream((s) => s.sample?.timestamp);
	const text =
		kind === "live"
			? "Telemetry live"
			: kind === "polling"
				? "HTTPS polling"
				: kind === "retained"
					? "Telemetry stale"
					: "Awaiting telemetry";
	return (
		<span className="tp-signal-state" data-signal={kind}>
			<i className="tp-signal-dot" aria-hidden="true" />
			<span>
				{text}
				{showAge && timestamp && (
					<small>
						<ReadingAge
							timestamp={timestamp}
							prefix={kind === "retained" ? "Retained" : "Sample"}
						/>
					</small>
				)}
			</span>
		</span>
	);
}
