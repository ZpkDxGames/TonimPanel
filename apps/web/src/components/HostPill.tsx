import { useRef, useState } from "react";
import { Activity, X } from "lucide-react";
import { useStream } from "../stores/telemetry";
import { SignalStatus, useClock, useSignalKind } from "./TelemetryFreshness";
import { trapTab } from "./primitives/focus";

export function HostPill({
	hostname,
	running,
	checkedAt,
}: {
	hostname: string;
	running: boolean;
	checkedAt: number;
}) {
	const now = useClock();
	const currentHealth = running && now - checkedAt < 45000;
	const kind = useSignalKind(),
		p = useStream((s) => s.sample?.payload);
	const dialog = useRef<HTMLDialogElement>(null),
		trigger = useRef<HTMLButtonElement>(null),
		[open, setOpen] = useState(false);
	const memory = p?.memory;
	const label = !currentHealth
		? "Host · Unknown"
		: kind === "live"
			? "Host · Running"
			: kind === "polling"
				? "Host · Polling"
				: kind === "retained"
					? "Host · Stale"
					: "Host · Awaiting";
	return (
		<>
			<button
				type="button"
				ref={trigger}
				className="tp-host-trigger"
				data-signal={currentHealth ? kind : "unavailable"}
				aria-label={label}
				aria-haspopup="dialog"
				aria-expanded={open}
				aria-controls="host-signal-dialog"
				onClick={() => {
					setOpen(true);
					dialog.current?.showModal();
				}}
			>
				<i className="tp-signal-dot" aria-hidden="true" />
				<span>{label}</span>
			</button>
			<dialog
				className="tp-accent-dialog tp-host-dialog"
				ref={dialog}
				id="host-signal-dialog"
				aria-label="Host signal"
				aria-modal="true"
				onKeyDown={trapTab}
				onClose={() => {
					setOpen(false);
					trigger.current?.focus({ preventScroll: true });
				}}
			>
				<div className="tp-shell-dialog-head">
					<div>
						<small>HOST SIGNAL</small>
						<h2>{hostname}</h2>
					</div>
					<button
						type="button"
						aria-label="Close host signal"
						onClick={() => dialog.current?.close()}
					>
						<X size={18} />
					</button>
				</div>
				<p>
					<Activity size={16} aria-hidden="true" /> Daemon{" "}
					{running ? "running" : "unavailable"}
				</p>
				<SignalStatus />
				<dl>
					<div>
						<dt>Host CPU</dt>
						<dd>
							{p?.cpu.total_percent == null
								? "—"
								: `${p.cpu.total_percent.toFixed(0)}%`}
						</dd>
					</div>
					<div>
						<dt>Host OS RAM</dt>
						<dd>
							{memory?.total_bytes && memory.used_bytes != null
								? `${((100 * memory.used_bytes) / memory.total_bytes).toFixed(0)}%`
								: "—"}
						</dd>
					</div>
				</dl>
			</dialog>
		</>
	);
}
