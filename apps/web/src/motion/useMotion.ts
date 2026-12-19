import { useLayoutEffect, useRef } from "react";
import {
	duration,
	easing,
	layoutSpring,
	overlaySpring,
	reduced,
} from "./tokens";

type Spring = typeof layoutSpring | typeof overlaySpring;
// Sample the damped oscillator for compositor-only movement, without a runtime library.
function frames(x: number, y: number, s: Spring) {
	const decay = s.damping / (2 * s.mass),
		speed = Math.sqrt(s.stiffness / s.mass - decay ** 2);
	return Array.from({ length: 25 }, (_, i) => {
		const t = i / 60;
		const amount =
			Math.exp(-decay * t) *
			(Math.cos(speed * t) + (decay / speed) * Math.sin(speed * t));
		return { transform: `translate(${x * amount}px,${y * amount}px)` };
	});
}
export function useStudioMotion(path: string, rail: boolean) {
	const last = useRef<DOMRect | undefined>(undefined);
	const previous = useRef(rail);
	useLayoutEffect(() => {
		const el = document.getElementById("content");
		if (!el || !path) return;
		const narrow = previous.current !== rail;
		previous.current = rail;
		const active = document.querySelector(".studio-side a[aria-current]"),
			box = active?.getBoundingClientRect();
		if (!reduced() && active && box && last.current && !narrow)
			active.animate(frames(0, last.current.y - box.y, layoutSpring), 400);
		last.current = box;
		if (reduced())
			el.animate([{ opacity: 0.85 }, { opacity: 1 }], duration.micro);
		else if (narrow) el.animate(frames(rail ? 24 : -24, 0, layoutSpring), 400);
		else
			el.animate(
				[
					{ opacity: 0.76, transform: "translateY(6px)" },
					{ opacity: 1, transform: "translateY(0)" },
				],
				{ duration: duration.page, easing: `cubic-bezier(${easing.easeOut})` },
			);
	}, [path, rail]);
}
export function useToastMotion() {
	const stack = useRef<HTMLElement>(null);
	const positions = useRef(new Map<Element, number>());
	useLayoutEffect(() => {
		const current = new Map<Element, number>();
		for (const card of Array.from(stack.current?.children ?? [])) {
			const y = card.getBoundingClientRect().y,
				prior = positions.current.get(card);
			current.set(card, y);
			if (!reduced() && prior !== y)
				card.animate(frames(0, (prior ?? y + 16) - y, overlaySpring), 400);
		}
		positions.current = current;
	});
	return stack;
}
