import { cpuText } from "../data-trust";
import type {
	TaskRowData as Task,
	TaskSnapshotData,
	TaskHistoryData,
} from "../../contracts";

export type Mode = Task["kind"];
export type ResourceMode = "overview" | "cpu" | "memory" | "disk";
export const resourceModes = [
	["overview", "Overview"],
	["cpu", "CPU"],
	["memory", "Memory"],
	["disk", "Disk I/O"],
] as const satisfies ReadonlyArray<readonly [ResourceMode, string]>;
export const modes = [
	["instance", "Minecraft"],
	["service", "System services"],
	["process", "All processes"],
] as const;
export const describe = (text: string) =>
	text.charAt(0).toUpperCase() + text.slice(1).replaceAll("_", " ");
export const reasons: Record<
	NonNullable<Task["availability_reason"]>,
	string
> = {
	first_sample: "Waiting for a second reading to calculate rates.",
	io_unavailable: "Disk I/O is unavailable to the sampler.",
	counter_reset: "Counter reset. Waiting for the next reading.",
	partial_metrics: "Only some resource counters are available.",
	unavailable: "The sampler could not read this metric.",
	process_not_visible: "The process is outside the sampler’s view.",
	process_not_running: "The process is not running.",
	service_membership_only:
		"Only service membership and metadata are available.",
	service_metrics_unavailable: "Service resource counters are unavailable.",
	independent_container:
		"Independent container. The host PID and process counters are unavailable.",
	stale_feed: "The last container report is stale.",
};
export function reason(row: Task) {
	const code = row.availability_reason;
	return code ? `${reasons[code]} (${code})` : "Not collected for this task";
}

export function bytes(value: number | null, rate = false) {
	if (value === null) return "—";
	const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
	const i = Math.min(
		units.length - 1,
		Math.floor(Math.log2(Math.max(1, value)) / 10),
	);
	return `${(value / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}${rate ? "/s" : ""}`;
}
export function percent(value: number | null) {
	return cpuText(value);
}
export function duration(s: number | null) {
	if (s === null) return "—";
	if (s >= 86400)
		return `${Math.floor(s / 86400)}d ${Math.floor(s / 3600) % 24}h`;
	if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor(s / 60) % 60}m`;
	return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}
export const memory = (r: Task) => r.memory_bytes ?? r.rss_bytes;
export const memoryLabel = (r: Task) =>
	r.memory_bytes !== null && r.resource_scope === "container"
		? "Container memory"
		: r.memory_bytes !== null && r.resource_scope === "cgroup"
			? "Cgroup memory"
			: "Resident memory (RSS)";
export const software = (r: Task) =>
	r.software === "bds"
		? "BDS"
		: r.software === "neoforge"
			? "NeoForge"
			: r.software
				? describe(r.software)
				: null;
export const stateTone = (r: Task) => {
	if (["online", "active", "running"].includes(r.state)) return "good";
	if (["failed", "crashed", "zombie"].includes(r.state)) return "bad";
	if (
		[
			"degraded",
			"starting",
			"stopping",
			"restarting",
			"activating",
			"deactivating",
			"reloading",
		].includes(r.state)
	)
		return "warn";
	return "";
};

const columns = {
	name: ["Name / Status", "Reported name and state", (r: Task) => r.label],
	cpu: [
		"CPU",
		"Host CPU percentage · 100% uses all vCPUs",
		(r: Task) => r.cpu_host_percent,
	],
	ram: ["RAM", "Resident memory (RSS), container or cgroup memory", memory],
	basis: [
		"Memory basis",
		"Reported accounting scope; these measurements are not additive",
		(r: Task) => (memory(r) === null ? null : memoryLabel(r)),
	],
	limit: [
		"Limit",
		"Reported memory limit, not a usage denominator",
		(r: Task) => r.memory_limit_bytes,
	],
	read: ["Read/s", "Observed disk read throughput", (r: Task) => r.read_bps],
	write: [
		"Write/s",
		"Observed disk write throughput",
		(r: Task) => r.write_bps,
	],
	total: [
		"Total/s",
		"Combined observed disk read and write throughput; unavailable unless both rates are reported",
		(r: Task) =>
			r.read_bps === null || r.write_bps === null
				? null
				: r.read_bps + r.write_bps,
	],
	disk: [
		"Disk I/O",
		"Read and write rates in bytes per second · sort by combined rate",
		(r: Task) =>
			r.read_bps === null || r.write_bps === null
				? null
				: r.read_bps + r.write_bps,
	],
	pid: ["PID", "Process ID", (r: Task) => r.pid],
	threads: ["Threads", "Thread count", (r: Task) => r.threads],
	uptime: ["Uptime", "Elapsed time since start", (r: Task) => r.uptime_seconds],
	service: [
		"Service",
		"Verified service membership",
		(r: Task) => r.service_id,
	],
	players: [
		"Players",
		"Online players / advertised capacity",
		(r: Task) => r.players_online,
	],
	performance: [
		"TPS / RTT",
		"Ticks per second and ms per tick, or local round trip in ms",
		(r: Task) => r.tps,
	],
	restarts: [
		"Restarts",
		"Reported service restart count",
		(r: Task) => r.restart_count,
	],
} as const;
export type Column = keyof typeof columns;
export type Sort = { key: Column; descending: boolean };
export const headings: Record<Mode, Column[]> = {
	instance: [
		"name",
		"cpu",
		"ram",
		"disk",
		"players",
		"performance",
		"pid",
		"uptime",
	],
	process: [
		"name",
		"cpu",
		"ram",
		"disk",
		"pid",
		"threads",
		"uptime",
		"service",
	],
	service: ["name", "cpu", "ram", "disk", "restarts", "uptime", "service"],
};
// Task-level Energy and Network have no collector. Only these views select
// known contract counters, preserving null/unavailable values in the table.
const resourceColumns: Record<
	Exclude<ResourceMode, "overview">,
	Record<Mode, Column[]>
> = {
	cpu: {
		instance: [
			"name",
			"cpu",
			"threads",
			"pid",
			"performance",
			"players",
			"uptime",
		],
		process: ["name", "cpu", "threads", "pid", "uptime", "service"],
		service: ["name", "cpu", "restarts", "uptime", "service"],
	},
	memory: {
		instance: ["name", "ram", "limit", "pid", "basis", "uptime"],
		process: ["name", "ram", "limit", "pid", "basis", "service"],
		service: ["name", "ram", "limit", "restarts", "basis", "service"],
	},
	disk: {
		instance: ["name", "read", "write", "total", "pid", "uptime"],
		process: ["name", "read", "write", "total", "pid", "service"],
		service: ["name", "read", "write", "total", "restarts", "service"],
	},
};
export function resourceHeadings(
	scope: Mode,
	resource: ResourceMode,
): Column[] {
	return resource === "overview"
		? headings[scope]
		: resourceColumns[resource][scope];
}
export function resourceSort(resource: ResourceMode): Sort {
	return resource === "overview"
		? defaultSort
		: {
				key:
					resource === "cpu" ? "cpu" : resource === "memory" ? "ram" : "read",
				descending: true,
			};
}
export type ActivityViewState = {
	scope: Mode;
	resource: ResourceMode;
	query: string;
	sort: Sort;
	open: string[];
	selectedID?: string;
};
export function defaultActivityView(): ActivityViewState {
	return {
		scope: "instance",
		resource: "overview",
		query: "",
		sort: defaultSort,
		open: [],
	};
}
export const title = (key: Column) => columns[key][0];
export const hint = (key: Column) => columns[key][1];
export const defaultSort: Sort = { key: "name", descending: false };
export function sortBy(key: Column, current: Sort): Sort {
	return {
		key,
		descending:
			key === current.key
				? !current.descending
				: key !== "name" && key !== "service" && key !== "basis",
	};
}

const collator = new Intl.Collator("en", {
	numeric: true,
	sensitivity: "base",
});
function compare(sort: Sort) {
	const read = columns[sort.key][2];
	return (a: Task, b: Task) => {
		const left = read(a),
			right = read(b);
		if ((left === null) !== (right === null)) return left === null ? 1 : -1;
		const delta =
			typeof left === "number" && typeof right === "number"
				? left - right
				: collator.compare(String(left), String(right));
		return (
			(sort.descending ? -delta : delta) ||
			collator.compare(a.label, b.label) ||
			a.task_id.localeCompare(b.task_id)
		);
	};
}

export type Line = {
	task: Task;
	child: boolean;
	count: number;
	expanded: boolean;
	autoExpanded?: boolean;
};
export function tableRows(
	rows: Task[],
	mode: Mode,
	query: string,
	sort: Sort,
	open: Set<string>,
) {
	const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
	const matches = (r: Task) => {
		const text = [
			r.label,
			r.pid,
			r.service_id,
			r.instance_id,
			r.state,
			r.edition,
			r.software,
			r.version,
			r.task_id,
		]
			.join(" ")
			.toLowerCase();
		return words.every((word) => text.includes(word));
	};
	const children = new Map<string, Task[]>();
	if (mode !== "process")
		for (const r of rows) {
			if (r.kind !== "process") continue;
			const id = mode === "instance" ? r.instance_id : r.service_id;
			if (!id) continue;
			const group = children.get(id) ?? [];
			group.push(r);
			children.set(id, group);
		}
	const order = compare(sort);
	const result: Line[] = [];
	for (const task of rows.filter((r) => r.kind === mode).sort(order)) {
		const group =
			children.get(
				(mode === "instance" ? task.instance_id : task.service_id) ?? "",
			) ?? [];
		const match = matches(task);
		const listed = match ? group : group.filter(matches);
		if (!match && !listed.length) continue;
		const expanded = listed.length > 0 && (open.has(task.task_id) || !match);
		result.push({
			task,
			child: false,
			count: listed.length,
			expanded,
			autoExpanded: !match,
		});
		if (expanded)
			for (const child of listed.sort(order))
				result.push({ task: child, child: true, count: 0, expanded: false });
	}
	return result;
}

export function currentTask(rows: Task[], selection: Task | undefined) {
	return selection && rows.find((row) => row.task_id === selection.task_id);
}

export function missingState(
	previous: Task,
	sample: TaskSnapshotData,
	history: TaskHistoryData | undefined,
	stale: boolean,
) {
	const reused =
		previous.kind === "process" &&
		sample.rows.some(
			(r) =>
				r.kind === "process" &&
				r.pid === previous.pid &&
				r.start_ticks !== previous.start_ticks,
		);
	if (
		!stale &&
		(reused ||
			(history?.state === "exited" && !history.stale) ||
			(sample.coverage_complete &&
				(previous.kind !== "service" || sample.services_available)))
	)
		return "Exited task";
	return "Task not visible";
}

// History is keyed by the exact task ID. Managed/service task IDs can remain
// stable across new PID lifetimes, so retain only the latest contiguous suffix
// matching the selected PID and start ticks. PID-less container counters are
// identity-level evidence, not proof of a native process lifetime.
export function taskLifetimeHistory(
	row: Task,
	history: TaskHistoryData | undefined,
) {
	if (!history || history.task_id !== row.task_id) return [];
	const points = history.points;
	let first = points.length;
	while (first > 0) {
		const point = points[first - 1];
		if (
			!point ||
			point.pid !== row.pid ||
			point.start_ticks !== row.start_ticks
		)
			break;
		first--;
	}
	return points.slice(first);
}
