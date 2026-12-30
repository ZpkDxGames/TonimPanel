import { createPortal } from "react-dom";
import { useOperations } from "./Operations";
import { Notifications, useToast } from "./Overlays";
import {
	useEffect,
	useRef,
	useState,
	useLayoutEffect,
	useCallback,
	type ReactNode,
} from "react";
import type { Snapshot } from "./fixtures";
import { Icon } from "./Icon";
import { PreviewPortrait } from "./PreviewPortrait";
import { SegmentedControl } from "./UI";
import {
	belowAnchor,
	cascadeAnchor,
	dockSafeBounds,
} from "./shell-overlay-geometry";
import { selectableAtlasInstances } from "./atlas-topology";
import { ColorSchemeEditor } from "./ColorSchemeEditor";
import {
	readInstances,
	running,
	busy,
	loginProfile,
	defaults,
	switches,
	type Selection,
	destinations,
	options,
	type Prefs,
} from "./model";

function currentOverlayBounds() {
	const vp = window.visualViewport;
	const viewport = {
		left: vp?.offsetLeft ?? 0,
		top: vp?.offsetTop ?? 0,
		width: vp?.width ?? innerWidth,
		height: vp?.height ?? innerHeight,
	};
	const dock = window.matchMedia("(max-width:640px)").matches
		? document.querySelector<HTMLElement>(".navigation")
		: null;
	const rect = dock?.getBoundingClientRect();
	const dockTop =
		dock &&
		rect &&
		getComputedStyle(dock).position === "fixed" &&
		getComputedStyle(dock).visibility !== "hidden" &&
		rect.height > 0 &&
		rect.top > viewport.top + viewport.height / 2
			? rect.top
			: undefined;
	return dockSafeBounds(viewport, dockTop);
}
function Palette({ data, dismiss }: { data: Snapshot; dismiss: () => void }) {
	const [query, search] = useState(""),
		[index, pick] = useState(0);
	const field = useRef<HTMLInputElement>(null);
	const shell = useRef<HTMLDivElement>(null),
		results = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		field.current?.focus({ preventScroll: true });
	}, []);
	useLayoutEffect(() => {
		const root = shell.current,
			menu = results.current;
		if (!root || !menu) return;
		const place = () => {
			const bounds = currentOverlayBounds(),
				rect = root.getBoundingClientRect();
			const pos = belowAnchor(rect, 410, bounds, "right");
			menu.style.width = pos.width + "px";
			menu.style.right = rect.right - pos.left - pos.width + "px";
			menu.style.maxHeight =
				Math.max(0, bounds.bottom - rect.bottom - 10) + "px";
		};
		place();
		const observer = new ResizeObserver(place);
		observer.observe(root);
		window.addEventListener("resize", place);
		window.visualViewport?.addEventListener("resize", place);
		window.visualViewport?.addEventListener("scroll", place);
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", place);
			window.visualViewport?.removeEventListener("resize", place);
			window.visualViewport?.removeEventListener("scroll", place);
		};
	}, []);
	const ops = useOperations();
	const safe=selectableAtlasInstances(readInstances(data));
	const commands = safe.flatMap((s) => {
		if (busy(s) || (ops.live && !ops.live.writeReady)) return [];
		const power = running(s)
			? (["Stop", "Restart", "Kill task"] as const)
			: (["Start"] as const);
		return [
			...power.map((op) => ({
				name: op + " · " + s.name,
				icon: op === "Kill task" ? "stop" : op.toLowerCase(),
				group: "Power",
				run: () => ops.power(s, op),
			})),
			...data.players
				.filter((p) => running(s) && p.serverId === s.id)
				.flatMap((p) =>
					ops
						.playerActions(p)
						.filter((a) => !a.disabled)
						.map((a) => ({
							name: a.label + " · " + p.name + " · " + s.name,
							icon: a.icon,
							group: "Player",
							run: a.run,
						})),
				),
		];
	});
	const matches = [
		...destinations.map(([id, name, icon]) => ({
			href: "#" + id,
			name,
			icon,
			group: "Workspace",
		})),
		...safe.flatMap((s) => [
			{ href: "#server/" + s.id, name: s.name, icon: s.id, group: "Instance" },
			...["Players", "Worlds", "Backups", "Events"].map((group) => ({
				href: "#server/" + s.id + "/" + group.toLowerCase(),
				name: s.name + " " + group.toLowerCase(),
				icon:
					group === "Worlds"
						? "layers"
						: group === "Players"
							? "users"
							: group === "Backups"
								? "snapshot"
								: "activity",
				group,
			})),
			{
				href: "#server/" + s.id + "/console",
				name: s.name + " console",
				icon: "console",
				group: "Console",
			},
		]),
		...commands,
	].filter((v) =>
		query
			.toLowerCase()
			.trim()
			.split(/\s+/)
			.every((w) =>
				(v.name + " " + v.group)
					.toLowerCase()
					.split(/\s+/)
					.some((word) => word.startsWith(w)),
			),
	);
	const activeIndex = Math.max(0, Math.min(index, matches.length - 1));
	function go(i: number) {
		if (matches[i]) {
			dismiss();
			const match = matches[i];
			if ("run" in match) match.run();
			else location.hash = match.href;
		}
	}
	return (
		<div className="inline-search atlas-inline-search" ref={shell}>
			<div className="field">
				<Icon name="search" size={18} />
				<input
					ref={field}
					type="search"
					placeholder="Find pages or actions…"
					role="combobox"
					aria-label="Search destinations"
					aria-expanded="true"
					aria-controls="matches"
					aria-activedescendant={
						matches.length ? "item" + activeIndex : undefined
					}
					value={query}
					onChange={(e) => {
						search(e.target.value);
						pick(0);
						document.getElementById("matches")?.scrollTo(0, 0);
					}}
					onKeyDown={(e) => {
						if (e.key === "Enter" && !e.nativeEvent.isComposing) {
							// Do not pass Enter through to a newly focused confirmation button.
							e.preventDefault();
							if (!e.repeat) go(activeIndex);
							return;
						}
						const n = matches.length;
						const next = (
							{
								ArrowDown: activeIndex + 1,
								ArrowUp: activeIndex + n - 1,
								Home: 0,
								End: n - 1,
							} as Record<string, number>
						)[e.key];
						if (n && next !== undefined) {
							e.preventDefault();
							pick(next % n);
							document
								.getElementById("item" + (next % n))
								?.scrollIntoView({ block: "nearest" });
						}
					}}
				/>
				<button
					type="button"
					className="square"
					data-no-tip
					aria-label="Close search"
					onClick={dismiss}
				>
					<Icon name="close" size={15} />
				</button>
			</div>
			<div className="suggestions atlas-search-results" ref={results}>
				<div className="row">
					<strong>{query.trim() ? "Results" : "Quick navigation"}</strong>
					<small>{matches.length} results</small>
				</div>
				<div role="listbox" id="matches" aria-label="Destinations">
					{matches.map((m, i) => (
						<div
							role="option"
							id={"item" + i}
							aria-selected={activeIndex === i}
							key={"href" in m ? m.href : m.name}
							onPointerMove={() => pick(i)}
							tabIndex={-1}
							onKeyDown={(e) => {
								if (e.key === "Enter") {
									e.preventDefault();
									go(i);
								}
							}}
							onClick={() => go(i)}
						>
							<Icon name={m.icon} size={17} />
							<span className="atlas-search-result-name">{m.name}</span>
							<small>{m.group}</small>
						</div>
					))}
				</div>
				{!matches.length && (
					<output className="atlas-search-empty">
						No matching destinations.
					</output>
				)}
				<p className="keys">
					<kbd>↑↓</kbd> Select <kbd>Enter</kbd> Open <kbd>Esc</kbd> Close
				</p>
			</div>
		</div>
	);
}
type Props = {
	children: ReactNode;
	data: Snapshot;
	prefs: Prefs;

	patch: (v: Partial<Prefs>) => void;
	signOut: () => void | Promise<void>;
	owner?: { username: string };
};
const labels = {
	navigation: "Navigation",
	theme: "Theme",
	treatment: "Color",
	cadence: "Refresh",
	motion: "Motion",
	density: "Density",
	chartCurve: "Chart curve",
};
const prefIcons = {
	navigation: "layers",
	theme: "sun",
	treatment: "swatch",
	cadence: "clock",
	motion: "activity",
	density: "density",
	chartCurve: "chart",
	toasts: "bell",
	autoScrollConsole: "console",
	confirmDestructive: "shield",
	alertSound: "sound",
};
const preferenceGroups = [
	{
		id: "workspace",
		title: "Workspace",
		detail: "Navigation, density and interaction",
		keys: ["navigation", "density", "motion"],
	},
	{
		id: "appearance",
		title: "Appearance",
		detail: "Theme and color treatment",
		keys: ["theme", "treatment"],
	},
	{
		id: "telemetry",
		title: "Telemetry",
		detail: "Reading cadence and graph behavior",
		keys: ["cadence", "chartCurve"],
	},
] as const satisfies readonly {
	id: string;
	title: string;
	detail: string;
	keys: readonly (keyof Selection)[];
}[];
const tiles: Partial<Record<keyof Selection, string[]>> = {
	navigation: ["sidebar", "rail"],
	theme: ["system", "moon", "sun"],
};
function AccountPortrait({
	username,
	previewUrl,
}: {
	username?: string;
	previewUrl?: string;
}) {
	const [state, setState] = useState<"loading" | "loaded" | "missing">(
		"loading",
	);
	const src = username ? "/api/auth/avatar" : previewUrl;
	return (
		<span className="portrait account-portrait" aria-hidden="true">
			{username ? (
				<span>{username.slice(0, 2).toUpperCase()}</span>
			) : (
				<PreviewPortrait />
			)}
			{src && state !== "missing" && (
				<img
					src={src}
					alt=""
					referrerPolicy="no-referrer"
					data-ready={state === "loaded"}
					onLoad={() => setState("loaded")}
					onError={() => setState("missing")}
				/>
			)}
		</span>
	);
}

function Profile({
	prefs,
	patch,
	signOut,
	owner,
}: Omit<Props, "children" | "data">) {
	const sub = useRef<HTMLDivElement>(null),
		parent = useRef<HTMLButtonElement>(null);
	const hover = useRef(0);
	const focusChild = useRef(false);
	function enterSettings() {
		cancelHover();
		if (sub.current) sub.current.focus({ preventScroll: true });
		else {
			focusChild.current = true;
			show("settings");
		}
	}
	function leaveSettings() {
		cancelHover();
		// The two floating panels have a small gap. Give the pointer time to cross it.
		hover.current = window.setTimeout(() => {
			if (
				!parent.current?.matches(":hover, :focus-visible") &&
				!sub.current?.matches(":hover, :focus-within")
			)
				show((v) => (v === "settings" ? "account" : v));
		}, 220);
	}
	const cancelHover = useCallback(() => clearTimeout(hover.current), []);
	useEffect(() => cancelHover, [cancelHover]);
	const [ending, setEnding] = useState(false);
	const [logoutError, setLogoutError] = useState(false);
	async function logout() {
		if (ending) return;
		setEnding(true);
		setLogoutError(false);
		try {
			await signOut();
		} catch {
			setLogoutError(true);
		} finally {
			setEnding(false);
		}
	}
	const [previewUser] = useState(loginProfile);
	const displayName = owner?.username ?? previewUser.displayName;
	const [view, show] = useState<"account" | "settings" | null>(null);
	const trigger = useRef<HTMLButtonElement>(null),
		pop = useRef<HTMLDivElement>(null);
	const toast = useToast();
	const close = useCallback(() => {
		show(null);
		trigger.current?.focus({ preventScroll: true });
	}, []);
	useLayoutEffect(() => {
		cancelHover();
		if (!view) return;
		const boxElement = pop.current,
			anchor = trigger.current;
		if (!boxElement || !anchor) return;
		const box: HTMLDivElement = boxElement;
		const place = () => {
			const bounds = currentOverlayBounds();
			const account = belowAnchor(anchor.getBoundingClientRect(), 310, bounds);
			box.style.width = account.width + "px";
			box.style.left = account.left + "px";
			box.style.top = account.top + "px";
			box.style.maxHeight = account.maxHeight + "px";
			const child = sub.current,
				button = parent.current;
			if (!child || !button) return;
			const position = cascadeAnchor(
				box.getBoundingClientRect(),
				button.getBoundingClientRect(),
				434,
				child.offsetHeight,
				bounds,
			);
			child.style.width = position.width + "px";
			child.style.left = position.left + "px";
			child.style.top = position.top + "px";
			child.style.maxHeight = position.maxHeight + "px";
			child.dataset.placement = position.beside ? "beside" : "stacked";
		};
		place();
		box.scrollTop = 0;
		if (sub.current && focusChild.current)
			sub.current.focus({ preventScroll: true });
		else if (!sub.current && !box.contains(document.activeElement))
			box.focus({ preventScroll: true });
		focusChild.current = false;
		const observer = new ResizeObserver(place);
		observer.observe(anchor);
		observer.observe(box);
		if (sub.current) observer.observe(sub.current);
		const away = (e: Event) => {
			if (
				e.target instanceof Node &&
				!box.contains(e.target) &&
				!sub.current?.contains(e.target) &&
				!anchor.contains(e.target)
			)
				show(null);
		};
		const keys = (e: KeyboardEvent) => {
			if (e.key === "Escape") close();
			if (
				e.key === "ArrowLeft" &&
				view === "settings" &&
				!(
					e.target instanceof Element &&
					e.target.closest(
						"[role=radiogroup], input, textarea, [contenteditable=true]",
					)
				)
			) {
				show("account");
				requestAnimationFrame(() => parent.current?.focus());
			}
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") show(null);
		};
		const leave = () => show(null);
		function followFocus(e: FocusEvent) {
			away(e);
			if (
				e.target instanceof Node &&
				box.contains(e.target) &&
				e.target !== parent.current
			) {
				cancelHover();
				show("account");
			}
		}
		document.addEventListener("pointerdown", away, true);
		document.addEventListener("focusin", followFocus, true);
		document.addEventListener("keydown", keys);
		window.addEventListener("resize", place);
		window.visualViewport?.addEventListener("resize", place);
		window.visualViewport?.addEventListener("scroll", place);
		window.addEventListener("hashchange", leave);
		return () => {
			observer.disconnect();
			document.removeEventListener("pointerdown", away, true);
			document.removeEventListener("focusin", followFocus, true);
			document.removeEventListener("keydown", keys);
			window.removeEventListener("resize", place);
			window.visualViewport?.removeEventListener("resize", place);
			window.visualViewport?.removeEventListener("scroll", place);
			window.removeEventListener("hashchange", leave);
		};
	}, [view, cancelHover, close]);
	return (
		<>
			<button
				type="button"
				ref={trigger}
				className="profile-card"
				aria-haspopup="dialog"
				aria-expanded={!!view}
				aria-label={"Profile and settings, " + displayName}
				onClick={() => show(view ? null : "account")}
				onKeyDown={(e) => {
					if (e.key === "ArrowDown") {
						e.preventDefault();
						show("account");
					}
				}}
			>
				<AccountPortrait
					key={owner?.username ?? ""}
					username={owner?.username}
					previewUrl={previewUser.avatarUrl}
				/>
				<span className="profile-copy">
					<strong>{displayName}</strong>
					<small data-tip={owner ? "Signed in" : "Online · Local preview"}>
						<i className="dot" />
						Online
					</small>
				</span>
				<Icon name="chevron" size={15} />
			</button>
			{view &&
				createPortal(
					<>
						<div
							role="dialog"
							aria-label="Profile"
							className="profile-pop atlas-profile-pop"
							data-view="account"
							tabIndex={-1}
							ref={pop}
						>
							<header>
								{owner && (
									<AccountPortrait
										key={owner.username}
										username={owner.username}
									/>
								)}
								<div>
									<strong>{owner ? owner.username : previewUser.email}</strong>
									<p>
										{owner
											? "Signed in to TonimPanel"
											: "Online · Local preview"}
									</p>
								</div>
								<button
									type="button"
									className="square"
									aria-label="Close profile"
									onClick={close}
								>
									<Icon name="close" size={16} />
								</button>
							</header>
							<button
								type="button"
								className="option"
								ref={parent}
								aria-haspopup="dialog"
								aria-controls="prefs"
								aria-expanded={view === "settings"}
								onClick={enterSettings}
								onPointerEnter={(e) => {
									if (e.pointerType === "mouse") {
										cancelHover();
										hover.current = window.setTimeout(
											() => show((v) => (v === "account" ? "settings" : v)),
											180,
										);
									}
								}}
								onPointerLeave={(e) => {
									if (e.pointerType === "mouse") leaveSettings();
								}}
								onKeyDown={(e) => {
									if (
										e.key === "ArrowRight" ||
										(e.key === "Tab" && !e.shiftKey && sub.current)
									) {
										e.preventDefault();
										enterSettings();
									}
								}}
							>
								<Icon name="settings" size={17} />
								Settings
								<span>
									<Icon name="chevron" size={15} />
								</span>
							</button>
							{logoutError && (
								<p role="alert" className="danger">
									Sign-out failed. The VPS session may still be active.
								</p>
							)}
							{owner && (
								<a className="option" href="#preferences">
									<Icon name="shield" size={16} />
									Manage active sessions
								</a>
							)}
							<button
								type="button"
								className="option"
								onClick={logout}
								disabled={ending}
							>
								<Icon name="lock" size={17} />
								{ending ? "Signing out…" : "Sign out"}
							</button>
						</div>
						{view === "settings" && (
							<div
								className="profile-pop settings-child atlas-settings-pop"
								data-view="settings"
								role="dialog"
								aria-label="Settings"
								id="prefs"
								tabIndex={-1}
								ref={sub}
								onPointerEnter={cancelHover}
								onPointerLeave={(e) => {
									if (e.pointerType === "mouse") leaveSettings();
								}}
								onBlur={leaveSettings}
							>
								<div className="pref-head atlas-pref-head">
									<div>
										<h2>Settings</h2>
										<p>Personalize this workspace</p>
									</div>
									<small>Saved on this device</small>
								</div>
								{preferenceGroups.map((group) => (
									<section
										key={group.id}
										className="atlas-pref-group"
										aria-labelledby={"pref-group-" + group.id}
									>
										<div className="atlas-pref-group-head">
											<h3 id={"pref-group-" + group.id}>{group.title}</h3>
											<small>{group.detail}</small>
										</div>
										{group.keys.map((key) => (
											<div
												key={key}
												className="preference"
												data-pref={key}
												onPointerDown={(e) => {
													if (key !== "cadence" || e.button !== 0) return;
													const track =
														e.currentTarget.querySelector<HTMLElement>(
															".segments",
														);
													if (
														!track ||
														!(e.target instanceof Node) ||
														!track.contains(e.target)
													)
														return;
													track.setPointerCapture(e.pointerId);
													const move = (event: PointerEvent) => {
														const r = track.getBoundingClientRect();
														const i = Math.min(
															3,
															Math.max(
																0,
																Math.floor(
																	((event.clientX - r.left) * 4) / r.width,
																),
															),
														);
														const cadence = options.cadence[i]?.[0];
														if (cadence) patch({ cadence });
													};
													move(e.nativeEvent);
													track.addEventListener("pointermove", move);
													track.addEventListener(
														"lostpointercapture",
														() =>
															track.removeEventListener("pointermove", move),
														{ once: true },
													);
												}}
											>
												<span>
													<Icon name={prefIcons[key]} size={16} />
													{labels[key]}
												</span>
												<SegmentedControl<Selection[keyof Selection]>
													label={labels[key]}
													icons={tiles[key]}
													options={options[key]}
													value={prefs[key]}
													change={(v) => patch({ [key]: v })}
												/>
											</div>
										))}
										{group.id === "appearance" && (
											<ColorSchemeEditor prefs={prefs} patch={patch} />
										)}
										{group.id === "telemetry" && (
											<button
												type="button"
												role="switch"
												aria-checked={prefs.autoScrollConsole}
												className="switch-row"
												onClick={() =>
													patch({ autoScrollConsole: !prefs.autoScrollConsole })
												}
											>
												<Icon name={prefIcons.autoScrollConsole} size={16} />
												{switches.autoScrollConsole}
												<i />
											</button>
										)}
									</section>
								))}
								<section
									className="atlas-pref-group"
									aria-labelledby="pref-group-safety"
								>
									<div className="atlas-pref-group-head">
										<h3 id="pref-group-safety">Notifications &amp; safety</h3>
										<small>Local display and operation preferences</small>
									</div>
									{(Object.keys(switches) as (keyof typeof switches)[])
										.filter((key) => key !== "autoScrollConsole")
										.map((key) => (
											<button
												type="button"
												key={key}
												role="switch"
												aria-checked={prefs[key]}
												className="switch-row"
												onClick={() => patch({ [key]: !prefs[key] })}
											>
												<Icon name={prefIcons[key]} size={16} />
												{switches[key]}
												<i />
											</button>
										))}
								</section>
								<div className="pref-footer">
									<button
										type="button"
										className="link"
										onClick={() => {
											patch(defaults);
											toast({
												title: "Defaults restored",
												detail: "Preferences reset for this browser.",
											});
										}}
									>
										Reset defaults
									</button>
								</div>
							</div>
						)}
					</>,
					document.body,
				)}
		</>
	);
}
export function Tools({ children, data, prefs, patch, signOut, owner }: Props) {
	const searchBox = useRef<HTMLDivElement>(null);
	const searchButton = useRef<HTMLButtonElement>(null);
	const [expanded, open] = useState(false);
	useEffect(() => {
		function hotkey(e: KeyboardEvent) {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
				e.preventDefault();
				if (!document.querySelector("dialog[open],[role=menu]")) {
					open(true);
				}
			}
		}
		function close() {
			open(false);
		}
		window.addEventListener("keydown", hotkey);
		window.addEventListener("hashchange", close);
		return () => {
			window.removeEventListener("keydown", hotkey);
			window.removeEventListener("hashchange", close);
		};
	}, []);
	const dismiss = useCallback(() => {
		const hash = location.hash;
		open(false);
		requestAnimationFrame(() => {
			if (hash === location.hash && !document.querySelector("dialog[open]"))
				searchButton.current?.focus({ preventScroll: true });
		});
	}, []);
	useEffect(() => {
		if (!expanded) return;
		function away(e: Event) {
			if (e.target instanceof Node && !searchBox.current?.contains(e.target))
				open(false);
		}
		function key(e: KeyboardEvent) {
			if (e.key === "Escape") dismiss();
		}
		document.addEventListener("focusin", away, true);
		document.addEventListener("pointerdown", away, true);
		document.addEventListener("keydown", key);
		return () => {
			document.removeEventListener("focusin", away, true);
			document.removeEventListener("pointerdown", away, true);
			document.removeEventListener("keydown", key);
		};
	}, [expanded, dismiss]);
	return (
		<>
			<Profile
				key={owner?.username ?? ""}
				{...{ prefs, patch, signOut, owner }}
			/>
			{children}
			<div className="tools">
				<div className="finder" ref={searchBox}>
					<button
						type="button"
						ref={searchButton}
						className="square search"
						aria-label="Search"
						data-tip="Search destinations"
						data-shortcut="Ctrl / ⌘ K"
						aria-expanded={expanded}
						onClick={() => open(!expanded)}
					>
						<Icon name="search" size={19} />
						<span aria-hidden="true" className="desktop-search-label">
							Search anything...
						</span>
						<kbd className="desktop-search-shortcut">
							{typeof navigator !== "undefined" &&
							/Mac|iPhone|iPad/.test(navigator.platform)
								? "⌘ K"
								: "Ctrl K"}
						</kbd>
					</button>
					{expanded && <Palette data={data} dismiss={dismiss} />}
				</div>
				<Notifications data={data} />
			</div>
		</>
	);
}


// Use the same preferences model and controls in the full settings workspace.
export function WorkspacePreferences({prefs,patch}:Pick<Props,"prefs"|"patch">){
	const toast=useToast();
	return <section className="panel nf-settings">
		<header className="nf-panel-head"><h1>Workspace preferences</h1><small>Saved on this device</small></header>
		<div className="nf-settings-grid">{preferenceGroups.map(group=><section className="atlas-pref-group" key={group.id}>
			<div className="atlas-pref-group-head"><h2>{group.title}</h2><small>{group.detail}</small></div>
			{group.keys.map(key=><div className="preference" key={key} data-pref={key}>
				<span><Icon name={prefIcons[key]} size={16}/>{labels[key]}</span>
				<SegmentedControl<Selection[keyof Selection]> label={labels[key]} icons={tiles[key]} options={options[key]} value={prefs[key]} change={v=>patch({[key]:v})}/>
			</div>)}
			{group.id==="appearance"&&<ColorSchemeEditor {...{prefs,patch}}/>}
			{group.id==="telemetry"&&<button type="button" role="switch" aria-checked={prefs.autoScrollConsole} className="switch-row" onClick={()=>patch({autoScrollConsole:!prefs.autoScrollConsole})}><Icon name={prefIcons.autoScrollConsole} size={16}/>{switches.autoScrollConsole}<i/></button>}
		</section>)}
		<section className="atlas-pref-group"><div className="atlas-pref-group-head"><h2>Notifications &amp; safety</h2><small>Local display and operation preferences</small></div>
		{(Object.keys(switches) as (keyof typeof switches)[]).filter(key=>key!=="autoScrollConsole").map(key=><button type="button" key={key} role="switch" aria-checked={prefs[key]} className="switch-row" onClick={()=>patch({[key]:!prefs[key]})}><Icon name={prefIcons[key]} size={16}/>{switches[key]}<i/></button>)}
		<button type="button" className="link" onClick={()=>{patch(defaults);toast({title:"Defaults restored",detail:"Preferences reset for this browser."})}}>Reset defaults</button>
		</section></div>
	</section>;
}
