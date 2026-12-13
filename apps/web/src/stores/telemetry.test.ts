import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { connect, disconnect, subscribeSelection } from "./telemetry";

it("updates sample selectors independently and pauses notifications in a hidden tab", () => {
	const doc = Object.assign(new EventTarget(), { hidden: false });
	vi.stubGlobal("document", doc);
	vi.stubGlobal("location", { host: "localhost", protocol: "https:" });
	let send: ((e: { data: string }) => void) | undefined;
	class Socket {
		set onmessage(fn: typeof send) {
			send = fn;
		}
		close() {}
	}
	vi.stubGlobal("WebSocket", Socket);
	const frame = JSON.parse(
		readFileSync(
			new URL(
				"../../../../contracts/fixtures/ws_vps_telemetry.json",
				import.meta.url,
			),
			"utf8",
		),
	);
	const sample = vi.fn(),
		status = vi.fn();
	const off1 = subscribeSelection((s) => s.sample, sample),
		off2 = subscribeSelection((s) => s.status, status);
	try {
		connect();
		send?.({ data: JSON.stringify(frame) });
		status.mockClear();
		sample.mockClear();
		send?.({
			data: JSON.stringify({ ...frame, timestamp: "2026-12-12T16:20:02Z" }),
		});
		expect(sample).toHaveBeenCalledTimes(1);
		expect(status).not.toHaveBeenCalled();
		doc.hidden = true;
		send?.({
			data: JSON.stringify({ ...frame, timestamp: "2026-12-12T16:20:03Z" }),
		});
		expect(sample).toHaveBeenCalledTimes(1);
		doc.hidden = false;
		doc.dispatchEvent(new Event("visibilitychange"));
		expect(sample).toHaveBeenCalledTimes(2);
	} finally {
		disconnect();
		off1();
		off2();
		vi.unstubAllGlobals();
	}
});
