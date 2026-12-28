/** Geometry is visual-only and never modifies browser or account preferences. */
export type SafeBounds = {
	left: number;
	top: number;
	right: number;
	bottom: number;
};
export type PopupRect = {
	left: number;
	top: number;
	right: number;
	bottom: number;
	width: number;
	height: number;
};
const within = (v: number, min: number, max: number) =>
	Math.max(min, Math.min(v, Math.max(min, max)));
export function fitPopupWidth(width: number, bounds: SafeBounds) {
	return Math.max(0, Math.min(width, bounds.right - bounds.left));
}
export function dockSafeBounds(
	viewport: { left: number; top: number; width: number; height: number },
	dockTop?: number,
): SafeBounds {
	const left = viewport.left + 8,
		top = viewport.top + 8,
		right = Math.max(left, viewport.left + viewport.width - 8);
	const end = viewport.top + viewport.height - 8;
	return {
		left,
		top,
		right,
		bottom: Math.max(
			top,
			dockTop !== undefined && dockTop > top ? Math.min(end, dockTop - 8) : end,
		),
	};
}
export function belowAnchor(
	anchor: PopupRect,
	width: number,
	bounds: SafeBounds,
	align: "left" | "right" = "left",
) {
	const w = fitPopupWidth(width, bounds),
		top = within(anchor.bottom + 8, bounds.top, bounds.bottom);
	return {
		left: within(
			align === "left" ? anchor.left : anchor.right - w,
			bounds.left,
			bounds.right - w,
		),
		top,
		width: w,
		maxHeight: Math.max(0, bounds.bottom - top),
	};
}
export function cascadeAnchor(
	account: PopupRect,
	trigger: PopupRect,
	width: number,
	height: number,
	bounds: SafeBounds,
) {
	const w = fitPopupWidth(width, bounds);
	const beside = account.right + 6 + w <= bounds.right;
	const stacked = within(
		account.bottom + 6,
		bounds.top,
		Math.max(
			bounds.top,
			bounds.bottom - Math.min(240, bounds.bottom - bounds.top),
		),
	);
	const top = beside
		? within(
				trigger.top - 6,
				bounds.top,
				bounds.bottom - Math.min(height, bounds.bottom - bounds.top),
			)
		: stacked;
	return {
		left: beside
			? account.right + 6
			: within(account.left, bounds.left, bounds.right - w),
		top,
		width: w,
		maxHeight: Math.max(0, bounds.bottom - top),
		beside,
	};
}
