import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
	ApiVpsTasksLatest,
	ApiVpsTasksHistory,
	ApiAuditEvent,
	ApiInstanceSummary,
} from "../contracts";
import {
	currentTask,
	defaultSort,
	defaultActivityView,
	resourceHeadings,
	resourceModes,
	resourceSort,
	memoryLabel,
	missingState,
	sortBy,
	tableRows,
	taskLifetimeHistory,
	type Mode,
} from "./activity/task-adapters";
import {
	filterEvents,
	initialFilters,
	notificationTarget,
	notifications,
	remember,
} from "./activity/notifications";
import { TaskInspector } from "./activity/TaskInspector";
import { TaskTable } from "./activity/TaskTable";
import { EventHistory } from "./Activity";
import { Operations } from "./Operations";
import { eventId, readInstances } from "./model";
import { liveSnapshot } from "./live-adapters";
import { routeFor } from "./routing";

// PlayerSkin reads the preview flag at module load, even in Node SSR tests.
vi.hoisted(() => {
	vi.stubGlobal("location", new URL("https://panel.example.com/#activity"));
});
afterAll(() => {
	vi.unstubAllGlobals();
});
function fixture(name: string): unknown {
	return JSON.parse(
		readFileSync(
			new URL(
				`../../../../contracts/fixtures/api_${name}.json`,
				import.meta.url,
			),
			"utf8",
		),
	);
}
const snapshot = ApiVpsTasksLatest.parse(fixture("vps_tasks_latest"));
const history = ApiVpsTasksHistory.parse(fixture("vps_tasks_history"));
const rows = snapshot.rows;
function find(id: string) {
	const row = rows.find((r) => r.task_id === id);
	if (!row) throw new Error(`Missing fixture task ${id}`);
	return row;
}
function lines(mode: Mode, query = "", expanded: string[] = []) {
	return tableRows(rows, mode, query, defaultSort, new Set(expanded));
}
const ids = (mode: Mode, query = "") =>
	lines(mode, query).map((l) => l.task.task_id);
const proc = find("process:1002:55001");
const bedrock = find("instance:tonimbedrock");

describe("Activity tables", () => {
	it("sorts numeric columns stably and places unavailable CPU last in either direction", () => {
		const desc = sortBy("cpu", defaultSort);
		const sorted = (descending: boolean) =>
			tableRows(rows, "process", "", { ...desc, descending }, new Set()).map(
				(l) => l.task,
			);
		expect(desc.descending).toBe(true);
		expect(sorted(true)[0]).toEqual(proc);
		expect(sorted(false)[0]?.pid).toBe(1);
		expect(sorted(true).at(-1)?.cpu_host_percent).toBeNull();
		expect(sorted(false).at(-1)?.cpu_host_percent).toBeNull();
		expect(sortBy("cpu", desc).descending).toBe(false);
	});
	it("has deterministic ties after a tick changes the input order", () => {
		const order = (list: typeof rows) =>
			tableRows(list, "process", "", defaultSort, new Set()).map(
				(l) => l.task.task_id,
			);
		expect(order(rows)).toEqual(order([...rows].reverse()));
	});
	it("searches multiple words across state, service, PID, edition and instance", () => {
		expect(ids("process", " MCPANEL   1002 sleeping ")).toEqual([proc.task_id]);
		expect(ids("instance", "bedROCK bds")).toEqual([bedrock.task_id]);
		expect(ids("instance", "velocity java")).toEqual(["instance:velocity"]);
		expect(ids("instance", "no match")).toEqual([]);
	});
	it("uses trusted membership even if a process name resembles a managed server", () => {
		const other = { ...find("process:222:1000"), label: "java" };
		const grouped = tableRows(
			[find("instance:smp"), proc, other],
			"instance",
			"",
			defaultSort,
			new Set(["instance:smp"]),
		);
		expect(grouped.map((l) => l.task.task_id)).toEqual([
			"instance:smp",
			proc.task_id,
		]);
		expect(grouped[1]?.child).toBe(true);
		expect(ids("instance", "sleeping 1002")).toEqual([
			"instance:smp",
			proc.task_id,
		]);
	});
	it("keeps non-additive services separate from their processes", () => {
		const expanded = lines("service", "", ["service:mcpanel.service"]);
		expect(expanded.filter((l) => l.child)).toHaveLength(4);
		expect(
			expanded
				.filter((l) => !l.child)
				.every((l) => !l.task.counts_toward_process_totals),
		).toBe(true);
		expect(ids("process")).toHaveLength(snapshot.process_count);
	});
	it("renders restricted I/O with the availability reason, retaining real zero rates", () => {
		const render = (query: string) =>
			renderToStaticMarkup(
				<TaskTable
					mode="process"
					lines={lines("process", query)}
					narrow={false}
					selected={undefined}
					select={() => undefined}
					toggle={() => undefined}
					sort={defaultSort}
					changeSort={() => undefined}
					reset={() => undefined}
					filtered
					retry={() => undefined}
				/>,
			);
		const restricted = render("systemd");
		expect(restricted).toContain("io_unavailable");
		expect(restricted).toContain("—");
		expect(restricted).not.toContain("0 B/s");
		expect(render("1002")).toContain("0 B/s");
	});
	it("resource modes expose only existing task counters and sort toward the selected signal", () => {
		expect(resourceModes.map(([key]) => key)).toEqual([
			"overview",
			"cpu",
			"memory",
			"disk",
		]);
		for (const scope of ["instance", "service", "process"] as const) {
			expect(resourceHeadings(scope, "cpu")).toContain("cpu");
			expect(resourceHeadings(scope, "memory")).toEqual(
				expect.arrayContaining(["ram", "limit", "basis"]),
			);
			expect(resourceHeadings(scope, "disk")).toEqual(
				expect.arrayContaining(["read", "write", "total"]),
			);
			for (const [mode] of resourceModes) {
				const columns = resourceHeadings(scope, mode);
				expect(columns[0]).toBe("name");
				expect(columns).toContain(resourceSort(mode).key);
			}
		}
		expect(resourceSort("overview")).toEqual(defaultSort);
		expect(resourceSort("cpu")).toEqual({ key: "cpu", descending: true });
		expect(resourceSort("memory")).toEqual({ key: "ram", descending: true });
		expect(resourceSort("disk")).toEqual({ key: "read", descending: true });
		const a = {
			...proc,
			label: "Read heavier",
			task_id: "process:5000:100",
			read_bps: 4096,
			write_bps: 0,
		};
		const b = {
			...proc,
			label: "Write heavier",
			task_id: "process:5001:100",
			read_bps: 0,
			write_bps: 4096,
		};
		const missing = {
			...proc,
			task_id: "process:5002:100",
			read_bps: null,
			write_bps: null,
		};
		const result = (key: "read" | "write") =>
			tableRows(
				[a, b, missing],
				"process",
				"",
				{ key, descending: true },
				new Set(),
			).map((l) => l.task.task_id);
		expect(result("read")).toEqual([a.task_id, b.task_id, missing.task_id]);
		expect(result("write")).toEqual([b.task_id, a.task_id, missing.task_id]);
	});
	it("preserves explicit memory accounting and disk gaps in focused views", () => {
		const render = (resource: "memory" | "disk", narrow: boolean) =>
			renderToStaticMarkup(
				<TaskTable
					mode="instance"
					resource={resource}
					lines={lines("instance", "bedrock")}
					narrow={narrow}
					selected={bedrock.task_id}
					select={() => undefined}
					toggle={() => undefined}
					sort={resourceSort(resource)}
					changeSort={() => undefined}
					reset={() => undefined}
					filtered
					retry={() => undefined}
				/>,
			);
		const memory = render("memory", true);
		expect(memory).toContain("Container memory");
		expect(memory).toContain("Memory basis");
		expect(memory).toContain("Reported memory limit; not a usage denominator");
		const disk = render("disk", false);
		expect(disk).toContain("Read/s");
		expect(disk).toContain("Write/s");
		expect(disk).toContain("—");
		expect(disk).not.toContain("0 B/s");
	});
	it("initial view state is independent, and an unavailable prior selection is explicit", () => {
		const view = defaultActivityView();
		view.open.push("fixture");
		expect(defaultActivityView()).toMatchObject({
			scope: "instance",
			resource: "overview",
			query: "",
			sort: defaultSort,
			open: [],
		});
		const markup = renderToStaticMarkup(
			<TaskInspector
				previousSelectionUnavailable
				events={[]}
				error={null}
				paused={false}
				retry={() => undefined}
			/>,
		);
		expect(markup).toContain("previously selected task is not visible");
	});
	it("renders independent Bedrock memory and its own link without a native PID or heap estimate", () => {
		const result = renderToStaticMarkup(
			<TaskInspector
				row={bedrock}
				events={[]}
				error={null}
				paused={false}
				retry={() => undefined}
			/>,
		);
		expect(memoryLabel(bedrock)).toBe("Container memory");
		expect(result).toContain("Independent container");
		expect(result).toContain("1.8 GiB");
		expect(result).toContain('href="#bedrock"');
		expect(result).not.toContain("heap");
		expect(result).not.toContain("0 B/s");
		expect(bedrock.pid).toBeNull();
	});
});

describe("Task lifetime", () => {
	const missing = { ...snapshot, rows: rows.filter((r) => r !== proc) };
	it("tracks the latest values by task_id across ticks and reordering", () => {
		const tick = { ...proc, threads: 55 };
		expect(currentTask([bedrock, tick], proc)).toBe(tick);
	});
	it("never selects another process with a reused PID", () => {
		const reused = {
			...proc,
			task_id: "process:1002:99999",
			start_ticks: 99999,
		};
		const next = { ...missing, rows: [reused, ...missing.rows] };
		expect(currentTask(next.rows, proc)).toBeUndefined();
		expect(missingState(proc, next, undefined, false)).toBe("Exited task");
	});
	it("never draws history from a different ID or an earlier PID lifetime", () => {
		const point = history.points[0];
		if (!point) throw new Error("Missing history point");
		const older = { ...point, pid: proc.pid, start_ticks: 11111 };
		const current = {
			...point,
			pid: proc.pid,
			start_ticks: proc.start_ticks,
		};
		const mixed = {
			...history,
			task_id: proc.task_id,
			points: [current, older, current],
		};
		expect(taskLifetimeHistory(proc, mixed)).toEqual([current]);
		expect(
			taskLifetimeHistory(proc, { ...mixed, task_id: bedrock.task_id }),
		).toEqual([]);
		expect(
			taskLifetimeHistory(proc, { ...mixed, points: [current, older] }),
		).toEqual([]);
	});
	it("distinguishes partial coverage from an exit and keeps the last identity visible", () => {
		expect(missingState(proc, missing, undefined, false)).toBe(
			"Task not visible",
		);
		expect(
			missingState(
				proc,
				{ ...missing, coverage_complete: true },
				undefined,
				false,
			),
		).toBe("Exited task");
		const exit = {
			...history,
			task_id: proc.task_id,
			state: "exited" as const,
			tracking: false,
		};
		expect(missingState(proc, missing, exit, true)).toBe("Task not visible");
		const status = missingState(proc, missing, exit, false);
		const html = renderToStaticMarkup(
			<TaskInspector
				row={proc}
				missing={status}
				events={[]}
				error={null}
				paused={false}
				retry={() => undefined}
			/>,
		);
		expect(html).toContain("Exited task");
		expect(html).toContain("55001");
	});
});

describe("Global notifications and instance history", () => {
	const instance = ApiInstanceSummary.parse(fixture("instance_summary"));
	const audit = ApiAuditEvent.parse(fixture("audit_event"));
	const data = liveSnapshot({
		frame: null,
		history: [],
		instances: [instance],
		logs: [],
		roster: null,
		instanceId: undefined,
		now: 42,
		stale: true,
		audit: [
			{
				...audit,
				id: 1,
				instance_id: instance.id,
				summary: "Visible warning",
				outcome: "failure",
			},
			{
				...audit,
				id: 2,
				instance_id: "other",
				summary: "Other server",
				outcome: "success",
			},
		],
	});
	it("counts unread items and only clears read IDs from the inbox", () => {
		const events = data.events;
		const keys = events.map(eventId);
		const first = remember([], keys.slice(0, 1));
		const before = notifications(events, first, []);
		expect(before.unread).toBe(1);
		const cleared = notifications(events, first, before.readIds);
		expect(cleared.inbox).toHaveLength(1);
		expect(cleared.history).toEqual(events);
		expect(notifications(events, remember(first, keys), []).unread).toBe(0);
		expect(events).toHaveLength(2);
	});
	it("retains a large mark-all batch and deduplicates previously read IDs", () => {
		const keys = Array.from({ length: 600 }, (_, i) => String(i));
		expect(remember(["1", "2"], keys)).toEqual(keys);
	});
	it("filters history by severity, urgency, source, category and text", () => {
		expect(
			filterEvents(data.events, data.servers, {
				...initialFilters,
				level: "warn",
				urgency: "High",
				source: instance.id,
				query: "WARNING visible",
				category: "Operations",
			}),
		).toHaveLength(1);
		expect(
			filterEvents(data.events, data.servers, {
				...initialFilters,
				level: "good",
				query: "visible",
			}),
		).toHaveLength(0);
	});
	it("routes historical links independently of host tasks", () => {
		expect(routeFor("/", "#activity")).toBe("#activity");
		expect(routeFor("/", "#history")).toBe("#history");
		expect(routeFor("/", notificationTarget("smp"))).toBe("#server/smp/events");
		expect(notificationTarget("vps")).toBe("#metrics");
	});
	it("preserves the EventHistory export and isolates per-server records after inbox clearing", () => {
		const all = data.events.map(eventId);
		expect(notifications(data.events, all, all).inbox).toEqual([]);
		const markup = renderToStaticMarkup(
			<Operations
				data={data}
				update={() => undefined}
				onLocalOption={() => undefined}
			>
				<EventHistory
					data={data}
					all={readInstances(data)}
					source={instance.id}
				/>
			</Operations>,
		);
		expect(markup).toContain("Instance event history");
		expect(markup).toContain("Visible warning");
		expect(markup).not.toContain("Other server");
	});
});
