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
import { lazy, Suspense, useEffect, useState } from "react";
import { CpuTrendChart } from "../components/CpuTrendChart";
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
				<circle
					cx="52"
					cy="52"
					r="43"
					fill="none"
					stroke="var(--line-default)"
					strokeWidth="10"
				/>
				{percent != null && (
					<circle
						cx="52"
						cy="52"
						r="43"
						fill="none"
						stroke={
							level === "Critical"
								? "var(--crit)"
								: level === "Warning"
									? "var(--warn)"
									: "var(--series-1)"
						}
						pathLength="100"
						strokeDasharray={`${percent} 100`}
						strokeWidth="10"
						transform="rotate(-90 52 52)"
					/>
				)}
				<text x="52" y="56" textAnchor="middle" fill="var(--text-1)">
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
function RetainedAge({ timestamp }: { timestamp: string }) {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(timer);
	}, []);
	return (
		<span className="retained-age">
			Retained · {Math.max(0, Math.floor((now - Date.parse(timestamp)) / 1000))}
			s ago
		</span>
	);
}
export default function Overview({
	fleet,
	openFleet,
}: {
	fleet: { id: string; name: string; status: string }[] | undefined;
	openFleet: (id?: string) => void;
}) {
	const s = useStream((state) => state);
	const p = s.sample?.payload;
	const attention = fleet?.filter(
		(i) => i.status === "crashed" || i.status === "degraded",
	);
	const first = attention?.[0];
	const pressure = [s.cpu, s.ram, s.disk].some(
		(v) => v === "Critical" || v === "Warning",
	);
	const headline = !p
		? "Awaiting host signal"
		: s.stale
			? "Host signal delayed"
			: first
				? "Fleet needs attention"
				: pressure
					? "Host under pressure"
					: "Host operational";
	const readings = [
		{
			name: "CPU load",
			value:
				p?.cpu.total_percent == null
					? "—"
					: p.cpu.total_percent.toFixed(0) + "%",
			detail: s.cpu,
			Icon: Cpu,
		},
		{
			name: "Memory",
			value: gib(p?.memory.used_bytes),
			detail: s.ram,
			Icon: MemoryStick,
		},
		{
			name: "Root disk",
			value: gib(p?.disk.used_bytes),
			detail: s.disk,
			Icon: HardDrive,
		},
		{
			name: "Inbound",
			value: bps(p?.network.rx_bps),
			detail: p?.network.interface || "Interface unavailable",
			Icon: Network,
		},
	];
	return (
		<div className="overview operations numeric">
			<section className="ops-hero">
				<div className="ops-orbit" aria-hidden="true">
					<i />
					<i />
					<i />
				</div>
				<div className="ops-hero-copy">
					<p className="ops-label">
						<Radio size={16} aria-hidden="true" /> Host status
					</p>
					<h2>{headline}</h2>
					<p>
						{p?.hostname || "Awaiting hostname"} ·{" "}
						{s.transport === "HTTPS polling" ? s.transport : s.status}
					</p>
					{s.stale && s.sample && (
						<RetainedAge timestamp={s.sample.timestamp} />
					)}
					{first && (
						<p>
							{first.name} · {first.status}
						</p>
					)}
					<button type="button" onClick={() => openFleet(first?.id)}>
						{first ? "Inspect instance" : "Open fleet"}{" "}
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
				<p className="ops-label">
					<Layers3 size={16} /> Instance fleet
				</p>
				<h2>
					{fleet ? fleet.filter((i) => i.status === "online").length : "—"}{" "}
					<small>online</small>
				</h2>
				<p>
					{fleet
						? `${fleet.length} registered · ${attention?.length} need attention`
						: "Inventory unavailable"}
				</p>
				<button type="button" onClick={() => openFleet()}>
					View instances <ArrowRight size={15} />
				</button>
			</section>
			<dl className="host-strip ops-kpis">
				{readings.map(({ name, value, detail, Icon }) => (
					<div key={name}>
						<dt>
							<Icon size={17} />
							{name}
						</dt>
						<dd>{value}</dd>
						<small data-level={detail}>{detail}</small>
					</div>
				))}
			</dl>
			<section className="ops-chart">
				<p className="ops-label">
					<Activity size={16} /> Processor
				</p>
				<h2>CPU utilization</h2>
				<p>
					{p?.cpu.core_count ?? "—"} cores · {s.cpu}
				</p>
				<CpuTrendChart />
				<details>
					<summary>Per-core utilization</summary>
					<ul>
						{Object.entries(p?.cpu.cores_percent ?? []).map(([i, v]) => (
							<li key={`core-${i}-reading`}>
								CPU {i} · {v?.toFixed(0) ?? "—"}%
							</li>
						))}
					</ul>
				</details>
			</section>
			<section className="ops-capacity">
				<p className="ops-label">
					<Gauge size={16} /> Capacity
				</p>
				<h2>Host reserves</h2>
				<Ring
					name="RAM used"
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
