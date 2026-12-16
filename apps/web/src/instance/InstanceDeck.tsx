import "../deck/deck.css";
import "./instance-deck.css";
import {
	Activity,
	Cpu,
	Gauge as GaugeIcon,
	Power,
	Server as Rack,
	SquareTerminal,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import type { Roster } from "../contracts";
import { DeckPanel } from "../deck/DeckPanel";
import { Gauge } from "../deck/Gauge";
import type { NavLinkComponent } from "../deck/HeroAction";
import { StateChip } from "../deck/StateChip";
import {
	appendTabLoadSample,
	createEmptyTabLoadBuffer,
	describeEngineStrip,
	describeInstanceCpu,
	describeInstanceMemory,
	describeInstancePlayers,
	formatInstanceUptime,
	type InstanceSummary,
	selectInstanceHeroPlan,
	type TabLoadBuffer,
} from "./instanceModel";

function formatClockTime(ms: number): string {
	const d = new Date(ms);
	const hh = String(d.getHours()).padStart(2, "0");
	const mm = String(d.getMinutes()).padStart(2, "0");
	const ss = String(d.getSeconds()).padStart(2, "0");
	return `${hh}:${mm}:${ss}`;
}

function DualProcessLoadChart({
	buffer,
	alive,
	status,
	heapAllocatedBytes,
	cpuDisplay,
	rssDisplay,
	cores,
	liveRoster,
	hasManagementProtocol,
}: {
	buffer: TabLoadBuffer;
	alive: boolean;
	status: InstanceSummary["status"];
	heapAllocatedBytes: number;
	cpuDisplay: string;
	rssDisplay: string;
	cores: number | null | undefined;
	liveRoster: ReturnType<typeof Roster.parse> | undefined;
	hasManagementProtocol: boolean;
}) {
	const cpuGradId = useId();
	const points = buffer.points;
	const heapMiB = Math.max(64, heapAllocatedBytes / 1048576);
	const heapGiB = (heapAllocatedBytes / 2 ** 30).toFixed(1);

	const validCpu = points.flatMap((p) =>
		p.cpuPercent === null ? [] : [p.cpuPercent],
	);
	const validRss = points.flatMap((p) => (p.rssMiB === null ? [] : [p.rssMiB]));

	const cpuDomainMax = Math.max(100, ...validCpu);
	const rssDomainMax = Math.max(heapMiB, ...validRss);
	const heapCeilingY = (100 - (100 * heapMiB) / rssDomainMax).toFixed(2);

	const firstAt = points[0]?.at ?? 0;
	const lastAt = points.at(-1)?.at ?? 0;
	const spanMs = Math.max(1500, lastAt - firstAt);

	const cpuAreas: string[] = [];
	let cpuAreaSeg = "";
	let cpuSegFirstX = "";
	let cpuSegLastX = "";
	let prevCpuAt = 0;
	let cpuLinePath = "";

	function closeCpuArea() {
		if (cpuAreaSeg) {
			cpuAreas.push(`${cpuAreaSeg} L${cpuSegLastX} 100 L${cpuSegFirstX} 100 Z`);
			cpuAreaSeg = "";
		}
	}

	if (points.length >= 2) {
		for (const p of points) {
			if (p.cpuPercent === null) {
				closeCpuArea();
				prevCpuAt = 0;
				continue;
			}
			const x = ((100 * (p.at - firstAt)) / spanMs).toFixed(2);
			const norm = Math.max(0, Math.min(1, p.cpuPercent / cpuDomainMax));
			const y = (100 - norm * 92 - 4).toFixed(2);
			if (!prevCpuAt || p.at - prevCpuAt > 5000) {
				closeCpuArea();
				cpuSegFirstX = x;
			}
			cpuSegLastX = x;
			cpuAreaSeg += `${cpuAreaSeg ? " L" : " M"}${x} ${y}`;
			cpuLinePath += `${prevCpuAt && p.at - prevCpuAt <= 5000 ? " L" : " M"}${x} ${y}`;
			prevCpuAt = p.at;
		}
		closeCpuArea();
	}

	let rssLinePath = "";
	let prevRssAt = 0;
	if (points.length >= 2) {
		for (const p of points) {
			if (p.rssMiB === null) {
				prevRssAt = 0;
				continue;
			}
			const x = ((100 * (p.at - firstAt)) / spanMs).toFixed(2);
			const norm = Math.max(0, Math.min(1, p.rssMiB / rssDomainMax));
			const y = (100 - norm * 92 - 4).toFixed(2);
			rssLinePath += `${prevRssAt && p.at - prevRssAt <= 5000 ? " L" : " M"}${x} ${y}`;
			prevRssAt = p.at;
		}
	}

	const hasPlottedSeries = Boolean(cpuLinePath || rssLinePath);

	let emptyStateMessage = "";
	if (!alive) {
		emptyStateMessage = "Start the server to collect metrics.";
	} else if (points.length === 0) {
		emptyStateMessage =
			"Waiting for history · sampling every 1.5s in this tab.";
	} else if (validCpu.length === 0 && validRss.length === 0) {
		emptyStateMessage = "Process CPU and RSS not collected by runtime driver.";
	} else if (!hasPlottedSeries) {
		emptyStateMessage = "Waiting for history · 1 of 2 tab samples collected.";
	}

	const rosterHistory = liveRoster?.connected ? liveRoster.history : undefined;
	const latestPlayerSample = rosterHistory?.at(-1);
	const playerFooter = !alive
		? "Player history (15m): Stopped"
		: !hasManagementProtocol
			? "Player history (15m): Needs management protocol"
			: !rosterHistory
				? "Player history (15m): Not connected"
				: !latestPlayerSample
					? "Player history (15m): Waiting for history"
					: `Player history (15m): ${latestPlayerSample.count} last recorded · peak ${Math.max(...rosterHistory.map((h) => h.count))}`;

	return (
		<DeckPanel className="dk-inst-load">
			<div className="dk-inst-load-head">
				<p className="dk-eyebrow">
					<Activity size={16} aria-hidden="true" />
					Live process telemetry
				</p>
				<span className="dk-inst-provenance dk-num">
					{alive && buffer.startedAt
						? `This tab · since ${formatClockTime(buffer.startedAt)} · 1.5s`
						: `This tab · ${status}`}
				</span>
			</div>

			<div className="dk-inst-legend">
				<div className="dk-inst-legend-series">
					<span className="dk-inst-swatch">
						<span className="dk-inst-line-cpu" aria-hidden="true" />
						<span className="dk-num">{`CPU ${cpuDisplay}`}</span>
					</span>
					<span className="dk-inst-swatch">
						<span className="dk-inst-line-rss" aria-hidden="true" />
						<span className="dk-num">{`Process RSS ${rssDisplay}`}</span>
					</span>
				</div>
				<span className="dk-num">
					{`100% = 1 core${cores ? ` (${cores} cores)` : ""} · ${heapGiB} GiB JVM heap limit`}
				</span>
			</div>

			<div className="dk-inst-chart-well">
				<svg
					viewBox="0 0 100 100"
					preserveAspectRatio="none"
					role="img"
					aria-label={`Tab-local process CPU and RSS trend (${points.length} samples)`}
				>
					<title>{`Tab-local process CPU (0–${Math.round(cpuDomainMax)}%) and Process RSS (0–${heapGiB} GiB JVM heap limit)`}</title>
					<defs>
						<linearGradient id={cpuGradId} x1="0" y1="0" x2="0" y2="1">
							<stop stopColor="var(--dk-bright)" stopOpacity="0.30" />
							<stop
								offset="1"
								stopColor="var(--dk-bright)"
								stopOpacity="0.02"
							/>
						</linearGradient>
					</defs>
					{alive && Number(heapCeilingY) > 6 && (
						<line
							x1="0"
							x2="100"
							y1={heapCeilingY}
							y2={heapCeilingY}
							stroke="var(--warn)"
							strokeOpacity="0.45"
							strokeDasharray="2 3"
							vectorEffect="non-scaling-stroke"
							strokeWidth="1"
						/>
					)}
					{cpuAreas.length > 0 && (
						<path d={cpuAreas.join(" ")} fill={`url(#${cpuGradId})`} />
					)}
					{cpuLinePath && (
						<path
							d={cpuLinePath}
							fill="none"
							stroke="var(--dk-bright)"
							strokeWidth="2"
							vectorEffect="non-scaling-stroke"
						/>
					)}
					{rssLinePath && (
						<path
							d={rssLinePath}
							fill="none"
							stroke="var(--ok)"
							strokeWidth="2"
							strokeDasharray="5 3"
							vectorEffect="non-scaling-stroke"
						/>
					)}
				</svg>
				{emptyStateMessage && (
					<div className="dk-inst-chart-empty">{emptyStateMessage}</div>
				)}
			</div>

			<div className="dk-inst-load-foot">
				<span>{playerFooter}</span>
				<details>
					<summary>View as table</summary>
					<div className="table-wrap">
						<table className="dk-num">
							<caption>Tab-local CPU and Process RSS samples</caption>
							<thead>
								<tr>
									<th>Time</th>
									<th>CPU (%)</th>
									<th>Process RSS (MiB)</th>
								</tr>
							</thead>
							<tbody>
								{points.length === 0 ? (
									<tr>
										<td colSpan={3}>No samples recorded in this tab.</td>
									</tr>
								) : (
									points.map((pt) => (
										<tr key={pt.at}>
											<td>{formatClockTime(pt.at)}</td>
											<td>
												{pt.cpuPercent === null
													? "—"
													: pt.cpuPercent.toFixed(1)}
											</td>
											<td>{pt.rssMiB === null ? "—" : pt.rssMiB.toFixed(1)}</td>
										</tr>
									))
								)}
							</tbody>
						</table>
					</div>
				</details>
			</div>
		</DeckPanel>
	);
}

export function InstanceDeck({
	server: s,
	sampledAt,
	liveRoster,
	cores,
	memorySeverity,
	cpuSustainedSeverity,
	staleAdapter,
	errorMessage,
	addressSlot,
	desktopPowerSlot,
	inlineConfirmSlot,
	mobileQuickSlot,
	sectionsSheetSlot,
	confirmDialogSlot,
	tabsSlot,
	crashSlot,
	NavLink,
}: {
	server: InstanceSummary;
	sampledAt: number;
	liveRoster: ReturnType<typeof Roster.parse> | undefined;
	cores: number | null | undefined;
	memorySeverity: string;
	cpuSustainedSeverity: string;
	staleAdapter:
		| {
				pid: number | null;
				at: number;
				metrics: InstanceSummary["game_metrics"];
		  }
		| undefined;
	errorMessage: string;
	addressSlot: ReactNode;
	desktopPowerSlot: ReactNode;
	inlineConfirmSlot: ReactNode;
	mobileQuickSlot: ReactNode;
	sectionsSheetSlot: ReactNode;
	confirmDialogSlot: ReactNode;
	tabsSlot: ReactNode;
	crashSlot: ReactNode;
	NavLink: NavLinkComponent;
}) {
	const alive = s.pid !== null;
	const port = s.address.split(":").pop() ?? "—";
	const heroPlan = selectInstanceHeroPlan(s);

	const [tabBuffer, setTabBuffer] = useState<TabLoadBuffer>(() =>
		appendTabLoadSample(createEmptyTabLoadBuffer(), {
			pid: s.pid,
			at: sampledAt,
			cpuPercent: s.resources.cpu_percent,
			ramUsedBytes: s.resources.ram_used_bytes,
		}),
	);

	useEffect(() => {
		if (typeof document !== "undefined" && document.hidden) return;
		setTabBuffer((prev) =>
			appendTabLoadSample(prev, {
				pid: s.pid,
				at: sampledAt,
				cpuPercent: s.resources.cpu_percent,
				ramUsedBytes: s.resources.ram_used_bytes,
			}),
		);
	}, [s.pid, sampledAt, s.resources.cpu_percent, s.resources.ram_used_bytes]);

	const memModel = describeInstanceMemory(
		s.resources,
		s.status,
		s.pid,
		memorySeverity,
	);
	const cpuModel = describeInstanceCpu(
		s.resources.cpu_percent,
		s.status,
		s.pid,
		cores,
		cpuSustainedSeverity,
	);
	const playersModel = describeInstancePlayers(
		s.players,
		s.capabilities,
		s.status,
		s.pid,
	);
	const uptimeModel = formatInstanceUptime(s.uptime_seconds, alive);
	const engineModel = describeEngineStrip(s, staleAdapter, sampledAt);

	return (
		<div className="dk dk-instance">
			<div className="dk-inst-top">
				<section
					className="dk-panel dk-panel--hero server identity dk-inst-identity"
					data-state={s.status}
				>
					<div className="dk-inst-id-head">
						<p className="dk-eyebrow">
							<Rack size={15} aria-hidden="true" />
							Instance overview
						</p>
						<StateChip status={s.status} reason={s.status_reason} />
					</div>

					<div className="dk-inst-title-row">
						<h1>{s.name}</h1>
						<div className="dk-inst-addr-slot">{addressSlot}</div>
					</div>

					<div className="dk-inst-meta-row">
						<span className="dk-inst-pill">{`${s.software} · ${s.version}`}</span>
						<span className="dk-inst-pill">{s.exposure}</span>
						<span className="dk-inst-pill dk-num">{`TCP ${port}`}</span>
						<span className="dk-inst-pill dk-num">
							{alive ? `PID ${s.pid}` : "No active process"}
						</span>
						{s.status_reason && (
							<span className="dk-inst-pill">{s.status_reason}</span>
						)}
					</div>

					{errorMessage && (
						<p role="alert" className="dk-inst-alert">
							{errorMessage}
						</p>
					)}
					{s.headroom_warning && (
						<p role="alert" className="dk-inst-alert">
							Allocated heaps exceed 21 GiB.
						</p>
					)}
					{!alive && (
						<p className="dk-inst-note">
							Stage a trusted server.jar in {s.id}/ before first start.{" "}
							{s.software === "velocity"
								? ""
								: "Review the Minecraft EULA separately."}
						</p>
					)}
					{crashSlot && <div className="dk-inst-crash">{crashSlot}</div>}

					{mobileQuickSlot}
					{sectionsSheetSlot}
				</section>

				<DeckPanel
					eyebrow="State-aware controls"
					Icon={Power}
					className="dk-inst-action-card"
				>
					<div className="dk-inst-hero-row">
						{heroPlan.mode === "console" && (
							<NavLink href={heroPlan.ctaHref} className="dk-cta">
								<SquareTerminal size={16} aria-hidden="true" />
								{heroPlan.ctaLabel}
							</NavLink>
						)}
						{heroPlan.mode === "transition" && (
							<>
								<span
									className="dk-chip"
									data-tone="warn"
									data-transitional="true"
								>
									{heroPlan.progressLabel}
								</span>
								<NavLink href={heroPlan.secondaryHref} className="dk-btn">
									{heroPlan.secondaryLabel}
								</NavLink>
							</>
						)}
					</div>

					<div className="dk-inst-power-slot">{desktopPowerSlot}</div>

					{heroPlan.mode === "start" && (
						<div className="dk-inst-hero-row">
							<NavLink href={heroPlan.secondaryHref} className="dk-btn">
								<SquareTerminal size={15} aria-hidden="true" />
								{heroPlan.secondaryLabel}
							</NavLink>
						</div>
					)}

					<div className="dk-inst-inline-confirm">{inlineConfirmSlot}</div>

					{heroPlan.mode === "start" && (
						<p className="dk-inst-action-hint">{heroPlan.statusHint}</p>
					)}
				</DeckPanel>
			</div>

			{confirmDialogSlot}

			{tabsSlot}

			<div className="dk-inst-telemetry">
				<DualProcessLoadChart
					buffer={tabBuffer}
					alive={alive}
					status={s.status}
					heapAllocatedBytes={s.resources.ram_allocated_bytes}
					cpuDisplay={cpuModel.displayValue}
					rssDisplay={memModel.displayValue}
					cores={cores}
					liveRoster={liveRoster}
					hasManagementProtocol={s.capabilities.management_protocol}
				/>

				<div className="cards kpis dk-inst-metrics">
					<div className="dk-kpi-tile" data-wide="true">
						<div className="dk-kpi-gauge-row">
							<Gauge
								size="sm"
								value={memModel.gaugePercent}
								centerText={memModel.gaugeCenterText}
								label="Process RSS"
								caption={memModel.secondaryBasis}
								state={memModel.gaugeState}
							/>
							<div className="dk-kpi-sub">
								<div className="dk-kpi-head">
									<span>Process RSS</span>
									{memModel.severityLabel && (
										<b
											className="dk-kpi-sev"
											data-severity={memModel.severityLabel}
										>
											{memModel.severityLabel}
										</b>
									)}
								</div>
								<strong className="dk-num">{memModel.displayValue}</strong>
								<span>{`${memModel.primaryBasis} · ${memModel.secondaryBasis}`}</span>
							</div>
						</div>
					</div>

					<div className="dk-kpi-tile" data-wide="true">
						<div className="dk-kpi-gauge-row">
							<Gauge
								size="sm"
								value={cpuModel.gaugePercent}
								centerText={cpuModel.gaugeCenterText}
								label="Process share of host CPU capacity"
								caption={
									cpuModel.gaugePercent === null
										? cpuModel.secondaryBasis
										: "Across all host cores"
								}
								state={cpuModel.gaugeState}
							/>
							<div className="dk-kpi-sub">
								<div className="dk-kpi-head">
									<span>Process CPU</span>
									{cpuModel.severityLabel && (
										<b
											className="dk-kpi-sev"
											data-severity={cpuModel.severityLabel}
										>
											{cpuModel.severityLabel}
										</b>
									)}
								</div>
								<strong className="dk-num">{cpuModel.displayValue}</strong>
								<span>{`${cpuModel.primaryBasis} · ${cpuModel.secondaryBasis}`}</span>
							</div>
						</div>
					</div>

					<div className="dk-kpi-tile">
						<span className="dk-kpi-head">Players online</span>
						<strong className="dk-num">
							{playersModel.displayValue ?? "—"}
						</strong>
						<span className="dk-kpi-sub">{playersModel.caption}</span>
					</div>

					<div className="dk-kpi-tile">
						<span className="dk-kpi-head">Uptime</span>
						<strong className="dk-num">
							{uptimeModel.displayValue ?? "—"}
						</strong>
						<span className="dk-kpi-sub">{uptimeModel.caption}</span>
					</div>
				</div>
			</div>

			<DeckPanel className="dk-inst-engine-panel">
				<div className="dk-inst-engine-head">
					<p className="dk-eyebrow">
						<GaugeIcon size={15} aria-hidden="true" />
						Game engine health
					</p>
					<div className="dk-inst-engine-meta">
						{engineModel.mode === "metrics" && engineModel.isStale && (
							<output className="retained-age dk-num">
								{`Last observed ${engineModel.staleAgeSeconds ?? 0}s ago · adapter stale`}
							</output>
						)}
						<span className="dk-num">
							{engineModel.mode === "metrics"
								? `Target ${engineModel.targetTps} TPS · optional mc-adapter`
								: "Optional mc-adapter"}
						</span>
					</div>
				</div>

				{engineModel.mode === "unavailable" ? (
					<div className="dk-engine-unavailable">
						<strong>{engineModel.headline}</strong>
						<span>{engineModel.detail}</span>
					</div>
				) : (
					<div
						className="cards engine dk-engine-grid"
						data-stale={engineModel.isStale}
					>
						{engineModel.tiles.map((tile) => (
							<div key={tile.key} className="dk-engine-tile">
								<span className="dk-engine-label">
									<Cpu size={12} aria-hidden="true" /> {tile.key}
								</span>
								<strong className="dk-num">{tile.displayValue}</strong>
								<small
									className="dk-engine-status"
									data-severity={tile.severity || undefined}
								>
									{tile.caption}
								</small>
							</div>
						))}
					</div>
				)}
			</DeckPanel>
		</div>
	);
}
