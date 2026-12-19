import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

// Native titles remain the fallback. Only icon controls need an extra visible label.
export function Hint() {
	const [anchor, set] = useState<HTMLElement | null>(null);
	useEffect(() => {
		function show(e: Event) {
			const a =
				e.target instanceof Element
					? e.target.closest<HTMLElement>("button[aria-label],a[aria-label]")
					: null;
			if (
				!a ||
				a.closest("dialog") ||
				a.innerText.trim() ||
				a.matches(":disabled") ||
				(e instanceof PointerEvent && e.pointerType !== "mouse")
			)
				return;
			set(a);
		}
		function hide() {
			set(null);
		}
		function key(e: KeyboardEvent) {
			if (e.key === "Escape") hide();
		}
		document.addEventListener("focusin", show);
		document.addEventListener("pointerover", show);
		document.addEventListener("focusout", hide);
		document.addEventListener("pointerout", hide);
		document.addEventListener("pointerdown", hide);
		document.addEventListener("keydown", key);
		window.addEventListener("scroll", hide, true);
		window.addEventListener("resize", hide);
		return () => {
			document.removeEventListener("focusin", show);
			document.removeEventListener("pointerover", show);
			document.removeEventListener("focusout", hide);
			document.removeEventListener("pointerout", hide);
			document.removeEventListener("pointerdown", hide);
			document.removeEventListener("keydown", key);
			window.removeEventListener("scroll", hide, true);
			window.removeEventListener("resize", hide);
		};
	}, []);
	if (!anchor?.isConnected) return null;
	const r = anchor.getBoundingClientRect();
	return createPortal(
		<span
			className="tp-hint"
			aria-hidden="true"
			style={{
				left: Math.max(8, Math.min(innerWidth - 232, r.left)),
				...(r.bottom + 70 > innerHeight
					? { bottom: innerHeight - r.top + 6 }
					: { top: r.bottom + 6 }),
			}}
		>
			{anchor.getAttribute("aria-label")}
		</span>,
		document.body,
	);
}
