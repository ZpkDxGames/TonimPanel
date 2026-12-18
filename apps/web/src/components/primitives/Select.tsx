import { Check, ChevronDown, Minus } from "lucide-react";
import { createPortal } from "react-dom";
import {
	type ReactNode,
	type KeyboardEvent,
	useId,
	useLayoutEffect,
	useRef,
	useState,
	useEffect,
} from "react";
import { useFloating } from "./floating";

export type SelectOption = {
	value: string;
	label: string;
	disabled?: boolean;
	icon?: ReactNode;
	subtitle?: string;
};

export function Select({
	options,
	value,
	defaultValue,
	onValue,
	id,
	name,
	disabled,
	label,
	describedBy,
	status,
}: {
	options: SelectOption[];
	value?: string;
	defaultValue?: string;
	onValue?: (value: string) => void;
	id?: string;
	name?: string;
	disabled?: boolean;
	label?: string;
	describedBy?: string;
	status?: "enabled" | "disabled";
}) {
	const generated = useId();
	const [local, setLocal] = useState(defaultValue ?? options[0]?.value ?? "");
	const selected = value ?? local;
	const [open, setOpen] = useState(false),
		[highlight, setHighlight] = useState(0);
	const button = useRef<HTMLButtonElement>(null),
		list = useRef<HTMLDivElement>(null);
	const listId = `${generated}-options`;
	const actual = options.find((o) => o.value === selected);
	const bounds = useFloating(open, button, 220);
	const positioned = bounds !== null;
	const modal = open
		? button.current?.closest<HTMLDialogElement>("dialog[open]")
		: null;
	const enabled = options
		.map((o, i) => (o.disabled ? -1 : i))
		.filter((i) => i >= 0);
	function show() {
		if (button.current?.matches(":disabled") || !enabled.length) return;
		setHighlight(
			Math.max(
				0,
				enabled.includes(options.findIndex((o) => o.value === selected))
					? options.findIndex((o) => o.value === selected)
					: (enabled[0] ?? 0),
			),
		);
		setOpen(true);
	}
	function choose(i: number) {
		const option = options[i];
		if (!option || option.disabled || button.current?.matches(":disabled"))
			return;
		setLocal(option.value);
		onValue?.(option.value);
		setOpen(false);
		button.current?.focus({ preventScroll: true });
	}
	useEffect(() => {
		if (!open) return;
		const closeOutside = (e: PointerEvent) => {
			if (
				e.target instanceof Node &&
				!button.current?.contains(e.target) &&
				!list.current?.contains(e.target)
			)
				setOpen(false);
		};
		const check = new MutationObserver(() => {
			if (button.current?.matches(":disabled")) setOpen(false);
		});
		const fieldset = button.current?.closest("fieldset");
		if (fieldset)
			check.observe(fieldset, {
				attributes: true,
				attributeFilter: ["disabled"],
			});
		document.addEventListener("pointerdown", closeOutside, true);
		return () => {
			document.removeEventListener("pointerdown", closeOutside, true);
			check.disconnect();
		};
	}, [open]);
	useLayoutEffect(() => {
		const el = list.current;
		if (!open || !modal || !el || !positioned) return;
		el.showPopover?.();
		return () => {
			if (el.matches(":popover-open")) el.hidePopover();
		};
	}, [open, modal, positioned]);
	useLayoutEffect(() => {
		if (open && positioned)
			list.current
				?.querySelector<HTMLElement>(`[data-index="${highlight}"]`)
				?.scrollIntoView({ block: "nearest" });
	}, [open, highlight, positioned]);
	function key(e: KeyboardEvent<HTMLButtonElement>) {
		if (e.key === "Tab") {
			setOpen(false);
			return;
		}
		if (e.key === "Escape" && open) {
			e.preventDefault();
			e.stopPropagation();
			setOpen(false);
			return;
		}
		if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
			e.preventDefault();
			if (!enabled.length) return;
			if (!open) {
				show();
				if (e.key === "End" || e.key === "ArrowUp")
					setHighlight(enabled[enabled.length - 1] ?? 0);
				return;
			}
			const at = enabled.indexOf(highlight);
			setHighlight(
				(e.key === "Home"
					? enabled[0]
					: e.key === "End"
						? enabled[enabled.length - 1]
						: enabled[
								(at + (e.key === "ArrowDown" ? 1 : -1) + enabled.length) %
									enabled.length
							]) ?? 0,
			);
			return;
		}
		if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			if (open) choose(highlight);
			else show();
			return;
		}
		if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
			const start = open
				? highlight
				: options.findIndex((o) => o.value === selected);
			for (let n = 1; n <= options.length; n++) {
				const i = (start + n + options.length) % options.length;
				if (
					options[i] &&
					!options[i]?.disabled &&
					options[i]?.label.toLowerCase().startsWith(e.key.toLowerCase())
				) {
					e.preventDefault();
					if (!open) show();
					setHighlight(i);
					break;
				}
			}
		}
	}
	return (
		<span className="tp-select" data-status={status}>
			<button
				type="button"
				id={id ?? generated}
				ref={button}
				role="combobox"
				aria-label={label}
				aria-describedby={describedBy}
				aria-haspopup="listbox"
				aria-expanded={open}
				aria-controls={open ? listId : undefined}
				aria-activedescendant={open ? `${listId}-${highlight}` : undefined}
				disabled={disabled}
				onKeyDown={key}
				onBlur={(e) => {
					if (!list.current?.contains(e.relatedTarget)) setOpen(false);
				}}
				onClick={() => (open ? setOpen(false) : show())}
			>
				{status ? (
					<span className="tp-select-glyph" aria-hidden="true">
						{status === "enabled" ? <Check size={14} /> : <Minus size={14} />}
					</span>
				) : (
					actual?.icon
				)}
				<span>{actual?.label ?? selected ?? "Choose"}</span>
				<ChevronDown
					size={16}
					aria-hidden="true"
					className="tp-select-chevron"
				/>
			</button>
			{name && (
				<input type="hidden" name={name} value={selected} disabled={disabled} />
			)}
			{open &&
				bounds &&
				createPortal(
					<div
						ref={list}
						id={listId}
						role="listbox"
						aria-label={label ?? "Options"}
						popover={modal ? "manual" : undefined}
						className="tp-floating tp-listbox"
						data-above={bounds.above}
						style={{
							left: bounds.left,
							width: bounds.width,
							maxHeight: bounds.maxHeight,
							top: bounds.above ? undefined : bounds.top,
							bottom: bounds.above ? innerHeight - bounds.top : undefined,
						}}
					>
						{options.map((option, i) => (
							<div
								key={option.value}
								id={`${listId}-${i}`}
								role="option"
								tabIndex={-1}
								aria-selected={option.value === selected}
								aria-disabled={option.disabled || undefined}
								data-index={i}
								data-active={highlight === i}
								onPointerMove={() => {
									if (!option.disabled) setHighlight(i);
								}}
								onPointerDown={(e) => e.preventDefault()}
								onClick={() => choose(i)}
								onKeyDown={(e) => {
									if (e.key === "Enter" || e.key === " ") {
										e.preventDefault();
										choose(i);
									}
								}}
							>
								<span className="tp-option-icon" aria-hidden="true">
									{option.icon ??
										(option.value === "true" ? (
											<Check size={14} />
										) : option.value === "false" ? (
											<Minus size={14} />
										) : (
											<span className="tp-option-dot" />
										))}
								</span>
								<span>
									{option.label}
									{option.subtitle && <small>{option.subtitle}</small>}
								</span>
								{option.value === selected && (
									<Check size={16} aria-hidden="true" />
								)}
							</div>
						))}
					</div>,
					modal ?? document.body,
				)}
		</span>
	);
}
