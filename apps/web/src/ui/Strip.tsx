/** Isolate one-second telemetry from navigation and the current route. */
import { useStream, retryNow } from "../stores/telemetry";
import { Activity, Cpu, MemoryStick } from "lucide-react";
import type { InstanceSummary } from "../instance/instanceModel";
export function Strip({ servers }: { servers?: InstanceSummary[] }) {
	const s = useStream((s) => s),
		p = s.stale ? undefined : s.sample?.payload,
		m = p?.memory;
	const text =
		s.status === "connected" && !s.stale
			? "Live"
			: s.status === "disconnected"
				? "Offline"
				: s.status === "connecting"
					? "Connecting"
					: s.stale && s.status === "connected"
						? "Stale"
						: "Reconnecting";
	const proxy = servers?.find((i) => i.software === "velocity"),
		back = servers?.filter((i) => i.software !== "velocity");
	return (
		<div className="signals">
			<span data-status={text === "Live" ? "online" : "degraded"}>
				<i />
				{text}
				{s.transport === "HTTPS polling" ? " · HTTPS" : ""}
			</span>
			{s.stale && s.status !== "connecting" && (
				<button type="button" onClick={retryNow}>
					Retry
				</button>
			)}
			<span>
				<Activity size={15} />
				Proxy {proxy?.status ?? "—"} ·{" "}
				{back
					? `${back.filter((i) => i.status === "online").length}/${back.length}`
					: "—"}{" "}
				backends
			</span>
			<span>
				<Cpu size={15} />
				CPU{" "}
				{p?.cpu.total_percent == null
					? "—"
					: `${p.cpu.total_percent.toFixed(1)}%`}
			</span>
			<span>
				<MemoryStick size={15} />
				RAM{" "}
				{m?.total_bytes && m.used_bytes != null
					? `${Math.round((100 * m.used_bytes) / m.total_bytes)}%`
					: "—"}
			</span>
		</div>
	);
}
