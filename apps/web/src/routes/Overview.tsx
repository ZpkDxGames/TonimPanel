import {
	Activity,
	ArrowRight,
	ArrowUpRight,
	Cpu,
	Gauge,
	HardDrive,
	Layers3,
	MemoryStick,
	Network,
	Radio,
} from "lucide-react";
import "./operations.css";
import { lazy, Suspense, type ReactNode, useId, useState } from "react";
import { ReadingAge, signalKind } from "../components/TelemetryFreshness";
import { OrbitalSignal } from "../components/OrbitalSignal";
import { CpuTrendChart } from "../components/CpuTrendChart";
import {
	countByStatus,
	type FleetServer,
	STATUS_ORDER,
} from "../fleet/fleetModel";
import { retryNow, useStream } from "../stores/telemetry";

const History = lazy(() => import("./History"));
const gib = (v: number | null | undefined) =>
	v == null ? "—" : `${(v / 2 ** 30).toFixed(1)} GiB`;
const bps = (v: number | null | undefined) =>
	v == null
		? "—"
		: v >= 1048576
			? `${(v / 1048576).toFixed(1)} MiB/s`
			: v >= 1024
				? `${(v / 1024).toFixed(1)} KiB/s`
				: `${v} B/s`;
function Ring({
	name,
	value,
	total,
	level,
}: {
	name: string;
	level?: string;
	value: number | null | undefined;
	total: number | null | undefined;
}) {
	const percent = value != null && total ? (100 * value) / total : null;
	const ringId = useId();
	const stroke =
		level === "Critical"
			? "var(--crit)"
			: level === "Warning"
				? "var(--warn)"
				: `url(#${ringId})`;
	return (
		<figure>
			<svg
				width="104"
				height="104"
				viewBox="0 0 104 104"
				role="img"
				aria-label={name}
			>
				<title>{name}</title>
				<defs>
					<linearGradient id={ringId} x1="0" y1="0" x2="1" y2="1">
						<stop stopColor="var(--ops-ring-a)" />
						<stop offset="1" stopColor="var(--ops-ring-b)" />
					</linearGradient>
				</defs>
				<circle
					cx="52"
					cy="52"
					r="43"
					fill="none"
					stroke="var(--line-default)"
					strokeWidth="10"
				/>
				{percent != null && percent > 0 && (
					<circle
						cx="52"
						cy="52"
						r="43"
						fill="none"
						className="ops-ring-fill"
						stroke={stroke}
						strokeLinecap="round"
						pathLength="100"
						strokeDasharray="100 100"
						strokeDashoffset={100 - Math.max(0, Math.min(percent, 100))}
						strokeWidth="10"
						transform="rotate(-90 52 52)"
					/>
				)}
				<text x="52" y="56" textAnchor="middle" fill="var(--ops-ink)">
					{percent == null ? "—" : `${percent.toFixed(0)}%`}
				</text>
			</svg>
			<figcaption>
				{name}
				<small>
					{gib(value)} of {gib(total)}
				</small>
			</figcaption>
		</figure>
	);
}
export default function Overview({
	fleet,
	openFleet,
	openHost,
	ribbon,
	healthKnown,
}: {
	fleet: FleetServer[] | undefined;
	openFleet: (id?: string) => void;
	openHost: () => void;
	ribbon: ReactNode;
	healthKnown: boolean;
}) {
	const s = useStream((state) => state);
	const [cpuView, setCpuView] = useState<"trend" | "cores">("trend");
	const p = s.sample?.payload;
	const kind = signalKind(s.status, s.stale, Boolean(p), s.transport);
	const retained = kind === "retained";
	const attention = fleet?.filter(
		(i) => i.status === "crashed" || i.status === "degraded",
	);
	const first = attention?.[0];
	const counts = fleet ? countByStatus(fleet) : null;
	const groups = counts
		? [
				{ label: "Online", count: counts.online, tone: "online" },
				{ label: "Stopped", count: counts.offline, tone: "idle" },
				{
					label: "Attention",
					count: counts.crashed + counts.degraded,
					tone: "warn",
				},
				{
					label: "Transitioning",
					count: counts.starting + counts.stopping + counts.restarting,
					tone: "transition",
				},
			]
		: [];
	const preview = [...(fleet ?? [])]
		.sort(
			(a, b) =>
				STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
				a.name.localeCompare(b.name),
		)
		.slice(0, 1);
	const pressure = [s.cpu, s.ram, s.disk].some(
		(v) => v === "Critical" || v === "Warning",
	);
	const headline = !p
		? "Awaiting host signal"
		: retained
			? "Host signal delayed"
			: first
				? "Fleet needs attention"
				: pressure
					? "Host under pressure"
					: !healthKnown || fleet === undefined
						? "Host telemetry current"
						: "Host operational";
	const readings = [
		{
			name: "CPU load",
			value:
				p?.cpu.total_percent == null
					? "—"
					: `${p.cpu.total_percent.toFixed(0)}%`,
			detail: s.cpu,
			context: p?.cpu.core_count
				? `${p.cpu.core_count} logical cores`
				: "CPU cores unavailable",
			percent: p?.cpu.total_percent,
			Icon: Cpu,
		},
		{
			name: "Host OS RAM",
			value: gib(p?.memory.used_bytes),
			detail: s.ram,
			context: p?.memory.total_bytes
				? `of ${gib(p.memory.total_bytes)} · not JVM heap`
				: "Host memory · not JVM heap",
			percent:
				p?.memory.used_bytes != null && p.memory.total_bytes
					? (100 * p.memory.used_bytes) / p.memory.total_bytes
					: null,
			Icon: MemoryStick,
		},
		{
			name: "Root disk",
			value: gib(p?.disk.used_bytes),
			detail: s.disk,
			context: p?.disk.total_bytes
				? `of ${gib(p.disk.total_bytes)} capacity`
				: "Capacity unavailable",
			percent:
				p?.disk.used_bytes != null && p.disk.total_bytes
					? (100 * p.disk.used_bytes) / p.disk.total_bytes
					: null,
			Icon: HardDrive,
		},
		{
			name: "Inbound",
			value: bps(p?.network.rx_bps),
			detail: p?.network.interface || "Interface unavailable",
			context: `TX ${bps(p?.network.tx_bps)}`,
			percent: null,
			Icon: Network,
		},
	];
	return (
		<div className="overview operations numeric">
			<div className="ops-headband">
				<header className="ops-overview-heading">
					<div>
						<p className="ops-label">Infrastructure / Host telemetry</p>
						<h1>Overview</h1>
					</div>
					<span className="ops-dashboard-signal" data-signal={kind}>
						<i className="tp-signal-dot" aria-hidden="true" />
						{kind === "live"
							? "Live stream"
							: kind === "polling"
								? "HTTPS polling"
								: retained
									? "Retained readings"
									: "Awaiting telemetry"}
					</span>
				</header>
				{ribbon}
			</div>
			<section className="ops-hero">
				<div className="ops-orbit-panel">
					<OrbitalSignal />
					<span className="ops-orbit-caption">
						<i
							className="tp-signal-dot"
							data-signal={kind}
							aria-hidden="true"
						/>
						{p?.hostname ?? "No host sample"}
					</span>
				</div>
				<div className="ops-hero-copy">
					<p className="ops-label">
						<Radio size={16} aria-hidden="true" /> Host status
					</p>
					<h2>{headline}</h2>
					<span
						className="ops-signal-badge"
						data-tone={
							!p
								? "idle"
								: retained || kind === "polling" || first || pressure
									? "warning"
									: "ok"
						}
					>
						<span aria-hidden="true" />
						{!p
							? "Awaiting telemetry"
							: retained
								? "Signal delayed"
								: kind === "polling"
									? "Current via polling"
									: first || pressure
										? "Review health"
										: "Signal current"}
					</span>
					<div className="ops-provenance">
						<p className="ops-host-name">
							{kind === "live"
								? "WebSocket stream"
								: kind === "polling"
									? "WebSocket reconnecting · HTTPS polling"
									: retained
										? "Last successfully received frame"
										: "Waiting for a valid telemetry frame"}
						</p>
						{s.sample && (
							<ReadingAge
								timestamp={s.sample.timestamp}
								prefix={retained ? "Retained" : "Sample"}
							/>
						)}
					</div>
					{first && (
						<p className="ops-attention-line">
							{first.name} · {first.status}
						</p>
					)}
					<button
						type="button"
						onClick={() => (first ? openFleet(first.id) : openHost())}
					>
						{first ? "Inspect instance" : "Host diagnostics"}{" "}
						<ArrowUpRight size={16} />
					</button>
					{s.status === "reconnecting" && (
						<button type="button" onClick={retryNow}>
							Retry connection · attempt {s.attempt}
						</button>
					)}
				</div>
			</section>
			<section className="ops-fleet">
				<div className="ops-fleet-topline">
					<p className="ops-label">
						<Layers3 size={16} /> Instance fleet
					</p>
					<button
						type="button"
						className="ops-all-fleet"
						onClick={() => openFleet()}
					>
						View instances <ArrowRight size={15} />
					</button>
				</div>
				<div className="ops-fleet-headline">
					<h2>
						{counts ? counts.online : "—"} <small>online</small>
					</h2>
					<span>
						{fleet ? `${fleet.length} registered` : "Inventory unavailable"}
					</span>
				</div>
				{counts && fleet && fleet.length > 0 && (
					<>
						<div className="ops-fleet-segments" aria-hidden="true">
							{groups
								.filter((g) => g.count > 0)
								.map((g) => (
									<span
										key={g.label}
										data-tone={g.tone}
										style={{ flexGrow: g.count }}
									/>
								))}
						</div>
						<ul className="ops-fleet-legend">
							{groups.map((g) => (
								<li key={g.label}>
									<span data-tone={g.tone} aria-hidden="true" />
									<strong>{g.count}</strong>
									{g.label}
								</li>
							))}
						</ul>
						<ul className="ops-fleet-preview">
							{preview.map((server) => (
								<li key={server.id}>
									<button type="button" onClick={() => openFleet(server.id)}>
										<span>
											<strong>{server.name}</strong>
											<small>{server.software}</small>
										</span>
										<small
											className="ops-fleet-state"
											data-state={server.status}
										>
											{server.status}
										</small>
										<ArrowUpRight size={14} aria-hidden="true" />
									</button>
								</li>
							))}
						</ul>
					</>
				)}
				{fleet && !fleet.length && <p>No instances registered.</p>}
			</section>
			<dl className="host-strip ops-kpis">
				{readings.map(({ name, value, detail, context, percent, Icon }) => (
					<div key={name}>
						<dt>
							<span className="ops-icon-tile">
								<Icon size={18} aria-hidden="true" />
							</span>
							{name}
						</dt>
						<dd className="ops-kpi-value">{value}</dd>
						<dd className="ops-kpi-detail">
							<small data-level={retained ? "Retained" : detail}>
								{retained ? "Retained" : detail}
							</small>
							<small>{context}</small>
						</dd>
						{percent != null && (
							<dd className="ops-kpi-meter-row">
								<meter
									className="ops-kpi-meter"
									data-level={detail}
									min={0}
									max={100}
									value={percent}
									aria-label={`${name} utilization`}
								/>
							</dd>
						)}
					</div>
				))}
			</dl>
			<section className="ops-chart">
				<div className="ops-chart-head">
					<div>
						<p className="ops-label">
							<Activity size={16} /> Processor
						</p>
						<h2>CPU utilization</h2>
						<p>
							{p?.cpu.core_count ?? "—"} cores ·{" "}
							{retained ? "Last recorded" : s.cpu}
						</p>
					</div>
					<fieldset className="ops-mode-selector" aria-label="CPU view">
						<button
							type="button"
							aria-pressed={cpuView === "trend"}
							onClick={() => setCpuView("trend")}
						>
							Trend
						</button>
						<button
							type="button"
							aria-pressed={cpuView === "cores"}
							onClick={() => setCpuView("cores")}
						>
							Core matrix
						</button>
					</fieldset>
				</div>
				{cpuView === "trend" && <CpuTrendChart />}
				<div className="ops-core-caption">
					<strong>Per-core utilization</strong>
					<small>
						{retained ? "Last recorded" : p ? "Current frame" : "No frame"}
					</small>
				</div>
				{p?.cpu.cores_percent.length ? (
					<ul className="ops-cores" data-view={cpuView}>
						{Object.entries(p.cpu.cores_percent).map(([index, value]) => (
							<li key={`cpu-${index}`}>
								<span>CPU {index}</span>
								<strong>{value == null ? "—" : `${value.toFixed(0)}%`}</strong>
								<meter
									min={0}
									max={100}
									value={value ?? 0}
									aria-label={`CPU ${index} utilization`}
									hidden={value == null}
								/>
							</li>
						))}
					</ul>
				) : (
					<p>No per-core readings.</p>
				)}
			</section>
			<section className="ops-capacity">
				<p className="ops-label">
					<Gauge size={16} /> Capacity
				</p>
				<h2>Host reserves</h2>
				<p className="ops-reserve-caption">
					{p ? (
						retained ? (
							<ReadingAge timestamp={s.sample?.timestamp ?? ""} />
						) : kind === "polling" ? (
							"Current · HTTPS polling"
						) : (
							"Current host frame"
						)
					) : (
						"No readings available"
					)}
				</p>
				<div className="ops-reserve-rings">
					<Ring
						name="Host OS RAM used"
						level={s.ram}
						value={p?.memory.used_bytes}
						total={p?.memory.total_bytes}
					/>
					<Ring
						name="Disk used"
						level={s.disk}
						value={p?.disk.used_bytes}
						total={p?.disk.total_bytes}
					/>
				</div>
				<div className="ops-reserve-foot">
					<span>Available RAM</span>
					<strong>{gib(p?.memory.available_bytes)}</strong>
					<span>Disk remaining</span>
					<strong>
						{gib(
							p?.disk.total_bytes != null && p.disk.used_bytes != null
								? Math.max(0, p.disk.total_bytes - p.disk.used_bytes)
								: null,
						)}
					</strong>
				</div>
			</section>
			<section className="ops-io">
				<p className="ops-label">
					<Network size={16} /> Throughput
				</p>
				<h2>Network & storage</h2>
				<p>
					Receive {bps(p?.network.rx_bps)} · transmit {bps(p?.network.tx_bps)}
				</p>
				<p>
					Disk read {bps(p?.disk.read_bps)} · write {bps(p?.disk.write_bps)}
				</p>
				{p?.disk.read_bps == null && (
					<small>Root block-device counters unavailable</small>
				)}
			</section>
			<section className="ops-system">
				<p className="ops-label">
					<Cpu size={16} /> System
				</p>
				<h2>Load & swap</h2>
				<p>
					Load average (1 / 5 / 15 min) ·{" "}
					{p?.cpu.load_avg.map((v) => v?.toFixed(2) ?? "—").join(" / ") ?? "—"}
				</p>
				<p>
					Swap used {gib(p?.memory.swap_used_bytes)} of{" "}
					{gib(p?.memory.swap_total_bytes)}
				</p>
				<p>
					Swap in {bps(p?.memory.swap_in_bps)} · out{" "}
					{bps(p?.memory.swap_out_bps)}
				</p>
			</section>
			<Suspense fallback={<p>Loading history.</p>}>
				<History />
			</Suspense>
		</div>
	);
}
