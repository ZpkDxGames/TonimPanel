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
	void request("/api/auth/activity", { method: "POST" }).catch(() => undefined);
}
function Link(
	props: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string },
) {
	return (
		<a
			{...props}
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
	const [search, find] = useState(""),
		[filter, setFilter] = useState(""),
		[sort, order] = useState<"name" | "status">("name"),
		[dense, toggle] = useState(false),
		[error, report] = useState(""),
		[busy, setBusy] = useState(false);
	const rows = servers
		.filter(
			(s) =>
				(!filter || s.status === filter) &&
				s.name.toLowerCase().includes(search.toLowerCase()),
		)
		.sort((a, b) => a[sort].localeCompare(b[sort]));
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
					aria-label="Sort"
					onChange={(e) => order(e.target.value === "name" ? "name" : "status")}
				>
					<option value="name">Name</option>
					<option value="status">Status</option>
				</select>
				<button type="button" onClick={() => toggle(!dense)}>
					{dense ? "Cards" : "Table"}
				</button>
			</div>
			<details>
				<summary>Create instance</summary>
				<form
					className="tools"
					onSubmit={async (e) => {
						e.preventDefault();
						if (busy) return;
						const f = new FormData(e.currentTarget);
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
									min_ram_mb: Number(f.get("min")),
									max_ram_mb: Number(f.get("max")),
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
						<input
							type="number"
							name="port"
							min={1024}
							max={65535}
							defaultValue={25565}
							required
						/>
					</label>
					<label>
						Min MiB
						<input
							type="number"
							name="min"
							min={64}
							defaultValue={512}
							required
						/>
					</label>
					<label>
						Max MiB
						<input
							type="number"
							name="max"
							min={64}
							defaultValue={2048}
							required
						/>
					</label>
					<label>
						Exposure
						<select name="exposure">
							<option>private</option>
							<option value="public">
								public · anyone reaching this host on the selected port
							</option>
						</select>
					</label>
					<label>
						<input type="checkbox" name="restart" /> Auto restart
					</label>
					<button type="submit" disabled={busy}>
						Create directory
					</button>
				</form>
				{error && <p role="alert">{error}</p>}
			</details>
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
						<Link
							className="server"
							data-state={s.status}
							key={s.id}
							href={`/instances/${s.id}`}
						>
							<strong>{s.name}</strong>
							<span>{s.status}</span>
							<small>
								{s.software} · {s.version} · {s.players.online ?? "—"} players
							</small>
						</Link>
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
				?.querySelector<HTMLButtonElement>('button[type="button"]')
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
			? String(n) + unit
			: "— Not collected";
	return (
		<>
			<div className="tools">
				<Link href="/instances">Library</Link>
				<Link href={base}>Dashboard</Link>
				<Link href={`${base}/console`}>Console</Link>
				<Link href={`${base}/players`}>Players</Link>
				<Link href={`${base}/worlds`}>Worlds</Link>
				<Link href={`${base}/mods`}>Mods &amp; files</Link>
				<Link href={`${base}/settings`}>Settings</Link>
			</div>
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
			<section className="server" data-state={s.status}>
				<h2>{s.name}</h2>
				<strong>{s.status}</strong>
				<button
					type="button"
					onClick={async () => {
						await navigator.clipboard.writeText(s.address);
						copy(true);
						setTimeout(() => copy(false), 1600);
					}}
				>
					{s.address}{" "}
					<span aria-live="polite" style={{ width: "7ch" }}>
						{copied ? "Copied" : "Copy"}
					</span>
				</button>
				<div className="tools">
					{!alive && s.status !== "restarting" && (
						<button type="button" disabled={busy} onClick={() => act("start")}>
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
							<button
								type="button"
								disabled={busy}
								onClick={() => {
									ask("kill");
									dialog.current?.showModal();
								}}
							>
								Type to kill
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
							<label>
								Type {s.name} to force exit
								<input name="name" autoComplete="off" required />
							</label>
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
			<div className="cards kpis">
				{Object.entries({
					Players: s.players.online ?? "—",
					Memory:
						r.ram_used_bytes === null
							? "—"
							: `${Math.round(r.ram_used_bytes / 1048576)} MiB`,
					CPU: r.cpu_percent === null ? "—" : `${r.cpu_percent.toFixed(1)}%`,
					Uptime: alive ? `${s.uptime_seconds}s` : "—",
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
						{key === "Players" && !consoleOpen && <PlayerTrend data={live} />}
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
									r.ram_used_bytes === null ? null : r.ram_used_bytes / 1048576
								}
							/>
						)}
					</div>
				))}
			</div>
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
						<button type="button" disabled={busy} onClick={() => act("start")}>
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
