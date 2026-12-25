export type ChartPoint = { at: number; value: number | null; minimum?: number | null; maximum?: number | null; aggregated?: boolean };
export type Coordinate = { x: number; y: number };
export const clamp = (n: number, min: number, max: number) =>
	Math.max(min, Math.min(max, n));

/** Convert viewport coordinates into SVG user units using the actual rendered transform. */
export function localPoint(
	svg: SVGSVGElement,
	clientX: number,
	clientY: number,
): Coordinate | null {
	const matrix = svg.getScreenCTM();
	if (!matrix || !Number.isFinite(clientX) || !Number.isFinite(clientY))
		return null;
	try {
		const point = new DOMPoint(clientX, clientY).matrixTransform(
			matrix.inverse(),
		);
		return Number.isFinite(point.x) && Number.isFinite(point.y)
			? { x: point.x, y: point.y }
			: null;
	} catch {
		return null;
	}
}
const validExtreme = (n: number | null | undefined) => n != null && Number.isFinite(n) && n >= 0 ? n : null;

export function normalizePoints(entries: readonly ChartPoint[]) {
	const byTime = new Map<number, ChartPoint>();
	for (const p of entries.slice(-1800)) {
		if (!Number.isFinite(p.at) || Math.abs(p.at) > 8.64e15) continue;
		byTime.set(p.at, {
			at: p.at,
            ...(p.aggregated ? { aggregated: true, minimum: validExtreme(p.minimum), maximum: validExtreme(p.maximum) } : {}),
			value:
				p.value != null && Number.isFinite(p.value) && p.value >= 0
					? p.value
					: null,
		});
	}
	return Array.from(byTime.values()).sort((a, b) => a.at - b.at);
}
export function nearestPoint<T extends { at: number }>(
	points: readonly T[],
	at: number,
): T | undefined {
	if (!points.length) return;
	let lo = 0,
		hi = points.length - 1;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		const point = points[mid];
		if (!point) return undefined;
		if (point.at < at) lo = mid + 1;
		else hi = mid;
	}
	const left = points[lo - 1],
		right = points[lo];
	return left && right && at - left.at < right.at - at ? left : right;
}
export function yMax(points: readonly ChartPoint[], series: string) {
	const floor =
		series === "cpu" || series === "disk" ? 100 : series === "players" ? 4 : 1;
	const m = Math.max(floor, ...points.map((p) => p.value ?? 0));
	const unit = 10 ** Math.floor(Math.log10(m / 4));
	const step =
		[1, 2, 2.5, 5, 10].map((n) => n * unit).find((n) => n >= m / 4) || m / 4;
	return Math.ceil(m / step) * step;
}
export function chartPaths(
	points: readonly ChartPoint[],
	positions: ReadonlyMap<number, Coordinate>,
	baseline: number,
	curve: "smooth" | "linear" = "smooth",
) {
	let line = "",
		fill = "",
		previous: Coordinate | undefined,
		first: Coordinate | undefined;
	const finish = () => {
		if (first && previous)
			fill +=
				" L " +
				previous.x +
				" " +
				baseline +
				" L " +
				first.x +
				" " +
				baseline +
				" Z";
		first = undefined;
		previous = undefined;
	};
	for (const point of points) {
		const p = positions.get(point.at);
		if (!p) {
			finish();
			continue;
		}
		if (!previous) {
			const start = " M " + p.x + " " + p.y;
			line += start;
			fill += start;
			first = p;
		} else {
			// Both control points remain inside this segment's data envelope.
			const width = (p.x - previous.x) / 3;
			const segment =
				curve === "linear"
					? " L " + p.x + " " + p.y
					: " C " +
						(previous.x + width) +
						" " +
						previous.y +
						" " +
						(p.x - width) +
						" " +
						p.y +
						" " +
						p.x +
						" " +
						p.y;
			line += segment;
			fill += segment;
		}
		previous = p;
	}
	finish();
	return { line, fill };
}

/** Steps on a 1/2/5 ladder. A zero-scale or very small throughput uses a readable 1-unit step. */
export function telemetryTicks(points: readonly ChartPoint[], series: string, zoom = false, capacity?: number | null): number[] {
    const observed = Math.max(0, ...points.map((p) => Math.max(p.value ?? 0, p.maximum ?? 0)));
    const fixed = series === "cpu" || series === "disk" ? 100 : series === "tps" ? 20 : capacity ?? 0;
    const ceiling = Math.max(observed, zoom ? 0 : fixed);
    if (!zoom && fixed > 0 && observed <= fixed && series !== "cpu" && series !== "disk" && series !== "tps") {
        const limit = Math.ceil(fixed);
        return [0,1,2,3,4].map(i => limit * i / 4);
    }
    if (!zoom && (series === "cpu" || series === "disk") && ceiling <= 100)
        return [0, 20, 40, 60, 80, 100];
    if (!zoom && series === "tps" && ceiling <= 20) return [0, 5, 10, 15, 20];
	const minimum = series === "load" ? 0.1 : 1;
	const goal = Math.max(minimum, ceiling / 4);
	const base = 10 ** Math.floor(Math.log10(goal));
	const step =
		[1, 2, 5, 10].map((m) => m * base).find((v) => v >= goal) ?? goal;
	const ticks = [0, 1, 2, 3, 4].map((i) => Number((step * i).toPrecision(10)));
    if (zoom && fixed > 0) {
        const full = telemetryTicks(points, series, false, capacity);
        if ((ticks.at(-1) ?? 0) >= (full.at(-1) ?? 0)) return full;
    }
    return ticks;
}

/** Mark null runs on the floor; neighboring real values are never connected. */
export function blankSpans(points: readonly ChartPoint[]) {
	const spans: Array<{ start: number; end: number }> = [];
	for (let i = 0; i < points.length; i++) {
		const current = points[i];
		if (current?.value !== null) continue;
		const previous = points[i - 1];
		const start = previous ? (previous.at + current.at) / 2 : current.at;
		let latest = current.at;
		let next = points[i + 1];
		while (next?.value === null) {
			latest = next.at;
			i++;
			next = points[i + 1];
		}
		spans.push({ start, end: next ? (latest + next.at) / 2 : latest });
	}
	return spans;
}
