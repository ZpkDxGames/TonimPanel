import { Select } from "../components/primitives/Select";
import "../deck/deck.css";
import "./fleet.css";
import { useQuery } from "@tanstack/react-query";
import {
	Activity,
	AlertTriangle,
	Clock,
	Play,
	Radio,
	RotateCw,
	Server as Rack,
} from "lucide-react";
import { useEffect, useState } from "react";
import { request } from "../api/request";
import { CpuTrend } from "../contracts";
import { AreaTrend, type TrendSample } from "../deck/AreaTrend";
import { DeckPanel } from "../deck/DeckPanel";
import { Gauge, type GaugeState } from "../deck/Gauge";
import { HeroAction, type NavLinkComponent } from "../deck/HeroAction";
import { Metric } from "../deck/Metric";
import { StateBar } from "../deck/StateBar";
import { StateChip } from "../deck/StateChip";
import { limits, severity } from "../routes/readings";
import { useStream } from "../stores/telemetry";
import {
	countByStatus,
	type FleetServer,
	formatCrashDetail,
	type StateCounts,
	selectFleetHero,
	summarizeFleetPlayers,
	summarizeRunningHeap,
} from "./fleetModel";

const PHONE_MEDIA_QUERY = "(max-width: 639px)";

function usePhoneViewport(): boolean {
	const [isPhone, setIsPhone] = useState(() =>
		typeof window !== "undefined" && typeof window.matchMedia === "function"
			? window.matchMedia(PHONE_MEDIA_QUERY).matches
			: false,
	);
	useEffect(() => {
		if (
			typeof window === "undefined" ||
			typeof window.matchMedia !== "function"
		) {
			return;
		}
		const mql = window.matchMedia(PHONE_MEDIA_QUERY);
		const sync = () => setIsPhone(mql.matches);
		sync();
		mql.addEventListener("change", sync);
		return () => mql.removeEventListener("change", sync);
	}, []);
	return isPhone;
}

function formatGiB(bytes: number | null | undefined): string {
	return bytes == null ? "—" : `${(bytes / 2 ** 30).toFixed(1)} GiB`;
}

function FleetStateRing({
	counts,
	total,
}: {
	counts: StateCounts;
	total: number;
}) {
	const size = 120;
	const strokeWidth = 12;
	const r = (size - strokeWidth * 2) / 2;
	const cx = size / 2;
	const transitional = counts.starting + counts.stopping + counts.restarting;
	const slices: { key: string; count: number; color: string }[] = [
		{ key: "crashed", count: counts.crashed, color: "var(--dk-hero-crit)" },
		{ key: "degraded", count: counts.degraded, color: "var(--dk-hero-warn)" },
		{
			key: "transitional",
			count: transitional,
			color: "var(--dk-hero-warn)",
		},
		{ key: "online", count: counts.online, color: "var(--dk-hero-ok)" },
		{ key: "offline", count: counts.offline, color: "var(--dk-hero-idle)" },
	].filter((s) => s.count > 0);

	let offset = 0;

	return (
		<div className="dk-state-ring">
			<svg
				width={size}
				height={size}
				viewBox={`0 0 ${size} ${size}`}
				role="img"
				aria-label={`Fleet state ring: ${counts.online} of ${total} online`}
			>
				<title>{`Fleet state: ${counts.online} of ${total} online`}</title>
				<circle
					cx={cx}
					cy={cx}
					r={r}
					fill="none"
					stroke="var(--dk-hero-line)"
					strokeOpacity={total === 0 ? 0.85 : 0.7}
					strokeWidth={strokeWidth}
					strokeDasharray={total === 0 ? "4 4" : undefined}
				/>
				{total > 0 &&
					slices.map((sl) => {
						const pct = (100 * sl.count) / total;
						const dashOffset = -offset;
						offset += pct;
						return (
							<circle
								key={sl.key}
								cx={cx}
								cy={cx}
								r={r}
								fill="none"
								stroke={sl.color}
								pathLength={100}
								strokeDasharray={`${pct} ${100 - pct}`}
								strokeDashoffset={dashOffset}
								strokeWidth={strokeWidth}
								transform={`rotate(-90 ${cx} ${cx})`}
							/>
						);
					})}
				<text
					x={cx}
					y={cx - 2}
					textAnchor="middle"
					fill="var(--dk-hero-ink)"
					fontSize="22"
					fontWeight="700"
					className="dk-num"
				>
					{total === 0 ? "0" : `${counts.online}/${total}`}
				</text>
				<text
					x={cx}
					y={cx + 15}
					textAnchor="middle"
					fill="var(--dk-hero-soft)"
					fontSize="12"
					fontWeight="550"
				>
					online
				</text>
			</svg>
		</div>
	);
}

function StaleListChip({
	sampledAt,
	onRetry,
}: {
	sampledAt: number;
	onRetry: () => void;
}) {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(timer);
	}, []);
	const ageSec = sampledAt
		? Math.max(0, Math.floor((now - sampledAt) / 1000))
		: 0;
	return (
		<>
			<span className="dk-chip" data-tone="warn">
				<Clock size={14} aria-hidden="true" />
				<span className="dk-num">{`Stale · ${ageSec}s`}</span>
			</span>
			<button type="button" className="dk-btn" onClick={onRetry}>
				<RotateCw size={15} aria-hidden="true" />
				Retry
			</button>
		</>
	);
}

export function FleetDeck({
	servers,
	rows,
	isLoading,
	isStaleError,
	isErrorWithoutData,
	sampledAt,
	search,
	filter,
	sort,
	dense,
	pins,
	startingId,
	errorMessage,
	onSearch,
	onFilter,
	onSort,
	onToggleDense,
	onOpenNew,
	onStartInstance,
	onTogglePin,
	onRetryList,
	NavLink,
}: {
	servers: readonly FleetServer[] | undefined;
	rows: readonly FleetServer[];
	isLoading: boolean;
	isStaleError: boolean;
	isErrorWithoutData: boolean;
	sampledAt: number;
	search: string;
	filter: string;
	sort: "name" | "status";
	dense: boolean;
	pins: readonly string[];
	startingId: string;
	errorMessage: string;
	onSearch: (v: string) => void;
	onFilter: (v: string) => void;
	onSort: (v: "name" | "status") => void;
	onToggleDense: () => void;
	onOpenNew: () => void;
	onStartInstance: (instanceId: string) => void;
	onTogglePin: (instanceId: string) => void;
	onRetryList: () => void;
	NavLink: NavLinkComponent;
}) {
	const isPhone = usePhoneViewport();
	const stream = useStream((st) => st);
	const host = stream.sample?.payload;

	const cpuTrend = useQuery({
		queryKey: ["cpu-trend"],
		queryFn: async () =>
			CpuTrend.parse(await request("/api/vps/telemetry/cpu-trend")),
		refetchInterval: 10000,
	});

	const nowMs = sampledAt || Date.now();
	const recentId =
		typeof localStorage !== "undefined"
			? localStorage.getItem("recent-instance")
			: null;

	const list = servers ?? [];
	const counts = countByStatus(list);
	const hero = selectFleetHero({
		servers,
		isLoading,
		isErrorWithoutData,
		recentInstanceId: recentId,
		nowMs,
	});

	const heroOwnsCta = hero.action.kind !== "none";
	const heroDataState =
		hero.action.kind === "start"
			? "crashed"
			: hero.tone === "warn"
				? "degraded"
				: undefined;

	const trendPoints: TrendSample[] = (cpuTrend.data?.points ?? []).map(
		(pt) => ({
			t: Date.parse(pt.timestamp),
			iso: pt.timestamp,
			v: pt.percent,
		}),
	);

	const hostCpuPct = host?.cpu.total_percent ?? null;
	const hostCpuState: GaugeState =
		hostCpuPct == null
			? "unknown"
			: stream.cpu === "Critical"
				? "crit"
				: stream.cpu === "Warning"
					? "warn"
					: "nominal";

	const hostRamPct =
		host?.memory.total_bytes && host.memory.used_bytes != null
			? (100 * host.memory.used_bytes) / host.memory.total_bytes
			: null;
	const hostRamState: GaugeState =
		hostRamPct == null
			? "unknown"
			: stream.ram === "Critical"
				? "crit"
				: stream.ram === "Warning"
					? "warn"
					: "nominal";

	const heapSummary = summarizeRunningHeap(list);
	const playersSummary = summarizeFleetPlayers(
		list,
		host?.instances_summary?.total_players,
	);

	const extraCrashed = list.filter(
		(s) =>
			s.status === "crashed" &&
			(hero.action.kind !== "start" || s.id !== hero.action.instanceId),
	);

	const hostRetainedSec =
		stream.stale && stream.sample
			? Math.max(
					0,
					Math.floor((Date.now() - Date.parse(stream.sample.timestamp)) / 1000),
				)
			: null;

	const cpuTrendWidget = (
		<AreaTrend
			points={trendPoints}
			unit="%"
			domain={[0, 100]}
			ariaLabel="Host CPU utilization from 0 to 100 percent over the last 15 minutes"
			basisLabel="Host CPU · last 15 min"
			stale={stream.stale}
			isLoading={cpuTrend.isPending}
			isError={cpuTrend.isError}
			onRetry={() => void cpuTrend.refetch()}
		/>
	);

	const capacityStrip = (
		<div className="dk-capacity-strip">
			<Metric
				label="Running heap limits"
				value={
					servers
						? `${(heapSummary.runningAllocatedBytes / 2 ** 30).toFixed(1)} GiB`
						: null
				}
				caption={
					heapSummary.anyHeadroomWarning
						? "Warning · exceeds 21 GiB host headroom"
						: host?.memory.total_bytes
							? `Configured limits of ${heapSummary.runningCount} running (of ${formatGiB(host.memory.total_bytes)} host)`
							: `Configured limits of ${heapSummary.runningCount} running · not usage`
				}
				state={heapSummary.anyHeadroomWarning ? "warn" : "nominal"}
			/>
			<Metric
				label="Active players"
				value={playersSummary.value}
				caption={playersSummary.caption}
			/>
		</div>
	);

	return (
		<div className="dk dk-fleet">
			<div className="dk-fleet-head">
				<div className="dk-fleet-meta">
					<span
						className="dk-chip"
						data-tone={isStaleError ? "warn" : "online"}
					>
						<Radio size={14} aria-hidden="true" />
						<span>{isStaleError ? "Retained snapshot" : "Live · 1.5s"}</span>
					</span>
					{isStaleError && (
						<StaleListChip sampledAt={sampledAt} onRetry={onRetryList} />
					)}
					{servers && (
						<p className="summary">
							{`${list.length} instances · ${counts.online} online · ${counts.offline} offline · ${counts.crashed} crashed`}
						</p>
					)}
				</div>
				{hero.action.kind !== "new" && (
					<button
						type="button"
						className={heroOwnsCta ? "dk-btn" : "dk-cta"}
						onClick={onOpenNew}
					>
						+ New Instance
					</button>
				)}
			</div>

			<div className="dk-fleet-band">
				<DeckPanel
					tone="hero"
					eyebrow="Fleet state"
					Icon={hero.tone === "crit" ? AlertTriangle : Radio}
					className={heroDataState ? "server" : ""}
					data-state={heroDataState}
				>
					<div className="dk-hero-grid">
						<div className="dk-hero-copy">
							<h2>{hero.headline}</h2>
							<p className="dk-hero-detail">{hero.detail}</p>
							{servers && list.length > 0 && <StateBar counts={counts} />}
							<div className="dk-hero-actions tools">
								<HeroAction
									plan={hero.action}
									busy={!!startingId}
									onStart={onStartInstance}
									onRetry={onRetryList}
									onOpenNew={onOpenNew}
									NavLink={NavLink}
								/>
							</div>
							{extraCrashed.length > 0 && (
								<div className="dk-hero-extra">
									{extraCrashed.map((c) => (
										<div key={c.id} className="dk-hero-extra-row tools">
											<span>{`${c.name} crashed · ${formatCrashDetail(c, nowMs)}`}</span>
											<div className="tools">
												<button
													type="button"
													className="dk-btn"
													disabled={!!startingId}
													onClick={() => onStartInstance(c.id)}
												>
													{`Start ${c.name}`}
												</button>
												<NavLink
													href={`/instances/${c.id}/console`}
													className="dk-btn"
												>
													View log
												</NavLink>
											</div>
										</div>
									))}
								</div>
							)}
						</div>
						<FleetStateRing counts={counts} total={list.length} />
					</div>
					{servers && (
						<dl
							className="dk-fleet-state-grid"
							aria-label="Instance health breakdown"
						>
							{[
								{ label: "Online", count: counts.online, tone: "online" },
								{ label: "Stopped", count: counts.offline, tone: "idle" },
								{
									label: "Needs attention",
									count: counts.crashed + counts.degraded,
									tone: "warn",
								},
								{
									label: "Transitioning",
									count: counts.starting + counts.stopping + counts.restarting,
									tone: "transition",
								},
							].map((item) => (
								<div key={item.label} data-tone={item.tone}>
									<dt>{item.label}</dt>
									<dd>{item.count}</dd>
								</div>
							))}
						</dl>
					)}
				</DeckPanel>

				<DeckPanel className="dk-capacity">
					<div className="dk-capacity-head">
						<p className="dk-eyebrow">
							<Activity size={16} aria-hidden="true" />
							Host capacity
						</p>
						<div>
							{hostRetainedSec !== null && (
								<span className="retained-age dk-num">
									{`Retained · ${hostRetainedSec}s ago`}
								</span>
							)}
							<strong>
								{host?.hostname ? `${host.hostname} · ` : ""}
								{host?.cpu.core_count != null
									? `${host.cpu.core_count} cores`
									: "Awaiting host"}
							</strong>
						</div>
					</div>
					<div className="dk-capacity-gauges">
						<Gauge
							size="sm"
							value={hostCpuPct}
							label="Host CPU"
							caption={
								hostCpuPct == null
									? "Awaiting host stream"
									: `${stream.cpu} · ${host?.cpu.core_count ?? "—"} cores`
							}
							state={hostCpuState}
						/>
						<Gauge
							size="sm"
							value={hostRamPct}
							label="Host RAM"
							caption={
								host?.memory.used_bytes == null
									? "Awaiting host stream"
									: `${formatGiB(host.memory.used_bytes)} of ${formatGiB(host.memory.total_bytes)}`
							}
							state={hostRamState}
						/>
					</div>
					{!isPhone && (
						<>
							<div className="dk-capacity-trend">{cpuTrendWidget}</div>
							{capacityStrip}
						</>
					)}
				</DeckPanel>
			</div>

			{errorMessage && (
				<p role="alert" className="dk-alert">
					{errorMessage}
				</p>
			)}

			{servers && (
				<div className="tools dk-toolbar">
					<input
						type="search"
						value={search}
						placeholder="Search instances"
						aria-label="Search instances"
						onChange={(e) => onSearch(e.target.value)}
					/>
					<Select
						value={filter}
						label="Filter status"
						onValue={onFilter}
						options={[
							{ value: "", label: "All states" },
							...Array.from(new Set(list.map((s) => s.status))).map(
								(value) => ({ value, label: value }),
							),
						]}
					/>
					<Select
						value={sort}
						label="Sort"
						onValue={(value) => onSort(value === "name" ? "name" : "status")}
						options={[
							{ value: "name", label: "Name" },
							{ value: "status", label: "Needs attention" },
						]}
					/>
					<button type="button" className="dk-btn" onClick={onToggleDense}>
						{dense ? "Fleet rows" : "Table"}
					</button>
					{isStaleError && (
						<span className="dk-chip" data-tone="warn">
							Stale roster
						</span>
					)}
				</div>
			)}

			{isErrorWithoutData ? (
				<DeckPanel tier={2}>
					<p role="alert">
						Instance state unavailable. Check daemon configuration and session.
					</p>
					<button type="button" className="dk-btn" onClick={onRetryList}>
						Retry
					</button>
				</DeckPanel>
			) : isLoading && !servers ? (
				<DeckPanel tier={2}>
					<p>Reading instances…</p>
				</DeckPanel>
			) : !rows.length ? (
				<DeckPanel tier={2}>
					<p>
						{list.length
							? "No matching instances. Clear search or status filters to view the roster."
							: "Create a Java instance to provision a fresh directory."}
					</p>
				</DeckPanel>
			) : dense ? (
				<DeckPanel className="dk-table-panel">
					<div className="dk-table-wrap">
						<table className="dk-table">
							<thead>
								<tr>
									<th>Name</th>
									<th>State</th>
									<th>Software</th>
									<th className="dk-col-num">Players</th>
									<th className="dk-col-num">RSS / Heap</th>
									<th className="dk-col-num">CPU</th>
									<th>Address</th>
								</tr>
							</thead>
							<tbody>
								{rows.map((s) => (
									<tr key={s.id} data-state={s.status}>
										<td>
											<NavLink href={`/instances/${s.id}`}>{s.name}</NavLink>
										</td>
										<td>
											<StateChip status={s.status} reason={s.status_reason} />
										</td>
										<td>{`${s.software} · ${s.version}`}</td>
										<td className="dk-col-num dk-num">
											{s.players.online === null
												? "—"
												: `${s.players.online} / ${s.players.max ?? "—"}`}
										</td>
										<td className="dk-col-num dk-num">
											{s.resources.ram_used_bytes === null
												? `— / ${(s.resources.ram_allocated_bytes / 2 ** 30).toFixed(1)} GiB`
												: `${(s.resources.ram_used_bytes / 2 ** 30).toFixed(1)} / ${(s.resources.ram_allocated_bytes / 2 ** 30).toFixed(1)} GiB`}
										</td>
										<td className="dk-col-num dk-num">
											{s.resources.cpu_percent === null
												? "—"
												: `${s.resources.cpu_percent.toFixed(0)}%`}
										</td>
										<td>
											<span className="dk-card-addr">{s.address}</span>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</DeckPanel>
			) : (
				<div className="cards dk-roster">
					{rows.map((s, idx) => (
						<RosterCard
							key={s.id}
							server={s}
							featured={idx === 0 && rows.length > 1}
							companion={idx === 1 && rows.length > 1}
							pinned={pins.includes(s.id)}
							startingBusy={!!startingId}
							nowMs={nowMs}
							onStart={onStartInstance}
							onTogglePin={onTogglePin}
							NavLink={NavLink}
						/>
					))}
				</div>
			)}

			{isPhone && (
				<DeckPanel
					eyebrow="Host telemetry · 15 min"
					Icon={Activity}
					className="dk-capacity dk-phone-trend"
				>
					<div className="dk-capacity-trend">{cpuTrendWidget}</div>
					{capacityStrip}
				</DeckPanel>
			)}
		</div>
	);
}

function RosterCard({
	server: s,
	featured,
	companion,
	pinned,
	startingBusy,
	nowMs,
	onStart,
	onTogglePin,
	NavLink,
}: {
	server: FleetServer;
	featured: boolean;
	companion: boolean;
	pinned: boolean;
	startingBusy: boolean;
	nowMs: number;
	onStart: (instanceId: string) => void;
	onTogglePin: (instanceId: string) => void;
	NavLink: NavLinkComponent;
}) {
	const transitional =
		s.status === "starting" ||
		s.status === "stopping" ||
		s.status === "restarting";
	const stopped = s.status === "offline" || s.status === "crashed";
	const port = s.address.split(":").pop() ?? "—";
	const heapGiB = (s.resources.ram_allocated_bytes / 2 ** 30).toFixed(1);
	const rssBytes = s.resources.ram_used_bytes;
	const rssPct =
		rssBytes != null && s.resources.ram_allocated_bytes > 0
			? (100 * rssBytes) / s.resources.ram_allocated_bytes
			: null;
	const memSev = severity(rssPct, ...limits.memory);
	const memGaugeState: GaugeState = transitional
		? "transition"
		: stopped
			? "stopped"
			: rssPct == null
				? "unknown"
				: memSev === "Critical"
					? "crit"
					: memSev === "Warning"
						? "warn"
						: "nominal";

	const memCaption = transitional
		? `${s.status}… · ${heapGiB} GiB heap limit`
		: stopped
			? `Stopped · ${heapGiB} GiB configured heap`
			: rssBytes == null
				? `Not collected · ${heapGiB} GiB heap limit`
				: `${(rssBytes / 2 ** 30).toFixed(1)} GiB RSS of ${heapGiB} GiB heap limit`;

	const cpuVal = s.resources.cpu_percent;
	const cpuSev = severity(cpuVal, ...limits.cpu);
	const cpuState =
		cpuSev === "Critical" ? "crit" : cpuSev === "Warning" ? "warn" : "nominal";

	const playersValue =
		s.players.online === null
			? null
			: `${s.players.online} / ${s.players.max ?? "—"}`;
	const playersCaption = stopped
		? "Stopped"
		: transitional
			? `${s.status}…`
			: !s.capabilities.management_protocol
				? "Needs management protocol"
				: s.players.online === null
					? "Not collected"
					: "Management protocol";

	const cpuCaption = stopped
		? "Stopped"
		: transitional
			? `${s.status}…`
			: cpuVal === null
				? "Not collected"
				: "100% = 1 core";

	return (
		<article
			className="dk-panel server dk-card"
			data-state={s.status}
			data-featured={featured ? "true" : undefined}
			data-companion={companion ? "true" : undefined}
		>
			<NavLink href={`/instances/${s.id}`} className="dk-card-title">
				<Rack size={18} aria-hidden="true" />
				<strong>{s.name}</strong>
			</NavLink>

			<div className="dk-card-top">
				<StateChip status={s.status} reason={s.status_reason} />
				<span className="dk-card-addr">{s.address}</span>
			</div>

			<p className="dk-card-meta">
				{`${s.software} · ${s.version} · ${s.exposure} · TCP ${port}`}
				{s.status === "degraded" &&
					(s.status_reason
						? ` · ${s.status_reason}`
						: !s.capabilities.deep_metrics_adapter
							? " · Adapter stale or offline"
							: "")}
			</p>

			{s.status === "crashed" && (
				<p className="dk-card-crash">{formatCrashDetail(s, nowMs)}</p>
			)}

			<div className="dk-card-body">
				<Gauge
					size="sm"
					value={rssPct}
					centerText={
						rssBytes != null && !stopped && !transitional
							? `${(rssBytes / 2 ** 30).toFixed(1)}G`
							: undefined
					}
					label="RSS / heap limit"
					caption={memCaption}
					state={memGaugeState}
				/>

				<Metric label="Players" value={playersValue} caption={playersCaption} />

				<div>
					<Metric
						label="CPU · per core"
						value={cpuVal === null ? null : `${cpuVal.toFixed(0)}%`}
						caption={cpuCaption}
						state={cpuVal === null ? "nominal" : cpuState}
					/>
					{cpuVal !== null && !stopped && (
						<div className="dk-cpu-bar" aria-hidden="true">
							<span
								className="dk-cpu-fill"
								data-state={cpuState === "nominal" ? undefined : cpuState}
								style={{ width: `${Math.max(0, Math.min(100, cpuVal))}%` }}
							/>
						</div>
					)}
				</div>
			</div>

			<div className="tools">
				{stopped && (
					<button
						type="button"
						className="dk-btn"
						disabled={startingBusy}
						onClick={() => onStart(s.id)}
					>
						<Play size={15} aria-hidden="true" />
						Start
					</button>
				)}
				<NavLink href={`/instances/${s.id}/console`} className="dk-btn">
					{s.status === "crashed" ? "View log" : "Console"}
				</NavLink>
				<NavLink href={`/instances/${s.id}/worlds`} className="dk-btn">
					Backups
				</NavLink>
				<button
					type="button"
					className="dk-btn"
					aria-label={`${pinned ? "Unpin" : "Pin"} ${s.name}`}
					aria-pressed={pinned}
					onClick={() => onTogglePin(s.id)}
				>
					{pinned ? "Unpin" : "Pin"}
				</button>
			</div>
		</article>
	);
}
