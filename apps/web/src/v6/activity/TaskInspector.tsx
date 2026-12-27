import { useEffect, useState, type RefObject } from "react";
import type { TaskRowData as Task, TaskHistoryData } from "../../contracts";
import type { Event } from "../fixtures";
import { Icon } from "../Icon";
import { clock } from "../model";
import { SegmentedControl, Signal } from "../UI";
import {
	bytes,
	describe,
	duration,
	memory,
	memoryLabel,
	percent,
	reason,
	reasons,
	software,
	stateTone,
	type ResourceMode,
} from "./task-adapters";
import { TaskResources } from "./TaskResources";

const tabs = [
	["overview", "Overview"],
	["resources", "Resources"],
	["events", "Events"],
] as const;
function Overview({ row, resource }: { row: Task; resource: ResourceMode }) {
	const fields: [string, number | string | null][] = [
		["Scope", describe(row.resource_scope)],
		["Uptime", duration(row.uptime_seconds)],
	];
	if (row.kind !== "service")
		fields.push(["PID", row.pid], ["Threads", row.threads]);
	if (row.kind === "process") fields.push(["Start ticks", row.start_ticks]);
	if (row.service_id) fields.push(["Service", row.service_id]);
	if (row.kind === "service") fields.push(["Restarts", row.restart_count]);
	if (row.kind === "instance")
		fields.push([
			"Software",
			[software(row), row.version].filter(Boolean).join(" ") || null,
		]);
	if (row.observed_at)
		fields.push(["Observed", clock(Date.parse(row.observed_at))]);
	const metrics: [string, string][] = [
		["Host CPU", percent(row.cpu_host_percent)],
		[memoryLabel(row), bytes(memory(row))],
		["Disk read", bytes(row.read_bps, true)],
		["Disk write", bytes(row.write_bps, true)],
	];
	if (row.memory_limit_bytes !== null)
		metrics.splice(2, 0, ["Memory limit", bytes(row.memory_limit_bytes)]);
	if (
		row.resource_scope === "container" &&
		row.rss_bytes !== null &&
		row.memory_bytes !== null
	)
		metrics.splice(2, 0, ["Resident memory (RSS)", bytes(row.rss_bytes)]);
	const relevantMetrics =
		resource === "overview"
			? metrics
			: resource === "memory"
				? metrics.filter(([label]) => label.toLowerCase().includes("memory"))
				: resource === "cpu"
					? metrics.filter(([label]) => label === "Host CPU")
					: [
							...metrics.filter(([label]) => label.startsWith("Disk")),
							[
								"Total disk rate",
								bytes(
									row.read_bps === null || row.write_bps === null
										? null
										: row.read_bps + row.write_bps,
									true,
								),
							] as [string, string],
						];
	function field([label, value]: [string, string | number | null]) {
		return (
			<div key={label}>
				<dt>{label}</dt>
				<dd
					data-tip={value === null || value === "—" ? reason(row) : undefined}
				>
					{value ?? "—"}
				</dd>
			</div>
		);
	}
	return (
		<>
			<section className="tv-inspector-section">
				<h4>Reported readings</h4>
				<dl className="tv-inspector-metrics">{relevantMetrics.map(field)}</dl>
			</section>
			<section className="tv-inspector-section">
				<h4>Task details</h4>
				<dl>{fields.map(field)}</dl>
			</section>
			{row.availability_reason && (
				<p className="tv-explain" data-tip={row.availability_reason}>
					{reasons[row.availability_reason]}
				</p>
			)}
		</>
	);
}

function Audit({ events, row }: { events: Event[]; row: Task }) {
	const recent = events
		.filter(
			(e) =>
				row.instance_id &&
				e.serverId === row.instance_id &&
				String(e.id).startsWith("audit:"),
		)
		.sort((a, b) => b.at - a.at)
		.slice(0, 8);
	if (!row.instance_id)
		return (
			<p className="tv-explain">
				Audit entries are linked to instances. This task has no verified
				instance.
			</p>
		);
	if (!recent.length)
		return (
			<p className="tv-explain">No recent audit entries for this instance.</p>
		);
	return (
		<div className="tv-audit">
			<p>Recent instance audit</p>
			{recent.map((e) => (
				<article key={e.id}>
					<Signal event={e} />
					<div>
						<strong>{e.title}</strong>
						<p>{e.message}</p>
						<time dateTime={new Date(e.at).toISOString()}>
							{new Date(e.at).toLocaleDateString()} · {clock(e.at)}
						</time>
					</div>
				</article>
			))}
		</div>
	);
}

type Props = {
	headingRef?: RefObject<HTMLHeadingElement | null>;
	stale?: boolean;
	row?: Task;
	missing?: string;
	events: Event[];
	history?: TaskHistoryData;
	paused: boolean;
	error: string | null;
	retry: () => void;
	previousSelectionUnavailable?: boolean;
	resource?: ResourceMode;
};
export function TaskInspector({
	headingRef,
	stale,
	row,
	missing,
	events,
	previousSelectionUnavailable,
	resource = "overview",
	...resources
}: Props) {
	const [tab, change] = useState<(typeof tabs)[number][0]>(
		resource === "overview" ? "overview" : "resources",
	);
	useEffect(() => {
		change(resource === "overview" ? "overview" : "resources");
	}, [resource]);
	const instance = row?.instance_id;
	const href =
		row?.resource_scope === "container" && instance === "tonimbedrock"
			? "#bedrock"
			: `#server/${instance}`;
	return (
		<aside className="tv-inspector" aria-label="Task inspector">
			<div className="atlas-task-inspector-heading">
				<h2 ref={headingRef} tabIndex={-1}>
					Task inspector
				</h2>
				<small>Read only</small>
			</div>
			{!row ? (
				<p className="tv-explain">
					{previousSelectionUnavailable
						? "The previously selected task is not visible in the current scan. Select a reported task to inspect it."
						: "Select a task to see its details."}
				</p>
			) : (
				<>
					<div className="tv-identity">
						<span className="tv-icon">
							<Icon
								name={
									row.kind === "instance"
										? "server"
										: row.kind === "service"
											? "layers"
											: "activity"
								}
								size={21}
							/>
						</span>
						<div>
							<h3>{row.label}</h3>
							<small>
								<i className={`dot ${missing ? "" : stateTone(row)}`} />
								{missing ?? describe(row.state)} ·{" "}
								{row.edition ? describe(row.edition) : describe(row.kind)}
							</small>
						</div>
					</div>
					<SegmentedControl
						label="Inspector section"
						options={tabs}
						value={tab}
						change={change}
					/>
					<section
						className="tv-details"
						aria-label="Task evidence"
						// biome-ignore lint/a11y/noNoninteractiveTabindex: Scrollable evidence pane must be keyboard reachable.
						tabIndex={0}
						key={`${row.task_id}-${row.start_ticks}-${tab}`}
					>
						{(stale || resources.paused) && (
							<p className="tv-explain">
								{resources.paused
									? "Frozen snapshot · not updating"
									: "Last reported readings · not live"}
							</p>
						)}
						{missing && (
							<output className="tv-explain">
								{missing}.{" "}
								{missing === "Exited task"
									? "Showing the last observed values."
									: "Coverage is incomplete or stale. Exit is unconfirmed."}
							</output>
						)}
						{tab === "overview" ? (
							<Overview row={row} resource={resource} />
						) : tab === "resources" ? (
							<TaskResources row={row} resource={resource} {...resources} />
						) : (
							<Audit row={row} events={events} />
						)}
					</section>
					{instance && (
						<a className="button" href={href}>
							Inspect instance <Icon name="up" size={16} />
						</a>
					)}
				</>
			)}
		</aside>
	);
}
