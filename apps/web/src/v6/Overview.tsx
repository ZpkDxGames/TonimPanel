import { useRef, useState, type ReactNode } from "react";
import { AtlasTopology } from "./AtlasTopology";
import {
	atlasRole,
	selectableAtlasInstances,
	type AtlasViewState,
} from "./atlas-topology";
import { PilotCard } from "./Pilot";
import { cpuText, measured } from "./data-trust";
import { diskUsageBand, formatRate, usageBand } from "./telemetry";
import { IncidentDesk, MobileIncidentSummary } from "./IncidentDesk";
import { useGraph, usePrefs } from "./Overlays";
import { Icon } from "./Icon";
import {
	Traffic,
	Bar,
	CompactMetric,
	Identity,
	HostCpuMetric,
	instanceRole,
	PageHeader,
	Picker,
	SegmentedControl,
	tone,
} from "./UI";
import {
	clock,
	fmt,
	healthUnknown,
	healthyInstance,
	running,
	states,
	totals,
	type Workspace,
	type Prefs,
	type SampledInstance,
} from "./model";
import { TelemetryChart } from "./TelemetryChart";
import { chartWindow, hostChartPoint } from "./Metrics";
import { CAPACITY, WINDOWS, hostWindow, stats } from "./vps-metrics-fixture";
import type { Series, Snapshot } from "./fixtures";

const signals = {
	cpu: ["CPU", "%", "accent", 1],
	memory: ["RAM", " GiB", "memory", 1],
	network: ["Total", "", "towny", 2],
	players: ["Players", "", "survival", 0],
} as const;

type AtlasProps = Workspace & {
	series: Series;
	change: (s: Series) => void;
	range: number;
	resize: (n: number) => void;
	// The shared Settings density preference remains available; the atlas
	// has its own compact list presentation rather than duplicate card grids.
	changeDensity?: (density: Prefs["density"]) => void;
	atlasView: AtlasViewState;
	changeAtlasView: (next: AtlasViewState) => void;
};

function HostMetric({
	icon,
	label,
	value,
	detail,
	color,
	band,
	children,
}: {
	icon: string;
	label: string;
	value: ReactNode;
	detail: string;
	color: string;
	band?: ReturnType<typeof usageBand>;
	children?: ReactNode;
}) {
	return (
		<div className="atlas-host-cell" style={tone(color)} data-usage={band}>
			<div className="atlas-host-label">
				<Icon name={icon} size={15} />
				<span>{label}</span>
			</div>
			<div className="atlas-host-value kpi-number">{value}</div>
			<div className="atlas-host-meta">
				<small>{detail}</small>
				{children && <span className="atlas-host-bar">{children}</span>}
			</div>
		</div>
	);
}

function Gauge({
	label,
	icon,
	value,
	capacity,
	band,
	detail,
	children,
	color,
}: {
	label: string;
	icon: string;
	value: number | null;
	capacity: number | null;
	band: ReturnType<typeof usageBand>;
	detail: string;
	children: ReactNode;
	color: string;
}) {
	return (
		<div className="atlas-gauge" style={tone(color)} data-usage={band}>
			<div className="atlas-gauge-heading">
				<span>
					<Icon name={icon} size={15} />
					{label}
				</span>
				<b>{children}</b>
			</div>
			<Bar value={value ?? Number.NaN} limit={capacity ?? Number.NaN} />
			<small>{detail}</small>
		</div>
	);
}

type InspectorMode = "summary" | "players" | "events";
function InstanceInspector({
	instance: s,
	data,
	hostCores,
	headingRef,
}: {
	instance: SampledInstance;
	data: Snapshot;
	hostCores: number | null;
	headingRef: React.RefObject<HTMLHeadingElement | null>;
}) {
	const [section, select] = useState<InspectorMode>("summary");
	const href = "#server/" + s.id,
		paper = s.software.toLowerCase() === "paper" && !s.bedrock;
	const state = s.telemetryStale
		? "stale"
		: !data.authoritative
			? "preview"
			: !running(s)
				? "inactive"
				: healthUnknown(s)
					? "partial"
					: healthyInstance(s)
						? "good"
						: "attention";
	const stateText = {
		stale: [
			"Last reported readings",
			"The collector is stale. Current health and instance readings are unconfirmed.",
		],
		preview: [
			"Preview data",
			"This local preview does not represent a live network.",
		],
		inactive: [
			states[s.state],
			"Reported process state. Live metrics may not be available during shutdown or startup.",
		],
		partial: [
			"Partial observation",
			"Some required health measurements are missing. Running does not establish health.",
		],
		good: [
			"Current readings available",
			"The observed resource and runtime measurements meet the existing health checks.",
		],
		attention: [
			"Readings need attention",
			"The current process or resource readings do not meet all health checks.",
		],
	}[state];
	const event = data.events.find((e) => e.serverId === s.id),
		rows = data.events.filter((e) => e.serverId === s.id).slice(0, 5);
	const supportsFiles = data.authoritative === true;
	const cpu = s.cpu,
		ram = s.memory,
		capacity = s.allocated;
	const cpuDetail =
		measured(s.cpuPerCore) && measured(hostCores) && hostCores > 0
			? fmt(s.cpuPerCore, "%", 1) + " of one vCPU · " + hostCores + " vCPUs"
			: "Share of total host CPU capacity";
	const occupants = s.proxy ? "Advertised slots" : "Players";
	const metricLabel = s.proxy
		? "VPS-to-proxy RTT"
		: s.bedrock
			? "Local UDP RTT"
			: "TPS · MSPT";
	return (
		<aside
			className="panel atlas-inspector"
			aria-label="Instance inspector"
			data-atlas-selected={s.id}
			style={tone(instanceRole(s))}
		>
			<div className="atlas-inspector-top">
				<h2 ref={headingRef} tabIndex={-1}>
					Instance inspector
				</h2>
				<a className="link" href="#fleet" aria-label="Open fleet">
					Fleet <Icon name="arrow" size={14} />
				</a>
			</div>
			<Identity s={s} />
			<SegmentedControl
				label="Inspector view"
				options={[
					["summary", "Summary"],
					["players", "Players"],
					["events", "Events"],
				]}
				value={section}
				change={select}
			/>
			<div className="atlas-inspector-content">
				{section === "summary" ? (
					<>
						<div className="atlas-inspector-metrics">
							<div>
								<small>{occupants}</small>
								<strong>
									<CompactMetric value={s.players} />
									<span>
										{" "}
										/ <CompactMetric value={s.capacity} />
									</span>
								</strong>
								<small>
									{s.proxy
										? "Proxy probe, not fleet total"
										: s.telemetryStale
											? "Last reported occupancy"
											: "Observed online"}
								</small>
							</div>
							<div>
								<small>{metricLabel}</small>
								{s.proxy || s.bedrock ? (
									<>
										<strong>
											<CompactMetric value={s.ping} unit=" ms" digits={2} />
										</strong>
										<small>
											{s.proxy ? "VPS loopback probe" : "Local UDP probe"}
										</small>
									</>
								) : (
									<>
										<strong>
											<CompactMetric value={s.tps} digits={1} />
										</strong>
										<small>
											{paper ? (
												<>
													<CompactMetric value={s.mspt} digits={1} unit=" ms" />{" "}
													per tick
												</>
											) : (
												"Tick telemetry only when collected"
											)}
										</small>
									</>
								)}
							</div>
						</div>
						<Gauge
							label="CPU · host share"
							icon="cpu"
							value={cpu}
							capacity={100}
							band={usageBand(cpu)}
							detail={cpuDetail}
							color="accent"
						>
							<HostCpuMetric value={cpu} coreValue={s.cpuPerCore} />
						</Gauge>
						<Gauge
							label="RAM · RSS"
							icon="ram"
							value={ram}
							capacity={capacity}
							band={usageBand(ram, capacity ?? 0)}
							detail={
								s.bedrock
									? "Resident process memory"
									: capacity === null
										? "Resident process memory · heap cap not reported"
										: "Resident memory / configured JVM heap"
							}
							color="memory"
						>
							<CompactMetric
								value={ram}
								digits={1}
								unit={s.bedrock || capacity === null ? " GiB" : ""}
							/>
							{!s.bedrock && capacity !== null && (
								<>
									{" "}
									/ <CompactMetric value={capacity} digits={1} unit=" GiB" />
								</>
							)}
						</Gauge>
						<div className="atlas-observation" data-state={state}>
							<span>
								<Icon
									name={
										state === "good"
											? "check"
											: state === "attention"
												? "activity"
												: "shield"
									}
									size={15}
								/>
								<strong>{stateText[0]}</strong>
							</span>
							<p>{stateText[1]}</p>
						</div>
						<dl className="atlas-inspector-facts">
							<div>
								<dt>Runtime</dt>
								<dd>
									{s.javaVersion
										? "Java " + s.javaVersion
										: (s.runtime ?? "Not reported")}
								</dd>
							</div>
							<div>
								<dt>Version</dt>
								<dd>{s.version || "Not reported"}</dd>
							</div>
							<div>
								<dt>Last event</dt>
								<dd>
									{event ? (
										<>
											<span>{event.title}</span>{" "}
											<small>· {clock(event.at)}</small>
										</>
									) : (
										"None in current window"
									)}
								</dd>
							</div>
							<div>
								<dt>Backups</dt>
								<dd>
									{s.proxy ? (
										"Not applicable"
									) : (
										<a className="link" href={href + "/backups"}>
											Open catalogue <Icon name="arrow" size={12} />
										</a>
									)}
								</dd>
							</div>
						</dl>
					</>
				) : section === "players" ? (
					<div className="atlas-inspector-disclosure">
						<small className="studio-kicker">{occupants}</small>
						<strong className="atlas-disclosure-value">
							<CompactMetric value={s.players} />{" "}
							<span>
								/ <CompactMetric value={s.capacity} />
							</span>
						</strong>
						<p>
							{s.telemetryStale
								? "This is the last reported occupancy; current player presence is unconfirmed."
								: s.proxy
									? "Proxy-advertised occupancy is not added to backend player counts."
									: "Only the reported occupancy is shown here. Open the player workspace for detailed observations."}
						</p>
						<a className="button" href={href + "/players"}>
							Open instance players <Icon name="arrow" size={14} />
						</a>
					</div>
				) : (
					<div className="atlas-inspector-disclosure">
						<small className="studio-kicker">Recorded instance events</small>
						{rows.length ? (
							<ul className="atlas-inspector-events">
								{rows.map((e) => (
									<li key={e.id}>
										<i
											className={
												"dot " +
												(e.level === "warn"
													? "warn"
													: e.level === "good"
														? "good"
														: "")
											}
										/>
										<span>
											<strong>{e.title}</strong>
											<small>
												{clock(e.at)} · {e.category}
											</small>
										</span>
									</li>
								))}
							</ul>
						) : (
							<p>No matching events in the loaded history window.</p>
						)}
						<a className="button" href={href + "/events"}>
							Open event history <Icon name="arrow" size={14} />
						</a>
					</div>
				)}
			</div>
			<footer className="atlas-inspector-actions">
				<a className="primary atlas-open-instance" href={href}>
					<Icon name="up" size={15} /> Open instance
				</a>
				<div>
					<a className="button" href={href + "/console"}>
						<Icon name="console" size={15} /> Console
					</a>
					{supportsFiles ? (
						<a className="button" href={href + "/files"}>
							<Icon name="folder" size={15} /> Files
						</a>
					) : (
						<span className="atlas-unavailable">
							Files unavailable in preview
						</span>
					)}
				</div>
				<small>
					Navigation only. Power, access and file actions retain their existing
					guards.
				</small>
			</footer>
		</aside>
	);
}

export function Overview({
	data,
	all,
	pilot,
	scopeLabel,
	series,
	change,
	range,
	resize,
	atlasView,
	changeAtlasView,
}: AtlasProps) {
	const prefs = usePrefs();
	const valid = selectableAtlasInstances(all),
		identityIncomplete = valid.length !== all.filter((s) => !s.deleted).length;
	const managed = totals(valid),
		players = identityIncomplete ? null : managed.players,
		slots = identityIncomplete ? null : managed.slots;
	const { healthy, unverified } = managed;
	const javaGames = valid.filter((s) => atlasRole(s) === "java"),
		java = totals(javaGames);
	const javaPlayers = identityIncomplete ? null : java.players,
		javaSlots = identityIncomplete ? null : java.slots;
	const managedBedrock = valid.filter((s) => atlasRole(s) === "bedrock"),
		independent =
			pilot && !all.some((s) => s.id === "tonimbedrock") ? pilot : null;
	const bedrockRunning = managedBedrock.find((s) => running(s)),
		bedrockObserved =
			managedBedrock.length > 0 &&
			!managedBedrock.some((s) => s.telemetryStale) &&
			managedBedrock.every((s) => measured(s.players));
	const bedrockNote = bedrockObserved
		? "Bedrock separate · not included"
		: independent || bedrockRunning || managedBedrock.length
			? "Bedrock count unconfirmed"
			: "Java backends only";
	const demo = import.meta.env.DEV && !data.authoritative;
	const sample = demo
		? hostWindow(data, WINDOWS[0]).at(-1)
		: data.hostData?.rows.at(-1);
	const host = {
		cpu: sample?.cpu ?? null,
		memory: sample?.memory ?? null,
		network: Number.isFinite(data.host.network) ? data.host.network : null,
		networkRx: sample?.networkRx ?? null,
		networkTx: sample?.networkTx ?? null,
		load: sample?.load ?? null,
		vcpus: demo ? CAPACITY.vcpus : (data.hostData?.vcpus ?? null),
		ramGiB: demo ? CAPACITY.ramGiB : (data.hostData?.ramGiB ?? null),
	};
	const diskCapacity = demo
		? CAPACITY.diskGiB
		: (data.hostData?.diskGiB ?? null);
	const diskFree =
		demo && measured(sample?.disk)
			? diskCapacity === null
				? null
				: diskCapacity * (1 - sample.disk / 100)
			: (data.hostData?.freeDiskGiB ?? null);
	const diskUsed =
		measured(diskCapacity) && measured(diskFree) && diskFree <= diskCapacity
			? diskCapacity - diskFree
			: null;
	const diskBand = diskUsageBand(diskUsed, diskCapacity ?? 0);
	const current = { ...host, players };
	const readings = data.history
		.filter(
			(p) => p.at >= data.updatedAt - range * 1000 && p.at <= data.updatedAt,
		)
		.slice(-1800);
	const hostByTime = new Map(data.hostData?.rows.map((row) => [row.at, row]));
	const points = readings.map((p) => {
		const raw = hostByTime.get(p.at);
		if (raw && (series === "cpu" || series === "memory"))
			return hostChartPoint(raw, series);
		return {
			at: p.at,
			value: p[series],
			...(raw?.rollup ? { aggregated: true } : {}),
		};
	});
	const summary = stats(points),
		cpuBand = usageBand(host.cpu),
		ramBand = usageBand(host.memory, host.ramGiB ?? 0);
	const [name, unit, color, digits] = signals[series];
	const graph = useGraph(
		"host:" + series,
		series === "network" ? "Total network" : name,
		color,
		series === "cpu" || series === "memory",
	);
	const selected =
		valid.find((s) => s.id === atlasView.selectedId) ??
		valid.find((s) => atlasRole(s) === "proxy") ??
		valid[0];
	const selectedId = selected?.id;
	const layout = useRef<HTMLDivElement>(null),
		headingRef = useRef<HTMLHeadingElement>(null);
	function selectId(id: string) {
		if (!valid.some((s) => s.id === id)) return;
		changeAtlasView({ ...atlasView, selectedId: id });
		if ((layout.current?.clientWidth ?? Number.POSITIVE_INFINITY) <= 960)
			requestAnimationFrame(() => {
				headingRef.current?.focus({ preventScroll: true });
				headingRef.current?.scrollIntoView({
					block: "start",
					behavior: "auto",
				});
			});
	}
	const quality =
		data.instanceReadingsStale || data.hostData?.stale
			? "Last reported"
			: demo
				? "Preview"
				: "Observed health";
	const stale = !!data.instanceReadingsStale || !!data.hostData?.stale;
	return (
		<div className="atlas-overview">
			<PageHeader
				title="Overview"
				subtitle={
					"Network atlas · " + (scopeLabel ?? "Managed Minecraft instances")
				}
			>
				<span className="atlas-coverage">
					<Icon name="shield" size={15} />
					<strong>
						{stale
							? "Current health unconfirmed"
							: identityIncomplete
								? "Identity coverage incomplete"
								: valid.length === 0
									? "No managed instances reported"
									: healthy + "/" + valid.length + " managed healthy"}
					</strong>
					{!stale && !identityIncomplete && unverified > 0 && (
						<span>{unverified} unverified</span>
					)}
					<small>{quality}</small>
				</span>
				<a className="link" href="#fleet">
					Open fleet <Icon name="arrow" size={15} />
				</a>
			</PageHeader>
			<MobileIncidentSummary data={data} instances={valid} />
			<div className="atlas-layout" ref={layout}>
				<section
					className="panel atlas-host-strip"
					aria-label="Host and Java summary"
				>
					<HostMetric
						icon="cpu"
						label="Host CPU"
						color="accent"
						band={cpuBand}
						value={cpuText(host.cpu)}
						detail={
							(host.vcpus === null
								? "vCPUs unavailable"
								: host.vcpus + " vCPUs") +
							" · load " +
							fmt(host.load, "", 2)
						}
					>
						{measured(host.cpu) && <Bar value={host.cpu} limit={100} />}
					</HostMetric>
					<HostMetric
						icon="ram"
						label="Host RAM"
						color="memory"
						band={ramBand}
						value={<CompactMetric value={host.memory} unit=" GiB" digits={1} />}
						detail={
							host.ramGiB === null
								? "Capacity unavailable"
								: fmt(host.ramGiB, " GiB", 1) + " capacity"
						}
					>
						{measured(host.memory) && measured(host.ramGiB) && (
							<Bar value={host.memory} limit={host.ramGiB} />
						)}
					</HostMetric>
					<HostMetric
						icon="users"
						label="Java players"
						color="survival"
						value={
							<>
								<CompactMetric value={javaPlayers} />
								<span className="atlas-denominator">
									{" "}
									/ <CompactMetric value={javaSlots} />
								</span>
							</>
						}
						detail={bedrockNote}
					>
						{measured(javaPlayers) && measured(javaSlots) && (
							<Bar value={javaPlayers} limit={javaSlots} />
						)}
					</HostMetric>
					<HostMetric
						icon="server"
						label="Root disk"
						color="memory"
						band={diskBand === "unavailable" ? undefined : diskBand}
						value={<CompactMetric value={diskUsed} unit=" GiB" digits={1} />}
						detail={
							diskCapacity === null
								? "Capacity unavailable"
								: fmt(diskCapacity, " GiB", 1) + " capacity"
						}
					>
						{measured(diskUsed) && measured(diskCapacity) && (
							<Bar value={diskUsed} limit={diskCapacity} />
						)}
					</HostMetric>
				</section>
				<div className="atlas-topology-region">
					<AtlasTopology
						instances={all}
						selectedId={selectedId}
						onSelect={selectId}
						mode={atlasView.mode}
						onModeChange={(mode) => changeAtlasView({ ...atlasView, mode })}
						routing={atlasView.routing}
						onRoutingChange={(routing) =>
							changeAtlasView({ ...atlasView, routing })
						}
					/>
					{independent && (
						<section
							className="panel atlas-private-pilot"
							aria-label="Private Bedrock runtime"
						>
							<div className="row">
								<div>
									<h2>Separate private runtime</h2>
									<small>Not a managed instance or a Java proxy route.</small>
								</div>
								<a className="link" href="#bedrock">
									Open pilot <Icon name="arrow" size={14} />
								</a>
							</div>
							<PilotCard feed={independent} cores={host.vcpus} />
						</section>
					)}
				</div>
				{selected ? (
					<InstanceInspector
						key={selected.id}
						instance={selected}
						data={data}
						hostCores={host.vcpus}
						headingRef={headingRef}
					/>
				) : (
					<aside
						className="panel atlas-inspector atlas-empty"
						aria-label="Instance inspector"
					>
						<h2 tabIndex={-1} ref={headingRef}>
							Instance inspector
						</h2>
						<p>No managed instance is available to inspect.</p>
						<a href="#fleet" className="button">
							Open fleet
						</a>
					</aside>
				)}
				<section
					className="panel performance atlas-pulse"
					style={tone(color)}
					data-usage={
						series === "cpu"
							? cpuBand
							: series === "memory"
								? ramBand
								: undefined
					}
				>
					<header className="atlas-pulse-head">
						<div>
							<div className="graph-heading">
								<h2>Host pulse</h2>
								{graph.button}
							</div>
							<small>
								{series === "cpu"
									? "Share of total host CPU capacity"
									: series === "memory"
										? "Resident host memory in use"
										: series === "network"
											? "Receive and transmit rates"
											: "Reported managed game-player occupancy"}
							</small>
						</div>
						<div className="atlas-pulse-controls">
							<SegmentedControl
								label="Host series"
								options={[
									["cpu", "CPU"],
									["memory", "RAM"],
									["network", "Network"],
									["players", "Players"],
								]}
								value={series}
								change={change}
							/>
							<Picker
								label="Time window"
								items={WINDOWS.map((w) => [String(w.ms / 1000), w.label])}
								value={String(range)}
								change={(v) => resize(Number(v))}
							/>
						</div>
					</header>
					<TelemetryChart
						graph={graph}
						key={series + range}
						points={chartWindow(points)}
						{...{ series, unit, digits }}
						label={name}
						capacity={
							series === "memory"
								? host.ramGiB
								: series === "players"
									? slots
									: null
						}
					/>
					<div className="caption atlas-pulse-caption">
						<i className="dot" style={graph.style} />
						{series === "network" ? (
							<>
								Total <b>{formatRate(host.network)}</b>
								<Traffic received={host.networkRx} sent={host.networkTx} />
								<span>
									{points.some((p) => p.aggregated)
										? "Mean of readings"
										: "Avg"}{" "}
									<b>{formatRate(summary.average)}</b>
								</span>
							</>
						) : (
							<>
								{name}{" "}
								<b>
									<CompactMetric
										value={current[series]}
										unit={unit}
										digits={digits}
									/>
								</b>
								<span>
									{points.some((p) => p.aggregated)
										? "Mean of readings"
										: "Avg"}{" "}
									<b>
										<CompactMetric
											value={summary.average}
											unit={unit}
											digits={digits}
										/>
									</b>
								</span>
							</>
						)}
						<small>
							{demo
								? "Simulated"
								: prefs.cadence === "paused"
									? "Paused"
									: data.hostData?.stale
										? "Stale · last sample"
										: "Last sample"}{" "}
							· <time>{sample ? clock(sample.at) : "-"}</time>
						</small>
					</div>
				</section>
				<div className="atlas-incident">
					<IncidentDesk data={data} instances={valid} compact />
				</div>
			</div>
		</div>
	);
}
