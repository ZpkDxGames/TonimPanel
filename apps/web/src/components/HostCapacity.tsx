import { Cpu, HardDrive, MemoryStick, Server } from "lucide-react";
import { gib } from "../fleet/fleetModel";
import { retryNow, useStream } from "../stores/telemetry";
import { SignalStatus, useSignalKind } from "./TelemetryFreshness";
import "../routes/operations.css";

export function HostCapacity() {
	const stream = useStream((s) => s),
		p = stream.sample?.payload,
		kind = useSignalKind();
	const retained = kind === "retained";
	const metrics = [
		{
			label: "CPU",
			icon: Cpu,
			used: p?.cpu.total_percent,
			max: 100,
			level: stream.cpu,
			detail: p?.cpu.core_count
				? `${p.cpu.core_count} logical cores`
				: "Cores unknown",
		},
		{
			label: "Host OS RAM",
			icon: MemoryStick,
			used: p?.memory.used_bytes,
			max: p?.memory.total_bytes,
			level: stream.ram,
			detail: `${gib(p?.memory.available_bytes)} available`,
		},
		{
			label: "Root disk",
			icon: HardDrive,
			used: p?.disk.used_bytes,
			max: p?.disk.total_bytes,
			level: stream.disk,
			detail:
				p?.disk.total_bytes != null && p.disk.used_bytes != null
					? `${gib(Math.max(0, p.disk.total_bytes - p.disk.used_bytes))} free`
					: "Free space unavailable",
		},
	];
	return (
		<section className="tp-panel host-capacity">
			<div className="tp-head">
				<h2>
					<Server size={19} />
					Host capacity
				</h2>
			</div>
			<SignalStatus />
			{!p || retained ? (
				<div className="tp-recovery">
					{stream.status === "reconnecting"
						? "Reconnecting…"
						: p
							? "Waiting for a new frame"
							: "Waiting for host data"}
					<button type="button" onClick={retryNow}>
						Retry
					</button>
				</div>
			) : null}
			{p &&
				metrics.map(({ label, icon: Icon, used, max, level, detail }) => {
					const pct = used != null && max ? (100 * used) / max : null;
					const state = retained
						? "Stale"
						: pct == null
							? "Unavailable"
							: level;
					return (
						<div key={label} className="host-reading" data-level={state}>
							<div>
								<span>
									<Icon size={16} />
									{label}
								</span>
								<strong>
									{label === "CPU" ? (
										pct == null ? (
											"—"
										) : (
											`${pct.toFixed(0)}%`
										)
									) : (
										<>
											{gib(used)} <span>/ {gib(max)}</span>
										</>
									)}
								</strong>
							</div>
							<div aria-hidden="true" className="capacity-track">
								{pct != null && (
									<i
										style={{ transform: `scaleX(${Math.min(pct / 100, 1)})` }}
									/>
								)}
							</div>
							<small>
								{detail}
								<span>
									{state === "Normal" && label !== "CPU"
										? `${pct?.toFixed(0)}% used`
										: state}
								</span>
							</small>
						</div>
					);
				})}
		</section>
	);
}
