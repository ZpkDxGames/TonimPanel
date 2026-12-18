import type { KeyboardEvent } from "react";

export function trapTab(event: KeyboardEvent<HTMLDialogElement>) {
	if (event.key !== "Tab") return;
	const dialog = event.currentTarget;
	const items = Array.from(
		dialog.querySelectorAll<HTMLElement>(
			'button:not([disabled]),a[href],input:not([type="hidden"]),select,textarea,summary,[tabindex]:not([tabindex="-1"])',
		),
	).filter(
		(el) =>
			!el.matches(":disabled") &&
			el.tabIndex >= 0 &&
			el.getClientRects().length > 0 &&
			!el.closest("[hidden],[inert]"),
	);
	const first = items[0],
		last = items.at(-1);
	if (!first || !last) {
		event.preventDefault();
		return;
	}
	if (
		event.shiftKey &&
		(document.activeElement === first ||
			!dialog.contains(document.activeElement))
	) {
		event.preventDefault();
		last.focus();
	} else if (
		!event.shiftKey &&
		(document.activeElement === last ||
			!dialog.contains(document.activeElement))
	) {
		event.preventDefault();
		first.focus();
	}
}
