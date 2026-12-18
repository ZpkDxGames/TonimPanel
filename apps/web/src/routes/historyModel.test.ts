import { describe, expect, it } from "vitest";
import fixture from "../../../../contracts/fixtures/api_telemetry_history.json";
import { ApiTelemetryHistory } from "../contracts";
import {
	chartHistory,
	historyAxisTicks,
	historyTick,
	latestHistoryMeasurement,
} from "./historyModel";

const history = ApiTelemetryHistory.parse(fixture);
const [measured, outage] = history.points;
if (!measured || !outage) throw new Error("Expected history fixtures");

describe("history chart buckets", () => {
	it("keeps a known outage and includes the final completed bucket in the axis", () => {
		const { points, domain } = chartHistory(history.points, 60);
		expect(points.map((point) => point.cpu_avg_percent)).toEqual([21.4, null]);
		expect(domain).toEqual([
			Date.parse("2026-12-12T15:00:00Z"),
			Date.parse("2026-12-12T15:02:00Z"),
		]);
		expect(
			latestHistoryMeasurement(points, ["cpu_avg_percent"])?.timestamp,
		).toBe(measured.timestamp);
	});

	it("inserts a null break for absent buckets without faking readings or compressing time", () => {
		const zero = {
			...outage,
			timestamp: "2026-12-12T15:09:00Z",
			cpu_avg_percent: 0,
		};
		const { points } = chartHistory([zero, measured], 60);
		expect(points.map((point) => point.cpu_avg_percent)).toEqual([
			21.4,
			null,
			0,
		]);
		expect(
			points.map((point) => point.timeMs - Date.parse(measured.timestamp)),
		).toEqual([0, 60_000, 540_000]);
		expect(latestHistoryMeasurement(points, ["cpu_avg_percent"])?.timeMs).toBe(
			Date.parse(zero.timestamp),
		);
		expect(
			latestHistoryMeasurement(points, ["ram_used_avg_bytes"])?.timestamp,
		).toBe(measured.timestamp);
	});

	it("keeps missing distinct from zero even with no data or just one bucket", () => {
		expect(chartHistory([], 60)).toEqual({ points: [], domain: undefined });
		const { points, domain } = chartHistory([outage], 60);
		expect(
			latestHistoryMeasurement(points, ["cpu_avg_percent"]),
		).toBeUndefined();
		expect(domain?.[1]).toBe(Date.parse(outage.timestamp) + 60_000);
	});

	it("puts readable ticks at bucket boundaries with no duplicate times", () => {
		expect(historyAxisTicks([0, 60_000], 60, 6)).toEqual([0, 60_000]);
		expect(historyAxisTicks([0, 600_000], 60, 4)).toEqual([
			0, 180_000, 420_000, 600_000,
		]);
	});

	it("includes the date on long-range UTC ticks", () => {
		const ts = Date.parse("2026-12-13T00:01:12Z");
		expect(historyTick(ts, true)).toBe("12-13 00:01");
		expect(historyTick(ts, false)).toBe("00:01");
		expect(historyTick(Number.NaN, true)).toBe("—");
	});
});
