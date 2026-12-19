import { useState, useEffect, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
	ArrowRight,
	Network,
	Server,
	SquareTerminal,
	Cpu,
	MemoryStick,
	HardDrive,
	ArrowDownUp,
	Clock3,
	Users,
	Activity,
	CheckCircle2,
	AlertCircle,
} from "lucide-react";
import { Link } from "../components/Link";
import { request } from "../api/request";
import { AuditPage } from "../contracts";
import { type FleetServer, gib } from "../fleet/fleetModel";
import { useStream, retryNow } from "../stores/telemetry";
import {
	Card,
	StatTile,
	StatusPill,
	Skeleton,
	Banner,
	EmptyState,
} from "../ui";
import "./home.css";
const rate = (v?: number | null) =>
	v == null
		? "—"
		: v >= 1073741824
			? `${(v / 1073741824).toFixed(1)} GiB/s`
			: v >= 1048576
				? `${(v / 1048576).toFixed(1)} MiB/s`
				: `${(v / 1024).toFixed(1)} KiB/s`;
const pct = (v?: number | null) => (v == null ? "—" : `${v.toFixed(1)}%`);
function Vitals() {
	const stream = useStream((s) => s),
		sample = stream.stale ? null : stream.sample,
		p = sample?.payload;
	const [recent, save] = useState<Array<typeof p>>([]);
	useEffect(() => {
		save((prev) => [...prev.slice(-59), sample?.payload]);
	}, [sample]);
	if (!p)
		return stream.status === "connecting" ? (
			<Skeleton />
		) : (
			<Banner
				detail="No current telemetry sample was received."
				retry={retryNow}
			>
				Live VPS readings unavailable
			</Banner>
		);
	return (
		<div className="vitals">
			<StatTile
				label={
					<>
						<Cpu size={16} /> CPU load
					</>
				}
				value={pct(p.cpu.total_percent)}
				points={recent.map((x) => x?.cpu.total_percent ?? null)}
				detail={
					<span className="core-grid">
						{p.cpu.cores_percent.map((c, i) => (
							<span title={`Core ${i + 1} · ${pct(c)}`} key={`core-${i + 1}`}>
								C{i + 1}
								{c === null ? (
									" —"
								) : (
									<meter
										aria-label={`Core ${i + 1}`}
										min={0}
										max={100}
										value={c}
									/>
								)}
							</span>
						))}
					</span>
				}
			/>
			<StatTile
				label={
					<>
						<MemoryStick size={16} /> Memory
					</>
				}
				series={2}
				value={gib(p.memory.used_bytes)}
				points={recent.map((x) => x?.memory.used_bytes ?? null)}
				detail={`${gib(p.memory.total_bytes)} total`}
			/>
			<StatTile
				label={
					<>
						<HardDrive size={16} /> Disk usage
					</>
				}
				series={3}
				value={gib(p.disk.used_bytes)}
				points={recent.map((x) => x?.disk.used_bytes ?? null)}
				detail={`${gib(p.disk.total_bytes)} total · ${p.disk.mount}`}
			/>
			<StatTile
				label={
					<>
						<ArrowDownUp size={16} /> Network in
					</>
				}
				series={5}
				value={rate(p.network.rx_bps)}
				points={recent.map((x) => x?.network.rx_bps ?? null)}
				detail={`Out · ${rate(p.network.tx_bps)}`}
			/>
		</div>
	);
}
function NodeCard({ s }: { s: FleetServer }) {
	const url = `/instances/${s.id}`,
		proxy = s.software === "velocity",
		Icon = proxy ? Network : Server,
		m = s.game_metrics;
	return (
		<article className="node-card" data-proxy={proxy}>
			<div>
				<Icon size={19} />
				<Link href={url}>{s.name}</Link>
				<StatusPill state={s.status} />
			</div>
			<small>
				{s.software} · {s.version}
			</small>
			<div className="node-facts">
				<span>
					<Clock3 size={14} />
					{s.pid
						? `${Math.floor(s.uptime_seconds / 3600)}h ${Math.floor((s.uptime_seconds % 3600) / 60)}m`
						: "—"}
				</span>
				<span>
					<Users size={14} />
					{s.players.online ?? "—"} / {s.players.max ?? "—"}
				</span>
				<span>
					<MemoryStick size={14} />
					{gib(s.resources.ram_used_bytes)}
				</span>
			</div>
			<div className="node-actions">
				<small>
					{proxy
						? "Proxy"
						: s.capabilities.deep_metrics_adapter
							? `${m.tps?.toFixed(1) ?? "—"} TPS · ${m.mspt_avg?.toFixed(1) ?? "—"} MSPT`
							: "Adapter unavailable"}
				</small>
				<Link aria-label={`Open ${s.name} console`} href={`${url}/console`}>
					<SquareTerminal size={15} />
					Console
				</Link>
			</div>
		</article>
	);
}
function Recent() {
	const audit = useQuery({
		queryKey: ["recent-activity"],
		queryFn: async () => AuditPage.parse(await request("/api/audit")),
		refetchOnWindowFocus: false,
		retry: false,
		refetchInterval: 15000,
	});
	return (
		<Card className="recent">
			<div className="home-head">
				<h2>Recent activity</h2>
				<Link href="/activity">
					Audit log <ArrowRight size={15} />
				</Link>
			</div>
			{audit.isError ? (
				<Banner retry={() => audit.refetch()} detail="Audit request failed.">
					Activity unavailable
				</Banner>
			) : !audit.data ? (
				<Skeleton />
			) : !audit.data.items.length ? (
				<EmptyState>No actions recorded.</EmptyState>
			) : (
				audit.data.items.slice(0, 7).map((e) => {
					const Icon =
						e.outcome === "success"
							? CheckCircle2
							: e.outcome === "failure"
								? AlertCircle
								: Activity;
					return (
						<div key={e.id} className="event" data-outcome={e.outcome}>
							<Icon size={16} aria-label={e.outcome} />
							<div>
								<strong>{e.action}</strong>
								<small>
									{e.instance_id || "Panel"} · {e.outcome}
								</small>
							</div>
							<time title={e.timestamp}>{e.timestamp.slice(11, 19)}</time>
						</div>
					);
				})
			)}
		</Card>
	);
}
export default function Overview({
	fleet,
	failed,
	retry,
	ribbon,
	sampledAt,
}: {
	fleet?: FleetServer[];
	failed: boolean;
	retry: () => void;
	ribbon: ReactNode;
	sampledAt: number;
}) {
	const proxy = fleet?.filter((i) => i.software === "velocity") ?? [],
		back = fleet?.filter((i) => i.software !== "velocity") ?? [];
	return (
		<div className="studio-home">
			<div className="home-head">
				<h1>Fleet overview</h1>
				<Link href="/metrics">
					VPS metrics <ArrowRight size={15} />
				</Link>
			</div>
			<Vitals />
			<div className="home-body">
				<Card className="map-card">
					<div className="home-head">
						<h2>Server topology</h2>
						<Link href="/instances">
							Manage fleet <ArrowRight size={15} />
						</Link>
					</div>
					{failed ? (
						<Banner detail="Cannot read the instance inventory." retry={retry}>
							Fleet unavailable
						</Banner>
					) : !fleet ? (
						<Skeleton />
					) : !fleet.length ? (
						<EmptyState>
							No servers yet. <Link href="/instances">Create an instance</Link>
						</EmptyState>
					) : (
						<>
							<small>
								{fleet.filter((i) => i.status === "online").length} of{" "}
								{fleet.length} running · Checked{" "}
								{new Date(sampledAt).toISOString().slice(11, 19)} UTC
							</small>
							<div
								className="topology"
								data-split={!!proxy.length && !!back.length}
							>
								{[proxy, back].map(
									(group, i) =>
										group.length > 0 && (
											<div key={i ? "backend" : "proxy"}>
												{group.map((s) => (
													<NodeCard key={s.id} s={s} />
												))}
											</div>
										),
								)}
							</div>
						</>
					)}
				</Card>
				<Recent />
			</div>
			{ribbon}
		</div>
	);
}
