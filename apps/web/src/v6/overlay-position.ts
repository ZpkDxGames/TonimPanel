export type OverlayBounds = {
	left: number;
	top: number;
	width: number;
	height: number;
};
/** Fit an already bounded surface, with deterministic top-left placement even
 * if the available area is smaller than twice the safe gutter. */
export function placeOverlay(
	bounds: OverlayBounds,
	width: number,
	height: number,
	x: number,
	y: number,
	gutter = 8,
) {
	const left = bounds.left + Math.min(gutter, bounds.width / 2),
		top = bounds.top + Math.min(gutter, bounds.height / 2);
	return {
		left: Math.max(
			left,
			Math.min(x, bounds.left + bounds.width - gutter - width),
		),
		top: Math.max(
			top,
			Math.min(y, bounds.top + bounds.height - gutter - height),
		),
	};
}
/** Do not drag focus from a different open dialog or a newly focused route. */
export function restoreOverlayFocus(
	origin: HTMLElement | SVGSVGElement | null | undefined,
	closing: HTMLElement,
	ownedFocus: boolean,
) {
	if (
		!ownedFocus ||
		!origin?.isConnected ||
		!origin.getClientRects().length ||
		origin.closest("[hidden],[inert]")
	)
		return;
	const active = document.activeElement;
	const activeDialog = active?.closest("dialog[open]");
	const originDialog = origin.closest("dialog[open]");
	if (activeDialog && activeDialog !== originDialog) return;
	if (document.querySelector("dialog[open]") && !originDialog) return;
	if (
		active &&
		active !== document.body &&
		active !== origin &&
		!closing.contains(active)
	)
		return;
	origin.focus({ preventScroll: true });
}
