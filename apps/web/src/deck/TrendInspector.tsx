import { type ReactNode, useId, useState } from "react";
import { inspectTrend, type CursorSample } from "./trendCursorModel";
import "./trend-inspector.css";

function utc(t: number) {
	return `${new Date(t).toISOString().slice(11, 19)} UTC`;
}

export function TrendInspector({
	points,
	start,
	end,
	unit,
	children,
	floatingTooltip = false,
}: {
	points: readonly CursorSample[];
	start: number;
	end: number;
	unit: string;
	children: ReactNode;
	floatingTooltip?: boolean;
}) {
	const id = useId();
	const [selection, select] = useState<number | null>(null);
	const [hover, setHover] = useState<number | null>(null);
	const duration = end - start;
	const valid =
		Number.isFinite(start) &&
		Number.isFinite(end) &&
		duration > 0 &&
		points.length > 0;
	if (!valid) return <>{children}</>;
	const target = Math.max(start, Math.min(end, hover ?? selection ?? end));
	const reading = inspectTrend(
		points.filter((p) => p.t >= start && p.t <= end),
		target,
	);
	const x = (100 * ((reading?.t ?? target) - start)) / duration;
	const stamp = utc(reading?.t ?? target);
	const value =
		reading?.v == null
			? "No sample"
			: `${reading.v.toFixed(unit === "players" ? 0 : 1)} ${unit}`;
	return (
		<div className="trend-inspector">
			<div
				className="trend-inspector-plot"
				onPointerDown={(e) => {
					const r = e.currentTarget.getBoundingClientRect();
					if (r.width > 0)
						select(
							start +
								Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) *
									duration,
						);
				}}
				onPointerMove={(e) => {
					if (e.pointerType !== "mouse") return;
					const rect = e.currentTarget.getBoundingClientRect();
					if (rect.width > 0)
						setHover(
							start +
								Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) *
									duration,
						);
				}}
				onPointerLeave={() => setHover(null)}
			>
				{children}
				{floatingTooltip && (hover !== null || selection !== null) && (
					<div
						className="ops-trend-tooltip"
						aria-hidden="true"
						style={{
							left: `${x}%`,
							transform:
								x > 65 ? "translateX(calc(-100% - 8px))" : "translateX(8px)",
						}}
					>
						<time>{stamp}</time>
						<strong>{value}</strong>
					</div>
				)}
				<span
					className="trend-inspector-crosshair"
					style={{ left: `${x}%` }}
					aria-hidden="true"
				/>
			</div>
			<div className="trend-inspector-controls">
				<label htmlFor={id}>Inspect sample</label>
				<output aria-live="off">
					<time>{stamp}</time>
					<strong>{value}</strong>
				</output>
				<input
					id={id}
					type="range"
					min={start}
					max={end}
					step={1000}
					value={target}
					aria-valuetext={`${stamp}, ${value}`}
					onChange={(e) => {
						setHover(null);
						select(Number(e.currentTarget.value));
					}}
				/>
				<button
					type="button"
					disabled={selection === null}
					onClick={() => {
						setHover(null);
						select(null);
					}}
				>
					Latest
				</button>
			</div>
		</div>
	);
}
