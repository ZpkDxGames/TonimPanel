import { describe, expect, it } from "vitest";
import { inspectTrend } from "./trendCursorModel";

describe("chart sample cursor", () => {
	const samples = [
		{ t: 1000, v: 0 },
		{ t: 2000, v: null },
		{ t: 12000, v: 42 },
	];
	it("distinguishes zero, an explicit gap, and a missing interval", () => {
		expect(inspectTrend(samples, 1000)?.v).toBe(0);
		expect(inspectTrend(samples, 2000)?.v).toBeNull();
		expect(inspectTrend(samples, 7000)).toBeNull();
	});
	it("chooses the nearest actual timestamp within tolerance", () => {
		expect(inspectTrend(samples, 11400)).toEqual(samples[2]);
		expect(inspectTrend(samples, 10000)).toBeNull();
	});
});
