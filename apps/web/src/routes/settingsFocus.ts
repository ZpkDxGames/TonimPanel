/** Return the smallest scroll adjustment that fully reveals a focused element. */
export function focusScrollDelta(top: number, bottom: number, usableTop: number, usableBottom: number) {
	if (top < usableTop) return top - usableTop;
	if (bottom > usableBottom) return bottom - usableBottom;
	return 0;
}

/** Browser focus scrolling can put a control behind a sticky topbar or fixed mobile dock.
 * Re-check after the browser scrolls, only for keyboard focus; do not interrupt pointer interactions.
 */
export function revealSettingsFocus(target: HTMLElement) {
	requestAnimationFrame(() => {
		if (document.activeElement !== target || !target.matches(":focus-visible")) return;
		const viewport = window.visualViewport;
		let low = (viewport?.offsetTop ?? 0) + 8;
		let high = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - 8;
		for (const blocker of document.querySelectorAll<HTMLElement>(".workspace > header.floating, .bottom, .fleet .quick, .manage-changebar")) {
			if (blocker.contains(target) || blocker.getClientRects().length === 0) continue;
			const position = getComputedStyle(blocker).position;
			if (position !== "fixed" && position !== "sticky") continue;
			const rect = blocker.getBoundingClientRect();
			if (blocker.matches(".workspace > header.floating")) low = Math.max(low, rect.bottom + 8);
			else if (rect.bottom > low && rect.top < high && rect.bottom >= high - 20) high = Math.min(high, rect.top - 8);
		}
		if (high <= low) return;
		const rect = target.getBoundingClientRect();
		const delta = focusScrollDelta(rect.top, rect.bottom, low, high);
		if (delta !== 0) window.scrollBy({top: delta, behavior: "instant"});
	});
}
