import { useLayoutEffect, useState, type RefObject } from "react";

export function floatingBounds(
	anchor: Pick<DOMRect, "top" | "bottom" | "left" | "width">,
	viewport: { top: number; left: number; width: number; height: number },
	desiredWidth: number,
) {
	const margin = 8,
		gap = 6;
	const bottom = viewport.top + viewport.height;
	const below = bottom - anchor.bottom - gap - margin;
	const above = anchor.top - viewport.top - gap - margin;
	const opensAbove = below < 220 && above > below;
	const width = Math.min(
		Math.max(desiredWidth, anchor.width),
		viewport.width - 2 * margin,
	);
	const maxHeight = Math.max(0, Math.min(360, opensAbove ? above : below));
	const left = Math.min(
		Math.max(viewport.left + margin, anchor.left),
		viewport.left + viewport.width - width - margin,
	);
	return {
		left,
		width,
		maxHeight,
		top: opensAbove
			? Math.max(viewport.top + margin, anchor.top - gap)
			: anchor.bottom + gap,
		above: opensAbove,
	};
}

export function useFloating(
	open: boolean,
	trigger: RefObject<HTMLElement | null>,
	desiredWidth: number,
) {
	const [bounds, setBounds] = useState<ReturnType<
		typeof floatingBounds
	> | null>(null);
	useLayoutEffect(() => {
		if (!open) return;
		const update = () => {
			const rect = trigger.current?.getBoundingClientRect();
			if (!rect) return;
			const v = window.visualViewport;
			setBounds(
				floatingBounds(
					rect,
					{
						top: v?.offsetTop ?? 0,
						left: v?.offsetLeft ?? 0,
						width: v?.width ?? innerWidth,
						height: v?.height ?? innerHeight,
					},
					desiredWidth,
				),
			);
		};
		update();
		window.addEventListener("resize", update);
		window.addEventListener("scroll", update, true);
		window.visualViewport?.addEventListener("resize", update);
		window.visualViewport?.addEventListener("scroll", update);
		const observer = new ResizeObserver(update);
		if (trigger.current) observer.observe(trigger.current);
		return () => {
			window.removeEventListener("resize", update);
			window.removeEventListener("scroll", update, true);
			window.visualViewport?.removeEventListener("resize", update);
			window.visualViewport?.removeEventListener("scroll", update);
			observer.disconnect();
		};
	}, [open, trigger, desiredWidth]);
	return bounds;
}
