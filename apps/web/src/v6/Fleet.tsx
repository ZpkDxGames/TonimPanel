import { useVirtualizer } from "@tanstack/react-virtual";
import { usageBand } from "./telemetry";
import { ServerIcon } from "./InstanceOptions";
import { Vault, Worlds } from "./Vault";
import { EventHistory } from "./Activity";
import { PlayerSkin } from "./PlayerSkin";
import { SkeletonRows } from "./Skeleton";
import { useGraph, useMenu, usePrefs } from "./Overlays";
import { useOperations, bootTime } from "./Operations";
import { TelemetryChart } from "./TelemetryChart";
import { instanceAdminTabs } from "./routing";
import { address, busy, healthUnknown, running } from "./model";
import { uptimeText } from "./vps-metrics-fixture";
import type { Log } from "./fixtures";
import {
	lazy,
	Suspense,
	useLayoutEffect,
	useEffect,
	useRef,
	useState,
} from "react";
import { Icon } from "./Icon";
import { clock, fmt, ago, type Workspace, type SampledInstance } from "./model";
import { WINDOWS } from "./vps-metrics-fixture";
import {
	Bar,
	EventRow,
	PageHeader,
	InstanceStatus,
	HostCpuMetric,
	Picker,
	SegmentedControl,
	usePrompt,
	instanceRole,
	tone,
} from "./UI";
import type { Snapshot } from "./fixtures";

import { InstanceWorkspaceHeader } from "./InstanceWorkspaceHeader";
import { selectableAtlasInstances } from "./atlas-topology";
import { useConsoleDraft } from "./InstanceWorkspaceSession";

const InstanceAdmin = lazy(async () => ({
	default: (await import("./Admin")).InstanceAdmin,
}));

const metric = (value: number | null | undefined, unit = "", digits = 0) =>
	typeof value === "number" && Number.isFinite(value)
		? fmt(value, unit, digits)
		: "—";

function Recent({
	data,
	id,
	heading = true,
}: {
	data: Snapshot;
	id: string;
	heading?: boolean;
}) {
	const events = data.events.filter((e) => e.serverId === id);
	return (
		<div className="recent">
			{heading && <h3>Recent events</h3>}
			{events.slice(0, 3).map((e) => (
				<EventRow key={e.id} event={e} brief />
			))}
			{!events.length && <p>No recent events for this instance.</p>}
		</div>
	);
}
export { AtlasFleet as Fleet } from "./AtlasFleet";
export type { FleetViewState } from "./AtlasFleet";
function BedrockPlayers({ s }: { s: SampledInstance }) {
	const ops = useOperations();
	const ask = usePrompt();
	const [name, edit] = useState("");
	const ready = !!ops.live?.writeReady && running(s);
	const target = name.trim();
	const valid = /^[A-Za-z0-9_][A-Za-z0-9_ ]{0,15}$/.test(target);
	async function submit(action: string) {
		if (!ready || !valid) return;
		const accepted = await ask({
			title: `${action} · ${target}?`,
			detail: `Send this command to ${s.name}. Check the console for the server response.`,
			accept: action,
			danger: true,
		});
		if (accepted) ops.command(s, `${action.toLowerCase()} "${target}"`);
	}
	return (
		<section className="panel bedrock-players">
			<div className="row">
				<h2>Players</h2>
				<span className={ready ? "live" : undefined}>
					{metric(s.players)} / {metric(s.capacity)} advertised
				</span>
			</div>
			<p>
				Run list to see connected gamertags in the console. Enter a gamertag
				below to manage access.
			</p>
			<div className="actions">
				<button
					type="button"
					className="button"
					disabled={!ready}
					onClick={() => {
						ops.command(s, "list");
						location.hash = "#server/" + s.id + "/console";
					}}
				>
					List players
				</button>
				<a className="link" href={"#server/" + s.id + "/console"}>
					Open console
				</a>
			</div>
			<label>
				Xbox gamertag
				<span className="field">
					<input
						value={name}
						maxLength={16}
						onChange={(e) => edit(e.target.value)}
						placeholder="Gamertag"
					/>
				</span>
			</label>
			<div className="actions">
				{["Allowlist add", "Allowlist remove", "Kick", "Op", "Deop"].map(
					(action) => (
						<button
							className="button"
							type="button"
							key={action}
							disabled={!ready || !valid}
							onClick={() => void submit(action)}
						>
							{action}
						</button>
					),
				)}
			</div>
			{!ready ? (
				<p>Start the server and connect to the daemon to send commands.</p>
			) : target && !valid ? (
				<p>Use a simple gamertag here. Other names require the console.</p>
			) : (
				<p>The console shows whether each command succeeded.</p>
			)}
		</section>
	);
}
function Players({ s, data }: ServerView) {
	const ops = useOperations(),
		menu = useMenu();
	const online = data.players.filter((p) => running(s) && p.serverId === s.id);
	return (
		<section className="panel">
			<div className="row">
				<h2>Online players</h2>
				<small>{online.length} shown</small>
			</div>
			{online.length ? (
				<div className="table-scroll">
					<table>
						<thead>
							<tr>
								<th>Player</th>
								<th>Ping</th>
								<th>Joined</th>
								<th aria-label="Actions" />
							</tr>
						</thead>
						<tbody>
							{online.map((p) => {
								const events = menu(ops.playerActions(p));
								return (
									<tr key={p.name} tabIndex={0} {...events}>
										<td>
											<PlayerSkin player={p} network={data.authoritative} />
											<small>
												{[p.world, p.op ? "Op" : "", p.listed ? "Listed" : ""]
													.filter(Boolean)
													.join(" · ")}
											</small>
										</td>
										<td>{fmt(p.ping, " ms")}</td>
										<td>
											{Number.isFinite(p.since)
												? ago(p.since)
												: "Not available"}
										</td>
										<td>
											<button
												type="button"
												className="square"
												aria-label={"Actions for " + p.name}
												onClick={events.onContextMenu}
											>
												<Icon name="more" />
											</button>
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
			) : (
				<p className="empty">
					{s.proxy
						? "See individual world rosters."
						: data.authoritative
							? "No roster entries reported. The management connection may be unavailable."
							: "No players online."}
				</p>
			)}
		</section>
	);
}
const levels = [
	["all", "All levels"],
	["INFO", "Info"],
	["WARN", "Warnings"],
	["ERROR", "Errors"],
] as const;
const renderLog = (line: Log) =>
	[clock(line.at), line.level, line.message].join(" ");
type ServerView = { s: SampledInstance; data: Snapshot };
function Console({ data, s, mini = false }: ServerView & { mini?: boolean }) {
	const prefs = usePrefs(),
		ops = useOperations(),
		menu = useMenu();
	const [filter, level] = useState("all"),
		[paused, pause] = useState<Log[] | null>(null);
	const [input, set] = useConsoleDraft(s.id);
	const box = useRef<HTMLDivElement>(null);
	const rows = (paused ?? data.logs).filter(
		(l) => l.serverId === s.id && (filter === "all" || filter === l.level),
	);
	const virtual = useVirtualizer({
		count: rows.length,
		getScrollElement: () => box.current,
		estimateSize: () => 26,
		overscan: 10,
		getItemKey: (index) => rows[index]?.id ?? index,
	});
	const following = useRef(true);
	const [behind, setBehind] = useState(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: Filter changes intentionally reset auto-follow; streamed rows must not reset it.
	useLayoutEffect(() => {
		following.current = true;
		setBehind(false);
	}, [filter, prefs.autoScrollConsole]);
	const latest = rows.at(-1)?.id;
	const ready = running(s) && (!ops.live || ops.live.writeReady);
	useLayoutEffect(() => {
		if (
			latest &&
			prefs.autoScrollConsole &&
			!paused &&
			following.current &&
			rows.length
		)
			virtual.scrollToIndex(rows.length - 1, { align: "end" });
	}, [latest, prefs.autoScrollConsole, paused, rows.length, virtual]);
	function send(line: string) {
		if (!ready || !line.trim()) return;
		following.current = true;
		setBehind(false);
		pause(null);
		level("all");
		set("");
		ops.command(s, line);
	}
	function actions(line: Log) {
		return menu([
			{
				label: "Copy log line",
				icon: "copy",
				shortcut: "C",
				run: () => ops.copy(renderLog(line), "Line"),
			},
			{
				label: "Copy visible logs",
				icon: "console",
				run: () =>
					ops.copy(
						virtual
							.getVirtualItems()
							.flatMap((item) => {
								const row = rows[item.index];
								return row ? [renderLog(row)] : [];
							})
							.join("\n"),
						"Visible logs",
					),
			},
			...levels.map(([id, label], i) => ({
				label: id === "all" ? "Show all levels" : "Filter by " + id,
				icon: id === filter ? "check" : "filter",
				divider: !i,
				run: () => level(id),
				shortcut: label[0],
			})),
		]);
	}
	return (
		<section
			className={
				"panel terminal atlas-terminal" +
				(mini ? " mini-console" : " atlas-full-console")
			}
		>
			<div className="row">
				<div className="atlas-terminal-title">
					<Icon name="console" size={17} />
					<div>
						<h2>Console</h2>
						<small>
							{paused
								? "Output paused"
								: !data.authoritative
									? "Preview console"
									: ready
										? "Command channel ready"
										: "Read-only · command channel unavailable"}
						</small>
					</div>
				</div>
				{mini ? (
					<a className="link" href={"#server/" + s.id + "/console"}>
						Full Console <Icon name="arrow" size={15} />
					</a>
				) : (
					<div className="actions">
						<Picker
							label="Console level"
							items={levels}
							value={filter}
							change={level}
						/>
						<button
							type="button"
							className="button"
							aria-pressed={!!paused}
							onClick={() => pause(paused ? null : data.logs)}
						>
							{paused ? "Resume" : "Pause"}
						</button>
					</div>
				)}
			</div>
			{mini && filter !== "all" && (
				<button type="button" className="link" onClick={() => level("all")}>
					{filter} only · Clear filter
				</button>
			)}
			<div className="atlas-log-meta">
				<span>
					{rows.length} {paused ? "captured " : ""}matching lines
				</span>
				<span>
					{behind
						? "Viewing earlier output"
						: prefs.autoScrollConsole && !paused
							? "Auto-follow enabled"
							: "Auto-follow paused"}
				</span>
			</div>
			<div className="log-frame">
				<section
					ref={box}
					className="log"
					onScroll={(e) => {
						const el = e.currentTarget;
						following.current =
							el.scrollHeight - el.scrollTop - el.clientHeight < 12;
						setBehind(!following.current);
					}}
					// biome-ignore lint/a11y/noNoninteractiveTabindex: This scrollbox has to be keyboard-scrollable independent of its live rows.
					tabIndex={0}
					aria-label="Console output"
				>
					<div
						className="console-virtual"
						style={{
							position: "relative",
							display: "block",
							height: virtual.getTotalSize(),
						}}
					>
						{virtual.getVirtualItems().map((item) => {
							const l = rows[item.index];
							if (!l) return null;
							return (
								<div
									key={item.key}
									className="console-log-row"
									data-index={item.index}
									ref={virtual.measureElement}
									// biome-ignore lint/a11y/noNoninteractiveTabindex: Each virtual log line has its keyboard context-menu action.
									tabIndex={0}
									{...actions(l)}
									style={{
										position: "absolute",
										top: 0,
										left: 0,
										width: "100%",
										transform: "translateY(" + item.start + "px)",
									}}
								>
									<time>{clock(l.at)}</time>
									<span
										className={
											l.level === "ERROR"
												? "danger"
												: l.level === "WARN"
													? "warn"
													: "info"
										}
									>
										{l.level}
									</span>
									<span>{l.message}</span>
								</div>
							);
						})}
					</div>
					{!rows.length && (
						<p>
							{ops.live && !ops.live.writeReady
								? "Console connection unavailable."
								: "No matching lines."}
						</p>
					)}
				</section>
				{behind && (
					<button
						type="button"
						className="button latest"
						onClick={() => {
							if (rows.length)
								virtual.scrollToIndex(rows.length - 1, { align: "end" });
						}}
					>
						Latest <Icon name="chevron" size={14} />
					</button>
				)}
			</div>
			<form
				className="command"
				onSubmit={(e) => {
					e.preventDefault();
					send(input);
				}}
			>
				<div className="field">
					<Icon name="console" size={16} />
					<input
						autoComplete="off"
						aria-label="Console command"
						disabled={!ready}
						maxLength={160}
						placeholder={
							ready
								? data.authoritative
									? "Send a console command…"
									: "Run a preview command…"
								: "Process stopped"
						}
						value={input}
						onChange={(e) => set(e.target.value)}
					/>
					<button
						type="submit"
						className="square"
						data-tip="Run command"
						data-shortcut="Enter"
						aria-label="Run command"
						disabled={!ready || !input.trim()}
					>
						<Icon name="send" size={16} />
					</button>
				</div>
			</form>
			<div className="presets">
				<span className="atlas-quick-label">Quick commands</span>
				{(s.bedrock
					? ["list", "allowlist list", "help"]
					: s.proxy
						? ["status", "list", "help"]
						: ["tps", "save-all", "list"]
				).map((c) => (
					<button
						type="button"
						key={c}
						className="button"
						disabled={!ready}
						onClick={() => send(c)}
					>
						{c}
					</button>
				))}
				<small>
					{data.authoritative ? "Live console" : "Simulation"}
					{ops.live?.live.droppedConsole
						? " · " +
							ops.live.live.droppedConsole +
							" earlier lines unavailable"
						: ""}
				</small>
			</div>
		</section>
	);
}
function ManagedWorkspaceHeader({
	s,
	data,
	tabs,
	current,
}: ServerView & { tabs: string[]; current: string }) {
	const ops = useOperations(),
		active = running(s);
	const base = "#server/" + s.id;
	const stale = !!data.instanceReadingsStale || !!s.telemetryStale;
	return (
		<InstanceWorkspaceHeader
			name={s.name}
			subtitle={
				s.software +
				" " +
				s.version +
				" · " +
				(data.authoritative ? "Live management" : "Simulated")
			}
			style={tone(instanceRole(s))}
			icon={<ServerIcon server={s} size={25} />}
			status={
				<>
					{stale ? (
						<span className="badge">Stale</span>
					) : (
						<InstanceStatus s={s} />
					)}
					{stale ? (
						<small>Last reported · current health unknown</small>
					) : healthUnknown(s) ? (
						<small>Some health readings unverified</small>
					) : null}
				</>
			}
			address={
				<button
					type="button"
					className="button address"
					data-tip="Copy server address"
					onClick={() => ops.copy(address(s), "Address")}
				>
					<span>
						{address(s)}
						{s.bedrock ? " · UDP" : ""}
					</span>
					<Icon name="copy" size={15} />
				</button>
			}
			actions={
				<div className="actions atlas-power-actions">
					<button
						type="button"
						className="button"
						disabled={
							(!!ops.live && !ops.live.writeReady) ||
							busy(s) ||
							(!active && !!s.runtimeIssue)
						}
						onClick={() => ops.power(s, active ? "Stop" : "Start")}
						data-tip={active ? "Stop this process" : "Start this process"}
					>
						<Icon name={active ? "stop" : "start"} size={17} />
						{active ? "Stop" : "Start"}
					</button>
					<button
						type="button"
						className="button"
						disabled={
							(!!ops.live && !ops.live.writeReady) ||
							!active ||
							!!s.runtimeIssue
						}
						onClick={() => ops.power(s, "Restart")}
						data-tip="Restart this process"
					>
						<Icon name="restart" size={17} />
						Restart
					</button>
					{data.authoritative && (s.proxy || s.bedrock) ? (
						<a className="button" href={base + "/backups"}>
							<Icon name="snapshot" size={17} />
							Backups
						</a>
					) : (
						<button
							type="button"
							className="button"
							disabled={busy(s)}
							onClick={() => ops.snapshot(s)}
							data-tip="Choose a world in Backups"
						>
							<Icon name="snapshot" size={17} />
							Snapshot
						</button>
					)}
				</div>
			}
			notice={
				s.runtimeIssue && (
					<p className="warning" role="alert">
						{s.runtimeIssue}. Check the installed build and approved UDP pair on
						the VPS.
					</p>
				)
			}
			tabs={tabs.map((t) => ({
				id: t,
				label:
					t === "Mods" && (s.software.toLowerCase() === "paper" || s.proxy)
						? "Plugins"
						: t,
				href: base + "/" + t.toLowerCase(),
			}))}
			current={current}
		/>
	);
}
type Metric = "tps" | "cpu" | "memory" | "ping";
function Cockpit({ s, data }: ServerView) {
	const localPing = s.bedrock || s.proxy;
	const rttLabel = s.bedrock ? "Local UDP RTT" : "VPS-to-proxy RTT";
	const [series, choose] = useState<Metric>(localPing ? "ping" : "tps");
	const prefs = usePrefs(),
		active = running(s);
	const { history, windowSeconds, setWindow } = useOperations();
	const points = history.map(({ at, servers }) => ({
		at,
		value: servers.find((v) => v.id === s.id)?.[series] ?? null,
	}));
	const [title, unit, digits] = (
		{
			tps: ["Tick rate", " TPS", 1],
			cpu: ["CPU · host capacity", "%", 1],
			memory: ["Memory", " GiB", 2],
			ping: [rttLabel, " ms", 2],
		} as const
	)[series];
	const graph = useGraph(
		"instance:" + s.id + ":" + series,
		title,
		instanceRole(s),
		series === "cpu" || (series === "memory" && !s.bedrock && !!s.allocated),
	);
	const backup = data.backups.find((b) => b.serverId === s.id);
	const memoryBand = usageBand(s.memory, s.allocated ?? 0);
	const stale = !!data.instanceReadingsStale || !!s.telemetryStale;
	return (
		<>
			<section
				className="panel kpis cockpit-kpis atlas-instance-kpis"
				aria-label={
					stale
						? "Instance measurements · Last reported"
						: "Instance measurements"
				}
			>
				<article
					className="kpi atlas-instance-kpi"
					data-tip={
						s.bedrock
							? "Local Bedrock discovery round trip on the VPS"
							: s.proxy
								? "RTT measured from the VPS to Velocity; not player latency"
								: "Paper-reported TPS (1 minute) · target 20"
					}
				>
					<div className="kpi-name">
						<Icon name="activity" size={16} />
						{localPing ? rttLabel : "World TPS"}
					</div>
					<b
						className={
							stale || !active || localPing || s.tps == null
								? ""
								: s.tps < 19
									? "warn"
									: "healthy"
						}
					>
						{localPing ? metric(s.ping, " ms", 2) : metric(s.tps, "", 1)}
						{!localPing && s.tps != null && <small> / 20.0</small>}
					</b>
					<small>
						{s.telemetryStale
							? "Last reported"
							: localPing
								? "Loopback status probe"
								: metric(s.mspt, " ms per tick (mean)", 1)}
					</small>
				</article>
				<article
					className="kpi atlas-instance-kpi"
					data-tip={
						s.proxy ? "Advertised player slots" : "Current player occupancy"
					}
				>
					<div className="kpi-name">
						<Icon name="users" size={16} />
						{s.proxy ? "Advertised slots" : "Players"}
					</div>
					<b>
						{metric(s.players)}
						{s.capacity != null && <small> / {s.capacity}</small>}
					</b>
					{s.capacity ? (
						<Bar value={s.players ?? Number.NaN} limit={s.capacity} />
					) : (
						<small>Player capacity unavailable</small>
					)}
				</article>
				<article
					className="kpi atlas-instance-kpi"
					data-usage={stale ? "unavailable" : usageBand(s.cpu)}
				>
					<div className="kpi-name">
						<Icon name="cpu" size={16} />
						CPU · host capacity
					</div>
					<b>
						<HostCpuMetric
							value={stale ? null : s.cpu}
							coreValue={stale ? null : s.cpuPerCore}
						/>
					</b>
					<small>
						{stale
							? "Current usage unconfirmed"
							: s.cpu == null
								? "Not collected"
								: "Share of all host cores"}
					</small>
				</article>
				<article
					className="kpi atlas-instance-kpi"
					data-usage={stale ? "unavailable" : memoryBand}
					style={tone("lobby")}
					data-tip={
						s.bedrock
							? "Resident process memory on the VPS"
							: "Process resident memory (RSS) compared with configured JVM heap; not GC pressure"
					}
				>
					<div className="kpi-name">
						<Icon name="ram" size={16} />
						Memory{" "}
						<small>
							{stale
								? "Last reported"
								: !active
									? "Idle"
									: s.bedrock
										? "Resident"
										: memoryBand === "critical"
											? "Warning"
											: memoryBand === "high"
												? "High usage"
												: memoryBand === "elevated"
													? "Elevated"
													: s.memory == null || !Number.isFinite(s.memory)
														? "Not collected"
														: data.authoritative
															? "RSS / heap"
															: "GC stable"}
						</small>
					</div>
					<b>
						{metric(s.memory, "", 1)}
						<small>
							{s.bedrock ? " GiB" : " / " + metric(s.allocated, " GiB", 1)}
						</small>
					</b>
					{!s.bedrock && (
						<Bar
							value={s.memory ?? Number.NaN}
							limit={s.allocated ?? Number.NaN}
						/>
					)}
				</article>
				<article
					className="kpi atlas-instance-kpi"
					data-tip="Elapsed time since the process started"
				>
					<div className="kpi-name">
						<Icon name="clock" size={16} />
						Uptime
					</div>
					<b>
						{active
							? data.authoritative
								? s.uptimeSeconds == null
									? "—"
									: uptimeText(s.uptimeSeconds * 1000)
								: uptimeText(Math.max(0, data.updatedAt - bootTime(s)))
							: "—"}
					</b>
					{s.proxy && (
						<small>VPS-to-proxy RTT {metric(s.ping, " ms", 2)}</small>
					)}
				</article>
			</section>
			<div className="cockpit-grid atlas-cockpit-grid">
				<section
					className="panel performance"
					style={tone(instanceRole(s))}
					data-usage={
						series === "cpu"
							? usageBand(s.cpu)
							: series === "memory"
								? memoryBand
								: undefined
					}
				>
					<div className="row">
						<div className="graph-heading">
							<h2>Instance telemetry</h2>
							{graph.button}
						</div>
						<Picker
							label="Time window"
							items={WINDOWS.map((w) => [String(w.ms / 1000), w.label])}
							value={String(windowSeconds)}
							change={(v) => setWindow(Number(v))}
						/>
						<SegmentedControl<Metric>
							label="Instance series"
							options={[
								[
									localPing ? "ping" : "tps",
									s.bedrock ? "UDP RTT" : s.proxy ? "Proxy RTT" : "TPS",
								],
								["cpu", "CPU · host"],
								["memory", "Memory"],
							]}
							value={series}
							change={choose}
						/>
					</div>
					<TelemetryChart
						graph={graph}
						key={series}
						points={points}
						label={title}
						unit={unit}
						digits={digits}
						series={series}
						capacity={series === "memory" && !s.bedrock ? s.allocated : null}
					/>
					<div className="caption">
						<i className="dot" style={graph.style} />
						{title}
						<b>{metric(s[series], unit, digits)}</b>
						<small>
							{stale
								? "Last reported"
								: prefs.cadence === "paused"
									? "Paused"
									: prefs.cadence + " refresh"}{" "}
							· <time>{clock(data.updatedAt)}</time>
						</small>
					</div>
				</section>
				<Console data={data} s={s} mini />
				<section className="panel runtime">
					<h2>Runtime</h2>
					<dl>
						{[
							["Software", s.software + " " + s.version],
							[
								"Runtime driver",
								data.authoritative
									? (s.runtime ?? "Not available")
									: "Local process",
							],
							...(s.bedrock
								? [
										["Edition", "Bedrock Dedicated Server"],
										["Network", "UDP · IPv4 and IPv6"],
									]
								: [
										[
											"Java version",
											data.authoritative
												? (s.javaVersion ?? "Not available")
												: "25",
										],
										[
											"JVM launch flags",
											data.authoritative
												? s.jvmLaunchFlags?.join(" · ") || "Not available"
												: "-Xmx" +
													Math.round((s.allocated ?? 0) * 1024) +
													"M · G1GC",
										],
									]),
							["Node binding", address(s)],
							[
								"Latest backup",
								data.authoritative ? (
									<a
										key="vault"
										className="link"
										href={"#server/" + s.id + "/backups"}
									>
										View VPS backups
									</a>
								) : backup ? (
									new Date(backup.at).toLocaleString("en", {
										month: "short",
										day: "numeric",
										hour: "2-digit",
										minute: "2-digit",
										second: "2-digit",
										hour12: false,
									})
								) : (
									"No snapshots"
								),
							],
						].map(([k, v]) => (
							<div key={String(k)}>
								<dt>{k}</dt>
								<dd>{v}</dd>
							</div>
						))}
					</dl>
				</section>
				<section className="panel recent-panel">
					<div className="row">
						<h2>Recent events</h2>
						<a className="link" href={"#server/" + s.id + "/events"}>
							View all
							<Icon name="arrow" size={15} />
						</a>
					</div>
					<Recent data={data} id={s.id} heading={false} />
				</section>
			</div>
		</>
	);
}
export function Detail({
	data,
	all,
	id,
	tab,
}: Workspace & { id?: string; tab?: string }) {
	const s = selectableAtlasInstances(all).find((server) => server.id === id);
	const serverTabs = [
		"Overview",
		"Console",
		"Players",
		"Worlds",
		"Backups",
		"Events",
	];
	const adminTabs =
		data.authoritative && s ? instanceAdminTabs(!!s.proxy, !!s.bedrock) : [];
	const tabs = [...serverTabs, ...adminTabs];
	const current = tabs.find((t) => t.toLowerCase() === tab) ?? "Overview";
	const admin = adminTabs.find((section) => section.toLowerCase() === tab);
	const serverId = s?.id;
	useEffect(() => {
		// The URL parser cannot know runtime capabilities. Normalize only an
		// unsupported selected-instance tab, and never mount its request hooks.
		if (
			serverId &&
			tab &&
			current.toLowerCase() !== tab &&
			location.hash === "#server/" + serverId + "/" + tab
		)
			location.replace("#server/" + serverId);
	}, [serverId, tab, current]);
	if (!s)
		return (
			<PageHeader
				title="Instance unavailable"
				subtitle="Select a server from Fleet"
			>
				<a className="button" href="#fleet">
					Back to fleet
				</a>
			</PageHeader>
		);
	return (
		<div
			className="atlas-instance-workspace"
			data-instance-section={current.toLowerCase()}
		>
			<ManagedWorkspaceHeader s={s} data={data} tabs={tabs} current={current} />
			<div className="atlas-instance-content">
				{admin && data.authoritative ? (
					<Suspense fallback={<SkeletonRows label="Loading instance tools…" />}>
						<InstanceAdmin key={s.id} id={s.id} section={admin.toLowerCase()} />
					</Suspense>
				) : current === "Overview" ? (
					<Cockpit key={id} data={data} s={s} />
				) : current === "Console" ? (
					<Console key={s.id} data={data} s={s} />
				) : current === "Events" ? (
					<EventHistory data={data} all={all} source={id} />
				) : current === "Players" ? (
					s.bedrock ? (
						<BedrockPlayers key={s.id} s={s} />
					) : (
						<Players s={s} data={data} />
					)
				) : current === "Worlds" ? (
					<Worlds s={s} data={data} />
				) : (
					<Vault s={s} data={data} />
				)}
			</div>
		</div>
	);
}
