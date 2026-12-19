import {
	Activity,
	Users,
	Timer,
	Cpu,
	MemoryStick,
	Boxes,
	ChartLine,
} from "lucide-react";
import { useEffect, useState } from "react";
import { AreaTrend } from "../deck/AreaTrend";
import { ageLabel, useClock } from "../components/TelemetryFreshness";
import { PlayerTrend } from "../routes/PlayerTrend";
import type { Roster } from "../contracts";
import {
	appendTabLoadSample,
	createEmptyTabLoadBuffer,
	describeEngineStrip,
	describeInstanceCpu,
	describeInstancePlayers,
	formatInstanceUptime,
	type InstanceSummary,
	type TabLoadPoint,
} from "./instanceModel";
import { memoryReadout, processLoad, loadSeries } from "./measurements";

function ProcessChart({ samples }: { samples: readonly TabLoadPoint[] }) {
	const [cpu, choose] = useState(true);
	const { points, max, label, unit } = loadSeries(samples, cpu);
	const windowMs = (points.at(-1)?.t ?? 0) - (points[0]?.t ?? 0);
	return (
		<section className="tp-panel process-history">
			<div className="tp-head">
				<h2>
					<ChartLine size={19} />
					Process history
				</h2>
				<div className="tp-segment">
					<button type="button" aria-pressed={cpu} onClick={() => choose(true)}>
						CPU
					</button>
					<button
						type="button"
						aria-pressed={!cpu}
						onClick={() => choose(false)}
					>
						RSS
					</button>
				</div>
			</div>
			<small>
				This tab only · {points.length}{" "}
				{points.length === 1 ? "sample" : "samples"} · clears on exit or process
				change
			</small>
			{points.length ? (
				<AreaTrend
					points={points}
					unit={unit}
					windowMs={Math.max(1500, windowMs)}
					domain={[0, max]}
					basisLabel={
						points.length === 1 ? "Collecting a second sample…" : label
					}
					ariaLabel={`${label} · 0 to ${max} ${unit}`}
				/>
			) : (
				<p>Start the server to collect process history.</p>
			)}
		</section>
	);
}
function Age({ at, prefix }: { at: number; prefix: string }) {
	const now = useClock();
	return (
		<small data-stale={now - at > 3500}>
			{prefix} · {ageLabel((now - at) / 1000)} ago
		</small>
	);
}
export function InstanceDeck({
	server: s,
	sampledAt,
	cores,
	staleAdapter,
	liveRoster,
}: {
	server: InstanceSummary;
	sampledAt: number;
	cores: number | null | undefined;
	staleAdapter:
		| {
				pid: number | null;
				at: number;
				metrics: InstanceSummary["game_metrics"];
		  }
		| undefined;
	liveRoster: ReturnType<typeof Roster.parse> | undefined;
}) {
	const [read] = useState(processLoad);
	const [buffer, record] = useState(createEmptyTabLoadBuffer);
	const [cpuLevel, setLevel] = useState("");
	const { pid, resources } = s;
	useEffect(() => {
		if (document.hidden) return;
		setLevel(read(pid, sampledAt, resources.cpu_percent));
		record((prev) =>
			appendTabLoadSample(prev, {
				pid,
				at: sampledAt,
				cpuPercent: resources.cpu_percent,
				ramUsedBytes: resources.ram_used_bytes,
			}),
		);
	}, [pid, sampledAt, resources.cpu_percent, resources.ram_used_bytes, read]);
	const cpu = describeInstanceCpu(
		resources.cpu_percent,
		s.status,
		pid,
		cores,
		cpuLevel,
	);
	const players = describeInstancePlayers(
		s.players,
		s.capabilities,
		s.status,
		pid,
	);
	const uptime = formatInstanceUptime(s.uptime_seconds, pid !== null);
	const mem = memoryReadout(s);
	const engine = describeEngineStrip(s, staleAdapter, sampledAt);
	return (
		<div className="dk-instance">
			<section className="instance-kpis" aria-label="Process readings">
				<div className="dk-kpi-tile">
					<h2>
						<Users />
						Players
					</h2>
					<strong>{players.displayValue ?? "—"}</strong>
					<small>{players.caption}</small>
				</div>
				<div className="dk-kpi-tile">
					<h2>
						<MemoryStick />
						Process RSS
					</h2>
					<strong>{mem.rss}</strong>
					<small>
						{mem.rss === "—" ? (pid ? "Not collected · " : "Stopped · ") : ""}
						JVM heap max <b>{mem.heap}</b>
					</small>
				</div>
				<div className="dk-kpi-tile">
					<h2>
						<Cpu />
						Process CPU
					</h2>
					<strong>{cpu.displayValue}</strong>
					<small>
						{cpu.primaryBasis}
						{cpu.gaugePercent != null && (
							<> · {cpu.gaugePercent.toFixed(1)}% of host</>
						)}{" "}
						<b data-level={cpu.severityLabel}>{cpu.severityLabel}</b>
					</small>
				</div>
				<div className="dk-kpi-tile">
					<h2>
						<Timer />
						Uptime
					</h2>
					<strong>{uptime.displayValue ?? "—"}</strong>
					<Age at={sampledAt} prefix={pid === null ? "Stopped" : "Process"} />
				</div>
			</section>
			<section className="tp-panel engine-status">
				<div className="tp-head">
					<h2>
						<Boxes size={19} />
						Game engine
					</h2>
					{staleAdapter ? (
						<Age at={staleAdapter.at} prefix="Adapter stale · last seen" />
					) : engine.mode === "metrics" ? (
						<small>
							Optional adapter ·{" "}
							{engine.targetTps
								? `Target ${engine.targetTps} TPS`
								: "Target unavailable"}
						</small>
					) : null}
				</div>
				{engine.mode === "unavailable" ? (
					<p>
						<b>{engine.headline}.</b> {engine.detail}
					</p>
				) : (
					<dl className="engine-readings" data-stale={engine.isStale}>
						{engine.tiles.map((t) => (
							<div key={t.key}>
								<dt>{t.key}</dt>
								<dd>
									{t.displayValue}
									<small data-level={t.severity}>{t.caption}</small>
								</dd>
							</div>
						))}
					</dl>
				)}
			</section>
			<div className="host-grid">
				<ProcessChart
					key={pid}
					samples={buffer.pid === pid ? buffer.points : []}
				/>
				<section className="tp-panel player-activity">
					<div className="tp-head">
						<h2>
							<Activity size={19} />
							Player activity
						</h2>
					</div>
					{liveRoster?.connected ? (
						<>
							<PlayerTrend data={liveRoster} />
							<ul>
								{liveRoster.online.slice(0, 6).map((p) => (
									<li key={p.id}>{p.name}</li>
								))}
							</ul>
						</>
					) : (
						<p>Player history needs a connected management protocol.</p>
					)}
				</section>
			</div>
		</div>
	);
}
