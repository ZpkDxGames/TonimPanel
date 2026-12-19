import { SignalStatus, useClock } from "../components/TelemetryFreshness";
import {
	Activity,
	CheckCircle2,
	Clock3,
	Cpu,
	Database,
	Network,
	RefreshCw,
	Server,
	ShieldCheck,
	TriangleAlert,
	UserRound,
} from "lucide-react";
import { AdminIntro, AdminPanel, UtcTime } from "../components/AdminSurface";
import type { ApiShellHealth } from "../contracts";
import { useStream, retryNow } from "../stores/telemetry";

export function DaemonHealth({
	health,
	pending,
	fetching,
	failed,
	updatedAt,
	owner,
	retry,
}: {
	health?: ReturnType<typeof ApiShellHealth.parse>;
	pending: boolean;
	fetching: boolean;
	failed: boolean;
	updatedAt: number;
	owner: string;
	retry: () => void;
}) {
	const now = useClock();
	const current = !!health && !failed && now - updatedAt < 45000;
	const status = current
		? "Running"
		: pending
			? "Checking health…"
			: "Health unavailable";
	const HealthIcon = current ? CheckCircle2 : failed ? TriangleAlert : Clock3;
	return (
		<section className="sapphire-admin admin-health">
			<AdminIntro
				Icon={Server}
				eyebrow="SYSTEM"
				title="Daemon diagnostics"
				description="Daemon health and host telemetry update independently."
				action={
					<button
						type="button"
						className="admin-primary"
						disabled={fetching}
						onClick={retry}
					>
						<RefreshCw size={16} aria-hidden="true" />{" "}
						{fetching ? "Checking…" : "Refresh health"}
					</button>
				}
			/>
			<div className="admin-health-grid">
				<section className="admin-panel admin-health-hero">
					<div className="admin-kicker">PANEL DAEMON</div>

					<h3>{health?.hostname ?? "Host unavailable"}</h3>
					<div
						className="admin-health-state"
						data-tone={current ? "success" : failed ? "failure" : "requested"}
					>
						<HealthIcon size={20} aria-hidden="true" />
						<strong>{status}</strong>
					</div>
					<p>
						{current
							? "Health check passed."
							: failed || health
								? "Current state unknown. Any retained metadata is from the last successful check."
								: "Waiting for the authenticated health endpoint."}
					</p>
					<div className="admin-health-time">
						<Clock3 size={15} aria-hidden="true" /> Last successful health
						check:{" "}
						{updatedAt ? (
							<UtcTime value={new Date(updatedAt).toISOString()} />
						) : (
							"Not available"
						)}
					</div>
				</section>
				<AdminPanel
					Icon={Cpu}
					title="Runtime"
					description="Metadata reported by the daemon."
				>
					<div className="admin-readouts">
						<div>
							<span>Daemon version</span>
							<strong>{health?.version ?? "—"}</strong>
						</div>
						<div>
							<span>Process uptime</span>
							<strong>
								{health ? formatUptime(health.uptime_seconds) : "—"}
							</strong>
						</div>
					</div>
				</AdminPanel>
				<StreamHealth />
				<AdminPanel
					Icon={ShieldCheck}
					title="Owner session"
					description="Authentication context for this browser."
				>
					<div className="admin-info-row">
						<span className="admin-icon">
							<UserRound size={20} aria-hidden="true" />
						</span>
						<div>
							<small>Signed in as</small>
							<strong>{owner}</strong>
						</div>
					</div>
					<p className="admin-muted">
						Panel access requires the owner password and an authenticator code.
						Session management is available in Preferences.
					</p>
				</AdminPanel>
			</div>
			<AdminPanel
				Icon={Database}
				title="Diagnostic scope"
				description="Health describes the management process, not the health of every Minecraft instance."
			>
				<div className="admin-scope-grid">
					<div>
						<CheckCircle2 size={17} aria-hidden="true" />
						<span>
							<strong>Process availability</strong>
							<small>Authenticated health endpoint</small>
						</span>
					</div>
					<div>
						<Activity size={17} aria-hidden="true" />
						<span>
							<strong>Telemetry delivery</strong>
							<small>Shared stream freshness and transport</small>
						</span>
					</div>
					<div>
						<Clock3 size={17} aria-hidden="true" />
						<span>
							<strong>Latency / IPC / kernel</strong>
							<small>Not reported by this endpoint</small>
						</span>
					</div>
				</div>
			</AdminPanel>
		</section>
	);
}
function StreamHealth() {
	const s = useStream((s) => s);
	const tone =
		s.sample && !s.stale
			? "success"
			: s.status === "disconnected"
				? "failure"
				: "requested";
	return (
		<AdminPanel
			Icon={Network}
			title="Telemetry connection"
			description="Shared host stream"
		>
			<div className="admin-health-state" data-tone={tone}>
				<span className="admin-status-dot" />
				<strong>{s.status}</strong>
				<SignalStatus />
			</div>
			<div className="admin-readouts">
				<div>
					<span>Current transport</span>
					<strong>{s.transport ?? "Unavailable"}</strong>
				</div>
				<div>
					<span>Last sample (UTC)</span>
					<strong>
						{s.sample ? <UtcTime value={s.sample.timestamp} /> : "—"}
					</strong>
				</div>
			</div>
			{(s.stale || s.status === "reconnecting") && (
				<button type="button" onClick={retryNow}>
					Reconnect stream
				</button>
			)}
			{s.stale && (
				<p className="admin-muted">
					Waiting for a fresh telemetry sample. Availability of the health
					endpoint does not prove the stream is live.
				</p>
			)}
		</AdminPanel>
	);
}
function formatUptime(seconds: number) {
	const days = Math.floor(seconds / 86400),
		hours = Math.floor((seconds % 86400) / 3600),
		minutes = Math.floor((seconds % 3600) / 60);
	return days
		? `${days}d ${hours}h ${minutes}m`
		: hours
			? `${hours}h ${minutes}m`
			: minutes
				? `${minutes}m`
				: `${seconds}s`;
}
