import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { AtlasInstanceInspector } from "./AtlasInstanceInspector";
import { AtlasInstanceList, AtlasInstanceListRow } from "./AtlasTopology";
import { selectableAtlasInstances } from "./atlas-topology";
import {
	atlasFleetMatches,
	atlasFleetSelection,
	type FleetFilter,
} from "./atlas-fleet-model";
import { measured, measuredSum } from "./data-trust";
import type { Snapshot } from "./fixtures";
import { Icon } from "./Icon";
import {
	clock,
	fmt,
	running,
	totals,
	type SampledInstance,
	type Workspace,
} from "./model";
import { useInstanceMenu, useOperations } from "./Operations";
import { usePrefs } from "./Overlays";
import { matchesPilot, PilotCard, PilotInspector } from "./Pilot";
import { RESOURCE_TREND_SECONDS } from "./resource-trend";
import { ResourceTrend } from "./ResourceTrend";
import { diskUsageBand, diskUsageLabel } from "./telemetry";
import { Bar, EventRow, PageHeader, SegmentedControl } from "./UI";
import { CAPACITY } from "./vps-metrics-fixture";

export type FleetViewState = { filter: string; chosen?: string };
type FleetProps = Workspace & {
	view: FleetViewState;
	onViewChange: (view: FleetViewState) => void;
};

function metric(value: number | null | undefined, unit = "", digits = 0) {
	return measured(value) ? fmt(value, unit, digits) : "—";
}

function FleetResources({ s }: { s: SampledInstance }) {
	const { resourceHistory } = useOperations();
	const limit = s.diskCapacity;
	const stale = !!s.telemetryStale;
	const diskBand = stale ? "unavailable" : diskUsageBand(s.disk, limit);
	const hasDisk = measured(s.disk);
	return (
		<div className="atlas-fleet-resource-details">
			<div className="atlas-fleet-resource-trends">
				{(["cpu", "memory"] as const).map((kind) => (
					<ResourceTrend
						key={kind}
						id={s.id}
						kind={kind}
						label={kind === "cpu" ? "CPU · host capacity" : "Resident RAM"}
						current={stale ? null : s[kind]}
						coreCPU={kind === "cpu" && !stale ? s.cpuPerCore : undefined}
						capacity={kind === "cpu" ? 100 : s.bedrock ? null : s.allocated}
						points={resourceHistory.map((h) => ({
							at: h.at,
							value: h.servers.find((r) => r.id === s.id)?.[kind] ?? null,
						}))}
						seconds={RESOURCE_TREND_SECONDS}
					/>
				))}
			</div>
			<section
				className="disk atlas-fleet-disk"
				data-disk-usage={diskBand}
				aria-label="Instance disk footprint"
			>
				<div className="row">
					<strong>Disk usage</strong>
					<b>{hasDisk ? fmt(s.disk, " GiB", 2) : "Not available"}</b>
				</div>
				{diskBand !== "unavailable" && <Bar value={s.disk} limit={limit} />}
				<small>
					{stale && hasDisk ? "Last reported · " : ""}
					{diskBand !== "unavailable" && diskUsageLabel[diskBand] + " · "}
					{hasDisk && measured(limit) && limit > 0
						? metric((s.disk / limit) * 100, "%") +
							" of " +
							(s.threshold
								? "configured reference"
								: "footprint + available space")
						: hasDisk
							? "Allocated instance files · capacity not available"
							: "Instance disk use is not reported."}
					{measured(s.freeDisk) &&
						" · " + fmt(s.freeDisk, " GiB available on this filesystem", 1)}
				</small>
				{hasDisk && measured(s.storageSampleAt) && (
					<small>
						Disk sampled{" "}
						<time dateTime={new Date(s.storageSampleAt).toISOString()}>
							{clock(s.storageSampleAt)}
						</time>
					</small>
				)}
			</section>
		</div>
	);
}
function FleetRecent({ data, id }: { data: Snapshot; id: string }) {
	const events = data.events.filter((e) => e.serverId === id).slice(0, 3);
	return (
		<div className="recent atlas-fleet-recent">
			<h3>Recent events</h3>
			{events.map((e) => (
				<EventRow key={e.id} event={e} brief />
			))}
			{events.length === 0 && <p>No recent events for this instance.</p>}
		</div>
	);
}
function FleetRow({
	s,
	selectedId,
	select,
}: {
	s: SampledInstance;
	selectedId?: string;
	select: (id: string) => void;
}) {
	const handlers = useInstanceMenu(s);
	const base = "#server/" + encodeURIComponent(s.id);
	return (
		<AtlasInstanceListRow
			s={s}
			selectedId={selectedId}
			onSelect={select}
			fleet={{
				showDisk: true,
				handlers,
				actions: (
					<div className="atlas-fleet-row-actions">
						<a
							href={base + "/console"}
							className="atlas-open"
							aria-label={s.name + " console"}
							title={"Open " + s.name + " console"}
						>
							<Icon name="console" size={15} />
						</a>
						<a
							href={base}
							className="atlas-open"
							aria-label={"Inspect " + s.name}
							title={"Inspect " + s.name}
						>
							<Icon name="up" size={15} />
						</a>
						<button
							type="button"
							className="atlas-open"
							aria-label={"Actions for " + s.name}
							title={"Instance actions · " + s.name}
							onClick={handlers.onContextMenu}
						>
							<Icon name="settings" size={15} />
						</button>
					</div>
				),
			}}
		/>
	);
}
function FleetOverviewStrip({
	all,
	data,
	ignored,
}: {
	all: SampledInstance[];
	data: Snapshot;
	ignored: number;
}) {
	const summary = totals(all);
	const active = all.filter(running);
	const uncertain =
		ignored > 0 || data.instanceReadingsStale || data.hostData?.stale;
	const ram = uncertain
		? null
		: data.authoritative
			? measuredSum(active.map((s) => s.memory))
			: summary.ram;
	const hostRam = data.authoritative
		? (data.hostData?.ramGiB ?? null)
		: CAPACITY.ramGiB;
	const ramShare =
		ram !== null && hostRam !== null && hostRam > 0
			? (ram / hostRam) * 100
			: null;
	const values = [
		{
			icon: "users",
			label: "Managed game players",
			value: metric(uncertain ? null : summary.players),
			unit: "/ " + metric(uncertain ? null : summary.slots),
			detail: "Game slots · proxy excluded",
		},
		{
			icon: "ram",
			label: "Managed RSS / host capacity",
			value: metric(ram, "", 1),
			unit: "GiB · " + metric(ramShare, "%"),
			detail: "Resident memory",
		},
		{
			icon: "shield",
			label: "Managed health",
			value: metric(summary.healthy),
			unit: "/ " + all.length,
			detail:
				summary.healthy +
				" healthy · " +
				summary.unverified +
				" unverified" +
				(ignored ? " · " + ignored + " ambiguous entries excluded" : ""),
		},
		{
			icon: "activity",
			label: "Mean reported Paper TPS",
			value: metric(summary.tps, "", 1),
			unit: "TPS",
			detail:
				summary.tpsContributors +
				"/" +
				summary.paperCount +
				" reporting · 1m TPS",
		},
	];
	return (
		<section
			className="panel atlas-fleet-summary"
			aria-label="Managed fleet summary"
		>
			{values.map((item) => (
				<div className="atlas-fleet-summary-cell" key={item.label}>
					<div className="atlas-fleet-summary-label">
						<Icon name={item.icon} size={14} />
						<small>{item.label}</small>
					</div>
					<div className="atlas-fleet-summary-value">
						<strong>{item.value}</strong> <span>{item.unit}</span>
					</div>
					<small className="atlas-fleet-summary-detail">{item.detail}</small>
				</div>
			))}
		</section>
	);
}

export function AtlasFleet({
	all,
	data,
	pilot = null,
	scopeLabel,
	view,
	onViewChange,
}: FleetProps) {
	const filter: FleetFilter =
		view.filter === "online" || view.filter === "attention"
			? view.filter
			: "all";
	const unique = selectableAtlasInstances(all);
	const ignored = all.filter((s) => !s.deleted).length - unique.length;
	const list = unique.filter((s) => atlasFleetMatches(s, filter));
	// Existing private worker identity is a separate read-only surface. The
	// conflict guard uses actual inventory even when duplicate IDs are excluded.
	const conflict =
		!!pilot && all.some((s) => !s.deleted && s.id === "tonimbedrock");
	const visiblePilot =
		!conflict && matchesPilot(pilot, filter, data.hostData?.vcpus)
			? pilot
			: null;
	const selection = atlasFleetSelection(list, view.chosen, !!visiblePilot);
	const selected = selection.instance;
	const selectedId = selection.pilot ? "@pilot" : selected?.id;
	const ops = useOperations(),
		prefs = usePrefs();
	const workspaceRef = useRef<HTMLDivElement>(null),
		headingRef = useRef<HTMLHeadingElement>(null),
		backRef = useRef<HTMLButtonElement>(null);
	const focusInspector = useRef(false),
		returnId = useRef<string | undefined>(undefined);
	const [narrow, setNarrow] = useState(false),
		[detailOpen, setDetailOpen] = useState(false);
	const detailVisible = narrow && detailOpen;
	useLayoutEffect(() => {
		const el = workspaceRef.current;
		if (!el) return;
		const measure = () => {
			const narrowNow = el.clientWidth > 0 && el.clientWidth <= 1000;
			setNarrow(narrowNow);
			if (!narrowNow) setDetailOpen(false);
		};
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	}, []);
	function select(id: string) {
		onViewChange({ filter, chosen: id });
		if (narrow) {
			returnId.current = id;
			focusInspector.current = true;
			setDetailOpen(true);
		}
	}
	function changeFilter(next: FleetFilter) {
		const retained =
			view.chosen !== "@pilot" &&
			unique.some((s) => s.id === view.chosen && atlasFleetMatches(s, next))
				? view.chosen
				: undefined;
		onViewChange({ filter: next, chosen: retained });
	}
	const back = useCallback(() => {
		returnId.current = selectedId ?? returnId.current;
		setDetailOpen(false);
	}, [selectedId]);
	useLayoutEffect(() => {
		if (detailVisible && (focusInspector.current || !selectedId)) {
			focusInspector.current = false;
			(headingRef.current ?? backRef.current)?.focus({ preventScroll: true });
		} else if (!detailVisible && returnId.current) {
			const id = returnId.current;
			returnId.current = undefined;
			const layout = workspaceRef.current;
			const row =
				id === "@pilot"
					? layout?.querySelector("[data-fleet-pilot]")
					: Array.from(
							layout?.querySelectorAll<HTMLElement>("[data-instance]") ?? [],
						).find((n) => n.dataset.instance === id);
			const focus =
				row?.querySelector<HTMLElement>("button[aria-pressed]") ??
				layout?.querySelector<HTMLElement>(
					'.atlas-fleet-list button[role="radio"][aria-checked="true"]',
				);
			focus?.focus({ preventScroll: true });
		}
	}, [detailVisible, selectedId]);
	useEffect(() => {
		if (!detailVisible) return;
		const handleEscape = (e: KeyboardEvent) => {
			if (
				e.key !== "Escape" ||
				e.defaultPrevented ||
				document.querySelector("dialog[open]")
			)
				return;
			if (
				!(e.target instanceof HTMLElement) ||
				!workspaceRef.current?.contains(e.target) ||
				e.target.closest('[role="menu"]')
			)
				return;
			e.preventDefault();
			back();
		};
		document.addEventListener("keydown", handleEscape);
		return () => document.removeEventListener("keydown", handleEscape);
	}, [detailVisible, back]);
	const stale = data.instanceReadingsStale || data.hostData?.stale;
	const renderInspector = !narrow || detailOpen;
	return (
		<div
			ref={workspaceRef}
			className="atlas-fleet-workspace"
			data-narrow={narrow}
			data-detail-open={detailVisible}
		>
			<PageHeader
				title="Fleet"
				subtitle={scopeLabel ?? "Java, Bedrock & Velocity instances"}
			>
				<span className="live">
					<i className={stale ? "dot warn" : "dot good"} />
					{stale
						? "Stale · last reported"
						: prefs.cadence === "paused"
							? "Paused"
							: "Updating"}{" "}
					· <time>{clock(data.updatedAt)}</time>
				</span>
				<a className="button" href="#recovery">
					Recovery centre <Icon name="arrow" size={15} />
				</a>
				{data.authoritative && (
					<a className="button" href="#create">
						Create instance <Icon name="arrow" size={15} />
					</a>
				)}
			</PageHeader>
			{conflict && (
				<p className="warning">
					The pilot ID is already managed locally. The external reading is
					hidden.
				</p>
			)}
			{pilot && !conflict && (
				<p className="atlas-fleet-pilot-note">
					Managed instances · Private pilot excluded from totals
				</p>
			)}
			{ignored > 0 && (
				<p className="atlas-fleet-warning" role="alert">
					{ignored} inventory entries lack a valid unique identity. Their
					metrics and management actions are excluded.
				</p>
			)}
			<FleetOverviewStrip all={unique} data={data} ignored={ignored} />
			<div className="atlas-fleet-layout">
				{!detailVisible && (
					<section
						className="panel atlas-fleet-list"
						aria-label="Fleet instances"
					>
						<header className="atlas-fleet-list-head">
							<div>
								<h2>Instances</h2>
								<p>
									{list.length} of {unique.length} managed · Select to inspect
								</p>
							</div>
							<SegmentedControl
								label="Filter fleet"
								value={filter}
								change={changeFilter}
								options={[
									["all", "All"],
									["online", "Healthy"],
									["attention", "Attention"],
								]}
							/>
						</header>
						{list.length > 0 && (
							<div className="atlas-list-group atlas-fleet-managed">
								<h3>Managed instances</h3>
								<AtlasInstanceList label="Managed instance comparison">
									{list.map((s) => (
										<FleetRow
											key={s.id}
											s={s}
											selectedId={selected?.id}
											select={select}
										/>
									))}
								</AtlasInstanceList>
							</div>
						)}
						{visiblePilot && (
							<section
								className="atlas-fleet-private"
								aria-label="Independent Bedrock pilot"
							>
								<div className="row">
									<h3>Independent runtime</h3>
									<small>Read only · not counted</small>
								</div>
								<div data-fleet-pilot>
									<PilotCard
										feed={visiblePilot}
										cores={data.hostData?.vcpus}
										selected={selection.pilot}
										select={() => select("@pilot")}
									/>
								</div>
							</section>
						)}
						{!list.length && !visiblePilot && (
							<p className="atlas-fleet-empty">No matching instances.</p>
						)}
					</section>
				)}
				{detailVisible && (
					<div className="atlas-fleet-detail-nav">
						<button
							ref={backRef}
							className="button"
							type="button"
							onClick={back}
						>
							<Icon name="back" size={16} /> Back to instances
						</button>
						<small>
							{selected?.name ??
								(selection.pilot ? "Private pilot" : "Selection unavailable")}
						</small>
					</div>
				)}
				{renderInspector &&
					(selected ? (
						<AtlasInstanceInspector
							key={selected.id}
							instance={selected}
							data={data}
							hostCores={data.hostData?.vcpus ?? null}
							headingRef={headingRef}
							variant="fleet"
							resourceDetails={<FleetResources s={selected} />}
							eventsContent={<FleetRecent id={selected.id} data={data} />}
							additionalActions={
								<button
									type="button"
									className="button atlas-fleet-restart"
									disabled={
										(!!ops.live && !ops.live.writeReady) ||
										!running(selected) ||
										!!selected.runtimeIssue ||
										!!selected.telemetryStale
									}
									data-tip={
										data.authoritative
											? "Restart the live instance"
											: "Restart the simulated process"
									}
									onClick={() => ops.power(selected, "Restart")}
								>
									<Icon name="restart" size={16} />
									Restart
								</button>
							}
						/>
					) : selection.pilot && visiblePilot ? (
						<aside className="panel atlas-fleet-pilot-inspector">
							<h2>Instance inspector</h2>
							<PilotInspector feed={visiblePilot} />
						</aside>
					) : (
						<aside
							className="panel atlas-fleet-no-selection"
							aria-label="Instance inspector"
						>
							<h2>Instance inspector</h2>
							<p>
								{view.chosen
									? "The selected instance is no longer visible in this filter or inventory. Choose a listed instance."
									: "Select an instance or use another filter."}
							</p>
						</aside>
					))}
			</div>
		</div>
	);
}
