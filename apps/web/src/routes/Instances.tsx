import { z } from "zod";
import { usePins, pin } from "../stores/pins";
import { useStream } from "../stores/telemetry";
import { limits, severity, tickSeverity, sustained } from "./readings";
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
	window.scrollTo(0, 0);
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
const creation = z
	.object({
		name: z
			.string()
			.trim()
			.min(1, "Enter a display name")
			.refine(
				(n) => new TextEncoder().encode(n).length <= 100,
				"Use at most 100 UTF-8 bytes",
			),
		id: z
			.string()
			.regex(
				/^[a-z0-9][a-z0-9_-]{0,62}$/,
				"Use 1–63 lowercase letters, digits, dashes or underscores. Start with a letter or digit.",
			),
		version: z
			.string()
			.trim()
			.min(1, "Enter the installed server version")
			.max(64),
		min: z.coerce.number().min(0.0625).max(64).multipleOf(0.0625),
		max: z.coerce.number().min(0.0625).max(64).multipleOf(0.0625),
		port: z.coerce.number().int().min(1024).max(65535),
	})
	.refine((v) => v.max >= v.min, {
		path: ["max"],
		message: "Maximum must cover minimum memory",
	});
function Library({ servers }: { servers: Server[] }) {
	const pins = usePins();
	const available = useStream((st) =>
		st.stale ? null : st.sample?.payload.memory.available_bytes,
	);
	const [heap, setHeap] = useState(2);
	const [issues, setIssues] = useState<Record<string, string>>({});
	const [starting, start] = useState("");
	function validate(form: HTMLFormElement, field?: string) {
		const f = new FormData(form);
		const result = creation.safeParse(Object.fromEntries(f));
		const problems: Record<string, string> = {};
		if (!result.success)
			for (const issue of result.error.issues)
				problems[String(issue.path[0])] = issue.message;
		if (servers.some((i) => i.id === f.get("id")))
			problems.id = "Instance ID already exists";
		if (servers.some((i) => i.address.endsWith(":" + Number(f.get("port")))))
			problems.port = "Port is assigned to another instance";
		setIssues((prev) =>
			field ? { ...prev, [field]: problems[field] ?? "" } : problems,
		);
		if (!field && Object.keys(problems).length)
			form
				.querySelector<HTMLElement>(`[name="${Object.keys(problems)[0]}"]`)
				?.focus();
		return !Object.keys(problems).length;
	}
	const modal = useRef<HTMLDialogElement>(null);
	const [restart, setRestart] = useState(false);
	const [search, find] = useState(""),
		[filter, setFilter] = useState(""),
		[sort, order] = useState<"name" | "status">("status"),
		[dense, toggle] = useState(
			() => localStorage.getItem("fleet-view") === "table",
		),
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
				"online",
				"offline",
			];
			return (
				(sort === "status"
					? priority.indexOf(a.status) - priority.indexOf(b.status)
					: 0) || a.name.localeCompare(b.name)
			);
		});
	return (
		<>
			<p className="summary">
				{servers.length} instances ·{" "}
				{servers.filter((i) => i.status === "online").length} online ·{" "}
				{servers.filter((i) => i.status === "offline").length} offline ·{" "}
				{servers.filter((i) => i.status === "crashed").length} crashed
			</p>
			{servers
				.filter((i) => i.status === "crashed")
				.map((i) => (
					<section key={i.id} className="server" data-state="crashed">
						<strong>{i.name} crashed</strong>
						<div className="tools">
							<button
								type="button"
								className="primary"
								disabled={!!starting}
								onClick={async () => {
									start(i.id);
									report("");
									try {
										await submit(`/${i.id}/action`, {
											action: "start",
											confirm: true,
											confirm_name: null,
											countdown_seconds: 0,
											reason: "Owner request",
										});
										go(`/instances/${i.id}`);
									} catch {
										report("Start rejected. Check the server configuration.");
									} finally {
										start("");
									}
								}}
							>
								Start {i.name}
							</button>
							<Link href={`/instances/${i.id}/console`}>View log</Link>
						</div>
					</section>
				))}
			{error && !modal.current?.open && <p role="alert">{error}</p>}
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
				<button
					type="button"
					onClick={() => {
						localStorage.setItem("fleet-view", dense ? "cards" : "table");
						toggle(!dense);
					}}
				>
					{dense ? "Fleet rows" : "Table"}
				</button>
				<button
					type="button"
					className="primary"
					onClick={() => {
						modal.current?.showModal();
						modal.current?.querySelector<HTMLInputElement>("input")?.focus();
					}}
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
					noValidate
					onBlur={(e) => {
						if (e.target instanceof HTMLInputElement)
							validate(e.currentTarget, e.target.name);
					}}
					onSubmit={async (e) => {
						e.preventDefault();
						if (busy) return;
						const f = new FormData(e.currentTarget);
						if (!validate(e.currentTarget)) return;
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
						<input
							aria-describedby="error-name"
							aria-invalid={!!issues.name}
							name="name"
							required
							maxLength={100}
						/>
						<small id="error-name" className="fieldError">
							{issues.name}
						</small>
					</label>
					<label>
						Instance ID
						<input
							aria-describedby="error-id"
							aria-invalid={!!issues.id}
							name="id"
							required
							pattern="[a-z0-9][a-z0-9_\-]{0,62}"
						/>
						<small id="error-id" className="fieldError">
							{issues.id}
						</small>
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
						<input
							aria-describedby="error-version"
							aria-invalid={!!issues.version}
							name="version"
							required
							placeholder="1.21.11"
						/>
						<small>
							Management available on compatible 1.21.9+ and 26.x servers
						</small>
						<small id="error-version" className="fieldError">
							{issues.version}
						</small>
					</label>
					<label>
						Port
						<span className="unit">
							<input
								type="number"
								aria-describedby="error-port"
								aria-invalid={!!issues.port}
								name="port"
								min={1024}
								max={65535}
								defaultValue={25565}
								required
							/>
							TCP
						</span>
						<small id="error-port" className="fieldError">
							{issues.port}
						</small>
					</label>
					<label>
						Minimum memory
						<span className="unit">
							<input
								type="number"
								aria-describedby="error-min"
								aria-invalid={!!issues.min}
								name="min"
								min={0.0625}
								step={0.0625}
								defaultValue={0.5}
								required
							/>
							GiB
						</span>
						<small id="error-min" className="fieldError">
							{issues.min}
						</small>
					</label>
					<label>
						Maximum memory
						<span className="unit">
							<input
								type="number"
								onChange={(e) => setHeap(e.target.valueAsNumber)}
								aria-describedby="error-max"
								aria-invalid={!!issues.max}
								name="max"
								min={0.0625}
								step={0.0625}
								defaultValue={2}
								required
							/>
							GiB
						</span>
						<small id="error-max" className="fieldError">
							{issues.max}
						</small>
					</label>
					{available != null && Number.isFinite(heap) && (
						<p className="budget">
							{(available / 2 ** 30).toFixed(1)} GiB currently available ·
							reserve 3 GiB for the host.
							{heap + 3 > available / 2 ** 30 && (
								<strong role="alert">
									{" "}
									Warning: heap plus reserve exceeds available RAM.
								</strong>
							)}
						</p>
					)}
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
				<div className="cards fleet-rows numeric">
					{rows.map((s) => (
						<article
							className="server fleet-row"
							data-state={s.status}
							key={s.id}
						>
							<Link href={`/instances/${s.id}`} className="fleet-name">
								<span>
									<Rack size={16} />
									<strong>{s.name}</strong>
								</span>
								<small>
									{s.software} · {s.version} · {s.exposure} · TCP{" "}
									{s.address.split(":").pop()}
								</small>
							</Link>
							<span className="state">{s.status}</span>
							<div>
								<small>Players</small>
								{s.players.online ?? "—"} / {s.players.max ?? "—"}
							</div>
							<div>
								<small>CPU · per core</small>
								{s.resources.cpu_percent === null ? (
									"Not collected"
								) : (
									<>
										{s.resources.cpu_percent.toFixed(0)}%{" "}
										<meter
											aria-label="CPU utilization, one core scale"
											max={100}
											value={Math.min(100, s.resources.cpu_percent)}
										/>
									</>
								)}
							</div>
							<div>
								<small>Process RSS</small>
								{s.resources.ram_used_bytes === null
									? "Not collected"
									: `${(s.resources.ram_used_bytes / 2 ** 30).toFixed(1)} GiB`}
								<small>
									Heap limit ·{" "}
									{(s.resources.ram_allocated_bytes / 2 ** 30).toFixed(1)} GiB
								</small>
							</div>
							<div className="tools">
								<Link href={`/instances/${s.id}/console`}>Logs</Link>
								<Link href={`/instances/${s.id}/worlds`}>Backups</Link>
								<button
									type="button"
									aria-label={`${pins.includes(s.id) ? "Unpin" : "Pin"} ${s.name}`}
									aria-pressed={pins.includes(s.id)}
									onClick={() => pin(s.id)}
								>
									{pins.includes(s.id) ? "Unpin" : "Pin"}
								</button>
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
		if (s.pid === null || pending !== "kill") cancel();
		window.addEventListener("blur", cancel);
		return () => {
			cancel();
			window.removeEventListener("blur", cancel);
		};
	}, [cancel, s.pid, pending]);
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
		if (pending !== "kill" || !dialog.current?.open || !alive || busy) return;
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
	const tabs = useRef<HTMLElement>(null);
	useEffect(() => {
		const nav = tabs.current;
		const current = Array.from(nav?.querySelectorAll("a") ?? []).find((link) => link.pathname === (section ? base + "/" + section : base));
		if (nav && current && nav.scrollWidth > nav.clientWidth)
			nav.scrollLeft += current.getBoundingClientRect().left - nav.getBoundingClientRect().left;
	}, [section, base]);
	const more = useRef<HTMLDialogElement>(null);
	const cores = useStream((st) =>
		st.stale ? null : st.sample?.payload.cpu.core_count,
	);
	const level = severity(r.cpu_percent, ...limits.cpu);
	const [cpu, setCpu] = useState({ from: sampledAt, last: sampledAt, level });
	useEffect(() => {
		setCpu((old) => sustained(old, sampledAt, level));
	}, [sampledAt, level]);
	const memory = severity(
		r.ram_used_bytes === null || !r.ram_allocated_bytes
			? null
			: (100 * r.ram_used_bytes) / r.ram_allocated_bytes,
		...limits.memory,
	);
	const [last, remember] = useState<{
		pid: number | null;
		at: number;
		metrics: Server["game_metrics"];
	}>();
	useEffect(() => {
		if (s.capabilities.deep_metrics_adapter)
			remember({ pid: s.pid, at: sampledAt, metrics: s.game_metrics });
		else if (!s.pid) remember(undefined);
	}, [sampledAt, s.capabilities.deep_metrics_adapter, s.game_metrics, s.pid]);
	const stale =
		!s.capabilities.deep_metrics_adapter && last && last.pid === s.pid && alive
			? last
			: undefined;
	const values = stale?.metrics ?? s.game_metrics;

	const game: Record<string, number | null> = {
		TPS: values.tps,
		MSPT: values.mspt_avg,
		"MSPT p95": values.mspt_p95,
		Chunks: values.loaded_chunks,
		Entities: values.entity_count,
	};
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
				<div className="tools power desktopPower">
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
				<div className={consoleOpen ? "mobilePower" : "quick"}>
					{!consoleOpen && (
						<>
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
							{["online", "degraded"].includes(s.status) && (
								<button
									type="button"
									disabled={busy}
									onClick={() => {
										ask("restart");
										dialog.current?.showModal();
									}}
								>
									Restart
								</button>
							)}
							{["starting", "stopping", "restarting"].includes(s.status) && (
								<span>{s.status}</span>
							)}
							<Link href={base + "/console"}>
								{s.status === "crashed" ? "Crash log" : "Console"}
							</Link>
							{section !== "worlds" && s.status === "online" && (
								<Link href={base + "/worlds"}>Back up</Link>
							)}
						</>
					)}
					<button type="button" onClick={() => more.current?.showModal()}>
						{consoleOpen ? "Power & sections" : "Sections"}
					</button>
				</div>
				<dialog className="sheet" ref={more} aria-label="Instance sections">
					<h2>{s.name}</h2>
					<button type="button" onClick={() => more.current?.close()}>
						Close
					</button>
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
								type="button"
								key={t}
								onClick={() => {
									more.current?.close();
									go(base + (t === "Dashboard" ? "" : "/" + t.toLowerCase()));
								}}
							>
								{t === "Mods" ? "Mods & files" : t}
							</button>
						))}
					</div>
					{consoleOpen && !alive && s.status !== "restarting" && (
						<button
							type="button"
							disabled={busy}
							onClick={() => {
								more.current?.close();
								void act("start");
							}}
						>
							Start
						</button>
					)}
					{alive && (
						<fieldset>
							<legend>Power · unsaved changes may be lost</legend>
							{["restart", "stop", "kill"]
								.filter(
									(a) =>
										a === "kill" ||
										(!["stopping", "restarting"].includes(s.status) &&
											(a !== "restart" || s.status !== "starting")),
								)
								.map((a) => (
									<button
										key={a}
										type="button"
										disabled={busy}
										onClick={() => {
											more.current?.close();
											ask(a);
											dialog.current?.showModal();
										}}
									>
										{a === "kill"
											? "Kill…"
											: a === "restart"
												? "Restart"
												: "Stop"}
									</button>
								))}
						</fieldset>
					)}
				</dialog>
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
			<nav ref={tabs} className="segments" aria-label="Instance tabs">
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
					<h2>Live</h2>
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
								{key === "Memory" && (
									<small>
										Process RSS · {(r.ram_allocated_bytes / 2 ** 30).toFixed(1)}{" "}
										GiB heap limit <b data-severity={memory}>{memory}</b>
									</small>
								)}
								{key === "CPU" && (
									<small>
										100% per core{cores ? ` · ${cores} cores` : ""}{" "}
										<b data-severity={cpu.level}>
											{cpu.last - cpu.from >= limits.duration ? cpu.level : ""}
										</b>
									</small>
								)}
								{key === "Uptime" && !alive && <small>Stopped</small>}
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
					<h2>Game engine</h2>
					{!s.capabilities.deep_metrics_adapter && !stale ? (
						<div className="surface device">
							Deep metrics unavailable ·{" "}
							{alive
								? "No adapter heartbeat"
								: "Start the server to collect metrics."}
						</div>
					) : (
						<>
							{stale && (
								<output>
									Last observed {Math.floor((sampledAt - stale.at) / 1000)}s ago
									· adapter stale
								</output>
							)}
							<div className="cards engine" data-stale={!!stale}>
								{Object.entries(game).map(([key, n]) => {
									const status = stale
										? ""
										: tickSeverity(key, n, values.configured_tick_rate);
									return (
										<div key={key}>
											{key}
											<br />
											<strong>
												{n === null
													? "—"
													: key.startsWith("MSPT")
														? n.toFixed(1) + " ms"
														: key === "TPS"
															? n.toFixed(1)
															: n}
											</strong>
											<small data-severity={status}>
												{n === null ? "Not collected" : status}
											</small>
										</div>
									);
								})}
							</div>
						</>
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
					key={s.id}
					id={s.id}
					enabled={["online", "degraded"].includes(s.status)}
				/>
			)}
		</>
	);
}
