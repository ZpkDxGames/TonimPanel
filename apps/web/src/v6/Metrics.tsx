import { diskUsageBand, diskUsageLabel, formatRate, usageBand } from "./telemetry";
import { useQuery } from "@tanstack/react-query";
import { request } from "../api/request";
import { useOperations } from "./Operations";
import { alignedCpuFootprint, cpuIdlePercent, CpuFootprint, CPU_FOOTPRINT_MAX_AGE_MS } from "./cpuFootprint";
import { useEffect, useState, type ReactNode } from "react";
import { useGraph, usePrefs } from "./Overlays";
import { TelemetryChart } from "./TelemetryChart";
import {
	Traffic,
	PageHeader,
	Bar,
	Readout,
	instanceRole,
	SegmentedControl,
	tone,
} from "./UI";
import { Icon } from "./Icon";
import { clock, fmt, type Workspace } from "./model";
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
// Keep real timestamps and retain an explicit null when thinning a bucket. Window statistics
// continue to use the unthinned samples.
export function chartWindow(points: ChartPoint[]): ChartPoint[] {
	if (points.length <= 900) return points;
	const result = points.slice(0, 1);
	const stride = Math.ceil(points.length / 900);
	for (let i = 1; i < points.length - 1; i += stride) {
		const bucket = points.slice(i, Math.min(i + stride, points.length - 1));
		const point = bucket.find((p) => p.value === null) ?? bucket[0];
		if (point) result.push(point);
	}
	const last = points.at(-1);
	if (last) result.push(last);
	return result;
}
function CpuCapacity({ used }: { used: number | null }) {
	const idle = cpuIdlePercent(used);
	const known = used !== null && idle !== null;
	return (
		<section>
			<div className="row">
				<h3>CPU capacity used</h3>
				<b>{fmt(known ? used : null, "%", 1)}</b>
			</div>
			<div className="stack cpu-capacity-track" data-usage={known ? usageBand(used) : "normal"} style={tone("accent")} aria-hidden="true">
				{known && <i style={{ width: `${used}%` }} />}
			</div>
			<div className="legend">
				<div><small>Used</small><b>{fmt(known ? used : null, "%", 1)}</b></div>
				<div><small>Idle</small><b>{fmt(idle, "%", 1)}</b></div>
			</div>
			{!known && <p>Awaiting a current host CPU sample.</p>}
		</section>
	);
}

function MemoryFootprint({ all, data }: Workspace) {
	const demo = import.meta.env.DEV && !data.authoritative;
	const sample = demo ? hostWindow(data, WINDOWS[0]).at(-1) : data.hostData?.rows.at(-1);
	const used = sample?.memory ?? null;
	const unit = " GiB";
	const segments = all.map((s) => ({
		id: s.id,
		role: instanceRole(s),
		name: s.name,
		value: s.memory,
	}));
	const knownTotal = segments.reduce((sum, item) => sum + (item.value ?? 0), 0);
	const overlap = used !== null && knownTotal > used;
	const split = used !== null && !overlap && segments.every(({ value }) => value !== null);
	segments.push({
		id: "other",
		role: "other",
		name: "Untracked",
		value: split && used !== null ? Math.max(0, used - knownTotal) : null,
	});
	return (
		<section>
			<div className="row">
				<h3>Memory in use</h3>
				<b>{fmt(used, unit, 1)}</b>
			</div>
			<div className="stack">
				{split &&
					segments.map(({ id, role, name, value }) => (
						<i
							key={role === "other" ? "untracked-remainder" : `instance-${id}`}
							data-tip={`${name} · ${fmt(value, unit, 1)}`}
							style={{
								...tone(role),
								width: `${((value ?? 0) / Math.max(used ?? 0, 0.01)) * 100}%`,
							}}
						/>
					))}
			</div>
			{!split && <p>{overlap ? "Instance readings exceed host usage; no remainder shown." : "Complete split unavailable."}</p>}
			<div className="legend">
				{segments.map(({ id, role, name, value }) => (
					<div key={role === "other" ? "untracked-remainder" : `instance-${id}`} data-tip={`${name} · ${fmt(value, unit, 1)}`} style={tone(role)}>
						<small><i className="dot" />{name}</small>
						<b>{fmt(value, unit, 1)}</b>
					</div>
				))}
			</div>
		</section>
	);
}
function Trend({
	kind,
	rows,
	color,
	windowLabel,
	ramGiB,
	children,
}: {
	kind: VpsKey;
	rows: HostRow[];
	windowLabel: string;
	ramGiB: number | null;
	color: string;
	children?: ReactNode;
}) {
	const points = rows.map((row) => ({ at: row.at, value: row[kind] })),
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
			className="panel trend"
			style={disk ? undefined : tone(color)}
			data-disk-usage={disk}
			data-usage={band}
			data-network={network}
		>
			<div className="row">
				<div>
					<div className="graph-heading"><h3 data-tip={hint}>{title}</h3>{graph.button}</div>
					<b>
						{network
							? value(summary.latest)
							: fmt(summary.latest, unit, digits)}
					</b>
					{disk && <small className="disk-usage-status">{diskUsageLabel[disk]} · Fixed capacity colors</small>}
				</div>
				{children}
			</div>
			<TelemetryChart
				graph={graph}
				key={kind}
				points={chartWindow(points)}
				series={kind}
				label={title}
				unit={unit}
				digits={digits}
			/>
			<div className="rollup">
				<Readout label="Avg">{value(summary.average)}</Readout>
				<Readout label="Peak">{value(summary.peak)}</Readout>
				<Readout label="Low">{value(summary.low)}</Readout>
				<Readout label="Window">{windowLabel}</Readout>
			</div>
		</article>
	);
}
export function Metrics({ data, all }: Workspace) {
	const { cadence } = usePrefs();
	const { live } = useOperations();
	const cpuFootprint = useQuery({
		queryKey: ["v6", "cpu-footprint", live?.owner?.username],
		enabled: data.authoritative === true && !!live?.owner,
		queryFn: async ({ signal }) => CpuFootprint.parse(await request("/api/vps/instances/cpu-footprint", { signal, cache: "no-store" })),
		refetchInterval: 3000,
		gcTime: 0,
	});
	const [, markCpuExpired] = useState(0);
	useEffect(() => {
		const at = Date.parse(cpuFootprint.data?.sampled_at ?? "");
		if (!Number.isFinite(at)) return;
		const expiresIn = at + CPU_FOOTPRINT_MAX_AGE_MS - Date.now();
		if (expiresIn <= 0) return;
		const timer = setTimeout(() => markCpuExpired((value) => value + 1), expiresIn + 20);
		return () => clearTimeout(timer);
	}, [cpuFootprint.data?.sampled_at]);
	const alignedCpu = alignedCpuFootprint(cpuFootprint.isError || !live?.owner ? undefined : cpuFootprint.data, all.map(({ id }) => id), Date.now());
	const [range, setRange] = useState("1min");
	const [compute, cpu] = useState<"cpu" | "load">("cpu"),
		[network, traffic] = useState<"networkRx" | "networkTx">("networkRx"),
		[storage, disk] = useState<"disk" | "diskRead" | "diskWrite">("disk");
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
	return (
		<>
			<PageHeader
				title="Metrics"
				subtitle="Host compute, memory, storage & traffic"
			>
				<span className="live">
					<Icon name="layers" size={15} />
					{demo
						? "Simulated"
						: cadence === "paused"
							? "Paused"
							: telemetry?.stale
								? "Stale · last sample"
								: now
									? "Live telemetry"
									: "Waiting for telemetry"}
				</span>
				<a className="button" href="#fleet">
					Open fleet <Icon name="arrow" size={15} />
				</a>
			</PageHeader>
			<section className="panel snapshot">
				<div className="row">
					<h2>Host snapshot</h2>
					<time>{now ? clock(now.at) : "—"}</time>
				</div>
				<div className="gauges">
					<Readout label="CPU utilization" band={usageBand(cpuUsage)}>
						{fmt(cpuUsage, "%", 1)}
						{cpuUsage !== null && <Bar value={cpuUsage} limit={100} />}
						<small>
							1m load {fmt(now?.load ?? null, "", 2)} ·{" "}
							{fmt(telemetry?.vcpus ?? null)} vCPUs
						</small>
					</Readout>
					<Readout label="RAM in use" band={usageBand(memory, ramGiB ?? 0)}>
						{fmt(memory, " GiB", 1)}
						{memory !== null && ramGiB !== null && (
							<Bar value={memory} limit={ramGiB} />
						)}
						<small>Capacity {fmt(ramGiB, " GiB", 1)}</small>
					</Readout>
					<Readout label="Root disk" diskBand={rootDiskBand}>
						{rootDiskBand === 'unavailable' ? 'Not available' : fmt(diskUsage, "%", 1)}
						{diskUsage !== null && rootDiskBand !== 'unavailable' && <Bar value={diskUsage} limit={100} />}
						<small>
							{diskUsageLabel[rootDiskBand]} · {fmt(telemetry?.freeDiskGiB ?? null, " GiB free", 1)} of{" "}
							{fmt(diskGiB, " GiB", 1)}
						</small>
					</Readout>
					<Readout label="Network traffic">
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
			<section className="panel footprint">
				<h2>Instance resource footprint</h2>
				<div className="pair">
					<CpuCapacity used={demo ? hostWindow(data, WINDOWS[0]).at(-1)?.cpu ?? null : alignedCpu?.host ?? null} />
					<MemoryFootprint data={data} all={all} />
				</div>
				<p>
					CPU shows total host usage and idle capacity. Untracked memory includes other host processes.
				</p>
			</section>
			<div className="section row">
				<h2>Resource trends</h2>
				<SegmentedControl
					label="Timeframe"
					options={WINDOWS.map((w) => [w.id, w.label] as const)}
					value={range}
					change={setRange}
				/>
			</div>
			<div className="trends" key={range}>
				<Trend
					kind={compute}
					rows={rows}
					{...{ windowLabel, ramGiB }}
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
					{...{ windowLabel, ramGiB }}
					color="lobby"
				/>
				<Trend
					kind={network}
					rows={rows}
					{...{ windowLabel, ramGiB }}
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
					{...{ windowLabel, ramGiB }}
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
			<p className="note">
				Dashed amber segments indicate missing samples. Statistics use available
				readings only.
			</p>
		</>
	);
}
