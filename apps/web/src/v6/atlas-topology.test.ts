import { describe, expect, it } from "vitest";
import {
	atlasRole,
	buildAtlasTopology,
	emptyAtlasView,
	parseAtlasRouting,
	setAtlasAssignment,
} from "./atlas-topology";
import type { SampledInstance } from "./model";

function instance(
	id: string,
	software = "Paper",
	extra: Partial<SampledInstance> = {},
): SampledInstance {
	return {
		id,
		name: "Shared display name",
		software,
		version: "26.4.1",
		state: "online",
		players: 0,
		capacity: 20,
		cpu: 0,
		memory: 1.5,
		tps: 20,
		ping: null,
		disk: 2,
		proxy: software === "Velocity",
		diskCapacity: 100,
		freeDisk: 80,
		allocated: 4,
		mspt: 0,
		...extra,
	};
}
describe("operator-defined atlas routing evidence", () => {
	it("defaults to map and no route edges, even with a single obvious proxy and matching names", () => {
		const view = emptyAtlasView();
		const all = [
			instance("proxy", "Velocity"),
			instance("world-a"),
			instance("world-b"),
			instance("bds", "Bedrock", { bedrock: true }),
		];
		const t = buildAtlasTopology(all, view.routing);
		expect(view.mode).toBe("map");
		expect(view.selectedId).toBeUndefined();
		expect(t.edgeCount).toBe(0);
		expect(t.proxies.map((g) => [g.proxy.id, g.targets.length])).toEqual([
			["proxy", 0],
		]);
		expect(t.unassigned.map((s) => s.id)).toEqual(["world-a", "world-b"]);
		expect(t.bedrock.map((s) => s.id)).toEqual(["bds"]);
	});
	it("connects only exact validated Java IDs supplied by the operator", () => {
		const all = [
			instance("edge-a", "Velocity"),
			instance("edge-b", "Velocity"),
			instance("world-a"),
			instance("world-b", "Fabric"),
			instance("world-c", "Vanilla"),
			instance("bed", "Bedrock", { bedrock: true }),
		];
		const t = buildAtlasTopology(all, {
			"edge-a": ["world-a", "world-b"],
			"edge-b": ["world-c"],
		});
		expect(t.edgeCount).toBe(3);
		expect(
			t.proxies.map((g) => [g.proxy.id, g.targets.map((s) => s.id)]),
		).toEqual([
			["edge-a", ["world-a", "world-b"]],
			["edge-b", ["world-c"]],
		]);
		expect(t.unassigned).toEqual([]);
		expect(t.bedrock.map((s) => s.id)).toEqual(["bed"]);
		expect(t.rejectedEdges).toBe(0);
	});
	it("rejects missing proxy/target, deleted records, loops, proxy-to-proxy, Bedrock and unknown roles", () => {
		const all = [
			instance("proxy", "Velocity"),
			instance("proxy-two", "Velocity"),
			instance("java"),
			instance("retired", "Paper", { deleted: true }),
			instance("bed", "BDS"),
			instance("weird", "Unknown"),
			instance("conflicted", "Paper", { proxy: true }),
		];
		const t = buildAtlasTopology(all, {
			proxy: [
				"proxy",
				"proxy-two",
				"retired",
				"bed",
				"weird",
				"conflicted",
				"gone",
			],
			missing: ["java"],
		});
		expect(t.edgeCount).toBe(0);
		expect(t.rejectedEdges).toBe(8);
		expect(t.unassigned.map((s) => s.id)).toEqual(["java"]);
		expect(t.other.map((s) => s.id)).toEqual(["weird", "conflicted"]);
		expect(atlasRole(instance("odd", "Velocity", { bedrock: true }))).toBe(
			"bedrock",
		);
	});
	it("never resolves duplicated inventory identities or multiple incoming assignments by ordering", () => {
		const all = [
			instance("p1", "Velocity"),
			instance("p2", "Velocity"),
			instance("duplicate"),
			instance("duplicate", "Fabric"),
			instance("world"),
			instance("other"),
			instance("bad/i"),
		];
		const t = buildAtlasTopology(all, {
			p1: ["world", "duplicate", "other", "other"],
			p2: ["world"],
		});
		expect(t.edgeCount).toBe(0);
		expect(t.rejectedEdges).toBe(5);
		expect(t.ignoredInstances).toBe(3);
		expect(t.unassigned.map((s) => s.id)).toEqual(["world", "other"]);
		expect(
			buildAtlasTopology(
				[instance("p", "Velocity"), instance("p", "Velocity"), instance("s")],
				{ p: ["s"] },
			).edgeCount,
		).toBe(0);
	});
	it("withholds stale endpoints, preserves explicit mapping and resumes only with exact current identities", () => {
		const routing = parseAtlasRouting({ p: ["first", "second"] });
		const all = [
			instance("p", "Velocity"),
			instance("first", "Paper", { telemetryStale: true }),
			instance("second"),
		];
		const t = buildAtlasTopology(all, routing);
		expect(t.edgeCount).toBe(1);
		expect(t.deferredEdges).toBe(1);
		expect(t.unassigned.map((s) => s.id)).toEqual(["first"]);
		expect(routing.p).toEqual(["first", "second"]);
		expect(
			buildAtlasTopology(
				all.map((s) => ({ ...s, telemetryStale: false })),
				routing,
			).edgeCount,
		).toBe(2);
		expect(
			buildAtlasTopology(
				[
					instance("p", "Velocity", { telemetryStale: true }),
					instance("first"),
					instance("second"),
				],
				routing,
			).deferredEdges,
		).toBe(2);
	});
});
describe("bounded presentation preferences", () => {
	it("rejects nonplain objects, unsafe IDs, accessors, sparse arrays and oversized structures", () => {
		const bad = [
			null,
			[],
			Object.create({ p: ["a"] }),
			{ "../p": ["a"] },
			{ p: ["a/b"] },
			{ p: 1 },
			{ p: Array(2) },
			JSON.parse('{"__proto__":["evil"]}'),
			Object.defineProperty({}, "p", {
				enumerable: true,
				get() {
					throw Error("must not execute");
				},
			}),
			{ p: Array.from({ length: 257 }, (_, i) => "id-" + i) },
			Object.fromEntries(
				Array.from({ length: 65 }, (_, i) => ["p" + i, ["s"]]),
			),
		];
		for (const value of bad)
			expect(Object.keys(parseAtlasRouting(value))).toEqual([]);
	});
	it("allows safe literal names even if they collide with Object.prototype, without polluting it", () => {
		const safe = parseAtlasRouting(JSON.parse('{"constructor":["world"]}'));
		expect(Object.getPrototypeOf(safe)).toBe(null);
		expect(safe.constructor).toEqual(["world"]);
		expect(
			buildAtlasTopology(
				[instance("constructor", "Velocity"), instance("world")],
				safe,
			).edgeCount,
		).toBe(1);
	});
	it("changes only the chosen explicit assignment, and never creates a self route", () => {
		const prior = parseAtlasRouting({ p1: ["w", "other"], p2: ["second"] });
		const next = setAtlasAssignment(prior, "w", "p2");
		expect(next.p1).toEqual(["other"]);
		expect(next.p2).toEqual(["second", "w"]);
		expect(prior.p1).toEqual(["w", "other"]);
		expect(setAtlasAssignment(next, "w", "").p2).toEqual(["second"]);
		expect(Object.keys(setAtlasAssignment({}, "p1", "p1"))).toEqual([]);
	});
});
