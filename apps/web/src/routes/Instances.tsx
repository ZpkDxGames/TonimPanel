import { go } from "../components/Link";
import { Select } from "../components/primitives/Select";
import { trapTab } from "../components/primitives/focus";
import type { PowerIntent } from "../components/primitives/CommandPalette";
import { z } from "zod";
import { usePins, pin } from "../stores/pins";
import { useStream } from "../stores/telemetry";

import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { RequestError, request } from "../api/request";
import { ApiInstanceList, ApiInstanceSummary, Roster } from "../contracts";
const Console = lazy(() => import("./Console"));
import { FleetDeck } from "../fleet/FleetDeck";
import { InstanceDeck } from "../instance/InstanceDeck";
import { InstanceHeader } from "../instance/InstanceHeader";
import "./instances.css";

const Worlds = lazy(() => import("./Worlds"));
const Mods = lazy(() => import("./Mods"));
const Settings = lazy(() => import("./Settings"));
const RulesView = lazy(() =>
	import("./Players").then((m) => ({ default: m.GameRules })),
);
const Players = lazy(() => import("./Players"));
type Server = ReturnType<typeof ApiInstanceSummary.parse>;
export async function submit(path: string, body: unknown) {
	return request(`/api/instances${path}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
}
export default function Instances({
	inventoryServer,
	inventoryAt,
	path,
	powerIntent,
	consumePowerIntent,
}: {
	path: string;
	inventoryServer?: Server;
	inventoryAt: number;
	powerIntent?: PowerIntent;
	consumePowerIntent: () => void;
}) {
	const [, , id, tab] = path.split("/");
	// Only the requested server can populate a dashboard while its own GET is in flight.
	// Keep the original timestamp and withhold actions until the detail response.
	const preview =
		(!tab || tab === "dashboard") &&
		inventoryServer &&
		inventoryServer.id === id &&
		Date.now() - inventoryAt <= 5000
			? inventoryServer
			: undefined;
	const query = useQuery({
		placeholderData: preview ? [preview] : undefined,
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
	// A transient read failure must not dispose the only copy of an edit or command.
	const retained =
		!!id &&
		query.isError &&
		query.data?.[0]?.id === id &&
		(tab === "settings" || tab === "mods" || tab === "console") &&
		!(query.error instanceof RequestError && query.error.status < 500);
	if (
		id &&
		((query.isError && !retained) || (query.data && query.data[0]?.id !== id))
	)
		return (
			<p role="alert">
				Instance state unavailable. Check daemon configuration and session.{" "}
				<button type="button" onClick={() => query.refetch()}>
					Retry
				</button>
			</p>
		);
	if (id && !query.data)
		return (
			<div aria-busy="true" className="tp-skeleton">
				Reading instance…
			</div>
		);
	return (
		<div className="fleet">
			{id && query.data?.[0] ? (
				<Workspace
					retained={retained}
					retry={() => void query.refetch()}
					key={id}
					checking={query.isPlaceholderData}
					sampledAt={
						query.isPlaceholderData ? inventoryAt : query.dataUpdatedAt
					}
					powerIntent={powerIntent}
					consumePowerIntent={consumePowerIntent}
					server={query.data[0]}
					consoleOpen={tab === "console"}
					playersOpen={tab === "players"}
					section={tab === "dashboard" ? "" : (tab ?? "")}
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
	const [discard, setDiscard] = useState(false);
	const dirty = useRef(false);
	const [software, setSoftware] = useState("vanilla");
	const [restart, setRestart] = useState(false);
	const [search, find] = useState(""),
		[filter, setFilter] = useState(""),
		[sort, order] = useState<"name" | "status">("status"),
		[dense, toggle] = useState(
			() => localStorage.getItem("fleet-view") === "table",
		),
		[error, report] = useState(""),
		[busy, setBusy] = useState(false);
	async function startInstance(instanceId: string) {
		const row = servers.find((s) => s.id === instanceId);
		if (
			starting ||
			isError ||
			!row ||
			row.pid !== null ||
			!["offline", "crashed"].includes(row.status) ||
			location.pathname !== "/instances"
		)
			return;
		if (!navigator.onLine || Date.now() - sampledAt > 3500) {
			report("Refresh the inventory before starting a server.");
			return;
		}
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
			if (location.pathname === "/instances") go(`/instances/${instanceId}`);
		} catch {
			report("Start rejected. Check the server configuration.");
		} finally {
			start("");
		}
	}
	function openCreationModal() {
		report("");
		setDiscard(false);
		modal.current?.showModal();
		modal.current?.querySelector<HTMLInputElement>("input")?.focus();
	}
	return (
		<>
			<FleetDeck
				servers={list}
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
			/>
			<dialog
				ref={modal}
				onCancel={(e) => {
					if (busy || dirty.current) {
						e.preventDefault();
						if (!busy) setDiscard(true);
					}
				}}
				onClose={() => {
					dirty.current = false;
					setDiscard(false);
					setSoftware("vanilla");
					setRestart(false);
					setHeap(2);
					setIssues({});
					report("");
					modal.current?.querySelector("form")?.reset();
				}}
				aria-modal="true"
				onKeyDown={trapTab}
				className="creation floating"
				aria-labelledby="new-title"
			>
				<h2 id="new-title">New instance</h2>
				<form
					id="create"
					onChange={() => {
						dirty.current = true;
					}}
					noValidate
					onBlur={(e) => {
						if (e.target instanceof HTMLInputElement)
							validate(e.currentTarget, e.target.name);
					}}
					onSubmit={async (e) => {
						e.preventDefault();
						if (busy || discard || location.pathname !== "/instances") return;
						if (isError || !navigator.onLine || Date.now() - sampledAt > 3500) {
							report(
								"Waiting for a fresh inventory. Check your connection and try again.",
							);
							return;
						}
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
							if (location.pathname === "/instances")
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
							value={software}
							onValue={(v) => {
								dirty.current = true;
								setSoftware(v);
							}}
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
					{discard ? (
						<>
							<button type="button" onClick={() => setDiscard(false)}>
								Keep editing
							</button>
							<button type="button" onClick={() => modal.current?.close()}>
								Discard changes
							</button>
						</>
					) : (
						<button
							type="button"
							disabled={busy}
							onClick={() =>
								dirty.current ? setDiscard(true) : modal.current?.close()
							}
						>
							Cancel
						</button>
					)}
					<button
						className="primary"
						type="submit"
						form="create"
						disabled={busy || discard}
					>
						{busy ? "Creating…" : "Create instance"}
					</button>
				</footer>
			</dialog>
		</>
	);
}
function Workspace({
	checking,
	retained,
	retry,
	powerIntent,
	consumePowerIntent,
	sampledAt,
	server: s,
	consoleOpen,
	playersOpen,
	section,
}: {
	powerIntent?: PowerIntent;
	consumePowerIntent: () => void;
	sampledAt: number;
	server: Server;
	checking: boolean;
	retained: boolean;
	retry: () => void;
	consoleOpen: boolean;
	playersOpen: boolean;
	section: string;
}) {
	const base = `/instances/${s.id}`,
		crash = s.last_crash;
	const cores = useStream((st) =>
		st.stale ? null : st.sample?.payload.cpu.core_count,
	);
	const roster = useQuery({
		queryKey: ["roster", s.id, s.pid],
		enabled: !consoleOpen && !retained && s.capabilities.management_protocol,
		queryFn: async () => Roster.parse(await request(`/api${base}/players`)),
		refetchInterval: 2000,
		retry: false,
	});
	const live =
		s.capabilities.management_protocol && !roster.isError
			? roster.data
			: undefined;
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
		!s.capabilities.deep_metrics_adapter &&
		last &&
		last.pid === s.pid &&
		s.pid !== null
			? last
			: undefined;
	const crashDetails = crash ? (
		<details
			open={consoleOpen && s.status === "crashed"}
			className="crash-report"
		>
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
		</details>
	) : null;
	const proxy = s.software === "velocity";
	const [stopReview, reviewStop] = useState<PowerIntent>();
	return (
		<>
			<InstanceHeader
				checking={checking}
				server={s}
				retained={retained}
				section={section}
				sampledAt={sampledAt}
				powerIntent={stopReview ?? powerIntent}
				consumePowerIntent={() => {
					reviewStop(undefined);
					consumePowerIntent();
				}}
			/>
			{retained && (
				<div role="alert" className="tp-recovery">
					Server state unavailable. Drafts are kept and writes are locked.
					<button type="button" onClick={retry}>
						Retry
					</button>
				</div>
			)}
			{crashDetails}
			{(!section || section === "dashboard" || section === "metrics") && (
				<InstanceDeck
					server={s}
					sampledAt={sampledAt}
					cores={cores}
					staleAdapter={stale}
					liveRoster={live}
				/>
			)}
			<Suspense fallback={<p>Loading workspace…</p>}>
				{section === "gamerules" &&
					(s.pid !== null && s.capabilities.management_protocol && !proxy ? (
						<RulesView base={`/api${base}`} />
					) : (
						<p>
							Gamerules require a running backend with the native management
							protocol.
						</p>
					))}
				{proxy && (playersOpen || section === "worlds") && (
					<section className="tp-panel">
						<h2>Velocity proxy</h2>
						<p>
							{playersOpen
								? "The proxy has no Management Protocol roster. Check a backend server."
								: "Worlds and backups belong to backend servers. This proxy has no world directory."}
						</p>
					</section>
				)}
				{!proxy && section === "worlds" && (
					<Worlds
						base={`/api${base}`}
						name={s.name}
						offline={s.status === "offline" && s.pid === null}
						sampledAt={sampledAt}
						stop={
							s.pid !== null && !["stopping", "restarting"].includes(s.status)
								? () =>
										reviewStop({
											id: s.id,
											action: "stop",
											issuedAt: Date.now(),
										})
								: undefined
						}
					/>
				)}
				{section === "mods" && <Mods locked={retained} base={`/api${base}`} />}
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
						<Settings
							locked={retained}
							isPublic={s.exposure === "public"}
							base={`/api${base}`}
						/>
					))}
			</Suspense>
			{!proxy && playersOpen && (
				<Suspense fallback={<p>Loading players…</p>}>
					{roster.isPending && s.capabilities.management_protocol ? (
						<p aria-busy="true">Loading players…</p>
					) : (
						<Players
							base={`/api${base}`}
							data={live}
							refresh={() => void roster.refetch()}
						/>
					)}
				</Suspense>
			)}
			{consoleOpen && (
				<Suspense fallback={<p>Loading console…</p>}>
					<Console
						key={`${s.id}:${s.pid}`}
						id={s.id}
						name={s.name}
						sampledAt={sampledAt}
						enabled={
							!retained &&
							s.pid !== null &&
							["online", "degraded"].includes(s.status)
						}
					/>
				</Suspense>
			)}
		</>
	);
}
