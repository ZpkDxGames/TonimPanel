import { Select } from "../components/primitives/Select";
import { trapTab } from "../components/primitives/focus";
import {
	powerAllowed,
	type PowerIntent,
} from "../components/primitives/CommandPalette";
import { z } from "zod";
import { usePins, pin } from "../stores/pins";
import { useStream } from "../stores/telemetry";
import { limits, severity, sustained } from "./readings";
import {
	LayoutDashboard,
	Terminal,
	Users,
	Globe,
	Folder,
	Settings2,
	Power,
	RotateCw,
	OctagonX,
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
import { FleetDeck } from "../fleet/FleetDeck";
import { InstanceDeck } from "../instance/InstanceDeck";
import { InstanceHeader } from "../instance/InstanceHeader";
import "./instances.css";

const Worlds = lazy(() => import("./Worlds"));
const Mods = lazy(() => import("./Mods"));
const Settings = lazy(() => import("./Settings"));
const Players = lazy(() => import("./Players"));
type Server = ReturnType<typeof ApiInstanceSummary.parse>;
const desktopPowerActions = {
	restart: { label: "Restart", Icon: RotateCw },
	stop: { label: "Stop", Icon: Power },
	kill: { label: "Kill…", Icon: OctagonX },
} as const;

function DesktopPowerButton({
	action,
	disabled,
	onClick,
}: {
	action: keyof typeof desktopPowerActions;
	disabled: boolean;
	onClick: () => void;
}) {
	const { label, Icon } = desktopPowerActions[action];
	const [dismissed, setDismissed] = useState(false);
	return (
		<span className="power-icon" data-action={action}>
			<button
				type="button"
				className="power-icon-button"
				aria-label={label}
				disabled={disabled}
				onClick={onClick}
				onBlur={() => setDismissed(false)}
				onMouseEnter={() => setDismissed(false)}
				onKeyDown={(event) => {
					if (event.key === "Escape") setDismissed(true);
				}}
			>
				<Icon size={18} aria-hidden="true" />
			</button>
			{!dismissed && (
				<span className="power-icon-tooltip" aria-hidden="true">
					{label}
				</span>
			)}
		</span>
	);
}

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
export default function Instances({
	path,
	powerIntent,
	consumePowerIntent,
}: {
	path: string;
	powerIntent?: PowerIntent;
	consumePowerIntent: () => void;
}) {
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
	if (id && query.isError)
		return (
			<p role="alert">
				Instance state unavailable. Check daemon configuration and session.{" "}
				<button type="button" onClick={() => query.refetch()}>
					Retry
				</button>
			</p>
		);
	if (id && !query.data) return <p>Reading instances…</p>;
	return (
		<div className="fleet">
			{id && query.data?.[0] ? (
				<Workspace
					key={id}
					sampledAt={query.dataUpdatedAt}
					powerIntent={powerIntent}
					consumePowerIntent={consumePowerIntent}
					server={query.data[0]}
					consoleOpen={tab === "console"}
					playersOpen={tab === "players"}
					section={tab ?? ""}
					refresh={() => query.refetch()}
				/>
			) : (
				<Library
					servers={query.data}
					isLoading={query.isPending}
					isError={query.isError}
					sampledAt={query.dataUpdatedAt}
					onRetry={() => void query.refetch()}
				/>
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
function Library({
	servers: list,
	isLoading,
	isError,
	sampledAt,
	onRetry,
}: {
	servers: Server[] | undefined;
	isLoading: boolean;
	isError: boolean;
	sampledAt: number;
	onRetry: () => void;
}) {
	const servers = list ?? [];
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
		if (servers.some((i) => i.address.endsWith(`:${Number(f.get("port"))}`)))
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
	async function startInstance(instanceId: string) {
		start(instanceId);
		report("");
		try {
			await submit(`/${instanceId}/action`, {
				action: "start",
				confirm: true,
				confirm_name: null,
				countdown_seconds: 0,
				reason: "Owner request",
			});
			go(`/instances/${instanceId}`);
		} catch {
			report("Start rejected. Check the server configuration.");
		} finally {
			start("");
		}
	}
	function openCreationModal() {
		modal.current?.showModal();
		modal.current?.querySelector<HTMLInputElement>("input")?.focus();
	}
	return (
		<>
			<FleetDeck
				servers={list}
				rows={rows}
				isLoading={isLoading}
				isStaleError={isError && list !== undefined}
				isErrorWithoutData={isError && list === undefined}
				sampledAt={sampledAt}
				search={search}
				filter={filter}
				sort={sort}
				dense={dense}
				pins={pins}
				startingId={starting}
				errorMessage={error && !modal.current?.open ? error : ""}
				onSearch={find}
				onFilter={setFilter}
				onSort={order}
				onToggleDense={() => {
					localStorage.setItem("fleet-view", dense ? "cards" : "table");
					toggle(!dense);
				}}
				onOpenNew={openCreationModal}
				onStartInstance={(instanceId) => void startInstance(instanceId)}
				onTogglePin={pin}
				onRetryList={onRetry}
				NavLink={Link}
			/>
			<dialog
				ref={modal}
				aria-modal="true"
				onKeyDown={trapTab}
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
					<label htmlFor="java-software">
						Java software
						<Select
							id="java-software"
							name="software"
							label="Java software"
							defaultValue="vanilla"
							disabled={busy}
							options={[
								"vanilla",
								"paper",
								"velocity",
								"fabric",
								"neoforge",
							].map((value) => ({ value, label: value }))}
						/>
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
		</>
	);
}
function Workspace({
	powerIntent,
	consumePowerIntent,
	sampledAt,
	server: s,
	consoleOpen,
	playersOpen,
	section,
	refresh,
}: {
	powerIntent?: PowerIntent;
	consumePowerIntent: () => void;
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
		identityRef = useRef<HTMLElement>(null),
		timer = useRef<number | undefined>(undefined),
		lock = useRef(false);
	useEffect(() => {
		if (!consoleOpen) return;
		const el = identityRef.current;
		const fleetEl = el?.closest<HTMLElement>(".fleet");
		if (!el || !fleetEl) return;
		const headerEl = document.querySelector<HTMLElement>(".workspace > header");
		const sync = () => {
			const headerH = headerEl
				? Math.ceil(headerEl.getBoundingClientRect().height)
				: 0;
			const identityH =
				getComputedStyle(el).position === "sticky"
					? Math.ceil(el.getBoundingClientRect().height)
					: 0;
			fleetEl.style.setProperty("--header-offset", `${headerH}px`);
			fleetEl.style.setProperty(
				"--console-sticky-top",
				`${headerH + identityH}px`,
			);
		};
		sync();
		const ro = new ResizeObserver(sync);
		ro.observe(el);
		if (headerEl) ro.observe(headerEl);
		window.addEventListener("resize", sync);
		return () => {
			ro.disconnect();
			window.removeEventListener("resize", sync);
			fleetEl.style.removeProperty("--header-offset");
			fleetEl.style.removeProperty("--console-sticky-top");
		};
	}, [consoleOpen]);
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
	useEffect(() => {
		if (!powerIntent || powerIntent.id !== s.id) return;
		if (Date.now() - powerIntent.issuedAt > 5000) {
			consumePowerIntent();
			report("Power review expired. Open the command again.");
			return;
		}
		if (Date.now() - sampledAt > 3500) return;
		consumePowerIntent();
		if (busy || !powerAllowed(s.pid, s.status, powerIntent.action)) {
			report("Power action unavailable for current server state.");
			return;
		}
		ask(powerIntent.action);
		dialog.current?.showModal();
	}, [powerIntent, s.id, s.pid, s.status, sampledAt, busy, consumePowerIntent]);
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
		if (!nav) return;
		const current = Array.from(nav.querySelectorAll("a")).find(
			(link) => link.pathname === (section ? `${base}/${section}` : base),
		);
		if (!current) return;
		function measure() {
			if (!nav || !current) return;
			nav.style.setProperty("--tab-x", `${current.offsetLeft}px`);
			nav.style.setProperty("--tab-w", `${current.offsetWidth}px`);
		}
		if (nav.scrollWidth > nav.clientWidth)
			nav.scrollLeft +=
				current.getBoundingClientRect().left - nav.getBoundingClientRect().left;
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(nav);
		observer.observe(current);
		return () => observer.disconnect();
	}, [section, base]);
	const more = useRef<HTMLDialogElement>(null);
	const cores = useStream((st) => st.sample?.payload.cpu.core_count);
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
	const sustainedCpu = cpu.last - cpu.from >= limits.duration ? cpu.level : "";

	const addressButton = (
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
	);

	const desktopPower = (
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
					{(s.status === "starting"
						? (["stop"] as const)
						: (["restart", "stop"] as const)
					).map((action) => (
						<DesktopPowerButton
							key={action}
							action={action}
							disabled={busy || ["stopping", "restarting"].includes(s.status)}
							onClick={() => {
								ask(action);
								if (s.players.online !== 0) dialog.current?.showModal();
							}}
						/>
					))}
					<DesktopPowerButton
						action="kill"
						disabled={busy}
						onClick={() => {
							ask("kill");
							dialog.current?.showModal();
						}}
					/>
					<small>Force kill discards unsaved world changes.</small>
				</>
			)}
		</div>
	);

	const mobileQuick = (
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
					<Link href={`${base}/console`}>
						{s.status === "crashed" ? "Crash log" : "Console"}
					</Link>
					{section !== "worlds" && s.status === "online" && (
						<Link href={`${base}/worlds`}>Back up</Link>
					)}
				</>
			)}
			<button type="button" onClick={() => more.current?.showModal()}>
				{consoleOpen ? "Power & sections" : "Sections"}
			</button>
		</div>
	);

	const sectionsSheet = (
		<dialog className="sheet" ref={more} aria-label="Instance sections">
			<h2>{s.name}</h2>
			<button type="button" onClick={() => more.current?.close()}>
				Close
			</button>
			<div className="tiles">
				{["Dashboard", "Console", "Players", "Worlds", "Mods", "Settings"].map(
					(t) => (
						<button
							type="button"
							key={t}
							onClick={() => {
								more.current?.close();
								go(`${base}${t === "Dashboard" ? "" : `/${t.toLowerCase()}`}`);
							}}
						>
							{t === "Mods" ? "Mods & files" : t}
						</button>
					),
				)}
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
								{a === "kill" ? "Kill…" : a === "restart" ? "Restart" : "Stop"}
							</button>
						))}
				</fieldset>
			)}
		</dialog>
	);

	const inlineConfirm =
		pending && pending !== "kill" && s.players.online === 0 ? (
			<div>
				<span className="confirm-target">{`${s.name} · 0 online`}</span>
				<button type="button" onClick={() => act(pending)}>
					Confirm {pending}
				</button>
				<button type="button" onClick={() => ask("")}>
					Cancel
				</button>
			</div>
		) : null;

	const confirmDialog = (
		<dialog
			className="power-confirm"
			onKeyDown={trapTab}
			aria-modal="true"
			aria-label={pending ? `Confirm ${pending} · ${s.name}` : "Confirm action"}
			data-power-action={pending}
			onClose={() => ask("")}
			ref={dialog}
			onCancel={() => ask("")}
		>
			<form
				key={pending}
				onSubmit={(e) => {
					e.preventDefault();
					const f = new FormData(e.currentTarget);
					if (pending !== "kill" || f.get("name") === s.name)
						void act(pending, Number(f.get("delay")));
				}}
			>
				<div className="power-confirm-heading">
					<span className="notice-icon">
						<Power size={23} aria-hidden="true" />
					</span>
					<div>
						<small>POWER ACTION</small>
						<h2>
							{pending ? `Confirm ${pending} · ${s.name}` : "Confirm action"}
						</h2>
					</div>
				</div>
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
	);

	const tabsNav = (
		<nav
			ref={tabs}
			className="segments tp-instance-tabs"
			aria-label="Instance tabs"
		>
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
				Worlds &amp; backups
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
	);

	const crashDetails = crash ? (
		<details open={Boolean(section) && s.status === "crashed"}>
			<summary>
				Last crash
				{!section && crash.exit_code !== null
					? ` · Exit ${crash.exit_code}`
					: ""}{" "}
				· {crash.crashed_at}
			</summary>
			<p>
				{section ? `Exit ${crash.exit_code ?? "—"} · ` : ""}Signal{" "}
				{crash.signal ?? "—"}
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
	) : null;

	if (!section) {
		return (
			<InstanceDeck
				server={s}
				sampledAt={sampledAt}
				liveRoster={live}
				cores={cores}
				memorySeverity={memory}
				cpuSustainedSeverity={sustainedCpu}
				staleAdapter={stale}
				errorMessage={error}
				addressSlot={addressButton}
				desktopPowerSlot={desktopPower}
				inlineConfirmSlot={inlineConfirm}
				mobileQuickSlot={mobileQuick}
				sectionsSheetSlot={sectionsSheet}
				confirmDialogSlot={confirmDialog}
				tabsSlot={tabsNav}
				crashSlot={crashDetails}
				identityRef={identityRef}
				NavLink={Link}
			/>
		);
	}

	return (
		<>
			<InstanceHeader
				server={s}
				section={section}
				errorMessage={error}
				addressSlot={addressButton}
				desktopPowerSlot={desktopPower}
				inlineConfirmSlot={inlineConfirm}
				mobileQuickSlot={mobileQuick}
				sectionsSheetSlot={sectionsSheet}
				confirmDialogSlot={confirmDialog}
				tabsSlot={tabsNav}
				identityRef={identityRef}
				NavLink={Link}
			/>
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
			{playersOpen && (
				<Suspense fallback={<p>Loading players…</p>}>
					<Players
						base={`/api${base}`}
						data={live}
						refresh={() => void roster.refetch()}
					/>
				</Suspense>
			)}
			{crashDetails}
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
