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
export default function Overview() {
	const s = useStream((s) => s),
		p = s.sample?.payload;
	return (
		<div className="overview numeric">
			<section className="card">
				<h2>Host measurements</h2>
				<dl className="host-strip">
					<div>
						<dt>CPU</dt>
						<dd>
							{p?.cpu.total_percent == null
								? "—"
								: `${p.cpu.total_percent.toFixed(0)}%`}
						</dd>
						<small>{s.cpu}</small>
					</div>
					<div>
						<dt>RAM used</dt>
						<dd>{gib(p?.memory.used_bytes)}</dd>
						<small>{s.ram}</small>
					</div>
					<div>
						<dt>Root disk used</dt>
						<dd>{gib(p?.disk.used_bytes)}</dd>
						<small>{s.disk}</small>
					</div>
					<div>
						<dt>Receive</dt>
						<dd>{bps(p?.network.rx_bps)}</dd>
						<small>{p?.network.interface || "Interface unavailable"}</small>
					</div>
				</dl>
				<p>
					{s.stale && s.sample && (
						<RetainedAge timestamp={s.sample.timestamp} />
					)}
					{s.transport === "HTTPS polling" ? "HTTPS polling" : s.status}{" "}
					{s.sample && (
						<time dateTime={s.sample.timestamp}>{s.sample.timestamp}</time>
					)}
				</p>
				{s.status === "reconnecting" && (
					<button type="button" onClick={retryNow}>
						Retry connection · attempt {s.attempt}
					</button>
				)}
			</section>
			<section className="card">
				<h3>CPU utilization · {s.cpu}</h3>
				<strong>
					{p?.cpu.total_percent?.toFixed(0) ?? "—"}% of{" "}
					{p?.cpu.core_count ?? "—"} available cores
				</strong>
				<p>
					Load average (1, 5, 15 min) ·{" "}
					{p?.cpu.load_avg.map((v) => v?.toFixed(2) ?? "—").join(" / ") || "—"}
				</p>
				<CpuTrendChart />
				<details>
					<summary>Per-core utilization</summary>
					<ul>
						{p?.cpu.cores_percent.map((v, i) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: Linux core numbers identify ordered per-core counters.
							<li key={`cpu${i}`}>
								CPU {i} · {v?.toFixed(0) ?? "—"}%
							</li>
						))}
					</ul>
				</details>
			</section>
			<section className="card">
				<h2>Memory and swap · {s.ram}</h2>
				<div className="rings">
					<Ring
						name="RAM used"
						level={s.ram}
						value={p?.memory.used_bytes}
						total={p?.memory.total_bytes}
					/>
					<Ring
						name="Swap used"
						value={p?.memory.swap_used_bytes}
						total={p?.memory.swap_total_bytes}
					/>
				</div>
				<p>
					Swap in {bps(p?.memory.swap_in_bps)} · out{" "}
					{bps(p?.memory.swap_out_bps)}
				</p>
			</section>
			<section className="card">
				<h2>Network throughput</h2>
				<p>{p?.network.interface || "Interface unavailable"}</p>
				<p>
					Receive {bps(p?.network.rx_bps)} · transmit {bps(p?.network.tx_bps)}
				</p>
			</section>
			<section className="card">
				<h2>Root filesystem · {s.disk}</h2>
				<Ring
					name="Disk used"
					value={p?.disk.used_bytes}
					total={p?.disk.total_bytes}
					level={s.disk}
				/>
				<p>
					{gib(p?.disk.used_bytes)} used of {gib(p?.disk.total_bytes)}
				</p>
				<p>
					Read {bps(p?.disk.read_bps)} · write {bps(p?.disk.write_bps)}
				</p>
				{p?.disk.read_bps == null && (
					<small>Root block-device counters unavailable</small>
				)}
			</section>
			<Suspense fallback={<p>Loading history…</p>}>
				<History />
			</Suspense>
		</div>
	);
}
