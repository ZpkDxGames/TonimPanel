import { Terminal, RefreshCw, ArrowUpRight } from "lucide-react";
import type { ApiShellHealth } from "../contracts";
import { ageLabel, useClock } from "./TelemetryFreshness";
export type DaemonHealthSnapshot = ReturnType<typeof ApiShellHealth.parse>;
export function DaemonRibbon({
	health,
	failed,
	pending,
	sampledAt,
	retry,
	openHost,
}: {
	health?: DaemonHealthSnapshot;
	failed: boolean;
	pending: boolean;
	sampledAt: number;
	retry: () => void;
	openHost: () => void;
}) {
	const now = useClock();
	const age = Math.max(0, Math.floor((now - sampledAt) / 1000));
	const current = health && !failed && age < 45;
	return (
		<section className="ops-daemon-ribbon" aria-label="Panel daemon">
			<div className="ops-daemon-id">
				<span className="ops-icon-tile">
					<Terminal size={19} aria-hidden="true" />
				</span>
				<div>
					<strong>Panel daemon</strong>
					<small>{health?.hostname ?? "Host unavailable"}</small>
				</div>
			</div>
			<div className="ops-daemon-meta">
				<span
					className="ops-daemon-state"
					data-health={current ? "running" : "unknown"}
				>
					<i aria-hidden="true" />
					{current
						? "Running"
						: failed
							? "Unavailable"
							: pending
								? "Checking…"
								: "Last known"}
				</span>
				<div>
					<small>Version</small>
					<strong>{health?.version ?? "—"}</strong>
				</div>
				<div>
					<small>
						{current ? "Process uptime · est." : "Last reported uptime"}
					</small>
					<strong>
						{health
							? ageLabel(health.uptime_seconds + (current ? age : 0))
							: "—"}
					</strong>
				</div>
			</div>
			<div className="ops-daemon-actions">
				{sampledAt > 0 && <small>Checked {ageLabel(age)} ago</small>}
				<button type="button" onClick={failed ? retry : openHost}>
					{failed ? <RefreshCw size={16} /> : <ArrowUpRight size={16} />}{" "}
					{failed ? "Retry" : "Details"}
				</button>
			</div>
		</section>
	);
}
