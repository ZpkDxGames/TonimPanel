import { describe, expect, it } from "vitest";
import { consoleConnection } from "./consoleConnection";

describe("console connection", () => {
	it("closes the command form immediately on disconnect even with a fresh last sample", () => {
		const state = { transport: "WebSocket", stale: false } as const;
		expect(
			consoleConnection({ ...state, status: "connected" }, true).writable,
		).toBe(true);
		expect(
			consoleConnection({ ...state, status: "reconnecting" }, true),
		).toMatchObject({
			writable: false,
			canRetry: true,
			message: "Reconnecting to console…",
		});
	});

	it("keeps commands disabled when host telemetry falls back to polling", () => {
		expect(
			consoleConnection(
				{ status: "reconnecting", transport: "HTTPS polling", stale: false },
				true,
			),
		).toMatchObject({
			writable: false,
			canRetry: true,
			message: "Reconnecting console. Host metrics are still available.",
		});
	});

	it("separates a stale stream from an unavailable server", () => {
		const state = { status: "connected", transport: "WebSocket" } as const;
		expect(consoleConnection({ ...state, stale: true }, true)).toMatchObject({
			writable: false,
			canRetry: true,
			message: "Console feed is stale",
		});
		expect(consoleConnection({ ...state, stale: false }, false)).toMatchObject({
			writable: false,
			canRetry: false,
			commandHint: "Server is not ready",
		});
	});

	it("waits for a live frame before enabling commands on initial open", () => {
		expect(
			consoleConnection(
				{ status: "connecting", transport: null, stale: true },
				true,
			),
		).toMatchObject({
			writable: false,
			canRetry: false,
			message: "Connecting to console…",
		});
	});
});
