import { PilotCard } from './Pilot';
import { cpuText } from './data-trust';
import { formatRate, usageBand } from "./telemetry";
import { useEventMenu } from "./Operations";
import { useGraph, usePrefs } from "./Overlays";
import { resourceWarnings, states } from "./model";
import type { ReactNode } from "react";
import { Icon } from "./Icon";
import {
	Traffic,
	Bar,
	CompactMetric,
	EventRow,
	InstanceCard,
	PageHeader,
	Picker,
	SegmentedControl,
	Signal,
	tone,
} from "./UI";
import { clock, fmt, totals, type Workspace, type Prefs } from "./model";
import { eventTarget } from "./model";
import { TelemetryChart } from "./TelemetryChart";
import { chartWindow, hostChartPoint } from "./Metrics";
import { CAPACITY, WINDOWS, hostWindow, stats } from "./vps-metrics-fixture";
import type { Series } from "./fixtures";
function KpiCard({
	icon,
	label,
	value,
	detail,
	band,
	color,
	children,
}: {
	icon: string;
	label: string;
	value: ReactNode;
	detail: string;
	band?: ReturnType<typeof usageBand>;
	color: string;
	children: ReactNode;
}) {
	return (
		<article
			className="panel kpi"
			data-usage={band}
			data-tip={`${label} · ${detail}`}
			style={tone(color)}
		>
			<div className="kpi-name">
				<Icon name={icon} size={16} />
				{label}
			</div>
			<div className="kpi-number">{value}</div>
			<small>{detail}</small>
			<div className="mini">{children}</div>
		</article>
	);
}
const signals = {
	cpu: ["CPU", "%", "accent", 1],
	memory: ["RAM", " GiB", "memory", 1],
	network: ["Total", "", "towny", 2],
	players: ["Players", "", "survival", 0],
} as const;
export function Overview({
	data,
	all,
	pilot, scopeLabel,
	series,
	change,
	range,
	resize, changeDensity,
}: Workspace & {
	series: Series;
	change: (s: Series) => void;
	range: number;
	resize: (n: number) => void;
	changeDensity: (density: Prefs["density"]) => void;
}) {
	const menu = useEventMenu(),
		prefs = usePrefs();
	const { worlds, healthy, unverified, players, slots } = totals(all),
		proxy = all.find((s) => s.proxy);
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
	const current = { ...host, players };
	const readings = data.history
		.filter(
			(p) => p.at >= data.updatedAt - range * 1000 && p.at <= data.updatedAt,
		)
		.slice(-1800);
	const hostByTime = new Map(data.hostData?.rows.map(row => [row.at, row]));
    const points = readings.map((p) => {
        const raw = hostByTime.get(p.at);
        if (raw && (series === "cpu" || series === "memory")) return hostChartPoint(raw, series);
        return { at: p.at, value: p[series], ...(raw?.rollup ? { aggregated: true } : {}) };
    });
	const summary = stats(points);
	const cpuBand = usageBand(host.cpu);
	const ramBand = usageBand(host.memory, host.ramGiB ?? 0);
	const warning = data.events.find((e) => e.level === "warn");
	const [name, unit, color, digits] = signals[series];
	const graph = useGraph("host:" + series, series === "network" ? "Total network" : name, color, series === "cpu" || series === "memory");
	const cpuGraph = useGraph("host:cpu", "Host CPU", "accent", true);
	const cpuSpark = readings.slice(-24).map((p) => ({
		at: p.at,
		value: p.cpu,
	}));
	const first = cpuSpark[0]?.at ?? data.updatedAt,
		span = Math.max(1, (cpuSpark.at(-1)?.at ?? first) - first);
	const path = cpuSpark
		.map((p, i) =>
			p.value === null
				? ""
				: (i === 0 || cpuSpark[i - 1]?.value === null ? "M" : "L") +
					((p.at - first) / span) * 94 +
					"," +
					(40 - p.value * 0.38),
		)
		.join(" ");
	const stopped = all.filter((instance) => !instance.telemetryStale && instance.state === "offline").length;
 const attention = all.filter((instance) => !instance.telemetryStale && (instance.state === "degraded" || instance.state === "crashed" ||
   (instance.state === "online" && resourceWarnings(instance).length > 0))).length;
	const proxyWarning =
		proxy?.state === "degraded" || proxy?.state === "crashed";
	return (
		<>
			<PageHeader title="Overview" subtitle={scopeLabel ?? "VPS host & Minecraft fleet"}>
				<span className="live">
					<i
						className={`dot ${all.length && healthy === all.length ? "good" : ""}`}
					/>
					{healthy}/{all.length} managed healthy{unverified > 0 ? ` · ${unverified} unverified` : ""}
				</span>
				<span className="live">
					<i className={`dot ${proxyWarning ? "warn" : ""}`} />
					{proxy?.name ?? "Proxy"} RTT <CompactMetric value={proxy?.ping} digits={2} unit=" ms"/>
				</span>
				{proxy ? (
					<a className="primary" href={eventTarget(proxy.id)}>
						Inspect {proxy.name}
						<Icon name="up" size={16} />
					</a>
				) : (
					<a className="primary" href="#fleet">
						Open fleet
					</a>
				)}
			</PageHeader>
			<div className="kpis">
				<KpiCard
					icon="cpu"
					band={cpuBand}
					label="Host CPU"
					value={cpuText(host.cpu)}
					detail={
						(host.vcpus === null
							? "vCPUs unavailable"
							: `${host.vcpus} vCPUs`) +
						" · host capacity · 1m load " +
						(host.load === null ? "—" : fmt(host.load, "", 2))
					}
					color="accent"
				>
					<button type="button" className="graph-mini" style={cpuGraph.style} {...cpuGraph.trigger}>
					<svg
						preserveAspectRatio="none"
						viewBox="0 0 94 42"
						aria-hidden="true"
					>
						<path d={path} fill="none" className="stroke" />
					</svg>
					</button>
				</KpiCard>
				<KpiCard
					icon="ram"
					band={ramBand}
					label="Host RAM"
					value={<CompactMetric value={host.memory} unit=" GiB" digits={1}/>}
					detail={
						host.ramGiB === null
							? "Capacity unavailable"
							: `of ${fmt(host.ramGiB, " GiB", 1)}`
					}
					color="memory"
				>
					{host.memory !== null && host.ramGiB !== null && (
						<Bar value={host.memory} limit={host.ramGiB} />
					)}
				</KpiCard>
				<KpiCard
					icon="users"
					label="Managed players online"
					value={<CompactMetric value={players}/>}
					detail={`${slots === null ? "—" : fmt(slots)} slots · ${worlds} managed games (no proxy)`}
					color="survival"
				>
					{players !== null && slots !== null && (
						<Bar value={players} limit={slots} />
					)}
				</KpiCard>
				<KpiCard
					icon="activity"
					label="VPS-to-proxy RTT"
					value={
						<strong className={proxyWarning ? "warn" : undefined}>
							<CompactMetric value={proxy?.ping} digits={2} unit=" ms"/>
						</strong>
					}
					detail={
						proxy
							? `${proxy.name} · ${states[proxy.state]} · loopback probe`
							: "No proxy configured"
					}
					color="velocity"
				>
					{proxy && (
						<a className="link" href={eventTarget(proxy.id)}>
							Inspect <Icon name="arrow" size={14} />
						</a>
					)}
				</KpiCard>
			</div>
			<div className="hero overview-hero">
				<section
					className="panel performance"
					style={tone(color)}
					data-usage={
						series === "cpu"
							? cpuBand
							: series === "memory"
								? ramBand
								: undefined
					}
				>
					<div className="row">
						<div className="graph-heading"><h2>Host performance</h2>{graph.button}</div>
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
					<TelemetryChart
						graph={graph}
						key={series + range}
						points={chartWindow(points)}
						{...{ series, unit, digits }}
						label={name}
                        capacity={series === "memory" ? host.ramGiB : series === "players" ? slots : null}
					/>
					<div className="caption">
						<i className="dot" style={graph.style} />
						{series === "network" ? (
							<>
								Total <b>{formatRate(host.network)}</b>
								<Traffic received={host.networkRx} sent={host.networkTx} />
								<span>
									{points.some(p => p.aggregated) ? "Mean of readings" : "Avg"} <b>{formatRate(summary.average)}</b>
								</span>
							</>
						) : (
							<>
								{name} <b><CompactMetric value={current[series]} unit={unit} digits={digits}/></b>
								<span>
									{points.some(p => p.aggregated) ? "Mean of readings" : "Avg"} <b><CompactMetric value={summary.average} unit={unit} digits={digits}/></b>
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
							· <time>{sample ? clock(sample.at) : "—"}</time>
						</small>
					</div>
				</section>
				<section className="panel alerts">
					<div className="row">
						<h2>Alerts & activity</h2>
						<a className="link" href="#history">
							Event history <Icon name="arrow" size={15} />
						</a>
					</div>
					{warning && (
						<div
							className="warning"
							{...menu(warning)}
							data-tip={warning.message}
						>
							<Signal event={warning} />
							<div>
								<strong>{warning.title}</strong>
								<p>{warning.message}</p>
							</div>
							<a className="button" href={eventTarget(warning.serverId)}>
								Inspect
							</a>
						</div>
					)}
					<div className="feed">
						{data.events
							.filter((e) => e !== warning)
							.slice(0, 3)
							.map((e) => (
								<EventRow key={e.id} event={e} />
							))}
					</div>
					<div className="summary row">
						<small>Fleet health</small>
						<div className="live">
							<i className={healthy && healthy === all.length ? "dot good" : "dot"} />
							{healthy} managed healthy{unverified > 0 && <span> · {unverified} unverified</span>}
							{stopped > 0 && <span><i className="dot"/> {stopped} stopped</span>}
                            {attention > 0 && <span className="warn"><i className="dot warn"/> {attention} {attention === 1 ? "needs" : "need"} attention</span>}
						</div>
					</div>
				</section>
			</div>
			<div className="section row overview-instance-heading">
				<h2>Instances</h2>
				<div className="overview-instance-tools">
					<div className="overview-density">
						<SegmentedControl label="Workspace density" options={[["comfortable", "Comfortable"], ["compact", "Compact"]]} value={prefs.density} change={changeDensity}/>
					</div>
					<a className="link" href="#fleet">Open fleet <Icon name="arrow" size={15} /></a>
				</div>
			</div>
			<div className="instances overview-instances" data-wide-fleet={all.length + (pilot && !all.some(s => s.id === "tonimbedrock") ? 1 : 0) >= 5}>
				{all.map((s) => (
					<InstanceCard key={s.id} s={s} />
				))}
				{pilot && !all.some(s => s.id === 'tonimbedrock') && <PilotCard feed={pilot} cores={host.vcpus}/>}
			</div>
		</>
	);
}
