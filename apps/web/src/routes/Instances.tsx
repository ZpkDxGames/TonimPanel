import {
	LayoutDashboard,
	Terminal,
	Users,
	Globe,
	Folder,
	Settings2,
	Server as Rack,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import {
	lazy,
	Suspense,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { request } from "../api/request";
import { ApiInstanceList, ApiInstanceSummary, Roster } from "../contracts";
import Console from "./Console";
import { PlayerTrend } from "./PlayerTrend";
import { ProcessTrend } from "./ProcessTrend";
import "./instances.css";

const Worlds = lazy(() => import("./Worlds"));
const Mods = lazy(() => import("./Mods"));
const Settings = lazy(() => import("./Settings"));
const Players = lazy(() => import("./Players"));
type Server = ReturnType<typeof ApiInstanceSummary.parse>;
export async function submit(path: string, body: unknown) {
	return request(`/api/instances${path}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
}
function go(path: string) {
	history.pushState(null, "", path);
	window.dispatchEvent(new PopStateEvent("popstate"));
}
function Link(
	props: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string },
) {
	return (
		<a
			{...props}
			aria-current={location.pathname === props.href ? "page" : undefined}
			href={props.href}
			onClick={(e) => {
				if (
					e.button === 0 &&
					!e.metaKey &&
					!e.ctrlKey &&
					!e.shiftKey &&
					!e.altKey
				) {
					e.preventDefault();
					go(props.href);
				}
			}}
		/>
	);
}
export default function Instances({ path }: { path: string }) {
	const [, , id, tab] = path.split("/");
	const query = useQuery({
		queryKey: ["instances", id],
		queryFn: async () =>
			id
				? [
						ApiInstanceSummary.parse(
							await request(`/api/instances/${encodeURIComponent(id)}`),
						),
					]
				: ApiInstanceList.parse(await request("/api/instances")).instances,
		refetchInterval: 1500,
		retry: false,
	});
	if (query.isError)
		return (
			<p role="alert">
				Instance state unavailable. Check daemon configuration and session.{" "}
				<button type="button" onClick={() => query.refetch()}>
					Retry
				</button>
			</p>
		);
	if (!query.data) return <p>Reading instances…</p>;
	return (
		<div className="fleet">
			{id && query.data[0] ? (
				<Workspace
					key={id}
					sampledAt={query.dataUpdatedAt}
					server={query.data[0]}
					consoleOpen={tab === "console"}
					playersOpen={tab === "players"}
					section={tab ?? ""}
					refresh={() => query.refetch()}
				/>
			) : (
				<Library servers={query.data} />
			)}
		</div>
	);
}
function Library({ servers }: { servers: Server[] }) {
	const modal = useRef<HTMLDialogElement>(null);
	const [restart, setRestart] = useState(false);
	const [search, find] = useState(""),
		[filter, setFilter] = useState(""),
		[sort, order] = useState<"name" | "status">("status"),
		[dense, toggle] = useState(false),
		[error, report] = useState(""),
		[busy, setBusy] = useState(false);
	const rows = servers
		.filter(
			(s) =>
				(!filter || s.status === filter) &&
				s.name.toLowerCase().includes(search.toLowerCase()),
		)
		.sort((a, b) => {
			const priority = [
				"crashed",
				"degraded",
				"starting",
				"stopping",
				"restarting",
				"offline",
				"online",
			];
			return (
				(sort === "status"
					? priority.indexOf(a.status) - priority.indexOf(b.status)
					: 0) || a.name.localeCompare(b.name)
			);
		});
	return (
		<>
			<div className="tools">
				<input
					type="search"
					placeholder="Search instances"
					aria-label="Search instances"
					onChange={(e) => find(e.target.value)}
				/>
				<select
					aria-label="Filter status"
					onChange={(e) => setFilter(e.target.value)}
				>
					<option value="">All states</option>
					{Array.from(new Set(servers.map((s) => s.status))).map((v) => (
						<option key={v}>{v}</option>
					))}
				</select>
				<select
					value={sort}
					aria-label="Sort"
					onChange={(e) => order(e.target.value === "name" ? "name" : "status")}
				>
					<option value="name">Name</option>
					<option value="status">Needs attention</option>
				</select>
				<button type="button" onClick={() => toggle(!dense)}>
					{dense ? "Cards" : "Table"}
				</button>
				<button
					type="button"
					className="primary"
					onClick={() => modal.current?.showModal()}
				>
					+ New Instance
				</button>
			</div>
			<dialog
				ref={modal}
				className="creation floating"
				aria-labelledby="new-title"
			>
				<h2 id="new-title">New instance</h2>
				<form
					id="create"
					onSubmit={async (e) => {
						e.preventDefault();
						if (busy) return;
						const f = new FormData(e.currentTarget);
						if (
							Number(f.get("min")) > Number(f.get("max")) ||
							Number(f.get("max")) > 64
						) {
							report("Choose a maximum between the minimum and 64 GiB.");
							return;
						}
						if (
							servers.some(
								(item) =>
									item.id === f.get("id") ||
									item.address.endsWith(":" + f.get("port")),
							)
						) {
							report("Choose an unused ID and port.");
							return;
						}
						setBusy(true);
						try {
							const item = ApiInstanceSummary.parse(
								await submit("", {
									id: f.get("id"),
									name: f.get("name"),
									edition: "java",
									software: f.get("software"),
									version: f.get("version"),
									jar_file: "server.jar",
									min_ram_mb: Number(f.get("min")) * 1024,
									max_ram_mb: Number(f.get("max")) * 1024,
									port: Number(f.get("port")),
									extra_args: [],
									exposure: f.get("exposure"),
									auto_restart: f.has("restart"),
								}),
							);
							go(`/instances/${item.id}`);
						} catch {
							report(
								"Creation failed. Check the ID, port, memory limits and directory availability.",
							);
							setBusy(false);
						}
					}}
				>
					<label>
						Name
						<input name="name" required maxLength={100} />
					</label>
					<label>
						Instance ID
						<input name="id" required pattern="[a-z0-9][a-z0-9_\-]{0,62}" />
					</label>
					<label>
						Java software
						<select name="software">
							<option>vanilla</option>
							<option>paper</option>
							<option>velocity</option>
							<option>fabric</option>
							<option>neoforge</option>
						</select>
					</label>
					<label>
						Version
						<input name="version" required placeholder="1.21.11" />
						<small>
							Management available on compatible 1.21.9+ and 26.x servers
						</small>
					</label>
					<label>
						Port
						<span className="unit">
							<input
								type="number"
								name="port"
								min={1024}
								max={65535}
								defaultValue={25565}
								required
							/>
							TCP
						</span>
					</label>
					<label>
						Minimum memory
						<span className="unit">
							<input
								type="number"
								name="min"
								min={0.0625}
								step={0.0625}
								defaultValue={0.5}
								required
							/>
							GiB
						</span>
					</label>
					<label>
						Maximum memory
						<span className="unit">
							<input
								type="number"
								name="max"
								min={0.0625}
								step={0.0625}
								defaultValue={2}
								required
							/>
							GiB
						</span>
					</label>
					<fieldset>
						<legend>Exposure</legend>
						<label>
							<input
								type="radio"
								name="exposure"
								value="private"
								defaultChecked
							/>
							Private loopback
						</label>
						<label>
							<input type="radio" name="exposure" value="public" />
							Public · reachable from the network
						</label>
					</fieldset>
					<label className="switch">
						<input
							type="checkbox"
							role="switch"
							aria-checked={restart}
							checked={restart}
							onChange={(e) => setRestart(e.target.checked)}
							name="restart"
							aria-label="Auto restart"
						/>
						<span>
							Auto restart<small>Restart automatically after a crash</small>
						</span>
					</label>
					{error && <p role="alert">{error}</p>}
				</form>
				<footer>
					<button type="button" onClick={() => modal.current?.close()}>
						Cancel
					</button>
					<button
						className="primary"
						type="submit"
						form="create"
						disabled={busy}
					>
						{busy ? "Creating…" : "Create instance"}
					</button>
				</footer>
			</dialog>
			{!rows.length ? (
				<p>
					{servers.length
						? "No matching instances"
						: "Create a Java instance to provision a fresh directory."}
				</p>
			) : dense ? (
				<table>
					<thead>
						<tr>
							<th>Name</th>
							<th>State</th>
							<th>Players</th>
						</tr>
					</thead>
					<tbody>
						{rows.map((s) => (
							<tr key={s.id}>
								<td>
									<Link href={`/instances/${s.id}`}>{s.name}</Link>
								</td>
								<td>{s.status}</td>
								<td>{s.players.online ?? "—"}</td>
							</tr>
						))}
					</tbody>
				</table>
			) : (
				<div className="cards">
					{rows.map((s) => (
						<article
							className="server surface"
							data-state={s.status}
							key={s.id}
						>
							<Link href={`/instances/${s.id}`}>
								<Rack size={18} />
								<strong>{s.name}</strong>
							</Link>
							<span className="state">{s.status}</span>
							<small>
								{s.software} · {s.version}
							</small>
							<span>{s.players.online ?? "—"} players</span>
							{(
								[
									["CPU", s.resources.cpu_percent],
									[
										"RAM",
										s.resources.ram_used_bytes === null ||
										!s.resources.ram_allocated_bytes
											? null
											: (100 * s.resources.ram_used_bytes) /
												s.resources.ram_allocated_bytes,
									],
								] as const
							).map(([label, value]) => (
								<div key={label}>
									{label}{" "}
									{value === null ? (
										"— Not collected"
									) : (
										<>
											{Math.round(value)}%{" "}
											<meter
												max={100}
												value={Math.min(value, 100)}
												aria-label={label}
											/>
										</>
									)}
								</div>
							))}
							<div className="tools">
								<Link href={`/instances/${s.id}/console`}>Logs</Link>
								<Link href={`/instances/${s.id}/worlds`}>Backups</Link>
							</div>
						</article>
					))}
				</div>
			)}
		</>
	);
}
function Workspace({
	sampledAt,
	server: s,
	consoleOpen,
	playersOpen,
	section,
	refresh,
}: {
	sampledAt: number;
	server: Server;
	consoleOpen: boolean;
	playersOpen: boolean;
	section: string;
	refresh: () => Promise<unknown>;
}) {
	const [holding, setHolding] = useState(false);
	const [pending, ask] = useState(""),
		[busy, setBusy] = useState(false),
		[error, report] = useState(""),
		[copied, copy] = useState(false);
	const dialog = useRef<HTMLDialogElement>(null),
		timer = useRef<number | undefined>(undefined),
		lock = useRef(false);
	const cancel = useCallback(() => {
		setHolding(false);
		clearTimeout(timer.current);
		timer.current = undefined;
	}, []);
	useEffect(() => {
		if (s.pid === null) cancel();
		window.addEventListener("blur", cancel);
		return () => {
			cancel();
			window.removeEventListener("blur", cancel);
		};
	}, [cancel, s.pid]);
	useEffect(() => {
		if (pending)
			dialog.current
				?.querySelector<HTMLButtonElement>('button[type="button"]:last-child')
				?.focus();
	}, [pending]);
	const base = `/instances/${s.id}`,
		alive = s.pid !== null,
		crash = s.last_crash;
	async function act(action: string, countdown = 0) {
		if (lock.current) return;
		lock.current = true;
		setBusy(true);
		report("");
		ask("");
		dialog.current?.close();
		try {
			await submit(`/${s.id}/action`, {
				action,
				confirm: true,
				confirm_name: null,
				countdown_seconds: countdown,
				reason: "Owner request",
			});
		} catch {
			report(
				"Action rejected. Check server state, trusted Java path and server.jar.",
			);
		} finally {
			await refresh();
			lock.current = false;
			setBusy(false);
		}
	}
	function hold() {
		setHolding(true);
		if (timer.current === undefined)
			timer.current = window.setTimeout(() => void act("kill"), 1500);
	}
	const roster = useQuery({
		queryKey: ["roster", s.id, s.pid],
		enabled: !consoleOpen && s.capabilities.management_protocol,
		queryFn: async () => Roster.parse(await request(`/api${base}/players`)),
		refetchInterval: 2000,
		retry: false,
	});
	const live =
		s.capabilities.management_protocol && !roster.isError
			? roster.data
			: undefined;
	const r = s.resources;
	const metric = (n: number | null, unit = "") =>
		s.capabilities.deep_metrics_adapter && n !== null
			? (unit || n === s.game_metrics.tps ? n.toFixed(1) : String(n)) + unit
			: "— Not collected";
	return (
		<>
			<section className="server identity" data-state={s.status}>
				<h1>{s.name}</h1>
				<strong className="state">{s.status}</strong>
				<small>
					{s.software} · {s.version} · {s.exposure}
				</small>
				<button
					type="button"
					onClick={async (event) => {
						const chip = event.currentTarget;
						try {
							await navigator.clipboard.writeText(s.address);
						} catch {
							const range = document.createRange();
							range.selectNodeContents(chip.firstChild ?? chip);
							const sel = window.getSelection();
							sel?.removeAllRanges();
							sel?.addRange(range);
							return;
						}
						copy(true);
						setTimeout(() => copy(false), 1600);
					}}
				>
					{s.address}{" "}
					<span aria-live="polite" style={{ width: "7ch" }}>
						{copied ? "Copied" : "Copy"}
					</span>
				</button>
				<div className="tools power">
					{!alive && s.status !== "restarting" && (
						<button
							type="button"
							className="primary"
							disabled={busy}
							onClick={() => act("start")}
						>
							Start
						</button>
					)}
					{alive && (
						<>
							{" "}
							{(s.status === "starting" ? ["stop"] : ["restart", "stop"]).map(
								(a) => (
									<button
										type="button"
										disabled={
											busy || ["stopping", "restarting"].includes(s.status)
										}
										key={a}
										onClick={() => {
											ask(a);
											if (s.players.online !== 0) dialog.current?.showModal();
										}}
									>
										{a === "restart" ? "Restart" : "Stop"}
									</button>
								),
							)}
							<button
								type="button"
								disabled={busy}
								onClick={() => {
									ask("kill");
									dialog.current?.showModal();
								}}
							>
								Kill…
							</button>
							<small>Kill discards unsaved world changes.</small>
						</>
					)}
				</div>
				{pending && pending !== "kill" && s.players.online === 0 && (
					<div>
						<button type="button" onClick={() => act(pending)}>
							Confirm {pending}
						</button>
						<button type="button" onClick={() => ask("")}>
							Cancel
						</button>
					</div>
				)}
				<dialog onClose={() => ask("")} ref={dialog} onCancel={() => ask("")}>
					<form
						key={pending}
						onSubmit={(e) => {
							e.preventDefault();
							const f = new FormData(e.currentTarget);
							if (pending !== "kill" || f.get("name") === s.name)
								void act(pending, Number(f.get("delay")));
						}}
					>
						<h2>Confirm {pending}</h2>
						{pending === "kill" ? (
							<>
								<p>Unsaved world changes will be lost.</p>
								<button
									type="button"
									disabled={busy}
									className={holding ? "holding" : undefined}
									onPointerDown={(e) => {
										if (e.button === 0) hold();
									}}
									onPointerLeave={cancel}
									onPointerUp={cancel}
									onPointerCancel={cancel}
									onBlur={cancel}
									onKeyDown={(e) => {
										if ([" ", "Enter"].includes(e.key)) {
											e.preventDefault();
											if (!e.repeat) hold();
										}
									}}
									onKeyUp={cancel}
								>
									Hold Kill · 1.5s
								</button>
								<label>
									Type {s.name} to force exit
									<input name="name" autoComplete="off" required />
								</label>
							</>
						) : (
							<>
								<p>
									{s.players.online === null
										? "Player count unavailable"
										: `${s.players.online} online`}
								</p>
								<label>
									Countdown seconds
									<input
										type="number"
										min={0}
										max={300}
										defaultValue={s.software === "velocity" ? 0 : 30}
										disabled={s.software === "velocity"}
										name="delay"
										required
									/>
								</label>
							</>
						)}
						<button type="submit">Confirm {pending}</button>
						<button
							type="button"
							onClick={() => {
								ask("");
								dialog.current?.close();
							}}
						>
							Cancel
						</button>
					</form>
				</dialog>
				{error && <p role="alert">{error}</p>}
				{!alive && (
					<p>
						Stage a trusted server.jar in {s.id}/ before first start.{" "}
						{s.software === "velocity"
							? ""
							: "Review the Minecraft EULA separately."}
					</p>
				)}
				{s.headroom_warning && (
					<p role="alert">Allocated heaps exceed 21 GiB.</p>
				)}
			</section>
			<nav className="segments" aria-label="Instance tabs">
				<Link href="/instances">
					<Rack size={16} />
					Library
				</Link>
				<Link href={base}>
					<LayoutDashboard size={16} />
					Dashboard
				</Link>
				<Link href={`${base}/console`}>
					<Terminal size={16} />
					Console
				</Link>
				<Link href={`${base}/players`}>
					<Users size={16} />
					Players
				</Link>
				<Link href={`${base}/worlds`}>
					<Globe size={16} />
					Worlds
				</Link>
				<Link href={`${base}/mods`}>
					<Folder size={16} />
					Mods &amp; files
				</Link>
				<Link href={`${base}/settings`}>
					<Settings2 size={16} />
					Settings
				</Link>
			</nav>
			<Suspense fallback={<p>Loading workspace…</p>}>
				{section === "worlds" && (
					<Worlds
						base={`/api${base}`}
						name={s.name}
						offline={s.status === "offline"}
					/>
				)}
				{section === "mods" && <Mods base={`/api${base}`} />}
				{section === "settings" &&
					(s.software === "velocity" ? (
						<section className="server">
							<h2>Velocity settings</h2>
							<p>
								Locked proxy bind ·{" "}
								{s.exposure === "private" ? "127.0.0.1" : "0.0.0.0"}:
								{s.address.split(":").pop()}
							</p>
							<p>Configure routing in velocity.toml on the host.</p>
						</section>
					) : (
						<Settings isPublic={s.exposure === "public"} base={`/api${base}`} />
					))}
			</Suspense>
			{!section && (
				<>
					<div className="cards kpis">
						{Object.entries({
							Players: s.players.online ?? "—",
							Memory:
								r.ram_used_bytes === null
									? "—"
									: `${(r.ram_used_bytes / 1073741824).toFixed(1)} GiB`,
							CPU:
								r.cpu_percent === null ? "—" : `${r.cpu_percent.toFixed(0)}%`,
							Uptime: alive
								? `${Math.floor(s.uptime_seconds / 86400)}d ${String(Math.floor(s.uptime_seconds / 3600) % 24).padStart(2, "0")}h ${String(Math.floor(s.uptime_seconds / 60) % 60).padStart(2, "0")}m`
								: "—",
						}).map(([key, value]) => (
							<div key={key}>
								{key}
								<br />
								<strong>{value}</strong>
								{key === "Players" && <PlayerTrend data={live} />}
								{key === "CPU" && (
									<ProcessTrend
										key={s.pid ?? "idle"}
										label={key}
										unit="%"
										at={sampledAt}
										value={r.cpu_percent}
									/>
								)}
								{key === "Memory" && (
									<ProcessTrend
										key={s.pid ?? "idle"}
										label={key}
										unit="MiB"
										at={sampledAt}
										value={
											r.ram_used_bytes === null
												? null
												: r.ram_used_bytes / 1048576
										}
									/>
								)}
							</div>
						))}
					</div>
					{!s.capabilities.deep_metrics_adapter ? (
						<div className="surface device">
							Deep metrics unavailable · No adapter heartbeat
						</div>
					) : (
						<div className="cards engine">
							{Object.entries({
								TPS: metric(s.game_metrics.tps),
								MSPT: metric(s.game_metrics.mspt_avg, " ms"),
								"MSPT p95": metric(s.game_metrics.mspt_p95, " ms"),
								Chunks: metric(s.game_metrics.loaded_chunks),
								Entities: metric(s.game_metrics.entity_count),
							}).map(([key, value]) => (
								<div key={key}>
									{key}
									<br />
									<strong>{value}</strong>
								</div>
							))}
						</div>
					)}
				</>
			)}
			{playersOpen && (
				<Suspense fallback={<p>Loading players…</p>}>
					<Players
						base={`/api${base}`}
						data={live}
						refresh={() => void roster.refetch()}
					/>
				</Suspense>
			)}
			{crash && (
				<details open={s.status === "crashed"}>
					<summary>Last crash · {crash.crashed_at}</summary>
					<p>
						Exit {crash.exit_code ?? "—"} · Signal {crash.signal ?? "—"}
					</p>
					<pre>{crash.lines.join("\n")}</pre>
					<button
						type="button"
						onClick={() =>
							navigator.clipboard.writeText(JSON.stringify(crash, null, 2))
						}
					>
						Copy report
					</button>
					{s.status === "crashed" && (
						<button
							type="button"
							className="primary"
							disabled={busy}
							onClick={() => act("start")}
						>
							Restart
						</button>
					)}
				</details>
			)}
			{consoleOpen && (
				<Console
					id={s.id}
					enabled={["online", "degraded"].includes(s.status)}
				/>
			)}
		</>
	);
}
