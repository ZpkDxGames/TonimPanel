import { useStudioMotion } from "../motion/useMotion";
import { useDisplay } from "../styles/Display";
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
import { Brand } from "../components/Brand";
import {
	Server,
	Network,
	ChartSpline,
	Sun,
	Moon,
	Rows3,
	ChevronDown,
} from "lucide-react";
import { Strip } from "../ui/Strip";
import { ErrorBoundaryView, Skeleton } from "../ui";
const HistoryPage = lazy(() => import("./History"));
import { DaemonRibbon } from "../components/DaemonRibbon";
import { trapTab } from "../components/primitives/focus";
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
const Overview = lazy(() => import("./Overview"));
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
		[collapsed, setCollapsed] = useState(
			() =>
				localStorage.getItem("sidebar") === "compact" ||
				(!localStorage.getItem("sidebar") && innerWidth < 1150),
		),
		[drawer, setDrawer] = useState(false),
		[error, setError] = useState(""),
		[busy, setBusy] = useState(false);
	useStudioMotion(path, collapsed);
	const { light, setMode, compact, setCompact } = useDisplay();
	const setLight = (v: boolean) => setMode(v ? "light" : "dark");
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
						["TEXTAREA", "SELECT"].includes(e.target.tagName))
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
			title:
				p === "Instances"
					? "Fleet · Instances"
					: p === "Activity"
						? "Audit log · Activity"
						: p === "Preferences"
							? "Settings & security · Preferences"
							: String(p),
			group: "Views",
			run: () => navigate(p),
		})),
		...fleet.flatMap((i) =>
			[
				"Dashboard",
				"Console",
				"Players",
				"Worlds",
				"Mods",
				"Settings",
				"Gamerules",
				"Metrics",
			]
				.filter(
					(t) =>
						i.software !== "velocity" ||
						!["Players", "Gamerules", "Worlds"].includes(t),
				)
				.map((t) => {
					const url = `/instances/${i.id}${t === "Dashboard" ? "" : `/${t.toLowerCase()}`}`;
					return {
						id: url,
						title: `${i.name} · ${t === "Mods" ? "Files & JARs" : t} (${i.id})`,
						group: "Instances",
						run: () => navigate("Instances", url),
					};
				}),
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
		{
			id: "mode",
			title: "Toggle light / dark theme",
			group: "Display",
			run: () => setLight(!light),
		},
		{
			id: "density",
			title: "Toggle compact density",
			group: "Display",
			run: () => setCompact(!compact),
		},
	];
	const links = [
		["Overview", "Overview", LayoutDashboard],
		["Instances", "Fleet", Server],
		["VPS Metrics", "VPS metrics", ChartSpline],
		["Activity", "Audit log", History],
		["Daemon health", "Daemon health", Activity],
		["Preferences", "Settings & security", Settings],
	] as const;
	const navigation = (
		<nav aria-label="Workspace">
			{links.map(([p, label, Icon]) => (
				<a
					key={p}
					title={label}
					aria-label={label}
					href={routes[p]}
					aria-current={page === p && !current ? "page" : undefined}
					onClick={(e) => {
						if (!e.ctrlKey && !e.metaKey) {
							e.preventDefault();
							navigate(p);
						}
					}}
				>
					<Icon size={17} />
					<span>{label}</span>
				</a>
			))}
		</nav>
	);
	const instances = (
		<nav aria-label="Servers">
			{[...fleet]
				.sort(
					(a, b) => Number(pins.includes(b.id)) - Number(pins.includes(a.id)),
				)
				.map((i) => {
					const Icon = i.software === "velocity" ? Network : Server;
					const url = `/instances/${i.id}`;
					return (
						<a
							key={i.id}
							href={url}
							title={`${i.name} · ${servers.isError ? "Unknown" : i.status}`}
							aria-label={`${i.name} · ${servers.isError ? "Unknown" : i.status}`}
							aria-current={current === i.id ? "page" : undefined}
							onClick={(e) => {
								if (!e.ctrlKey && !e.metaKey) {
									e.preventDefault();
									navigate("Instances", url);
								}
							}}
						>
							<Icon size={16} />
							<span>{i.name}</span>
							<i data-status={servers.isError ? "unknown" : i.status} />
						</a>
					);
				})}
			{servers.isError && (
				<button type="button" onClick={() => servers.refetch()}>
					Retry
				</button>
			)}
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
			<div className="studio" data-rail={collapsed}>
				<a href="#content" className="skip">
					Skip to content
				</a>
				<aside className="studio-side">
					<Brand />
					<small>Workspace</small>
					{navigation}
					<small>Instances</small>
					{instances}
					<div className="side-foot">
						<Server size={17} />
						<span>
							{h?.hostname ?? "Host"}
							<small>{h ? `Daemon ${h.version}` : "Unavailable"}</small>
						</span>
					</div>
				</aside>
				<nav className="studio-bottom" aria-label="Remote operations">
					<button
						type="button"
						aria-current={page === "Overview" ? "page" : undefined}
						onClick={() => navigate("Overview")}
					>
						<LayoutDashboard />
						Overview
					</button>
					<button
						type="button"
						aria-current={
							page === "Instances" && currentSection !== "Console"
								? "page"
								: undefined
						}
						onClick={() => navigate("Instances")}
					>
						<Server />
						Fleet
					</button>
					<button
						type="button"
						aria-current={currentSection === "Console" ? "page" : undefined}
						onClick={() => shortcut("console")}
					>
						<Terminal />
						Console
					</button>
					<button
						type="button"
						aria-current={page === "VPS Metrics" ? "page" : undefined}
						onClick={() => navigate("VPS Metrics")}
					>
						<ChartSpline />
						Metrics
					</button>
					<button type="button" onClick={() => setDrawer(true)}>
						<Menu />
						More
					</button>
				</nav>
				<div className="studio-work" data-page={page}>
					<header className="studio-strip">
						<button
							type="button"
							className="rail-toggle"
							aria-label="Toggle sidebar"
							aria-expanded={!collapsed}
							onClick={() => {
								setCollapsed(!collapsed);
								localStorage.setItem("sidebar", collapsed ? "full" : "compact");
							}}
						>
							<PanelLeftClose />
						</button>
						<Strip
							servers={servers.isError ? undefined : servers.data?.instances}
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
						<button
							type="button"
							title="Compact density"
							aria-label="Compact density"
							aria-pressed={compact}
							onClick={() => setCompact(!compact)}
						>
							<Rows3 />
						</button>
						<button
							type="button"
							aria-label="Toggle theme"
							title="Toggle theme"
							onClick={() => setLight(!light)}
						>
							{light ? <Moon /> : <Sun />}
						</button>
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
						{current && (
							<div className="studio-crumb">
								<button type="button" onClick={() => navigate("Instances")}>
									Fleet
								</button>{" "}
								/{" "}
								<button
									type="button"
									onClick={() => {
										picker(pathParts[3] || "dashboard");
										setDrawer(true);
									}}
								>
									{currentInstance?.name ?? current}
									<ChevronDown />
								</button>{" "}
								/ {currentSection}
							</div>
						)}
						<ErrorBoundaryView key={current || page}>
							<Suspense fallback={<Skeleton />}>
								{page === "VPS Metrics" && <HistoryPage />}
								{error && <p role="alert">{error}</p>}
								{page === "Activity" || page === "Preferences" ? (
									<Suspense fallback={<Skeleton />}>
										{page === "Activity" ? (
											<Audit />
										) : (
											<Preferences
												light={light}
												theme={setLight}
												compact={collapsed}
												sidebar={(b) => {
													setCollapsed(b);
													localStorage.setItem(
														"sidebar",
														b ? "compact" : "full",
													);
												}}
												owner={me.data.username}
												version={h?.version ?? "—"}
											/>
										)}
									</Suspense>
								) : page === "Daemon health" ? (
									<Suspense fallback={<Skeleton />}>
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
									<Suspense fallback={<Skeleton />}>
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
							</Suspense>
						</ErrorBoundaryView>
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
					className="sheet studio-sheet"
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
							{instances}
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
