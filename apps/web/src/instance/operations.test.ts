import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ApiInstanceSummary } from "../contracts";
import { orderFleet, keepOrder } from "../fleet/fleetModel";
import { powerAllowed } from "../components/primitives/CommandPalette";
import { tickSeverity } from "../routes/readings";
import { canReview } from "./PowerControls";
import { describeEngineStrip, describeInstanceCpu } from "./instanceModel";
import { memoryReadout, processLoad, loadSeries } from "./measurements";
const server = ApiInstanceSummary.parse(
	JSON.parse(
		readFileSync(
			new URL(
				"../../../../contracts/fixtures/api_instance_summary.json",
				import.meta.url,
			),
			"utf8",
		),
	),
);
const review = {
	action: "restart",
	pid: server.pid,
	name: server.name,
	id: server.id,
	section: "console",
} as const;
describe("Target identity", () => {
	it("ties a review to a single named process and workspace", () => {
		expect(canReview(review, server, "console")).toBe(true);
		for (const change of [
			{ id: "other" },
			{ pid: 2 },
			{ name: "renamed" },
			{ pid: null },
		])
			expect(canReview(review, { ...server, ...change }, "console")).toBe(
				false,
			);
		expect(canReview(review, server, "mods")).toBe(false);
	});
	it("keeps transition locks and the stopped process guard", () => {
		for (const status of ["starting", "restarting", "stopping"])
			expect(powerAllowed(server.pid, status, "restart")).toBe(false);
		for (const action of ["restart", "stop", "kill"] as const)
			expect(powerAllowed(null, "crashed", action)).toBe(false);
		expect(powerAllowed(42, "stopping", "stop")).toBe(false);
		expect(powerAllowed(42, "stopping", "kill")).toBe(true);
	});
	it("ranks incidents first even with a healthy pinned target", () => {
		const crash = { ...server, id: "crashed", status: "crashed" as const };
		expect(orderFleet([server, crash], [server.id])[0]).toBe(crash);
	});
	it("keeps focused IDs stable while measurements and locks refresh", () => {
		const updated = { ...server, status: "restarting" as const };
		const added = { ...server, id: "new" };
		expect(keepOrder([added, updated], ["deleted", server.id])).toEqual([
			updated,
			added,
		]);
		expect(keepOrder([added, updated], null)).toEqual([added, updated]);
	});
});
describe("Telemetry bases", () => {
	it("does not infer heap utilization from RSS above Xmx", () => {
		const resources = {
			...server.resources,
			ram_used_bytes: 5.6 * 2 ** 30,
			ram_allocated_bytes: 4 * 2 ** 30,
		};
		expect(memoryReadout({ pid: 3, resources })).toEqual({
			rss: "5.6 GiB",
			heap: "4.0 GiB",
		});
		expect(memoryReadout({ pid: null, resources })).toEqual({
			rss: "—",
			heap: "4.0 GiB",
		});
	});
	it("preserves CPU above one core, missing RSS and sample times", () => {
		const samples = [
			{ at: 1000, cpuPercent: 125, rssMiB: 5632 },
			{ at: 7000, cpuPercent: null, rssMiB: null },
		];
		expect(loadSeries(samples, true).points).toEqual([
			{ t: 1000, v: 125 },
			{ t: 7000, v: null },
		]);
		expect(loadSeries(samples, false).points).toEqual([
			{ t: 1000, v: 5.5 },
			{ t: 7000, v: null },
		]);
		expect(describeInstanceCpu(125, "online", 1, 4, "Normal")).toMatchObject({
			displayValue: "125%",
			gaugePercent: 31.25,
		});
		expect(
			describeInstanceCpu(125, "online", 1, null, "Normal").gaugePercent,
		).toBeNull();
	});
	it("sustains CPU for 30 seconds, clears on a gap and resets per PID", () => {
		const read = processLoad();
		for (let i = 0; i < 30; i++) expect(read(1, i * 1000, 94)).toBe("Normal");
		expect(read(1, 30000, 94)).toBe("Critical");
		expect(read(1, 36000, 94)).toBe("Normal");
		for (let i = 37; i <= 66; i++) read(1, i * 1000, 79);
		expect(read(1, 67000, 79)).toBe("Warning");
		expect(read(2, 68000, 79)).toBe("Normal");
		expect(read(2, 69000, null)).toBe("Unavailable");
	});
	it("respects tick targets, strict thresholds and unknown rate", () => {
		expect(tickSeverity("TPS", 19, 20)).toBe("");
		expect(tickSeverity("TPS", 15, 20)).toBe("Warning");
		expect(tickSeverity("TPS", 7, 10)).toBe("Critical");
		expect(tickSeverity("MSPT p95", 50, 20)).toBe("Warning");
		expect(tickSeverity("MSPT", 51, 20)).toBe("Critical");
		expect(tickSeverity("MSPT", 51, 10)).toBe("");
		expect(tickSeverity("TPS", 5, null)).toBe("");
	});
	it("retains adapter age without live severity", () => {
		const model = describeEngineStrip(
			server,
			{
				pid: server.pid,
				at: 1000,
				metrics: { ...server.game_metrics, tps: 3, mspt_avg: 90 },
			},
			12000,
		);
		expect(model).toMatchObject({
			mode: "metrics",
			isStale: true,
			staleAgeSeconds: 11,
		});
		if (model.mode === "metrics")
			expect(model.tiles.every((x) => x.severity === "")).toBe(true);
	});
});
