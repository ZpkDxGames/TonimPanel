/** Opt-in read-only load fixture for a local Vite development console. */
import type { WsConsoleBatchPayloadLinesItem } from "../../contracts";
export function simulate(
	push: (
		lines: ReturnType<typeof WsConsoleBatchPayloadLinesItem.parse>[],
	) => void,
) {
	let seq = 0;
	function batch(n: number) {
		push(
			Array.from({ length: n }, () => ({
				seq: ++seq,
				timestamp: new Date().toISOString(),
				stream: "stdout" as const,
				level: seq % 13 ? ("INFO" as const) : ("WARN" as const),
				source: "STUDIO_DEV_STREAM",
				message: `Sample ${seq} · §aChunk update§r · world`,
			})),
		);
	}
	batch(10000);
	const timer = setInterval(() => batch(20), 150);
	return () => clearInterval(timer);
}
