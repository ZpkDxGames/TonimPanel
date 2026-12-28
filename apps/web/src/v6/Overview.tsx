import { useRef, type ReactNode } from "react";
import { AtlasInstanceInspector } from "./AtlasInstanceInspector";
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
	PageHeader,
	Picker,
	SegmentedControl,
	tone,
} from "./UI";
import {
	clock,
	fmt,
	running,
	totals,
	type Workspace,
	type Prefs,
} from "./model";
import { TelemetryChart } from "./TelemetryChart";
import { chartWindow, hostChartPoint } from "./Metrics";
import { CAPACITY, WINDOWS, hostWindow, stats } from "./vps-metrics-fixture";
import type { Series } from "./fixtures";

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
			<MobileIncidentSummary
				data={data}
				instances={valid}
				identityIncomplete={identityIncomplete}
			/>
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
					<AtlasInstanceInspector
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
					<IncidentDesk
						data={data}
						instances={valid}
						compact
						identityIncomplete={identityIncomplete}
					/>
				</div>
			</div>
		</div>
	);
}
