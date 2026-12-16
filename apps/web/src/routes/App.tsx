import { usePins } from "../stores/pins";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Activity,
	CheckCircle2,
	Command,
	History,
	LayoutDashboard,
	LogOut,
	Menu,
	Moon,
	PanelLeftClose,
	Search,
	Settings,
	Sun,
	Terminal,
} from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { RequestError, request } from "../api/request";
import { Brand } from "../components/Brand";
import {
	SidebarHostStatus,
	SidebarServerSwitcher,
} from "../components/DesktopSidebar";
import { HostPill } from "../components/HostPill";
import { ApiAuthMe, ApiInstanceList, ApiShellHealth } from "../contracts";
import { type Page, pages, routes, selected } from "../stores/navigation";
import { connect, disconnect } from "../stores/telemetry";
import { Login } from "./Login";

const Audit = lazy(() => import("./Activity"));
const Preferences = lazy(() => import("./Preferences"));
const Instances = lazy(() => import("./Instances"));
const Overview = lazy(() => import("./Overview"));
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
	const [, search] = useState(false);
	const servers = useQuery({
		queryKey: ["palette"],
		enabled: !!me.data,
		refetchInterval: 10000,
		queryFn: async () => ApiInstanceList.parse(await request("/api/instances")),
		retry: false,
	});
	const [path, setPath] = useState(location.pathname);
	const pins = usePins();
	const fleet = servers.data?.instances ?? [];
	const current =
		path.split("/")[1] === "instances" ? path.split("/")[2] : undefined;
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
			() => document.documentElement.dataset.theme === "light",
		),
		[collapsed, setCollapsed] = useState(
			() => localStorage.getItem("sidebar") === "compact",
		),
		[drawer, setDrawer] = useState(false),
		[filter, setFilter] = useState(""),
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
		document.documentElement.dataset.theme = light ? "light" : "dark";
	}, [light]);
	useEffect(() => {
		const change = () => {
			setPath(location.pathname);
			setPage(selected());
		};
		addEventListener("popstate", change);
		return () => removeEventListener("popstate", change);
	}, []);
	useEffect(() => {
		function shortcut(e: KeyboardEvent) {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
				e.preventDefault();
				setFilter("");
				search(true);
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
	if (offline)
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
	const choices = pages
		.map((p) => ({ title: String(p), url: routes[p] }))
		.concat(
			(servers.data?.instances ?? []).flatMap((i) =>
				["Dashboard", "Console", "Players", "Worlds", "Mods", "Settings"].map(
					(t) => ({
						title: `${i.name} · ${t} (${i.id})`,
						url: `/instances/${i.id}${t === "Dashboard" ? "" : `/${t.toLowerCase()}`}`,
					}),
				),
			),
		)
		.filter((v) =>
			filter
				.toLowerCase()
				.split(/\s+/)
				.every((word) => v.title.toLowerCase().includes(word)),
		);
	const navigate = (p: Page, url = routes[p]) => {
		history.pushState(null, "", url);
		setPath(location.pathname);
		setPage(p);
		dialog.current?.close();
		drawerRef.current?.close();
		picker("");
		window.scrollTo(0, 0);
	};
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
						aria-label={p}
						title={p}
						aria-current={p === page ? "page" : undefined}
						onClick={(e) => {
							if (!e.metaKey && !e.ctrlKey) {
								e.preventDefault();
								navigate(p);
							}
						}}
					>
						<Icon size={18} />
						<span>{p}</span>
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
		if (active) navigate("Instances", "/instances/" + active.id + "/" + tab);
		else {
			picker(tab);
			setDrawer(true);
		}
	}
	const h = health.isError ? undefined : health.data;
	return (
		<div className={`shell ${collapsed ? "compact" : ""}`}>
			<a href="#content" className="skip">
				Skip to content
			</a>
			<aside className="desktop-rail">
				<Brand />
				{navigation}
				<SidebarServerSwitcher
					servers={fleet}
					current={current}
					listState={
						servers.isPending ? "loading" : servers.isError ? "error" : "ready"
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
									title={i.name + " · " + i.status}
									aria-label={i.name + " · " + i.status}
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
				<SidebarHostStatus hostname={h?.hostname} />
			</aside>
			<nav className="bottom phone" aria-label="Remote operations">
				<button type="button" onClick={() => navigate("Instances")}>
					<LayoutDashboard />
					Fleet
				</button>
				<button type="button" onClick={() => shortcut("console")}>
					<Terminal />
					Console<small>{active?.name ?? "Choose"}</small>
				</button>
				<button type="button" onClick={() => shortcut("worlds")}>
					<History />
					Backups<small>{active?.name ?? "Choose"}</small>
				</button>
				<button type="button" onClick={() => setDrawer(true)}>
					<Menu />
					More
				</button>
			</nav>
			<div className="workspace">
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
					<span className="crumb">
						{h?.hostname ?? "—"} / {page}
					</span>
					<details className="pulse">
						<summary data-known={Boolean(h)}>
							Host · {h ? "Running" : "Unknown"}
						</summary>
						<div className="floating">
							<HostPill hostname={h?.hostname ?? "—"} />
						</div>
					</details>
					<button
						type="button"
						title="Search navigation"
						aria-label="Search navigation"
						onClick={() => {
							setFilter("");
							search(true);
							dialog.current?.showModal();
							dialog.current?.querySelector("input")?.focus();
						}}
					>
						<Search />
						<kbd>{navigator.platform.includes("Mac") ? "⌘ K" : "Ctrl K"}</kbd>
					</button>
					<button
						type="button"
						title="Switch theme"
						aria-label="Switch theme"
						onClick={() => setLight(!light)}
					>
						{light ? <Moon /> : <Sun />}
					</button>
					<button
						type="button"
						title="Sign out"
						aria-label="Sign out"
						disabled={busy}
						onClick={logout}
					>
						<LogOut />
					</button>
				</header>
				<main id="content" tabIndex={-1}>
					{!path.startsWith("/instances/") && <h1>{page}</h1>}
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
					) : page === "Instances" ? (
						<Suspense fallback={<p>Loading instances…</p>}>
							<Instances path={path} />
						</Suspense>
					) : (
						<section
							className="hero"
							data-health={h ? "running" : health.isError ? "error" : "unknown"}
						>
							<div className="eyebrow">
								<Terminal size={18} />
								Panel daemon
							</div>
							<h2>{h ? h.hostname : "—"}</h2>
							<output>
								{h ? (
									<>
										<CheckCircle2 size={18} /> Running
									</>
								) : health.isPending ? (
									"Checking health…"
								) : (
									"Health unavailable"
								)}
							</output>
							{health.isError && (
								<button type="button" onClick={() => health.refetch()}>
									Retry
								</button>
							)}
							<dl>
								<div>
									<dt>Version</dt>
									<dd>{h?.version ?? "—"}</dd>
								</div>
								<div>
									<dt>Process uptime</dt>
									<dd className="numeric">
										{h ? formatUptime(h.uptime_seconds) : "—"}
									</dd>
								</div>
								{page === "Daemon health" && (
									<div>
										<dt>Signed in as</dt>
										<dd>{me.data.username}</dd>
									</div>
								)}
							</dl>
						</section>
					)}
					{page === "Overview" && (
						<Suspense fallback={<p>Loading overview…</p>}>
							<Overview
								fleet={servers.isError ? undefined : servers.data?.instances}
								openFleet={(id) =>
									navigate("Instances", id ? `/instances/${id}` : "/instances")
								}
							/>
						</Suspense>
					)}
				</main>
			</div>
			<dialog
				className="palette"
				aria-label="Navigate"
				ref={dialog}
				onClose={() => search(false)}
				onKeyDown={(e) => {
					const buttons = Array.from(
						e.currentTarget.querySelectorAll<HTMLButtonElement>(
							"button[data-result]",
						),
					);
					if (!buttons.length) return;
					if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
						e.preventDefault();
						buttons[0]?.click();
					}
					if (e.key === "ArrowDown" || e.key === "ArrowUp") {
						e.preventDefault();
						const i =
							e.target instanceof HTMLButtonElement
								? buttons.indexOf(e.target)
								: -1;
						buttons[
							i < 0
								? e.key === "ArrowDown"
									? 0
									: buttons.length - 1
								: (i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) %
									buttons.length
						]?.focus();
					}
				}}
			>
				<div className="eyebrow">
					<Command size={18} />
					Navigate
				</div>
				<label>
					Find a page
					<input value={filter} onChange={(e) => setFilter(e.target.value)} />
				</label>
				{!choices.length && (
					<output>
						{servers.isFetching ? "Searching…" : "No matching page"}
					</output>
				)}
				{choices.map((v) => (
					<button
						type="button"
						data-result=""
						key={v.url}
						onClick={() =>
							navigate(
								pages.find((p) => routes[p] === v.url) ?? "Instances",
								v.url,
							)
						}
					>
						{v.title}
					</button>
				))}
				{servers.isError && (
					<button type="button" onClick={() => servers.refetch()}>
						Retry instance navigation
					</button>
				)}
				<button type="button" onClick={() => dialog.current?.close()}>
					Close
				</button>
			</dialog>
			<dialog
				className="sheet"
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
							<button type="button" onClick={() => navigate("Instances")}>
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
													`/instances/${active.id}${t === "Dashboard" ? "" : "/" + t.toLowerCase()}`,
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
	);
}
function formatUptime(seconds: number) {
	return seconds < 60
		? `${seconds} s`
		: seconds < 3600
			? `${Math.floor(seconds / 60)} min`
			: `${Math.floor(seconds / 3600)} h`;
}
