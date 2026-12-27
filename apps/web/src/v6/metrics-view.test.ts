import { describe, it, expect } from "vitest";
import {
	initialMetricsView,
	suppliedCoverage,
	extremumLabel,
} from "./metrics-view";
import { stats } from "./vps-metrics-fixture";
describe("Atlas Metrics session view", () => {
	it("creates independent immutable-default state per session", () => {
		const a = initialMetricsView(),
			b = initialMetricsView();
		expect(a).toEqual({
			mode: "live",
			range: "1min",
			compute: "cpu",
			network: "networkRx",
			storage: "disk",
			archive: { range: "1h", metric: "cpu", compare: false, part: "2" },
		});
		expect(a).not.toBe(b);
		expect(a.archive).not.toBe(b.archive);
	});
	it("does not turn absent or all-gap telemetry into a percentage or actual reading", () => {
		expect(suppliedCoverage(0, 0, "readings")).toBe("No supplied readings");
		expect(suppliedCoverage(0, 0, "buckets")).toBe("No recorded buckets");
		expect(suppliedCoverage(0, 15, "buckets")).toBe("0/15 measured buckets");
		expect(suppliedCoverage(3, 8, "readings")).toBe("3/8 measured readings");
		expect(suppliedCoverage(8, 8, "readings")).toBe("8/8 measured readings");
	});
	it("labels incomplete extrema without substituting a bucket mean or inventing a low", () => {
		const readings = stats([
			{ at: 1, value: 6, aggregated: true, minimum: null, maximum: 8 },
			{ at: 2, value: 10 },
			{ at: 3, value: null },
		]);
		expect(readings).toMatchObject({
			average: 8,
			low: 10,
			peak: 10,
			count: 2,
			total: 3,
			lowCount: 1,
			peakCount: 2,
		});
		expect(
			extremumLabel("Reported low", readings.lowCount, readings.count),
		).toBe("Reported low · 1/2");
		expect(
			extremumLabel("Measured peak", readings.peakCount, readings.count),
		).toBe("Measured peak");
		const partial = stats([
			{ at: 1, value: 0, aggregated: true, minimum: null, maximum: null },
		]);
		expect(partial).toMatchObject({
			average: 0,
			low: null,
			peak: null,
			count: 1,
			lowCount: 0,
			peakCount: 0,
		});
		expect(extremumLabel("Measured low", partial.lowCount, partial.count)).toBe(
			"Measured low · 0/1",
		);
	});
});
