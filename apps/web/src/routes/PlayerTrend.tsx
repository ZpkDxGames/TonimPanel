import type { Roster } from "../contracts";
import { AreaTrend } from "../deck/AreaTrend";

export function PlayerTrend({
	data,
}: {
	data: ReturnType<typeof Roster.parse>;
}) {
	if (!data.connected) return <small>Not connected</small>;
	const points = data.history.map((p) => ({
		t: Date.parse(p.timestamp),
		v: p.count,
	}));
	if (points.length < 2) return <small>Waiting for history</small>;
	const peak = Math.max(1, ...points.map((p) => p.v));
	return (
		<AreaTrend
			points={points}
			domain={[0, peak]}
			unit="players"
			basisLabel="Management protocol · 15 min"
			ariaLabel="Online players over 15 minutes"
		/>
	);
}
