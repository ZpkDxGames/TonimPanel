import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { TaskSnapshotData } from "../../contracts";
import { Icon } from "../Icon";
import { clock, type Workspace } from "../model";
import { Bar, PageHeader, Picker, SegmentedControl, tone } from "../UI";
import { usageBand } from "../telemetry";
import { TaskInspector } from "./TaskInspector";
import { TaskTable } from "./TaskTable";
import {
	bytes,
	defaultActivityView,
	duration,
	modes,
	percent,
	resourceHeadings,
	resourceModes,
	resourceSort,
	sortBy,
	tableRows,
	title,
	type ActivityViewState,
	type Mode,
	type ResourceMode,
} from "./task-adapters";
import { useTasks } from "./useTasks";

function Summary({
	sample,
	resource,
}: {
	sample: TaskSnapshotData;
	resource: ResourceMode;
}) {
	const h = sample.host;
	const hasSample = sample.sampled_at !== null;
	const cpu = hasSample ? h.cpu_host_percent : null;
	const ram = hasSample ? h.memory_used_bytes : null;
	return (
		<dl className="tv-summary" aria-label="Host-wide measurements">
			<div data-emphasis={resource === "cpu"}>
				<dt>
					<Icon name="cpu" size={16} />
					Host CPU total
				</dt>
				<dd
					data-tip={
						cpu === null ? "Unavailable in this host sample" : undefined
					}
				>
					{percent(cpu)}
				</dd>
				<div
					className="tv-summary-meter"
					style={tone("accent")}
					data-usage={usageBand(cpu)}
				>
					{cpu !== null ? (
						<Bar value={cpu} limit={100} />
					) : (
						<span aria-hidden="true" className="meter" />
					)}
				</div>
				<small>
					{h.core_count ? `Across ${h.core_count} vCPUs` : "Across host CPUs"}
				</small>
			</div>
			<div data-emphasis={resource === "memory"}>
				<dt>
					<Icon name="ram" size={16} />
					Host memory in use
				</dt>
				<dd
					data-tip={
						ram === null ? "Unavailable in this host sample" : undefined
					}
				>
					{bytes(ram)}
				</dd>
				<div
					className="tv-summary-meter"
					style={tone("memory")}
					data-usage={usageBand(ram, h.memory_total_bytes ?? 0)}
				>
					{ram !== null &&
					h.memory_total_bytes !== null &&
					h.memory_total_bytes > 0 ? (
						<Bar value={ram} limit={h.memory_total_bytes} />
					) : (
						<span aria-hidden="true" className="meter" />
					)}
				</div>
				<small>
					{h.memory_total_bytes === null
						? "Total unavailable"
						: `of ${bytes(h.memory_total_bytes)} installed`}
				</small>
			</div>
			<div data-emphasis={resource === "disk"}>
				<dt>
					<Icon name="layers" size={16} />
					Host disk throughput
				</dt>
				<dd className="tv-summary-rates">
					<span>
						<Icon name="received" size={14} />
						{bytes(hasSample ? h.read_bps : null, true)}
					</span>
					<span>
						<Icon name="sent" size={14} />
						{bytes(hasSample ? h.write_bps : null, true)}
					</span>
				</dd>
				<small>Read / write · bytes per second</small>
			</div>
			<div>
				<dt>
					<Icon name="activity" size={16} />
					Processes / services
				</dt>
				<dd>
					{!hasSample
						? "— / —"
						: `${sample.process_count} / ${sample.services_available || sample.service_count ? sample.service_count : "—"}`}
				</dd>
				<small>
					{hasSample
						? `${sample.instance_count} Minecraft instances · observable scan`
						: "Awaiting first scan"}
				</small>
			</div>
		</dl>
	);
}

function Coverage({
	sample: s,
	lines,
}: {
	sample: TaskSnapshotData;
	lines: number;
}) {
	if (!s.sampled_at)
		return <footer className="tv-coverage">Waiting for the first scan.</footer>;
	const notes = [];
	if (!s.coverage_complete) {
		notes.push(`Partial coverage · ${s.process_count} processes returned`);
		if (!s.enumeration_complete) notes.push("Scan incomplete");
		if (s.truncated_count) notes.push(`${s.truncated_count} rows truncated`);
		if (s.omitted_count) notes.push(`${s.omitted_count} omitted`);
	}
	if (!s.services_available) notes.push("Service discovery unavailable");
	if (s.io_unavailable_count)
		notes.push(
			`Disk I/O not collected for ${s.io_unavailable_count} observable processes`,
		);
	return (
		<footer className="tv-coverage">
			<span className="tv-coverage-note">
				<Icon name={notes.length ? "warning" : "check"} size={15} />
				{notes.length
					? notes.join(" · ")
					: `${s.process_count} observable processes · Complete scan`}
			</span>
			<span className="tv-row-count">
				{lines} {lines === 1 ? "row" : "rows"} · {s.sample_interval_ms / 1000}s
				scan
			</span>
		</footer>
	);
}

function Loading() {
	return (
		<div className="tv-loading tv-workspace" aria-busy="true">
			<span className="visually-hidden">Loading host tasks</span>
			<div className="tv-summary" aria-hidden="true">
				<div />
				<div />
				<div />
				<div />
			</div>
			<div className="tv-controls tv-loading-toolbar" aria-hidden="true">
				<div />
				<div />
			</div>
			<div className="tv-split" aria-hidden="true">
				<div className="tv-list" />
				<div className="tv-inspector" />
			</div>
		</div>
	);
}

type ViewProps = {
	view?: ActivityViewState;
	change?: (next: ActivityViewState) => void;
};
export function TaskView({
	data,
	scopeLabel,
	view,
	change,
}: Workspace & ViewProps) {
	if (!data.authoritative)
		return (
			<PageHeader
				title="Processes & services"
				subtitle="Host tasks require a live connection."
			>
				{null}
			</PageHeader>
		);
	return (
		<Monitor
			events={data.events}
			scopeLabel={scopeLabel}
			view={view}
			change={change}
		/>
	);
}

function Monitor({
	events,
	scopeLabel,
	view: supplied,
	change,
}: { events: Workspace["data"]["events"]; scopeLabel?: string } & ViewProps) {
	const [local, setLocal] = useState(defaultActivityView);
	const view = supplied ?? local;
	const setView = change ?? setLocal;
	const { scope: mode, resource, query, sort, selectedID } = view;
	const patch = useCallback(
		(next: Partial<ActivityViewState>) => setView({ ...view, ...next }),
		[view, setView],
	);
	const selectID = useCallback(
		(id: string | undefined) => patch({ selectedID: id }),
		[patch],
	);
	const feed = useTasks(events, mode, selectedID, selectID);
	const { sample, paused, age, task, stale } = feed;
	const root = useRef<HTMLDivElement>(null);
	const [layout, setLayout] = useState(() => ({
		narrow: window.innerWidth <= 768,
		drawer: window.innerWidth <= 1060,
	}));
	const [detailOpen, setDetailOpen] = useState(false);
	const origin = useRef<HTMLElement | null>(null);
	const detailHeading = useRef<HTMLHeadingElement>(null);
	const focusDetail = useRef(false),
		restoreFocus = useRef(false);
	const detailVisible = layout.drawer && detailOpen;
	function openDetail(trigger: HTMLElement) {
		origin.current = trigger;
		focusDetail.current = true;
		setDetailOpen(true);
	}
	const back = useCallback(() => {
		restoreFocus.current = true;
		setDetailOpen(false);
	}, []);
	useLayoutEffect(() => {
		if (detailVisible && focusDetail.current) {
			focusDetail.current = false;
			detailHeading.current?.focus({ preventScroll: true });
		} else if (!detailVisible && restoreFocus.current) {
			restoreFocus.current = false;
			const trigger = origin.current;
			if (trigger?.isConnected) trigger.focus({ preventScroll: true });
			else
				root.current
					?.querySelector<HTMLInputElement>('[aria-label="Search tasks"]')
					?.focus({ preventScroll: true });
		}
	}, [detailVisible]);
	useEffect(() => {
		if (!detailVisible) return;
		const key = (e: KeyboardEvent) => {
			if (
				e.key !== "Escape" ||
				e.defaultPrevented ||
				document.querySelector('dialog[open], [role="menu"]') ||
				!(e.target instanceof HTMLElement) ||
				!root.current?.contains(e.target)
			)
				return;
			e.preventDefault();
			back();
		};
		document.addEventListener("keydown", key);
		return () => document.removeEventListener("keydown", key);
	}, [detailVisible, back]);
	useLayoutEffect(() => {
		const el = root.current;
		if (!el) return;
		const media = window.matchMedia("(max-width: 768px)");
		let previous: { narrow: boolean; drawer: boolean } | undefined;
		const update = () => {
			const narrow = media.matches;
			const drawer = narrow || el.clientWidth <= 1000;
			if (previous && previous.drawer !== drawer) setDetailOpen(false);
			previous = { narrow, drawer };
			setLayout((old) =>
				old.narrow === narrow && old.drawer === drawer
					? old
					: { narrow, drawer },
			);
		};
		const observer = new ResizeObserver(update);
		observer.observe(el);
		media.addEventListener("change", update);
		update();
		return () => {
			observer.disconnect();
			media.removeEventListener("change", update);
		};
	}, []);
	useEffect(() => {
		if (feed.blocked) setDetailOpen(false);
	}, [feed.blocked]);
	const open = useMemo(() => new Set(view.open), [view.open]);
	const lines = useMemo(
		() => tableRows(sample?.rows ?? [], mode, query, sort, open),
		[sample, mode, query, sort, open],
	);
	function changeMode(next: Mode) {
		if (mode === next) return;
		setDetailOpen(false);
		setView({
			...view,
			scope: next,
			sort: resourceSort(resource),
			query: "",
			open: [],
			selectedID: undefined,
		});
	}
	function changeResource(next: ResourceMode) {
		if (resource !== next) patch({ resource: next, sort: resourceSort(next) });
	}
	function toggle(id: string) {
		const next = new Set(open);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		patch({ open: [...next] });
	}
	const stamp = sample?.sampled_at;
	const ageText =
		age === null
			? "No sample yet"
			: `Updated ${duration(Math.floor(age / 1000))} ago`;
	const status = feed.blocked
		? "Sign-in required"
		: feed.error
			? "Disconnected"
			: !sample || !stamp
				? "Connecting"
				: paused
					? "Paused"
					: stale
						? "Stale"
						: "Live";
	const items = resourceHeadings(mode, resource).map((key) => [
		key,
		key === "name" ? "Name" : key === "performance" ? "TPS" : title(key),
	]);
	const inspector = (
		<TaskInspector
			headingRef={detailHeading}
			stale={stale || !!feed.error}
			row={task}
			events={feed.events}
			missing={feed.missing}
			previousSelectionUnavailable={feed.previousSelectionUnavailable}
			resource={resource}
			history={feed.history}
			paused={paused}
			error={feed.historyError}
			retry={feed.retryHistory}
		/>
	);
	const ready = sample && !feed.blocked;
	const pristine =
		mode === "instance" &&
		resource === "overview" &&
		query === "" &&
		sort.key === "name" &&
		!sort.descending &&
		!open.size;
	return (
		<div
			ref={root}
			className="task-view atlas-task-view"
			data-detail-open={detailVisible}
			data-stale={stale || !!feed.error}
			data-inspector-drawer={layout.drawer}
		>
			<PageHeader
				title="Processes & services"
				subtitle={`${scopeLabel ? `${scopeLabel} · ` : ""}${ready ? `${status} host tasks · ${paused ? "Snapshot frozen" : ageText}` : status}`}
			>
				{ready && stamp && (
					<time dateTime={stamp} data-tip={new Date(stamp).toString()}>
						<i className={`dot ${status === "Live" ? "good" : "warn"}`} />
						{clock(Date.parse(stamp))}
					</time>
				)}
				<button
					type="button"
					className="button"
					disabled={!ready || !stamp}
					aria-pressed={paused}
					onClick={feed.pause}
				>
					{paused ? (
						<Icon name="start" size={15} />
					) : (
						<span className="tv-pause" />
					)}
					{paused ? "Resume view" : "Pause view"}
				</button>
			</PageHeader>
			{feed.error && (
				<div className="tv-notice" role="alert">
					<Icon name="warning" size={17} />
					{feed.error}
					<button type="button" className="button" onClick={feed.retry}>
						Retry
					</button>
				</div>
			)}
			{ready ? (
				<>
					{stale && !feed.error && (
						<div className="tv-notice">
							<Icon name="clock" size={16} />
							Stale snapshot · {ageText}
							<button
								type="button"
								className="link"
								onClick={paused ? feed.pause : feed.retry}
							>
								{paused ? "Resume view" : "Retry"}
							</button>
						</div>
					)}
					<section
						className="tv-workspace"
						aria-label="Read-only host activity monitor"
					>
						<Summary sample={sample} resource={resource} />
						<div className="tv-controls" hidden={detailVisible}>
							<div className="tv-resource-toolbar">
								<SegmentedControl
									label="Resource mode"
									options={resourceModes}
									value={resource}
									change={changeResource}
								/>
								<span className="tv-read-only">
									<Icon name="shield" size={15} /> Read-only · host counters
								</span>
								<button
									type="button"
									className="button tv-reset-view"
									disabled={pristine}
									onClick={() => setView(defaultActivityView())}
								>
									<Icon name="retry" size={16} />
									Reset view
								</button>
							</div>
							<div className="tv-task-toolbar">
								<SegmentedControl
									label="Task view"
									value={mode}
									options={modes}
									change={changeMode}
								/>
								<label className="field">
									<Icon name="search" size={17} />
									<input
										type="search"
										aria-label="Search tasks"
										placeholder="Search tasks…"
										value={query}
										onChange={(e) => patch({ query: e.target.value })}
									/>
								</label>
								<div className="tv-sort">
									<Picker
										label="Sort by"
										items={items}
										value={sort.key}
										change={(value) => {
											const key = resourceHeadings(mode, resource).find(
												(k) => k === value,
											);
											if (key) patch({ sort: sortBy(key, sort) });
										}}
									/>
									<button
										type="button"
										aria-label={
											sort.descending ? "Sort ascending" : "Sort descending"
										}
										data-tip={
											sort.descending ? "Sort ascending" : "Sort descending"
										}
										onClick={() => patch({ sort: sortBy(sort.key, sort) })}
									>
										<span className={sort.descending ? "tv-desc" : "tv-asc"}>
											<Icon name="arrow" size={15} />
										</span>
									</button>
								</div>
								{layout.drawer && (
									<button
										type="button"
										className="button tv-inspect-selected"
										disabled={!task}
										onClick={(e) => openDetail(e.currentTarget)}
									>
										<Icon name="chat-info" size={16} />
										Inspect selected
									</button>
								)}
								{layout.drawer && feed.previousSelectionUnavailable && (
									<p className="tv-selection-unavailable">
										Previous task not visible in this scan; select a reported
										task.
									</p>
								)}
							</div>
						</div>
						<div className="tv-split" data-short-list={lines.length <= 8}>
							{detailVisible && (
								<div className="atlas-task-back">
									<button type="button" className="button" onClick={back}>
										<Icon name="back" size={16} /> Back to tasks
									</button>
									<small>Read-only inspection</small>
								</div>
							)}
							<section
								className="tv-list"
								aria-label="Task browser"
								hidden={detailVisible}
							>
								<header className="atlas-task-table-heading">
									<div>
										<h2>
											{mode === "instance"
												? "Minecraft instances"
												: mode === "service"
													? "System services"
													: "Host processes"}
										</h2>
										<small>
											{lines.length} reported rows ·{" "}
											{resource === "disk"
												? "Disk rates"
												: resource === "memory"
													? "Memory accounting"
													: resource === "cpu"
														? "Host CPU capacity"
														: "Resource comparison"}
										</small>
									</div>
									<span>
										{paused
											? "Snapshot frozen"
											: stale || feed.error
												? "Last reported"
												: "Observed counters"}
									</span>
								</header>
								<TaskTable
									key={`${mode}:${resource}:${query}`}
									mode={mode}
									resource={resource}
									lines={lines}
									selected={selectedID}
									narrow={layout.narrow}
									select={(row, button) => {
										feed.select(row);
										if (layout.drawer) openDetail(button);
									}}
									toggle={toggle}
									sort={sort}
									changeSort={(next) => patch({ sort: next })}
									filtered={!!query.trim()}
									reset={() => patch({ query: "" })}
									retry={feed.retry}
								/>
								<Coverage sample={sample} lines={lines.length} />
							</section>
							{(!layout.drawer || detailVisible) && inspector}
						</div>
					</section>
				</>
			) : (
				!feed.error && <Loading />
			)}
		</div>
	);
}
