import { Archive } from "./Archive";
import {
	diskUsageBand,
	diskUsageLabel,
	formatRate,
	usageBand,
} from "./telemetry";
import { useQuery } from "@tanstack/react-query";
import { request } from "../api/request";
import { useOperations } from "./Operations";
import { useBedrockRuntime } from "./BedrockRuntime";
import { cpuText, measured, measuredSum } from "./data-trust";
import {
	alignedCpuFootprint,
	cpuIdlePercent,
	CpuFootprint,
	CPU_FOOTPRINT_MAX_AGE_MS,
} from "./cpuFootprint";
import { useEffect, useState, type ReactNode } from "react";
import { useGraph, usePrefs } from "./Overlays";
import { TelemetryChart } from "./TelemetryChart";
import {
	Traffic,
	PageHeader,
	CompactMetric,
	Bar,
	Readout,
	instanceRole,
	SegmentedControl,
	tone,
} from "./UI";
import { Icon } from "./Icon";
import { clock, fmt, running, type Workspace } from "./model";
import {
	CAPACITY,
	WINDOWS,
	fictitiousBoot,
	hostWindow,
	stats,
	uptimeText,
	type VpsKey,
} from "./vps-metrics-fixture";
import type { HostRow } from "./live-adapters";
import {
	extremumLabel,
	suppliedCoverage,
	type MetricsViewState,
} from "./metrics-view";
export { initialMetricsView, type MetricsViewState } from "./metrics-view";
import type { ChartPoint } from "./orbit-chart-math";
type Meta = { title: string; unit: string; hint: string; digits: number };
const meta: Record<VpsKey, Meta> = {
	cpu: {
		title: "CPU utilization",
		unit: "%",
		hint: "Total busy time across all host vCPUs",
		digits: 1,
	},
	load: {
		title: "1-minute load",
		unit: "",
		hint: "Runnable and waiting tasks; not a percent",
		digits: 2,
	},
	memory: {
		title: "RAM in use",
		unit: " GiB",
		hint: "Used RAM as reported by the host",
		digits: 1,
	},
	disk: {
		title: "Root disk utilization",
		unit: "%",
		hint: "Space used on the host root volume",
		digits: 1,
	},
	diskRead: {
		title: "Disk read rate",
		unit: " MiB/s",
		hint: "Read throughput on the host root volume",
		digits: 2,
	},
	diskWrite: {
		title: "Disk write rate",
		unit: " MiB/s",
		hint: "Write throughput on the host root volume",
		digits: 2,
	},
	networkRx: {
		title: "Received",
		unit: "",
		hint: "Inbound network rate; missing samples remain gaps",
		digits: 2,
	},
	networkTx: {
		title: "Sent",
		unit: "",
		hint: "Outbound network rate; missing samples remain gaps",
		digits: 2,
	},
};
// The live history is already bounded. Keep each real timestamp, gap and extremum.
export function chartWindow(points: ChartPoint[]): ChartPoint[] {
	return points.slice(-1800);
}
export function hostChartPoint(row: HostRow, kind: VpsKey): ChartPoint {
	const rollup = row.rollup;
	return {
		at: row.at,
		value: row[kind],
		...(rollup
			? {
					aggregated: true,
					minimum: kind === "cpu" ? rollup.cpuMin : null,
					maximum:
						kind === "cpu"
							? rollup.cpuMax
							: kind === "memory"
								? rollup.memoryMax
								: null,
				}
			: {}),
	};
}
function CpuCapacity({
	used,
	aligned,
	privatePilot,
}: {
	used: number | null;
	aligned?: ReturnType<typeof alignedCpuFootprint>;
	privatePilot: boolean;
}) {
	const idle = cpuIdlePercent(used);
	const known = used !== null && idle !== null;
	return (
		<section className="footprint-column atlas-cpu-ledger">
			<header className="footprint-heading">
				<div className="row">
					<h3>CPU capacity used · host total</h3>
					<b>{cpuText(known ? used : null)}</b>
				</div>
				<div className="row metric-scope-detail">
					<small>All vCPUs · host-capacity share</small>
				</div>
			</header>
			<div
				className="stack cpu-capacity-track"
				data-usage={known ? usageBand(used) : "normal"}
				style={tone("accent")}
				aria-hidden="true"
			>
				{known && <i style={{ width: `${used}%` }} />}
			</div>
			<div className="legend">
				<div>
					<small>Used</small>
					<b>{cpuText(known ? used : null)}</b>
				</div>
				<div>
					<small>Idle</small>
					<b>{cpuText(idle)}</b>
				</div>
			</div>
			<div className="footprint-notes">
				{!known && <p>Awaiting a current host CPU sample.</p>}
				{aligned?.complete &&
				aligned.host != null &&
				aligned.untracked != null ? (
					<p>
						Same {aligned.windowSeconds.toFixed(1)} s window (rounded): managed{" "}
						{cpuText(aligned.host - aligned.untracked)} + other host activity{" "}
						{cpuText(aligned.untracked)} ≈ host {cpuText(aligned.host)}.
						{privatePilot &&
							" Other activity includes the independent pilot; its own sample is not reconciled here."}
					</p>
				) : (
					known && (
						<p>Managed CPU reconciliation is unavailable for this sample.</p>
					)
				)}
			</div>
		</section>
	);
}

function MemoryFootprint({ all, data, pilot }: Workspace) {
	const demo = import.meta.env.DEV && !data.authoritative;
	const host = demo
		? hostWindow(data, WINDOWS[0]).at(-1)
		: data.hostData?.rows.at(-1);
	const used = data.hostData?.stale ? null : (host?.memory ?? null);
	const independent = !!pilot && !all.some((s) => s.id === "tonimbedrock");
	const { sample: container } = useBedrockRuntime(independent);
	const segments = all.map((s) => ({
		id: s.id,
		name: s.name,
		role: instanceRole(s),
		value:
			data.instanceReadingsStale || s.telemetryStale || !running(s)
				? null
				: s.memory,
	}));
	const active = all.filter(running);
	const total = measuredSum(
		active.map((s) =>
			data.instanceReadingsStale || s.telemetryStale ? null : s.memory,
		),
	);
	const known = segments.filter((item) => measured(item.value));
	const pilotMemory =
		independent && measured(container?.memory_bytes)
			? container.memory_bytes / 2 ** 30
			: null;
	return (
		<section className="footprint-column atlas-ram-ledger">
			<header className="footprint-heading">
				<div className="row">
					<h3>Memory in use · host total</h3>
					<b>
						<CompactMetric
							value={used}
							unit=" GiB"
							digits={1}
							reason="Current host memory sample unavailable"
						/>
					</b>
				</div>
				<div className="row metric-scope-detail">
					<small>
						Managed running process RSS · {known.length}/{active.length}{" "}
						reporting
					</small>
					<b>
						<CompactMetric
							value={total}
							unit=" GiB"
							digits={1}
							reason="Complete managed process RSS subtotal unavailable"
						/>
					</b>
				</div>
			</header>
			<div
				className="stack"
				role="img"
				aria-label={
					total == null
						? "Managed process RSS composition unavailable"
						: total === 0
							? "No measured managed process RSS to partition"
							: "Composition of reported managed process RSS only"
				}
			>
				{total != null &&
					total > 0 &&
					known.map(({ id, role, name, value }) => (
						<i
							key={id}
							data-tip={`${name} · ${fmt(value, " GiB", 1)} RSS`}
							style={{
								...tone(role),
								width: `${((value ?? 0) / total) * 100}%`,
							}}
						/>
					))}
			</div>
			<div className="legend">
				{segments.map(({ id, role, name, value }) => (
					<div key={id} style={tone(role)}>
						<small>
							<i className="dot" />
							{name} · RSS
						</small>
						<b>
							<CompactMetric
								value={value}
								unit=" GiB"
								digits={1}
								reason="No current running process RSS sample"
							/>
						</b>
					</div>
				))}
				{independent && (
					<div style={tone("other")}>
						<small>
							<i className="dot" />
							Private pilot · container RAM
						</small>
						<b>
							<CompactMetric
								value={pilotMemory}
								unit=" GiB"
								digits={1}
								reason="Independent container sample unavailable"
							/>
						</b>
					</div>
				)}
			</div>
			<div className="footprint-notes">
				{total == null && <p>Complete managed RSS subtotal unavailable.</p>}
				<p>
					Host used RAM = total minus available. RSS can overlap shared pages
					and exceed host used RAM. Container accounting is separate; exact
					other-process memory is not collected.
				</p>
			</div>
		</section>
	);
}
function Trend({
	kind,
	rows,
	color,
	windowLabel,
	stale,
	ramGiB,
	children,
}: {
	kind: VpsKey;
	rows: HostRow[];
	windowLabel: string;
	stale: boolean;
	ramGiB: number | null;
	color: string;
	children?: ReactNode;
}) {
	const points = rows.map((row) => hostChartPoint(row, kind)),
		{ title, unit, digits, hint } = meta[kind],
		summary = stats(points);
	const network = kind === "networkRx" || kind === "networkTx";
	const disk = kind === "disk" ? diskUsageBand(summary.latest) : undefined;
	const band =
		kind === "memory"
			? usageBand(summary.latest, ramGiB ?? 0)
			: kind === "cpu"
				? usageBand(summary.latest)
				: undefined;
	const graph = useGraph("host:" + kind, title, color, band !== undefined);
	const value = (n: number | null) =>
		network ? formatRate(n) : fmt(n, unit, digits);
	return (
		<article
			className="panel trend atlas-metrics-trend"
			style={disk ? undefined : tone(color)}
			data-disk-usage={disk}
			data-usage={band}
			data-network={network}
		>
			<div className="row atlas-metrics-trend-head">
				<div className="atlas-metrics-reading">
					<div className="graph-heading">
						<h3 data-tip={hint}>{title}</h3>
						{graph.button}
					</div>
					<div className="atlas-metrics-value">
						<b>
							{network
								? value(summary.latest)
								: fmt(summary.latest, unit, digits)}
						</b>
						<small>{stale ? "Last reported" : "Latest reading"}</small>
					</div>
					{disk && (
						<small className="disk-usage-status">
							{diskUsageLabel[disk]} · Fixed capacity colors
						</small>
					)}
				</div>
				{children}
			</div>
			<TelemetryChart
				graph={graph}
				key={kind}
				points={chartWindow(points)}
				series={kind}
				capacity={kind === "memory" ? ramGiB : null}
				label={title}
				unit={unit}
				digits={digits}
			/>
			<div className="rollup atlas-metrics-rollup">
				<Readout
					label={points.some((p) => p.aggregated) ? "Mean of readings" : "Avg"}
				>
					{value(summary.average)}
				</Readout>
				<Readout
					label={extremumLabel(
						"Reported peak",
						summary.peakCount,
						summary.count,
					)}
				>
					{value(summary.peak)}
				</Readout>
				<Readout
					label={extremumLabel("Reported low", summary.lowCount, summary.count)}
				>
					{value(summary.low)}
				</Readout>
				<Readout label="Sample evidence">
					{suppliedCoverage(summary.count, summary.total, "readings")}
				</Readout>
			</div>
			<div className="atlas-metrics-trend-note">
				<span>{windowLabel} selected</span>
				<span>
					{summary.count === 0
						? "No measured values"
						: summary.lowCount < summary.count ||
								summary.peakCount < summary.count
							? "Extrema only where reported"
							: summary.count < summary.total
								? "Unmeasured positions remain gaps"
								: "Available sample positions only"}
				</span>
			</div>
		</article>
	);
}
export function Metrics({
	data,
	all,
	pilot,
	scopeLabel,
	view,
	onViewChange,
}: Workspace & {
	view: MetricsViewState;
	onViewChange(next: MetricsViewState): void;
}) {
	const { cadence } = usePrefs();
	const { live } = useOperations();
	const { mode, range, compute, network, storage, archive } = view;
	const setMode = (mode: MetricsViewState["mode"]) =>
		onViewChange({ ...view, mode });
	const setRange = (range: MetricsViewState["range"]) =>
		onViewChange({ ...view, range });
	const cpu = (compute: MetricsViewState["compute"]) =>
		onViewChange({ ...view, compute });
	const traffic = (network: MetricsViewState["network"]) =>
		onViewChange({ ...view, network });
	const disk = (storage: MetricsViewState["storage"]) =>
		onViewChange({ ...view, storage });
	const cpuFootprint = useQuery({
		queryKey: ["v6", "cpu-footprint", live?.owner?.username],
		enabled: mode === "live" && data.authoritative === true && !!live?.owner,
		queryFn: async ({ signal }) =>
			CpuFootprint.parse(
				await request("/api/vps/instances/cpu-footprint", {
					signal,
					cache: "no-store",
				}),
			),
		refetchInterval: mode === "live" && cadence !== "paused" ? 3000 : false,
		gcTime: 0,
	});
	const [, markCpuExpired] = useState(0);
	useEffect(() => {
		const at = Date.parse(cpuFootprint.data?.sampled_at ?? "");
		if (!Number.isFinite(at)) return;
		const expiresIn = at + CPU_FOOTPRINT_MAX_AGE_MS - Date.now();
		if (expiresIn <= 0) return;
		const timer = setTimeout(
			() => markCpuExpired((value) => value + 1),
			expiresIn + 20,
		);
		return () => clearTimeout(timer);
	}, [cpuFootprint.data?.sampled_at]);
	const alignedCpu = alignedCpuFootprint(
		cpuFootprint.isError ||
			!live?.owner ||
			data.hostData?.stale ||
			data.instanceReadingsStale
			? undefined
			: cpuFootprint.data,
		all.map(({ id }) => id),
		Date.now(),
	);
	const window = WINDOWS.find((w) => w.id === range) ?? WINDOWS[1];
	const demo = import.meta.env.DEV && !data.authoritative;
	const [boot] = useState(() => (demo ? fictitiousBoot(data.updatedAt) : null));
	const telemetry = demo
		? {
				rows: hostWindow(data, window).map((row) => ({
					...row,
					players: null,
				})),
				ramGiB: CAPACITY.ramGiB,
				diskGiB: CAPACITY.diskGiB,
				freeDiskGiB: CAPACITY.diskGiB * (1 - data.host.disk / 100),
				vcpus: CAPACITY.vcpus,
				uptimeSeconds: boot === null ? null : (data.updatedAt - boot) / 1000,
				stale: false,
			}
		: data.hostData;
	const now = telemetry?.rows.at(-1);
	const end = now?.at ?? data.updatedAt;
	const rows =
		telemetry?.rows
			.filter((row) => row.at >= end - window.ms && row.at <= end)
			.slice(-1800) ?? [];
	const cpuUsage = now?.cpu ?? null,
		memory = now?.memory ?? null,
		diskUsage = now?.disk ?? null;
	const ramGiB = telemetry?.ramGiB ?? null;
	const diskGiB = telemetry?.diskGiB ?? null;
	const rootDiskBand = diskUsageBand(diskUsage);
	const windowLabel = window.label;
	const firstRow = rows.at(0),
		lastRow = rows.at(-1);
	const stale = !!telemetry?.stale;
	return (
		<div className="atlas-metrics" data-metrics-mode={mode}>
			<PageHeader
				title="Resources"
				subtitle={scopeLabel ?? "Host compute, memory, storage & traffic"}
			>
				<span className="live">
					<Icon name="layers" size={15} />
					{mode === "archive"
						? "Collector archive"
						: demo
							? "Simulated"
							: cadence === "paused"
								? "Paused"
								: telemetry?.stale
									? "Stale · last sample"
									: now
										? "Live telemetry"
										: "Waiting for telemetry"}
				</span>
				<SegmentedControl
					label="Metrics source"
					value={mode}
					change={setMode}
					options={[
						["live", "Live"],
						["archive", "Archive"],
					]}
				/>
			</PageHeader>
			{mode === "archive" ? (
				<Archive
					enabled={data.authoritative === true && !!live?.owner}
					view={archive}
					onViewChange={(archive) => onViewChange({ ...view, archive })}
				/>
			) : (
				<>
					<section
						className="panel snapshot atlas-metrics-snapshot"
						aria-label="Host snapshot"
					>
						<div className="row">
							<h2>
								Host snapshot · {stale ? "last reported" : "latest sample"}
							</h2>
							<time>{now ? clock(now.at) : "—"}</time>
						</div>
						<div className="gauges">
							<Readout label="Host CPU capacity" band={usageBand(cpuUsage)}>
								{fmt(cpuUsage, "%", 1)}
								{cpuUsage !== null && <Bar value={cpuUsage} limit={100} />}
								<small>
									1m load {fmt(now?.load ?? null, "", 2)} ·{" "}
									{fmt(telemetry?.vcpus ?? null)} vCPUs
								</small>
							</Readout>
							<Readout
								label="Host RAM in use"
								band={usageBand(memory, ramGiB ?? 0)}
							>
								{fmt(memory, " GiB", 1)}
								{memory !== null && ramGiB !== null && (
									<Bar value={memory} limit={ramGiB} />
								)}
								<small>Capacity {fmt(ramGiB, " GiB", 1)}</small>
							</Readout>
							<Readout label="Host root disk" diskBand={rootDiskBand}>
								{rootDiskBand === "unavailable"
									? "Not available"
									: fmt(diskUsage, "%", 1)}
								{diskUsage !== null && rootDiskBand !== "unavailable" && (
									<Bar value={diskUsage} limit={100} />
								)}
								<small>
									{diskUsageLabel[rootDiskBand]} ·{" "}
									{fmt(telemetry?.freeDiskGiB ?? null, " GiB free", 1)} of{" "}
									{fmt(diskGiB, " GiB", 1)}
								</small>
							</Readout>
							<Readout label="Host network traffic">
								<Traffic
									received={now?.networkRx ?? null}
									sent={now?.networkTx ?? null}
								/>
							</Readout>
							<Readout label="Uptime">
								{telemetry?.uptimeSeconds == null
									? "—"
									: uptimeText(telemetry.uptimeSeconds * 1000)}
								<small>Reported by the host</small>
							</Readout>
						</div>
					</section>
					<div className="row atlas-metrics-workbench-heading">
						<div className="studio-section-title">
							<small className="studio-kicker">Live window</small>
							<h2>Resource trends</h2>
							<p className="atlas-metrics-window-evidence">
								{firstRow && lastRow
									? "Reading timestamps " +
										clock(firstRow.at) +
										" – " +
										clock(lastRow.at)
									: "No supplied readings for this window"}
								{stale
									? " · Last reported"
									: cadence === "paused"
										? " · Paused"
										: ""}
							</p>
						</div>

						<SegmentedControl
							label="Timeframe"
							options={WINDOWS.map((w) => [w.id, w.label] as const)}
							value={range}
							change={setRange}
						/>
					</div>
					<div className="trends atlas-metrics-chart-grid" key={range}>
						<Trend
							kind={compute}
							rows={rows}
							{...{ windowLabel, ramGiB, stale }}
							color="accent"
						>
							<SegmentedControl
								label="Compute signal"
								value={compute}
								change={cpu}
								options={[
									["cpu", "CPU"],
									["load", "Load"],
								]}
							/>
						</Trend>
						<Trend
							kind="memory"
							rows={rows}
							{...{ windowLabel, ramGiB, stale }}
							color="memory"
						/>
						<Trend
							kind={network}
							rows={rows}
							{...{ windowLabel, ramGiB, stale }}
							color={network === "networkRx" ? "survival" : "towny"}
						>
							<SegmentedControl
								label="Network signal"
								icons={["received", "sent"]}
								value={network}
								change={traffic}
								options={[
									["networkRx", "Received"],
									["networkTx", "Sent"],
								]}
							/>
						</Trend>
						<Trend
							kind={storage}
							rows={rows}
							{...{ windowLabel, ramGiB, stale }}
							color="velocity"
						>
							<SegmentedControl
								label="Disk signal"
								value={storage}
								change={disk}
								options={[
									["disk", "Used"],
									["diskRead", "Read"],
									["diskWrite", "Write"],
								]}
							/>
						</Trend>
					</div>
					<p className="note atlas-metrics-evidence-note">
						Dashed amber segments indicate missing samples. Statistics use
						available readings only. Historical buckets show means and available
						extrema; missing bucket extrema are excluded from reported peaks and
						lows.
					</p>{" "}
					<section className="panel footprint atlas-metrics-ledger">
						<h2>Instance resource footprint</h2>
						<div className="pair">
							<CpuCapacity
								used={
									demo
										? (hostWindow(data, WINDOWS[0]).at(-1)?.cpu ?? null)
										: (alignedCpu?.host ?? null)
								}
								aligned={alignedCpu}
								privatePilot={
									!!pilot && !all.some((s) => s.id === "tonimbedrock")
								}
							/>
							<MemoryFootprint data={data} all={all} pilot={pilot} />
						</div>
						<p>
							CPU is total host capacity (used + idle). Memory sources have
							different accounting bases.
						</p>
					</section>
				</>
			)}
		</div>
	);
}
