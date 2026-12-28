import { Fragment } from "react";
import { dayLabel, localDay } from "./presentation-groups";
import { ActivityDialog } from "./activity/ActivityDialog";
import {
	notifications,
	filterEvents,
	initialFilters,
	notificationTarget,
	remember,
	severity,
} from "./activity/notifications";
import { categories, type Snapshot } from "./fixtures";
import { eventId, restore, readKey, save, ago } from "./model";
import { Signal, SegmentedControl, Picker } from "./UI";
import { useEventMenu } from "./Operations";
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	type CSSProperties,
	type ReactNode,
	type MouseEvent as ReactMouse,
	type KeyboardEvent as ReactKey,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";
import { placeOverlay, restoreOverlayFocus } from "./overlay-position";
import { clamp } from "./orbit-chart-math";
import { defaults, type Prefs } from "./model";
import { GraphMenu } from "./GraphMenu";
import {
	fixedDiskGraph,
	accessibleGraphTone,
	type GraphTarget,
} from "./graph-colors";

export const Preferences = createContext(defaults);
export const usePrefs = () => useContext(Preferences);
const root = (origin?: Element | null) =>
	origin?.closest("dialog[open]") ??
	document.activeElement?.closest("dialog[open]") ??
	document.body;
function fitViewport(node: HTMLElement, x: number, y: number) {
	const viewport = window.visualViewport;
	const bounds = {
		left: viewport?.offsetLeft ?? 0,
		top: viewport?.offsetTop ?? 0,
		width: viewport?.width ?? innerWidth,
		height: viewport?.height ?? innerHeight,
	};
	const box = node.offsetParent;
	const offset =
		box instanceof HTMLDialogElement ? box.getBoundingClientRect() : null;
	if (offset) {
		const left = Math.max(bounds.left, offset.left),
			top = Math.max(bounds.top, offset.top);
		bounds.width = Math.max(
			0,
			Math.min(bounds.left + bounds.width, offset.right) - left,
		);
		bounds.height = Math.max(
			0,
			Math.min(bounds.top + bounds.height, offset.bottom) - top,
		);
		bounds.left = left;
		bounds.top = top;
	}
	node.style.maxWidth =
		Math.min(
			node.classList.contains("hover-tip") ? 280 : 440,
			Math.max(0, bounds.width - 16),
		) + "px";
	node.style.maxHeight = Math.max(0, bounds.height - 16) + "px";
	const pos = placeOverlay(bounds, node.offsetWidth, node.offsetHeight, x, y);
	// The dialog is the containing block for absolute portals while its entry
	// transform runs; fixed body portals use viewport coordinates.
	node.style.left =
		pos.left -
		(offset?.left ?? 0) +
		(box instanceof HTMLDialogElement ? box.scrollLeft - box.clientLeft : 0) +
		"px";
	node.style.top =
		pos.top -
		(offset?.top ?? 0) +
		(box instanceof HTMLDialogElement ? box.scrollTop - box.clientTop : 0) +
		"px";
}

export function Tooltip() {
	const [target, setTarget] = useState<HTMLElement | null>(null);
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		let timer = 0,
			element: HTMLElement | null = null;
		let modality: "pointer" | "touch" | "keyboard" = "keyboard";
		const clear = () => {
			clearTimeout(timer);
			element = null;
			setTarget(null);
		};
		function check(e: Event) {
			const el =
				e.target instanceof Element
					? e.target.closest<HTMLElement>("[data-tip],.square[aria-label]")
					: null;
			if (e instanceof PointerEvent) {
				modality = e.pointerType === "touch" ? "touch" : "pointer";
				if (modality === "touch") {
					clear();
					return;
				}
			} else if (e.type === "focusin" && modality === "touch") {
				clear();
				return;
			}
			if (el === element) return;
			clear();
			if (
				!el ||
				el.matches(":disabled,[data-no-tip]") ||
				el.closest("[aria-expanded=true]") ||
				document.querySelector(".context-pop")
			)
				return;
			element = el;
			timer = window.setTimeout(() => {
				if (el.isConnected) setTarget(el);
			}, 120);
		}
		function exit(e: Event) {
			if (
				e instanceof PointerEvent &&
				e.relatedTarget instanceof Node &&
				element?.contains(e.relatedTarget)
			)
				return;
			clear();
		}
		const actions: [string, (e: Event) => void][] = [
			["pointermove", check],
			["pointerover", check],
			["focusin", check],
			["focusout", clear],
			["pointerout", exit],
			[
				"pointerdown",
				(e) => {
					if (e instanceof PointerEvent)
						modality = e.pointerType === "touch" ? "touch" : "pointer";
					clear();
				},
			],
			[
				"scroll",
				() => {
					if (!element?.closest(".bar")) clear();
				},
			],
			[
				"keydown",
				() => {
					modality = "keyboard";
					clear();
				},
			],
			["contextmenu", clear],
		];
		actions.forEach(([k, f]) => {
			document.addEventListener(k, f, true);
		});
		window.addEventListener("resize", clear);
		window.addEventListener("hashchange", clear);
		return () => {
			clearTimeout(timer);
			actions.forEach(([k, f]) => {
				document.removeEventListener(k, f, true);
			});
			window.removeEventListener("resize", clear);
			window.removeEventListener("hashchange", clear);
		};
	}, []);
	useLayoutEffect(() => {
		if (!target || !ref.current) return;
		const b = target.getBoundingClientRect(),
			n = ref.current;
		const panel = target.closest(".panel")?.getBoundingClientRect();
		const x = b.left + (b.width - n.offsetWidth) / 2;
		const edge =
			panel && panel.width >= n.offsetWidth + 24
				? clamp(x, panel.left + 12, panel.right - n.offsetWidth - 12)
				: x;
		const above = b.top - n.offsetHeight - 7;
		const preferAbove =
			target.closest(".command") ||
			b.bottom + n.offsetHeight + 14 >
				Math.min(innerHeight, panel?.bottom ?? innerHeight);
		fitViewport(n, edge, preferAbove && above >= 8 ? above : b.bottom + 7);
		const previous = target.getAttribute("aria-describedby");
		target.setAttribute(
			"aria-describedby",
			[previous, "hint"].filter(Boolean).join(" "),
		);
		return () => {
			if (previous) target.setAttribute("aria-describedby", previous);
			else target.removeAttribute("aria-describedby");
		};
	}, [target]);
	if (!target?.isConnected) return null;
	return createPortal(
		<div id="hint" ref={ref} className="hover-tip" role="tooltip">
			{target.dataset.tip || target.ariaLabel}
			{target.dataset.shortcut && <kbd>{target.dataset.shortcut}</kbd>}
		</div>,
		root(target),
	);
}

export type Action = {
	label: string;
	icon: string;
	run: () => void;
	shortcut?: string;
	danger?: boolean;
	disabled?: boolean;
	divider?: boolean;
};
type Popup = { x: number; y: number; anchor: HTMLElement | SVGSVGElement } & (
	| { items: Action[] }
	| { graph: GraphTarget }
);
const Context = createContext<(p: Popup) => void>(() => {});
export function useMenu() {
	const open = useContext(Context);
	return (items: Action[]) => {
		function launch(e: ReactMouse<HTMLElement> | ReactKey<HTMLElement>) {
			e.preventDefault();
			e.stopPropagation();
			const anchor =
				e.target instanceof Element
					? (e.target.closest<HTMLElement>("a,button,[tabindex]") ??
						e.currentTarget)
					: e.currentTarget;
			const rect = anchor.getBoundingClientRect();
			open({
				items,
				anchor,
				x: "clientX" in e && e.clientX ? e.clientX : rect.left + 12,
				y: "clientY" in e && e.clientY ? e.clientY : rect.top + 12,
			});
		}
		return {
			onContextMenu: launch,
			onKeyDown: (e: ReactKey<HTMLElement>) => {
				if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))
					launch(e);
			},
		};
	};
}
export function useGraph(
	key: string,
	label: string,
	token: string,
	threshold: boolean,
) {
	const open = useContext(Context);
	const { graphColors } = usePrefs();
	const style = {
		"--tone": accessibleGraphTone(key, token, graphColors[key]),
	} as CSSProperties;
	function launch(e: ReactMouse<HTMLElement> | ReactKey<HTMLElement>) {
		if (
			"key" in e &&
			e.key !== "ContextMenu" &&
			!(e.shiftKey && e.key === "F10")
		)
			return;
		e.preventDefault();
		e.stopPropagation();
		const anchor =
			e.currentTarget.querySelector<SVGSVGElement>('svg[role="slider"]') ??
			e.currentTarget;
		const rect = anchor.getBoundingClientRect();
		const pointer =
			"clientX" in e && e.type === "contextmenu" && (e.clientX || e.clientY);
		open({
			graph: { key, label, token, threshold },
			anchor,
			x: pointer ? e.clientX : rect.left + 8,
			y: pointer ? e.clientY : rect.top + 22,
		});
	}
	const fixed = fixedDiskGraph(key);
	const events = fixed ? {} : { onContextMenu: launch, onKeyDown: launch };
	const trigger = {
		...events,
		onClick: launch,
		"aria-label": "Customize " + label + " graph",
		"aria-haspopup": "dialog" as const,
		"data-tip": "Customize graph colors",
	};
	return {
		plot: { style, ...events },
		style,
		trigger,
		button: fixed ? null : (
			<button type="button" className="graph-edit" {...trigger}>
				<Icon name="swatch" size={16} />
			</button>
		),
	};
}
export function ContextMenu({
	children,
	patch,
}: {
	children: ReactNode;
	patch: (next: Partial<Prefs>) => void;
}) {
	const prefs = usePrefs();
	const [popup, open] = useState<Popup | null>(null);
	const ref = useRef<HTMLDivElement>(null);
	const close = useCallback(() => open(null), []);
	useLayoutEffect(() => {
		if (!popup) return;
		const box = ref.current;
		if (!box) return;
		const place = () => fitViewport(box, popup.x, popup.y);
		place();
		const observer = new ResizeObserver(place);
		observer.observe(box);
		(box.querySelector<HTMLButtonElement>("button:enabled") ?? box).focus({
			preventScroll: true,
		});
		const outside = (e: Event) => {
			if (e.target instanceof Node && !box.contains(e.target)) close();
		};
		document.addEventListener("pointerdown", outside, true);
		const pending = requestAnimationFrame(() =>
			document.addEventListener("scroll", outside, true),
		);
		if ("graph" in popup) document.addEventListener("focusin", outside, true);
		if ("items" in popup) window.addEventListener("blur", close);
		window.addEventListener("resize", close);
		window.visualViewport?.addEventListener("resize", close);
		window.visualViewport?.addEventListener("scroll", close);
		window.addEventListener("hashchange", close);
		return () => {
			cancelAnimationFrame(pending);
			observer.disconnect();
			document.removeEventListener("pointerdown", outside, true);
			document.removeEventListener("scroll", outside, true);
			document.removeEventListener("focusin", outside, true);
			window.removeEventListener("blur", close);
			window.removeEventListener("resize", close);
			window.visualViewport?.removeEventListener("resize", close);
			window.visualViewport?.removeEventListener("scroll", close);
			window.removeEventListener("hashchange", close);
		};
	}, [popup, close]);
	function act(item?: Action) {
		const box = ref.current;
		if (box && popup)
			restoreOverlayFocus(
				popup.anchor,
				box,
				box.contains(document.activeElement),
			);
		close();
		item?.run();
	}
	return (
		<Context.Provider value={open}>
			{children}
			{popup &&
				"graph" in popup &&
				createPortal(
					<GraphMenu
						ref={ref}
						target={popup.graph}
						colors={prefs.graphColors}
						update={(graphColors) => patch({ graphColors })}
						dismiss={() => act()}
					/>,
					root(popup.anchor),
				)}
			{popup &&
				"items" in popup &&
				createPortal(
					<div
						className="context-pop atlas-context-menu"
						tabIndex={-1}
						role="menu"
						aria-label="Actions"
						ref={ref}
						onContextMenu={(e) => e.preventDefault()}
						onKeyDown={(e) => {
							const buttons = Array.from(
									e.currentTarget.querySelectorAll<HTMLButtonElement>(
										"button:enabled",
									),
								),
								n = buttons.length,
								i = buttons.indexOf(
									document.activeElement as HTMLButtonElement,
								);
							const next = (
								{
									ArrowDown: i + 1,
									ArrowUp: i + n - 1,
									Home: 0,
									End: n - 1,
								} as Record<string, number>
							)[e.key];
							if (next !== undefined) {
								e.preventDefault();
								buttons[next % n]?.focus();
							} else if (e.key === "Escape" || e.key === "Tab") {
								e.preventDefault();
								e.stopPropagation();
								act();
							} else if (!e.ctrlKey && !e.metaKey) {
								const hit = popup.items.find(
									(it) =>
										!it.disabled &&
										it.shortcut?.toLowerCase() === e.key.toLowerCase(),
								);
								if (hit) {
									e.preventDefault();
									act(hit);
								}
							}
						}}
					>
						{popup.items.map((item) => (
							<div key={item.label} role="none">
								{item.divider && <hr />}
								<button
									type="button"
									role="menuitem"
									aria-label={item.label}
									aria-keyshortcuts={item.shortcut}
									tabIndex={-1}
									disabled={item.disabled}
									className={item.danger ? "danger" : ""}
									onClick={() => act(item)}
								>
									<Icon name={item.icon} size={17} />
									{item.label}
									{item.shortcut && <kbd>{item.shortcut}</kbd>}
								</button>
							</div>
						))}
					</div>,
					root(popup.anchor),
				)}
		</Context.Provider>
	);
}

type Notice = {
	replaceKey?: string;
	title: string;
	detail: string;
	icon?: string;
	action?: { label: string; run: () => void };
	critical?: boolean;
};
type Entry = Notice & { id: number };
const Notices = createContext<(item: Notice) => void>(() => {});
export const useToast = () => useContext(Notices);
function Toast({
	item,
	remove,
}: {
	item: Entry;
	remove: (id: number) => void;
}) {
	const life = item.action ? 9000 : 4500;
	const [over, hover] = useState(false),
		[focus, focused] = useState(false),
		[leaving, leave] = useState(false);
	const remaining = useRef(life);
	useEffect(() => {
		if (leaving || over || focus) return;
		const at = performance.now(),
			timer = setTimeout(() => leave(true), remaining.current);
		return () => {
			clearTimeout(timer);
			remaining.current -= performance.now() - at;
		};
	}, [over, focus, leaving]);
	useEffect(() => {
		if (!leaving) return;
		const t = setTimeout(
			() => remove(item.id),
			document.documentElement.dataset.motion === "off" ||
				matchMedia("(prefers-reduced-motion:reduce)").matches
				? 0
				: 180,
		);
		return () => clearTimeout(t);
	}, [leaving, item.id, remove]);
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: The card pauses its timer on hover or focus; activation uses the real buttons inside it.
		<section
			className="toast"
			data-leaving={leaving}
			style={
				{
					"--life": life + "ms",
					"--tone": item.critical ? "var(--bad)" : "var(--accent)",
				} as CSSProperties
			}
			onPointerEnter={() => hover(true)}
			onPointerLeave={() => hover(false)}
			onFocus={() => focused(true)}
			onBlur={() => focused(false)}
		>
			<Icon
				name={item.icon ?? (item.critical ? "warning" : "check")}
				size={21}
			/>
			<div>
				<strong>{item.title}</strong>
				<p>{item.detail}</p>
			</div>
			{item.action && (
				<button
					type="button"
					className="link"
					disabled={leaving}
					onClick={() => {
						item.action?.run();
						leave(true);
					}}
				>
					{item.action.label}
				</button>
			)}
			<button
				type="button"
				className="square"
				aria-label="Dismiss notification"
				onClick={() => leave(true)}
			>
				<Icon name="close" size={16} />
			</button>
			<i className="toast-progress" />
		</section>
	);
}
function chime() {
	try {
		const audio = new AudioContext(),
			tone = audio.createOscillator(),
			gain = audio.createGain();
		tone.frequency.value = 660;
		gain.gain.value = 0.035;
		gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.24);
		tone.connect(gain).connect(audio.destination);
		tone.onended = () => void audio.close();
		tone.start();
		tone.stop(audio.currentTime + 0.26);
	} catch {
		/* Sound is optional. */
	}
}
export function ToastProvider({ children }: { children: ReactNode }) {
	const { toasts, alertSound } = usePrefs();
	const [stack, update] = useState<Entry[]>([]),
		seq = useRef(0);
	const remove = useCallback(
		(id: number) => update((items) => items.filter((x) => x.id !== id)),
		[],
	);
	const push = useCallback(
		(notice: Notice) => {
			if (notice.critical && alertSound) chime();
			if (
				!toasts &&
				(!notice.action || notice.action.label !== "Undo") &&
				notice.title !== "Defaults restored"
			)
				return;
			const item = { ...notice, id: ++seq.current };
			update((items) =>
				[
					item,
					...items.filter(
						(t) => !item.replaceKey || t.replaceKey !== item.replaceKey,
					),
				].slice(0, 3),
			);
		},
		[toasts, alertSound],
	);
	useEffect(() => {
		if (!toasts)
			update((items) => items.filter((item) => item.action?.label === "Undo"));
	}, [toasts]);
	return (
		<Notices.Provider value={push}>
			{children}
			{createPortal(
				<section
					className={toasts ? "toast-stack" : "undo-strip"}
					aria-label="Notifications"
					aria-live="polite"
				>
					{stack.map((item) => (
						<Toast key={item.id} item={item} remove={remove} />
					))}
				</section>,
				document.body,
			)}
		</Notices.Provider>
	);
}

// Let the shadow and small artwork move independently of click targets and text.
export function SurfaceDepth() {
	const { motion } = usePrefs();
	useEffect(() => {
		if (motion === "reduce") return;
		const enabled = matchMedia(
			"(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference)",
		);
		let surface: HTMLElement | null = null,
			frame = 0;
		function reset() {
			cancelAnimationFrame(frame);
			surface?.style.removeProperty("--dx");
			surface?.style.removeProperty("--dy");
			surface = null;
		}
		function track(e: PointerEvent) {
			if (!enabled.matches || e.pointerType !== "mouse") return;
			const next =
				e.target instanceof Element
					? e.target.closest<HTMLElement>(
							".instance,.kpi,.context-pop,.profile-pop,.suggestions,.menu,dialog.glass,.toast",
						)
					: null;
			if (next !== surface) reset();
			if (!next) return;
			surface = next;
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => {
				const r = next.getBoundingClientRect();
				next.style.setProperty(
					"--dx",
					((e.clientX - r.left) / r.width - 0.5) * 6 + "px",
				);
				next.style.setProperty(
					"--dy",
					((e.clientY - r.top) / r.height - 0.5) * 6 + "px",
				);
			});
		}
		enabled.addEventListener("change", reset);
		document.addEventListener("pointermove", track, { passive: true });
		document.documentElement.addEventListener("pointerleave", reset);
		return () => {
			reset();
			enabled.removeEventListener("change", reset);
			document.removeEventListener("pointermove", track);
			document.documentElement.removeEventListener("pointerleave", reset);
		};
	}, [motion]);
	return null;
}

const removedKey = "orbit-preview-alerts-removed-v1";
function savedIds(key: string): string[] {
	const saved = restore(key);
	return Array.isArray(saved)
		? saved.filter((id) => typeof id === "string")
		: [];
}

export function Notifications({ data }: { data: Snapshot }) {
	const [ids, mark] = useState(() => savedIds(readKey));
	const [removed, remove] = useState(() => savedIds(removedKey));
	const [mode, show] = useState<"inbox" | "history" | null>(() =>
		location.hash === "#history" ? "history" : null,
	);
	const [filters, set] = useState(initialFilters);
	const [undo, setUndo] = useState<string[]>([]);
	const [newest, setNewest] = useState(true);
	const [unreadOnly, setUnreadOnly] = useState(false);
	const bell = useRef<HTMLButtonElement>(null);
	const feedRef = useRef<HTMLElement>(null);
	// A local action may remove its own focused button (or disable a bulk
	// action). Move to the visible evidence region before that commit, only
	// when this trigger still owns focus in the very same open dialog.
	function keepInboxFocus(trigger: HTMLButtonElement) {
		const feed = feedRef.current,
			dialog = trigger.closest("dialog[open]");
		if (
			feed?.isConnected &&
			dialog &&
			dialog === feed.closest("dialog[open]") &&
			document.activeElement === trigger &&
			feed.getClientRects().length
		)
			feed.focus({ preventScroll: true });
	}
	const actions = useEventMenu();
	useEffect(() => save(readKey, ids), [ids]);
	useEffect(() => save(removedKey, removed), [removed]);
	useEffect(() => {
		function route() {
			set(initialFilters);
			setUnreadOnly(false);
			show(location.hash === "#history" ? "history" : null);
		}
		window.addEventListener("hashchange", route);
		return () => window.removeEventListener("hashchange", route);
	}, []);
	const { unread, readIds, inbox, history } = notifications(
		data.events,
		ids,
		removed,
	);
	const inHistory = mode === "history";
	const matched = mode
		? filterEvents(inHistory ? history : inbox, data.servers, filters).filter(
				(event) => inHistory || !unreadOnly || !ids.includes(eventId(event)),
			)
		: [];
	const filtered = newest ? matched : [...matched].reverse();
	function clear(keys: string[]) {
		remove((prev) => remember(prev, keys));
		setUndo(keys);
	}
	function close() {
		show(null);
		set(initialFilters);
		setUnreadOnly(false);
		if (location.hash === "#history") location.hash = "#overview";
	}
	const sources = [["vps", "VPS"], ...data.servers.map((s) => [s.id, s.name])];
	return (
		<>
			<button
				type="button"
				ref={bell}
				className="square bell"
				aria-label={`Notifications, ${unread} unread`}
				aria-haspopup="dialog"
				aria-expanded={!!mode}
				onClick={() => show("inbox")}
			>
				<Icon name="bell" size={19} />
				{unread > 0 && <span className="count">{unread}</span>}
			</button>
			{mode && (
				<ActivityDialog
					title="Notifications"
					kind="notifications"
					close={close}
					origin={bell.current}
				>
					<div className="tv-inbox-toolbar">
						<SegmentedControl
							label="Notification view"
							options={[
								["inbox", `Inbox (${unread} unread)`],
								["history", "Event history"],
							]}
							value={mode}
							change={(value) => {
								show(value);
								set(initialFilters);
								setUnreadOnly(false);
							}}
						/>
						<label className="field">
							<Icon name="search" size={16} />
							<input
								type="search"
								placeholder="Search events…"
								aria-label="Search events"
								value={filters.query}
								onChange={(e) => set({ ...filters, query: e.target.value })}
							/>
						</label>
						<div className="tv-filters">
							<Picker
								label="Severity"
								fullWidth
								items={[["all", "All severities"], ...Object.entries(severity)]}
								value={filters.level}
								change={(level) => set((prev) => ({ ...prev, level }))}
							/>
							<Picker
								label="Source"
								fullWidth
								items={[["all", "All sources"], ...sources]}
								value={filters.source}
								change={(source) => set((prev) => ({ ...prev, source }))}
							/>
							<Picker
								label="Category"
								fullWidth
								items={[
									["all", "All categories"],
									...categories.map((name) => [name, name]),
								]}
								value={filters.category}
								change={(category) => set((prev) => ({ ...prev, category }))}
							/>
							<Picker
								label="Urgency"
								fullWidth
								items={[
									["all", "All priorities"],
									...["High", "Medium", "Low"].map((name) => [name, name]),
								]}
								value={filters.urgency}
								change={(urgency) => set((prev) => ({ ...prev, urgency }))}
							/>
						</div>
						<div className="atlas-notification-scope">
							<small>
								{inHistory
									? "Recorded audit events · clearing inbox does not remove history"
									: "Latest recorded operation stage · not an active-incident list"}
							</small>
						</div>
						<div className="atlas-notification-order">
							<Picker
								label="Notification sort"
								items={[
									["latest", "Newest first"],
									["earliest", "Oldest first"],
								]}
								value={newest ? "latest" : "earliest"}
								change={(value) => setNewest(value === "latest")}
							/>
							{!inHistory && (
								<button
									type="button"
									className="button"
									aria-pressed={unreadOnly}
									onClick={() => setUnreadOnly((value) => !value)}
								>
									Unread only
								</button>
							)}
						</div>
						<div className="tv-inbox-actions">
							<small>
								{filtered.length} {filtered.length === 1 ? "event" : "events"}
							</small>
							{inHistory ? (
								<button
									type="button"
									className="link"
									onClick={() => set(initialFilters)}
								>
									Reset filters
								</button>
							) : (
								<>
									<button
										type="button"
										className="link"
										disabled={!unread}
										onClick={(event) => {
											keepInboxFocus(event.currentTarget);
											mark((prev) => remember(prev, inbox.map(eventId)));
										}}
									>
										Mark all read
									</button>
									<button
										type="button"
										className="link"
										disabled={!readIds.length}
										onClick={(event) => {
											keepInboxFocus(event.currentTarget);
											clear(readIds);
										}}
									>
										Clear read
									</button>
								</>
							)}
						</div>
						{!!undo.length && (
							<div className="tv-inbox-actions">
								<output>Cleared from inbox only</output>
								<button
									type="button"
									className="link"
									onClick={(event) => {
										keepInboxFocus(event.currentTarget);
										remove((prev) => prev.filter((id) => !undo.includes(id)));
										setUndo([]);
									}}
								>
									Undo
								</button>
							</div>
						)}
					</div>
					<section
						className="tv-feed"
						ref={feedRef}
						aria-label={
							inHistory ? "Recorded event history" : "Notification inbox"
						}
						key={`${mode}:${newest}:${unreadOnly}`}
						// biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users must be able to scroll event evidence.
						tabIndex={0}
					>
						{!filtered.length && (
							<div className="tv-empty">
								<h3>
									{!inHistory && !inbox.length
										? "No notifications"
										: "No matching events"}
								</h3>
								{(unreadOnly ||
									Object.values(filters).some((v) => v && v !== "all")) && (
									<button
										type="button"
										className="link"
										onClick={() => {
											set(initialFilters);
											setUnreadOnly(false);
										}}
									>
										Clear filters
									</button>
								)}
							</div>
						)}
						{filtered.map((event, index) => {
							const id = eventId(event),
								read = ids.includes(id);
							const source =
								sources.find(([key]) => key === event.serverId)?.[1] ??
								event.serverId;
							const date = new Date(event.at);
							const previous = filtered[index - 1];
							const newDay =
								!previous || localDay(previous.at) !== localDay(event.at);
							return (
								<Fragment key={id}>
									{newDay && (
										<h3 className="tv-date-group">{dayLabel(event.at)}</h3>
									)}
									<article data-unread={!inHistory && !read}>
										<a
											href={notificationTarget(event.serverId)}
											{...actions(event)}
											onClick={() => {
												mark((prev) => remember(prev, [id]));
												show(null);
												set(initialFilters);
											}}
										>
											<Signal event={event} />
											<div>
												<div className="tv-event-meta">
													<span className={event.level}>
														{event.operation
															? event.operation.stage === "failure"
																? "Failed"
																: event.operation.stage === "requested"
																	? "Requested"
																	: "Accepted"
															: severity[event.level]}
													</span>
													<span>{source}</span>
													{!read && !inHistory && (
														<span className="info">Unread</span>
													)}
												</div>
												<strong>{event.title}</strong>
												<p>
													{inHistory
														? event.message
														: (event.acceptance ?? event.message)}
												</p>
												{inHistory && event.acceptance && (
													<small>{event.acceptance}</small>
												)}
												<small>
													{event.category} · {event.urgency} priority ·{" "}
												</small>
												<time
													dateTime={date.toISOString()}
													data-tip={date.toString()}
												>
													{inHistory ? date.toLocaleString() : ago(event.at)}
												</time>
											</div>
										</a>
										{!inHistory && (
											<button
												type="button"
												className="square"
												aria-label={`${read ? "Clear notification" : "Mark read"} · ${event.title}`}
												onClick={(event) => {
													if (read || unreadOnly)
														keepInboxFocus(event.currentTarget);
													if (read) clear([id]);
													else mark((prev) => remember(prev, [id]));
												}}
											>
												<Icon name={read ? "trash" : "check"} size={16} />
											</button>
										)}
									</article>
								</Fragment>
							);
						})}
					</section>
				</ActivityDialog>
			)}
		</>
	);
}
