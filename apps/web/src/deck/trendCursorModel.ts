export type CursorSample = { t: number; v: number | null };

/** Resolve only a recorded sample at the requested time; never interpolate across an outage. */
export function inspectTrend(
	points: readonly CursorSample[],
	target: number,
	tolerance = 1250,
): CursorSample | null {
	if (!Number.isFinite(target)) return null;
	let nearest: CursorSample | null = null;
	for (const p of points) {
		if (!Number.isFinite(p.t)) continue;
		if (!nearest || Math.abs(target - p.t) < Math.abs(target - nearest.t))
			nearest = p;
	}
	return nearest && Math.abs(target - nearest.t) <= tolerance ? nearest : null;
}
