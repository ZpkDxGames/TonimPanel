import { describe, it, expect } from "vitest";
import { atlasFleetMatches, atlasFleetSelection } from "./atlas-fleet-model";
import type { SampledInstance } from "./model";
const s = (
	id: string,
	patch: Partial<SampledInstance> = {},
): SampledInstance => ({
	id,
	name: "Equal display names",
	software: "Paper",
	version: "26.4.1",
	state: "online",
	proxy: false,
	players: 0,
	capacity: 10,
	cpu: 2,
	memory: 2,
	disk: 1,
	diskCapacity: 10,
	freeDisk: 9,
	allocated: 4,
	tps: 20,
	mspt: 3,
	ping: null,
	...patch,
});
describe("Fleet exact selection and preserved health filtering", () => {
	it("uses existing measured health rules, not process status alone", () => {
		const healthy = s("healthy"),
			stale = s("stale", { telemetryStale: true }),
			unknown = s("unknown", { tps: null }),
			stopped = s("stopped", { state: "offline" }),
			fault = s("fault", { state: "degraded" });
		for (const item of [healthy, stale, unknown, stopped, fault])
			expect(atlasFleetMatches(item, "all")).toBe(true);
		expect(
			[healthy, stale, unknown, stopped, fault]
				.filter((item) => atlasFleetMatches(item, "online"))
				.map((item) => item.id),
		).toEqual(["healthy"]);
		expect(
			[healthy, stale, unknown, stopped, fault]
				.filter((item) => atlasFleetMatches(item, "attention"))
				.map((item) => item.id),
		).toEqual(["stale", "unknown", "fault"]);
	});
	it("never substitutes a same-name or duplicate ID for an explicit missing selection", () => {
		const list = [
			s("a"),
			s("b"),
			s("duplicate"),
			s("duplicate"),
			s("bad/path"),
		];
		expect(atlasFleetSelection(list, "b", true).instance?.id).toBe("b");
		expect(atlasFleetSelection(list, "missing", true)).toEqual({
			pilot: false,
			instance: undefined,
		});
		expect(
			atlasFleetSelection(list, "duplicate", true).instance,
		).toBeUndefined();
		expect(
			atlasFleetSelection(list, "bad/path", false).instance,
		).toBeUndefined();
		expect(atlasFleetSelection(list, undefined, true).instance?.id).toBe("a");
	});
	it("only presents the independent pilot when that feed is visible, never as a managed instance", () => {
		expect(atlasFleetSelection([s("a")], "@pilot", true)).toEqual({
			pilot: true,
			instance: undefined,
		});
		expect(atlasFleetSelection([s("a")], "@pilot", false)).toEqual({
			pilot: false,
			instance: undefined,
		});
		expect(atlasFleetSelection([], undefined, true)).toEqual({
			pilot: true,
			instance: undefined,
		});
		expect(atlasFleetSelection([], undefined, false)).toEqual({
			pilot: false,
			instance: undefined,
		});
	});
});
