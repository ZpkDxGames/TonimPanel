import { useStream } from "../stores/telemetry";
export function HostPill({ hostname }: { hostname: string }) {
	const s = useStream((s) => s);
	const p = s.sample?.payload,
		ram = p?.memory;
	return (
		<div className="host">
			<span>
				{hostname}
				<small>
					{s.transport === "HTTPS polling" ? "HTTPS polling" : s.status} ·{" "}
					{s.stale ? "Stale" : "Live"}
				</small>
				<small className="numeric">
					CPU {p?.cpu.total_percent?.toFixed(0) ?? "—"}% · RAM{" "}
					{ram?.total_bytes && ram.used_bytes != null
						? ((100 * ram.used_bytes) / ram.total_bytes).toFixed(0)
						: "—"}
					%
				</small>
			</span>
		</div>
	);
}
