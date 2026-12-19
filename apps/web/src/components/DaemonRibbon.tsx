import { RefreshCw, ArrowUpRight } from "lucide-react";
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
			<span data-health={current ? "running" : "unknown"}>
				<i />
				Daemon{" "}
				{current
					? "running"
					: failed
						? "unavailable"
						: pending
							? "checking…"
							: "stale"}
			</span>
			{sampledAt > 0 && <small>Checked {ageLabel(age)} ago</small>}
			<button
				className="tp-text"
				type="button"
				onClick={failed ? retry : openHost}
			>
				{failed ? <RefreshCw size={16} /> : <ArrowUpRight size={16} />}
				{failed ? "Retry" : "Details"}
			</button>
		</section>
	);
}
