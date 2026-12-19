import { Minus, Plus } from "lucide-react";
import { type ComponentProps, useEffect, useRef } from "react";
export function clampNumber(value: string | number, min: number, max: number) {
	const n = Number(value);
	return Math.max(min, Math.min(max, Number.isFinite(n) ? Math.trunc(n) : min));
}
export function NumberStepper({
	label,
	value,
	min,
	max,
	unit,
	onValue,
	...props
}: Omit<
	ComponentProps<"input">,
	"type" | "value" | "min" | "max" | "onChange"
> & {
	label: string;
	value: string;
	min: number;
	max: number;
	unit: string;
	onValue: (value: string) => void;
}) {
	const numeric = value.trim() === "" ? NaN : Number(value);
	const latest = useRef(value),
		timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
		repeating = useRef(false);
	useEffect(() => {
		latest.current = value;
	}, [value]);
	function step(dir: number) {
		const start =
			latest.current.trim() === "" || !Number.isFinite(Number(latest.current))
				? min
				: Number(latest.current);
		const next = String(clampNumber(start + dir, min, max));
		latest.current = next;
		onValue(next);
	}
	function stop() {
		clearTimeout(timer.current);
		timer.current = undefined;
	}
	useEffect(() => () => clearTimeout(timer.current), []);
	function hold(dir: number) {
		repeating.current = false;
		timer.current = setTimeout(function repeat() {
			repeating.current = true;
			step(dir);
			if (Number(latest.current) !== (dir < 0 ? min : max))
				timer.current = setTimeout(repeat, 75);
		}, 350);
	}
	const width =
		((clampNumber(value, min, max) - min) / Math.max(1, max - min)) * 100;
	return (
		<div className="mg-stepper tp-stepper">
			{[-1, 1].map((dir) => (
				<button
					key={dir}
					type="button"
					className={dir < 0 ? "tp-step-minus" : "tp-step-plus"}
					aria-label={`${dir < 0 ? "Decrease" : "Increase"} ${label}`}
					disabled={
						props.disabled ||
						(Number.isFinite(numeric) &&
							(dir < 0 ? numeric <= min : numeric >= max))
					}
					onPointerDown={(e) => {
						if (e.button === 0) {
							e.currentTarget.setPointerCapture(e.pointerId);
							hold(dir);
						}
					}}
					onPointerUp={stop}
					onPointerCancel={stop}
					onLostPointerCapture={stop}
					onBlur={stop}
					onClick={() => {
						if (!repeating.current) step(dir);
						repeating.current = false;
					}}
				>
					{dir < 0 ? (
						<Minus size={16} aria-hidden="true" />
					) : (
						<Plus size={16} aria-hidden="true" />
					)}
				</button>
			))}
			<div className="mg-number-field">
				<input
					{...props}
					aria-label={props["aria-label"] ?? label}
					type="number"
					inputMode="numeric"
					required
					min={min}
					max={max}
					step={1}
					value={value}
					onChange={(e) => onValue(e.target.value)}
					onBlur={(e) => {
						onValue(String(clampNumber(e.currentTarget.value, min, max)));
						props.onBlur?.(e);
					}}
				/>
				<span aria-hidden="true">{unit}</span>
			</div>
			<span className="tp-step-track" aria-hidden="true">
				<span style={{ transform: `scaleX(${width / 100})` }} />
			</span>
		</div>
	);
}
