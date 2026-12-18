import { describe, expect, it } from "vitest";
import {
	appendTabLoadSample,
	createEmptyTabLoadBuffer,
	describeEngineStrip,
	describeInstanceCpu,
	describeInstanceMemory,
	describeInstancePlayers,
	describeInstanceSection,
	formatInstanceUptime,
	selectInstanceHeaderActions,
	selectInstanceHeroPlan,
} from "./instanceModel";

const baseGameMetrics = {
	configured_tick_rate: 20,
	tps: 19.9,
	mspt_avg: 12.4,
	mspt_p95: 21.8,
	loaded_chunks: 1420,
	entity_count: 310,
};

describe("instanceModel", () => {
	it("selects state-aware hero action across all lifecycle states without multiple primary CTAs", () => {
		expect(
			selectInstanceHeroPlan({
				id: "survival",
				status: "offline",
				pid: null,
				status_reason: null,
			}),
		).toMatchObject({
			mode: "start",
			secondaryLabel: "Console",
			secondaryHref: "/instances/survival/console",
		});

		expect(
			selectInstanceHeroPlan({
				id: "valley",
				status: "crashed",
				pid: null,
				status_reason: null,
			}),
		).toMatchObject({
			mode: "start",
			secondaryLabel: "Crash log",
			secondaryHref: "/instances/valley/console",
		});

		expect(
			selectInstanceHeroPlan({
				id: "survival",
				status: "online",
				pid: 2210,
				status_reason: null,
			}),
		).toMatchObject({
			mode: "console",
			ctaLabel: "Open console",
			ctaHref: "/instances/survival/console",
		});

		expect(
			selectInstanceHeroPlan({
				id: "quarry",
				status: "degraded",
				pid: 2218,
				status_reason: "Adapter heartbeat lost",
			}),
		).toMatchObject({
			mode: "console",
			ctaLabel: "Open console",
			statusHint: "Adapter heartbeat lost",
		});

		for (const status of ["starting", "stopping", "restarting"] as const) {
			const plan = selectInstanceHeroPlan({
				id: "proxy",
				status,
				pid: 2299,
				status_reason: null,
			});
			expect(plan.mode).toBe("transition");
		}
	});

	it("separately labels process RSS and configured JVM heap across stopped, null, nominal, and >100% off-heap states", () => {
		const stopped = describeInstanceMemory(
			{
				cpu_percent: null,
				ram_used_bytes: null,
				ram_allocated_bytes: 4 * 2 ** 30,
			},
			"offline",
			null,
			"Unavailable",
		);
		expect(stopped.displayValue).toBe("—");
		expect(stopped.gaugeState).toBe("stopped");
		expect(stopped.secondaryBasis).toBe("4.0 GiB configured JVM heap");

		const missing = describeInstanceMemory(
			{
				cpu_percent: 10,
				ram_used_bytes: null,
				ram_allocated_bytes: 4 * 2 ** 30,
			},
			"online",
			1234,
			"Unavailable",
		);
		expect(missing.displayValue).toBe("—");
		expect(missing.gaugeState).toBe("unknown");
		expect(missing.primaryBasis).toContain("Not collected");

		const nominal = describeInstanceMemory(
			{
				cpu_percent: 14,
				ram_used_bytes: 2.2 * 2 ** 30,
				ram_allocated_bytes: 4 * 2 ** 30,
			},
			"online",
			1234,
			"Normal",
		);
		expect(nominal.displayValue).toBe("2.2 GiB");
		expect(nominal.primaryBasis).toContain("Process RSS");
		expect(nominal.secondaryBasis).toBe("4.0 GiB JVM heap limit");

		const offHeap = describeInstanceMemory(
			{
				cpu_percent: 95,
				ram_used_bytes: 64 * 2 ** 30,
				ram_allocated_bytes: 4 * 2 ** 30,
			},
			"online",
			1234,
			"Critical",
		);
		expect(offHeap.displayValue).toBe("64.0 GiB");
		expect(offHeap.gaugePercent).toBe(100);
		expect(offHeap.gaugeCenterText).toBe(">100%");
		expect(offHeap.gaugeState).toBe("crit");
	});

	it("keeps per-core CPU separate from the host-capacity gauge", () => {
		const fourCore = describeInstanceCpu(32, "online", 2210, 4, "Normal");
		expect(fourCore.displayValue).toBe("32%");
		expect(fourCore.gaugePercent).toBe(8);
		expect(fourCore.gaugeCenterText).toBeUndefined();
		expect(fourCore.secondaryBasis).toContain("total CPU capacity");
		const unknown = describeInstanceCpu(125, "online", 2210, null, "Normal");
		expect(unknown.displayValue).toBe("125%");
		expect(unknown.gaugePercent).toBeNull();
		expect(unknown.secondaryBasis).toBe("Host capacity not available");
		expect(
			describeInstanceCpu(0, "online", 2210, 4, "Normal").gaugePercent,
		).toBe(0);
		expect(
			describeInstanceCpu(400, "online", 2210, 4, "Normal").gaugePercent,
		).toBe(100);
	});

	it("never presents null players or CPU as zero", () => {
		expect(
			describeInstancePlayers(
				{ online: null, max: null },
				{ management_protocol: false, deep_metrics_adapter: false },
				"online",
				2211,
			),
		).toEqual({
			displayValue: null,
			caption: "Needs management protocol",
		});

		expect(
			describeInstancePlayers(
				{ online: 0, max: 20 },
				{ management_protocol: true, deep_metrics_adapter: false },
				"online",
				2210,
			),
		).toEqual({
			displayValue: "0 / 20",
			caption: "Management protocol",
		});

		const cpuMissing = describeInstanceCpu(
			null,
			"online",
			2210,
			4,
			"Unavailable",
		);
		expect(cpuMissing.displayValue).toBe("—");
		expect(cpuMissing.gaugeState).toBe("unknown");

		expect(formatInstanceUptime(0, false)).toEqual({
			displayValue: null,
			caption: "Stopped",
		});
		expect(formatInstanceUptime(274320, true).displayValue).toBe("3d 04h 12m");
	});

	it("accumulates tab-local samples honestly, preserves null gaps, and resets on PID change", () => {
		let buf = createEmptyTabLoadBuffer();
		buf = appendTabLoadSample(buf, {
			pid: 100,
			at: 1_000,
			cpuPercent: 12.5,
			ramUsedBytes: 1024 * 1048576,
		});
		expect(buf.points).toHaveLength(1);
		expect(buf.startedAt).toBe(1_000);

		// Sub-second duplicate poll is ignored
		buf = appendTabLoadSample(buf, {
			pid: 100,
			at: 1_500,
			cpuPercent: 13.0,
			ramUsedBytes: 1024 * 1048576,
		});
		expect(buf.points).toHaveLength(1);

		// Null gap preserved honestly
		buf = appendTabLoadSample(buf, {
			pid: 100,
			at: 2_500,
			cpuPercent: null,
			ramUsedBytes: null,
		});
		expect(buf.points).toHaveLength(2);
		expect(buf.points[1]?.cpuPercent).toBeNull();

		// New PID resets tab buffer cleanly
		buf = appendTabLoadSample(buf, {
			pid: 202,
			at: 5_000,
			cpuPercent: 22.0,
			ramUsedBytes: 1500 * 1048576,
		});
		expect(buf.pid).toBe(202);
		expect(buf.startedAt).toBe(5_000);
		expect(buf.points).toHaveLength(1);

		// Stopping clears buffer
		buf = appendTabLoadSample(buf, {
			pid: null,
			at: 6_500,
			cpuPercent: null,
			ramUsedBytes: null,
		});
		expect(buf.points).toHaveLength(0);
	});

	it("models engine health, stale adapter retention, and single unavailable banner", () => {
		const unavailableStopped = describeEngineStrip(
			{
				pid: null,
				capabilities: {
					management_protocol: false,
					deep_metrics_adapter: false,
				},
				game_metrics: { ...baseGameMetrics, tps: null },
			},
			undefined,
			10_000,
		);
		expect(unavailableStopped).toEqual({
			mode: "unavailable",
			headline: "Deep metrics unavailable",
			detail: "Start the server to collect metrics.",
		});

		const liveLag = describeEngineStrip(
			{
				pid: 4321,
				capabilities: { management_protocol: true, deep_metrics_adapter: true },
				game_metrics: {
					...baseGameMetrics,
					tps: 14,
					mspt_avg: 45,
					mspt_p95: 60,
				},
			},
			undefined,
			10_000,
		);
		expect(liveLag.mode).toBe("metrics");
		if (liveLag.mode === "metrics") {
			expect(liveLag.isStale).toBe(false);
			expect(liveLag.tiles.find((t) => t.key === "TPS")?.severity).toBe(
				"Critical",
			);
			expect(liveLag.tiles.find((t) => t.key === "MSPT")?.severity).toBe(
				"Warning",
			);
		}

		const stale = describeEngineStrip(
			{
				pid: 4321,
				capabilities: {
					management_protocol: true,
					deep_metrics_adapter: false,
				},
				game_metrics: {
					configured_tick_rate: 20,
					tps: null,
					mspt_avg: null,
					mspt_p95: null,
					loaded_chunks: null,
					entity_count: null,
				},
			},
			{ pid: 4321, at: 4_000, metrics: baseGameMetrics },
			10_000,
		);
		expect(stale.mode).toBe("metrics");
		if (stale.mode === "metrics") {
			expect(stale.isStale).toBe(true);
			expect(stale.staleAgeSeconds).toBe(6);
			expect(stale.tiles.every((t) => t.severity === "")).toBe(true);
		}
	});

	it("provides coherent section labels and non-redundant header actions across Dashboard, Console, and Worlds", () => {
		expect(describeInstanceSection("")).toBe("Dashboard");
		expect(describeInstanceSection("console")).toBe("Console");
		expect(describeInstanceSection("worlds")).toBe("Worlds & backups");
		expect(describeInstanceSection("mods")).toBe("Mods & files");

		expect(
			selectInstanceHeaderActions(
				{
					id: "survival",
					status: "online",
					pid: 2210,
					status_reason: null,
				},
				"",
			),
		).toMatchObject({
			mode: "console",
			ctaLabel: "Open console",
			ctaHref: "/instances/survival/console",
		});

		expect(
			selectInstanceHeaderActions(
				{
					id: "survival",
					status: "online",
					pid: 2210,
					status_reason: null,
				},
				"console",
			),
		).toMatchObject({
			mode: "active-console",
			badgeLabel: "Console active",
			badgeTone: "online",
			secondaryLabel: "Worlds & backups",
			secondaryHref: "/instances/survival/worlds",
		});

		expect(
			selectInstanceHeaderActions(
				{
					id: "survival",
					status: "online",
					pid: 2210,
					status_reason: null,
				},
				"worlds",
			),
		).toMatchObject({
			mode: "subview-online",
			secondaryLabel: "Open console",
			secondaryHref: "/instances/survival/console",
		});

		expect(
			selectInstanceHeaderActions(
				{
					id: "survival",
					status: "offline",
					pid: null,
					status_reason: null,
				},
				"worlds",
			),
		).toMatchObject({
			mode: "start",
			secondaryLabel: "Console",
			statusHint: "Offline · ready for consistent backup or world restore.",
		});
	});
});
