import {
	navigateSafely,
	handleTraversal,
	pushPage,
} from "../components/DraftGuard";
import { Hint } from "../components/primitives/Hint";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Activity,
	History,
	LayoutDashboard,
	LogOut,
	Menu,
	PanelLeftClose,
	Search,
	Settings,
	Terminal,
} from "lucide-react";
import {
	lazy,
	Suspense,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { RequestError, request } from "../api/request";
import {
	CommandPalette,
	powerAllowed,
	type PowerIntent,
	type CommandChoice,
} from "../components/primitives/CommandPalette";
import { accentPresets, setAccent } from "../stores/accent";
import { Brand } from "../components/Brand";
import {
	SidebarHostStatus,
	SidebarServerSwitcher,
} from "../components/DesktopSidebar";
import { AccentSwitcher } from "../components/AccentSwitcher";
import { DaemonRibbon } from "../components/DaemonRibbon";
import { trapTab } from "../components/primitives/focus";
import { HostPill } from "../components/HostPill";
import {
	NotificationCenter,
	NotificationProvider,
} from "../components/Notifications";
import { ApiAuthMe, ApiInstanceList, ApiShellHealth } from "../contracts";
import { describeInstanceSection } from "../instance/instanceModel";
import { type Page, pages, routes, selected } from "../stores/navigation";
import { usePins } from "../stores/pins";
import { connect, disconnect } from "../stores/telemetry";
import { Login } from "./Login";

const Audit = lazy(() => import("./Activity"));
const Preferences = lazy(() => import("./Preferences"));
const Instances = lazy(() => import("./Instances"));
import Overview from "./Overview";
const DaemonHealth = lazy(() =>
	import("./DaemonHealth").then((m) => ({ default: m.DaemonHealth })),
);
// The authenticated workspace stays mounted during a network outage.
// Its drafts live only in memory and no control remains reachable behind this dialog.
function NetworkPause() {
	const ref = useRef<HTMLDialogElement>(null);
	useLayoutEffect(() => {
		const el = ref.current;
		el?.showModal();
		return () => el?.close();
	}, []);
	return (
		<dialog
			className="network-pause"
			aria-labelledby="offline-title"
			ref={ref}
			onCancel={(e) => e.preventDefault()}
		>
			<h2 id="offline-title">Connection lost</h2>
			<p>
				Waiting for your network. Keep this tab open to retain unsaved edits.
			</p>
		</dialog>
	);
}
export function App() {
	const client = useQueryClient();
	const me = useQuery({
		queryKey: ["owner"],
		queryFn: async () => ApiAuthMe.parse(await request("/api/auth/me")),
	});
	useEffect(() => {
		if (!me.data) return;
		connect();
		return disconnect;
	}, [me.data?.username, me.data]);
	const health = useQuery({
		queryKey: ["health"],
		enabled: !!me.data,
		queryFn: async () =>
			ApiShellHealth.parse(await request("/api/shell/health")),
		refetchInterval: 30000,
	});
	const [powerIntent, setPowerIntent] = useState<PowerIntent>();
	const servers = useQuery({
		queryKey: ["palette"],
		enabled: !!me.data,
		refetchInterval: 5000,
		queryFn: async () => ApiInstanceList.parse(await request("/api/instances")),
		retry: false,
	});
	const [path, setPath] = useState(location.pathname);
	const pins = usePins();
	const fleet = servers.data?.instances ?? [];
	const pathParts = path.split("/");
	const current = pathParts[1] === "instances" ? pathParts[2] : undefined;
	const currentSection =
		pathParts[1] === "instances" && current
			? describeInstanceSection(pathParts[3] ?? "")
			: undefined;
	const currentInstance = current
		? fleet.find((i) => i.id === current)
		: undefined;
	const active = fleet.find(
		(i) => i.id === (current || localStorage.getItem("recent-instance")),
	);
	const [pick, picker] = useState("");
	useEffect(() => {
		if (current) {
			localStorage.setItem("recent-instance", current);
			void client.invalidateQueries({ queryKey: ["palette"] });
		}
	}, [current, client]);
	useEffect(() => {
		const refresh = () => {
			if (!document.hidden)
				void client.invalidateQueries({ refetchType: "active" });
		};
		document.addEventListener("visibilitychange", refresh);
		return () => document.removeEventListener("visibilitychange", refresh);
	}, [client]);
	const [page, setPage] = useState<Page>(selected),
		[light, applyLight] = useState(
			() => document.documentElement.dataset.colorMode === "light",
		),
		[collapsed, setCollapsed] = useState(
			() => localStorage.getItem("sidebar") === "compact",
		),
		[drawer, setDrawer] = useState(false),
		[error, setError] = useState(""),
		[busy, setBusy] = useState(false);
	function setLight(value: boolean) {
		localStorage.setItem("theme", value ? "light" : "dark");
		applyLight(value);
	}
	const [offline, network] = useState(!navigator.onLine);
	useEffect(() => {
		const sync = () => network(!navigator.onLine);
		window.addEventListener("online", sync);
		window.addEventListener("offline", sync);
		return () => {
			window.removeEventListener("online", sync);
			window.removeEventListener("offline", sync);
		};
	}, []);
	useEffect(() => {
		if (!me.data) return;
		let last = -Infinity;
		const touch = (event: Event) => {
			if (
				!event.isTrusted ||
				document.hidden ||
				performance.now() - last < 300000
			)
				return;
			last = performance.now();
			void request("/api/auth/activity", { method: "POST" }).catch(() =>
				setError("Session refresh failed."),
			);
		};
		window.addEventListener("keydown", touch);
		window.addEventListener("pointerdown", touch);
		return () => {
			window.removeEventListener("keydown", touch);
			window.removeEventListener("pointerdown", touch);
		};
	}, [me.data]);
	const dialog = useRef<HTMLDialogElement>(null),
		drawerRef = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		document.documentElement.dataset.colorMode = light ? "light" : "dark";
	}, [light]);
	useEffect(() => {
		const change = (event: PopStateEvent) => {
			if (handleTraversal(event)) return;
			setPowerIntent(undefined);
			setPath(location.pathname);
			setPage(selected());
		};
		addEventListener("popstate", change);
		return () => removeEventListener("popstate", change);
	}, []);
	useEffect(() => {
		function shortcut(e: KeyboardEvent) {
			if (
				(e.ctrlKey || e.metaKey) &&
				e.key.toLowerCase() === "k" &&
				!(
					e.target instanceof HTMLElement &&
					(e.target.isContentEditable ||
						["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName))
				) &&
				!document.querySelector("dialog[open]")
			) {
				e.preventDefault();

				dialog.current?.showModal();
				dialog.current?.querySelector("input")?.focus();
			}
		}
		addEventListener("keydown", shortcut);
		return () => removeEventListener("keydown", shortcut);
	}, []);
	useEffect(() => {
		if (drawer) drawerRef.current?.showModal();
	}, [drawer]);
	const expired =
		health.error instanceof RequestError && health.error.status === 401;
	if (offline && !me.data)
		return (
			<main className="login">
				<h1>Offline</h1>
				<p>Reconnect to see live server status.</p>
			</main>
		);
	if (me.isPending)
		return (
			<main className="login" aria-busy="true">
				Checking session…
			</main>
		);
	if (expired || (me.error instanceof RequestError && me.error.status === 401))
		return (
			<Login
				done={() => {
					client.resetQueries();
				}}
			/>
		);
	if (!me.data)
		return (
			<main className="login">
				<p role="alert">Unable to check your session.</p>
				<button type="button" onClick={() => me.refetch()}>
					Retry
				</button>
			</main>
		);
	const navigate = (p: Page, url = routes[p], intent?: PowerIntent) =>
		navigateSafely(() => {
			setPowerIntent(intent);
			pushPage(url);
			setPath(location.pathname);
			setPage(p);
			dialog.current?.close();
			drawerRef.current?.close();
			picker("");
			window.scrollTo(0, 0);
		});
	const choices: CommandChoice[] = [
		...pages.map((p) => ({
			id: routes[p],
			title: p === "Instances" ? "Fleet · Instances" : String(p),
			group: "Views",
			run: () => navigate(p),
		})),
		...fleet.flatMap((i) =>
			["Dashboard", "Console", "Players", "Worlds", "Mods", "Settings"].map(
				(t) => {
					const url = `/instances/${i.id}${t === "Dashboard" ? "" : `/${t.toLowerCase()}`}`;
					return {
						id: url,
						title: `${i.name} · ${t} (${i.id})`,
						group: "Instances",
						run: () => navigate("Instances", url),
					};
				},
			),
		),
		...(!servers.isError
			? fleet.flatMap((i) =>
					(["restart", "stop", "kill"] as const)
						.filter((action) => powerAllowed(i.pid, i.status, action))
						.map((action) => ({
							id: `power-${i.id}-${action}`,
							title: `Review ${action === "kill" ? "force kill" : action} · ${i.name}`,
							group: "Power confirmation",
							run: () => {
								navigate("Instances", `/instances/${i.id}`, {
									id: i.id,
									action,
									issuedAt: Date.now(),
								});
							},
						})),
				)
			: []),
		...accentPresets.map((accent, i) => ({
			id: accent,
			title: ["Sapphire Core", "Cyber Mint", "Deep Indigo"][i] ?? accent,
			group: "Accent theme",
			run: () => setAccent(accent),
		})),
	];
	const navigation = (
		<nav aria-label="Infrastructure">
			{pages.map((p, i) => {
				const Icon =
					[LayoutDashboard, Activity, Terminal, History, Settings][i] ??
					Terminal;
				return (
					<a
						href={routes[p]}
						key={p}
						aria-label={p === "Instances" ? "Fleet" : p}
						title={p === "Instances" ? "Fleet" : p}
						aria-current={p === page ? "page" : undefined}
						onClick={(e) => {
							if (!e.metaKey && !e.ctrlKey) {
								e.preventDefault();
								navigate(p);
							}
						}}
					>
						<Icon size={18} />
						<span>{p === "Instances" ? "Fleet" : p}</span>
					</a>
				);
			})}
		</nav>
	);
	async function logout() {
		if (busy) return;
		setBusy(true);
		try {
			await request("/api/auth/logout", { method: "POST" });
			await client.resetQueries();
		} catch {
			setError("Sign-out failed. Try again.");
		} finally {
			setBusy(false);
		}
	}
	function shortcut(tab: string) {
		if (active) navigate("Instances", `/instances/${active.id}/${tab}`);
		else {
			picker(tab);
			setDrawer(true);
		}
	}
	const h = health.isError ? undefined : health.data;
	return (
		<NotificationProvider>
			<Hint />
			{offline && <NetworkPause />}
			<div className={`shell ${collapsed ? "compact" : ""}`}>
				<a href="#content" className="skip">
					Skip to content
				</a>
				<aside className="desktop-rail">
					<div className="tp-rail-brand">
						<Brand />
					</div>
					<p className="tp-rail-heading">Workspace</p>
					{navigation}
					<p className="tp-rail-heading">Servers</p>
					<SidebarServerSwitcher
						servers={fleet}
						current={current ?? active?.id}
						sampledAt={servers.dataUpdatedAt}
						listState={
							servers.isPending
								? "loading"
								: servers.isError
									? "error"
									: "ready"
						}
						onNavigate={(url) => navigate("Instances", url)}
					/>
					{pins.length > 0 && (
						<nav className="pins" aria-label="Pinned instances">
							{fleet
								.filter((i) => pins.includes(i.id))
								.map((i) => (
									<a
										key={i.id}
										href={`/instances/${i.id}`}
										title={`${i.name} · ${i.status}`}
										aria-label={`${i.name} · ${i.status}`}
										data-state={i.status}
										onClick={(e) => {
											if (!e.metaKey && !e.ctrlKey) {
												e.preventDefault();
												navigate("Instances", e.currentTarget.pathname);
											}
										}}
									>
										<b>{i.name.slice(0, 1)}</b>
										<span>
											{i.name}
											<small>{i.status}</small>
										</span>
									</a>
								))}
						</nav>
					)}
					{page !== "Overview" && <SidebarHostStatus hostname={h?.hostname} />}
				</aside>
				<nav className="bottom phone" aria-label="Remote operations">
					<button
						type="button"
						aria-current={page === "Instances" && !current ? "page" : undefined}
						onClick={() => navigate("Instances")}
					>
						<LayoutDashboard />
						Fleet
					</button>
					<button
						type="button"
						aria-current={currentSection === "Console" ? "page" : undefined}
						onClick={() => shortcut("console")}
					>
						<Terminal />
						Console<small>{active?.name ?? "Choose"}</small>
					</button>
					<button
						type="button"
						aria-current={path.endsWith("/worlds") ? "page" : undefined}
						onClick={() => shortcut("worlds")}
					>
						<History />
						Backups<small>{active?.name ?? "Choose"}</small>
					</button>
					<button type="button" onClick={() => setDrawer(true)}>
						<Menu />
						More
					</button>
				</nav>
				<div className="workspace" data-page={page}>
					<header className="floating">
						<button
							type="button"
							className="menu"
							title="Open navigation"
							aria-label="Open navigation"
							onClick={() => setDrawer(true)}
						>
							<Menu />
						</button>
						<button
							type="button"
							className="sidebar-toggle"
							title="Toggle sidebar"
							aria-label="Toggle sidebar"
							onClick={() => {
								setCollapsed(!collapsed);
								localStorage.setItem("sidebar", collapsed ? "full" : "compact");
							}}
						>
							<PanelLeftClose />
						</button>
						<nav className="crumb tp-shell-crumbs" aria-label="Breadcrumb">
							{current && currentSection ? (
								<>
									<span className="crumb-root">
										{h?.hostname ?? "Host"} / {page}
									</span>
									<span className="crumb-sep" aria-hidden="true">
										/
									</span>
									<span className="crumb-instance">
										{currentInstance?.name ?? current}
									</span>
									<span className="crumb-sep" aria-hidden="true">
										/
									</span>
									<strong className="crumb-section">{currentSection}</strong>
								</>
							) : (
								<>
									<span className="crumb-root">{h?.hostname ?? "Host"}</span>
									<span className="crumb-sep" aria-hidden="true">
										/
									</span>
									<strong className="crumb-section">
										{page === "Instances" ? "Fleet" : page}
									</strong>
								</>
							)}
						</nav>
						<HostPill
							hostname={h?.hostname ?? "Host"}
							running={Boolean(h)}
							checkedAt={health.dataUpdatedAt}
						/>
						<button
							type="button"
							title="Search navigation"
							aria-label={`Search navigation ${navigator.platform.includes("Mac") ? "⌘ K" : "Ctrl K"}`}
							aria-keyshortcuts="Control+K Meta+K"
							onClick={() => {
								dialog.current?.showModal();
								dialog.current?.querySelector("input")?.focus();
							}}
						>
							<Search />
							<span className="tp-find">Search</span>
							<kbd>{navigator.platform.includes("Mac") ? "⌘ K" : "Ctrl K"}</kbd>
						</button>
						<NotificationCenter openActivity={() => navigate("Activity")} />
						<AccentSwitcher light={light} setLight={setLight} />
						<button
							type="button"
							title="Sign out"
							aria-label={`${me.data.username} Sign out`}
							className="tp-session-button"
							disabled={busy}
							onClick={() => navigateSafely(() => void logout())}
						>
							<LogOut />
							<span>{me.data.username}</span>
						</button>
					</header>
					<main id="content" tabIndex={-1}>
						{error && <p role="alert">{error}</p>}
						{page === "Activity" || page === "Preferences" ? (
							<Suspense fallback={<p>Loading…</p>}>
								{page === "Activity" ? (
									<Audit />
								) : (
									<Preferences
										light={light}
										theme={setLight}
										compact={collapsed}
										sidebar={(b) => {
											setCollapsed(b);
											localStorage.setItem("sidebar", b ? "compact" : "full");
										}}
										owner={me.data.username}
										version={h?.version ?? "—"}
									/>
								)}
							</Suspense>
						) : page === "Daemon health" ? (
							<Suspense fallback={<p>Loading diagnostics…</p>}>
								<DaemonHealth
									health={h}
									pending={health.isPending}
									fetching={health.isFetching}
									failed={health.isError}
									updatedAt={health.dataUpdatedAt}
									owner={me.data.username}
									retry={() => void health.refetch()}
								/>
							</Suspense>
						) : page === "Instances" ? (
							<Suspense fallback={<p>Loading instances…</p>}>
								<Instances
									inventoryServer={
										servers.isError ? undefined : currentInstance
									}
									inventoryAt={servers.dataUpdatedAt}
									path={path}
									powerIntent={powerIntent}
									consumePowerIntent={() => setPowerIntent(undefined)}
								/>
							</Suspense>
						) : null}

						{page === "Overview" && (
							<Overview
								ribbon={
									<DaemonRibbon
										health={h}
										failed={health.isError}
										pending={health.isPending}
										sampledAt={health.dataUpdatedAt}
										retry={() => void health.refetch()}
										openHost={() => navigate("Daemon health")}
									/>
								}
								fleet={servers.data?.instances}
								failed={servers.isError}
								sampledAt={servers.dataUpdatedAt}
								retry={() => void servers.refetch()}
							/>
						)}
					</main>
				</div>
				<CommandPalette
					dialog={dialog}
					choices={choices}
					loading={servers.isFetching}
					error={servers.isError}
					retry={() => {
						void servers.refetch();
					}}
				/>
				<dialog
					className="sheet"
					aria-modal="true"
					onKeyDown={trapTab}
					aria-label="Navigation"
					ref={drawerRef}
					onClose={() => {
						setDrawer(false);
						picker("");
					}}
				>
					<Brand />
					{pick ? (
						<>
							<h2>Choose an instance</h2>
							{fleet.map((i) => (
								<button
									type="button"
									key={i.id}
									onClick={() =>
										navigate("Instances", `/instances/${i.id}/${pick}`)
									}
								>
									{i.name}
								</button>
							))}
							{!fleet.length && (
								<button
									type="button"
									aria-current={
										page === "Instances" && !current ? "page" : undefined
									}
									onClick={() => navigate("Instances")}
								>
									Open fleet
								</button>
							)}
						</>
					) : (
						<>
							{navigation}
							{active && (
								<>
									<h2>{active.name}</h2>
									<div className="tiles">
										{[
											"Dashboard",
											"Console",
											"Players",
											"Worlds",
											"Mods",
											"Settings",
										].map((t) => (
											<button
												key={t}
												type="button"
												onClick={() =>
													navigate(
														"Instances",
														`/instances/${active.id}${t === "Dashboard" ? "" : `/${t.toLowerCase()}`}`,
													)
												}
											>
												{t === "Mods" ? "Mods & files" : t}
											</button>
										))}
									</div>
								</>
							)}
						</>
					)}
					<button type="button" onClick={() => drawerRef.current?.close()}>
						Close navigation
					</button>
				</dialog>
			</div>
		</NotificationProvider>
	);
}
