import "./operations.css";
import {
	ArrowRight,
	ArrowDownLeft,
	ArrowUpRight,
	Layers3,
	Network,
} from "lucide-react";
import { lazy, Suspense, type ReactNode, useState } from "react";
import { Link } from "../components/Link";
import { HostCapacity } from "../components/HostCapacity";
import { CpuTrendChart } from "../components/CpuTrendChart";
import { InventoryAge, Roster } from "../fleet/Roster";
import { ReadingAge, useSignalKind } from "../components/TelemetryFreshness";
import {
	countByStatus,
	formatStateLegend,
	type FleetServer,
	gib,
	orderFleet,
} from "../fleet/fleetModel";
import { usePins } from "../stores/pins";
import { useStream } from "../stores/telemetry";
const History = lazy(() => import("./History"));
const rate = (v: number | null | undefined) =>
	v == null
		? "—"
		: v >= 1048576
			? `${(v / 1048576).toFixed(1)} MiB/s`
			: v >= 1024
				? `${(v / 1024).toFixed(1)} KiB/s`
				: `${v} B/s`;
function Traffic() {
	const s = useStream((s) => s.sample),
		p = s?.payload,
		kind = useSignalKind();
	return (
		<section className="tp-panel ops-traffic">
			<div className="tp-head">
				<h2>
					<Network size={19} />
					Network & disk
				</h2>
				<small>{p?.network.interface}</small>
			</div>
			{kind === "retained" && s && <ReadingAge timestamp={s.timestamp} />}
			{!p ? (
				<p>Waiting for host data.</p>
			) : (
				<>
					<div className="io-pair">
						<div>
							<small>
								<ArrowDownLeft size={16} />
								Inbound
							</small>
							<strong>{rate(p.network.rx_bps)}</strong>
						</div>
						<div>
							<small>
								<ArrowUpRight size={16} />
								Outbound
							</small>
							<strong>{rate(p.network.tx_bps)}</strong>
						</div>
					</div>
					<dl>
						<div>
							<dt>Disk read</dt>
							<dd>{rate(p.disk.read_bps)}</dd>
						</div>
						<div>
							<dt>Disk write</dt>
							<dd>{rate(p.disk.write_bps)}</dd>
						</div>
						<div>
							<dt>Load · 1 / 5 / 15 min</dt>
							<dd>
								{p.cpu.load_avg.map((v) => v?.toFixed(2) ?? "—").join(" / ")}
							</dd>
						</div>
						<div>
							<dt>Swap used</dt>
							<dd>
								{gib(p.memory.swap_used_bytes)} /{" "}
								{gib(p.memory.swap_total_bytes)}
							</dd>
						</div>
						<div>
							<dt>Swap in / out</dt>
							<dd>
								{rate(p.memory.swap_in_bps)} / {rate(p.memory.swap_out_bps)}
							</dd>
						</div>
					</dl>
				</>
			)}
		</section>
	);
}
function CoreList() {
	const s = useStream((s) => s.sample),
		kind = useSignalKind();
	return (
		<div className="core-list">
			{s && kind === "retained" && <ReadingAge timestamp={s.timestamp} />}
			{s?.payload.cpu.cores_percent.length
				? Object.entries(s.payload.cpu.cores_percent).map(([id, v]) => (
						<div key={id}>
							Core {id}
							<div className="capacity-track">
								{v != null && <i style={{ transform: `scaleX(${v / 100})` }} />}
							</div>
							<strong>{v == null ? "—" : `${v.toFixed(0)}%`}</strong>
						</div>
					))
				: "No per-core readings."}
		</div>
	);
}
function Processor() {
	const [cores, set] = useState(false);
	return (
		<section className="tp-panel processor">
			<div className="tp-head">
				<h2>Host CPU</h2>
				<div className="tp-segment">
					<button
						type="button"
						aria-pressed={!cores}
						onClick={() => set(false)}
					>
						Trend
					</button>
					<button type="button" aria-pressed={cores} onClick={() => set(true)}>
						Per core
					</button>
				</div>
			</div>
			{cores ? <CoreList /> : <CpuTrendChart />}
		</section>
	);
}
export default function Overview({
	ribbon,
	fleet,
	failed,
	sampledAt,
	retry,
}: {
	ribbon: ReactNode;
	fleet: readonly FleetServer[] | undefined;
	failed: boolean;
	sampledAt: number;
	retry: () => void;
}) {
	const pins = usePins();
	return (
		<div className="operations">
			<div className="tp-head">
				<h1>Overview</h1>
				{ribbon}
			</div>
			<div className="host-grid">
				<section className="tp-panel roster-panel">
					<div className="tp-head">
						<div>
							<h2>
								<Layers3 size={20} />
								Server fleet
							</h2>
							<small>
								{fleet && formatStateLegend(countByStatus(fleet), fleet.length)}
							</small>
						</div>
						<Link className="tp-text" href="/instances">
							Open fleet
							<ArrowRight size={16} />
						</Link>
					</div>
					{failed && (
						<p className="tp-recovery" role="alert">
							{fleet
								? "Inventory stale · last known states"
								: "Inventory unavailable"}
							<button type="button" onClick={retry}>
								Retry
							</button>
						</p>
					)}
					{!fleet && !failed && (
						<div aria-busy="true">
							Reading servers…
							<div className="tp-skeleton" />
							<div className="tp-skeleton" />
						</div>
					)}
					{fleet?.length === 0 && (
						<p>Open Fleet to create your first server.</p>
					)}
					{fleet && fleet.length > 0 && (
						<Roster rows={orderFleet(fleet, pins)} pins={pins} />
					)}
					<InventoryAge at={sampledAt} failed={failed} />
				</section>
				<HostCapacity />
				<Processor />
				<Traffic />
			</div>
			<Suspense fallback={<p>Loading history…</p>}>
				<History />
			</Suspense>
		</div>
	);
}
