import { ChevronDown, Ellipsis } from "lucide-react";
import { createPortal } from "react-dom";
import {
	type ReactNode,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { useFloating } from "./floating";

type MenuItem = {
	label: string;
	action: () => void;
	icon?: ReactNode;
	danger?: boolean;
	disabled?: boolean;
};
export function PopupMenu({
	label = "Actions",
	accessibleLabel,
	items,
	disabled,
}: {
	label?: string;
	accessibleLabel?: string;
	items: MenuItem[];
	disabled?: boolean;
}) {
	const trigger = useRef<HTMLButtonElement>(null),
		menu = useRef<HTMLDivElement>(null),
		id = useId();
	const [open, setOpen] = useState(false);
	const bounds = useFloating(open, trigger, 210);
	const positioned = bounds !== null;
	const modal = open
		? trigger.current?.closest<HTMLDialogElement>("dialog[open]")
		: null;
	function close(restore = true) {
		setOpen(false);
		if (restore) trigger.current?.focus({ preventScroll: true });
	}
	useLayoutEffect(() => {
		const el = menu.current;
		if (!open || !positioned || !el) return;
		if (modal) el.showPopover?.();
		el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({
			preventScroll: true,
		});
		return () => {
			if (el.matches(":popover-open")) el.hidePopover();
		};
	}, [open, positioned, modal]);
	useEffect(() => {
		if (!open) return;
		const click = (e: PointerEvent) => {
			if (
				e.target instanceof Node &&
				!menu.current?.contains(e.target) &&
				!trigger.current?.contains(e.target)
			)
				setOpen(false);
		};
		document.addEventListener("pointerdown", click, true);
		return () => document.removeEventListener("pointerdown", click, true);
	}, [open]);
	return (
		<>
			<button
				ref={trigger}
				type="button"
				aria-label={accessibleLabel}
				title={accessibleLabel}
				aria-haspopup="menu"
				aria-controls={open ? id : undefined}
				aria-expanded={open}
				disabled={disabled}
				onClick={() => (open ? close() : setOpen(true))}
				onKeyDown={(e) => {
					if (e.key === "ArrowDown") {
						e.preventDefault();
						setOpen(true);
					}
				}}
			>
				{accessibleLabel ? (
					<Ellipsis size={18} aria-hidden="true" />
				) : (
					<>
						{label}
						<ChevronDown size={14} aria-hidden="true" />
					</>
				)}
			</button>
			{open &&
				bounds &&
				createPortal(
					<div
						ref={menu}
						role="menu"
						aria-label={accessibleLabel ?? label}
						id={id}
						popover={modal ? "manual" : undefined}
						tabIndex={-1}
						className="tp-floating tp-menu"
						style={{
							left: bounds.left,
							width: bounds.width,
							maxHeight: bounds.maxHeight,
							top: bounds.above ? undefined : bounds.top,
							bottom: bounds.above ? innerHeight - bounds.top : undefined,
						}}
						onBlur={(e) => {
							if (
								!e.currentTarget.contains(e.relatedTarget) &&
								e.relatedTarget !== trigger.current
							)
								setOpen(false);
						}}
						onKeyDown={(e) => {
							if (e.key === "Escape") {
								e.preventDefault();
								e.stopPropagation();
								close();
								return;
							}
							if (e.key === "Tab") {
								close();
								return;
							}
							const buttons = Array.from(
								e.currentTarget.querySelectorAll<HTMLButtonElement>(
									"button:not(:disabled)",
								),
							);
							if (!buttons.length) return;
							if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
								e.preventDefault();
								const i = buttons.indexOf(
									document.activeElement as HTMLButtonElement,
								);
								buttons[
									e.key === "Home"
										? 0
										: e.key === "End"
											? buttons.length - 1
											: (i +
													(e.key === "ArrowDown" ? 1 : -1) +
													buttons.length) %
												buttons.length
								]?.focus();
							}
						}}
					>
						{items.map((i) => (
							<button
								key={i.label}
								type="button"
								role="menuitem"
								tabIndex={-1}
								disabled={i.disabled}
								data-danger={i.danger}
								onClick={() => {
									close();
									i.action();
								}}
							>
								{i.icon}
								<span>{i.label}</span>
							</button>
						))}
					</div>,
					modal ?? document.body,
				)}
		</>
	);
}
