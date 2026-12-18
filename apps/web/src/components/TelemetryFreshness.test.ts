import { describe, expect, it } from "vitest";
import { ageLabel, signalKind } from "./TelemetryFreshness";

describe("shell telemetry presentation", () => {
	it("never treats missing or retained frames as live", () => {
		expect(signalKind("connected", false, false, "WebSocket")).toBe(
			"unavailable",
		);
		expect(signalKind("connected", true, true, "WebSocket")).toBe("retained");
		expect(signalKind("disconnected", false, true, "WebSocket")).toBe(
			"retained",
		);
	});
	it("reports fresh degraded HTTPS polling distinctly from a live websocket", () => {
		expect(signalKind("reconnecting", false, true, "HTTPS polling")).toBe(
			"polling",
		);
		expect(signalKind("reconnecting", true, true, "HTTPS polling")).toBe(
			"retained",
		);
		expect(signalKind("connected", false, true, "WebSocket")).toBe("live");
	});
	it("preserves exact retained age down to seconds", () => {
		expect(ageLabel(125.9)).toBe("2m 5s");
		expect(ageLabel(3661)).toBe("1h 1m 1s");
		expect(ageLabel(-1)).toBe("0s");
	});
});
