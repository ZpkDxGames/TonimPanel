import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { connect, disconnect, listen, subscribeSelection } from "./telemetry";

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

it("console detaches on inactive routes, replays on return and rejects previous-instance batches", () => {
	const doc = Object.assign(new EventTarget(), { hidden: false });
	vi.stubGlobal("document", doc);
	vi.stubGlobal("location", { host: "localhost", protocol: "https:" });
	let open: () => void = () => {},
		send: (e: { data: string }) => void = () => {};
	const requests: unknown[] = [];
	class Socket {
		static OPEN = 1;
		readyState = 1;
		set onopen(fn: (() => void) | null) {
			open = fn ?? (() => {});
		}
		set onmessage(fn: ((e: { data: string }) => void) | null) {
			send = fn ?? (() => {});
		}
		send(value: string) {
			requests.push(JSON.parse(value));
		}
		close() {}
	}
	vi.stubGlobal("WebSocket", Socket);
	const raw = JSON.parse(
		readFileSync(
			new URL(
				"../../../../contracts/fixtures/ws_console_batch.json",
				import.meta.url,
			),
			"utf8",
		),
	);
	const a = vi.fn(),
		b = vi.fn();
	const frame = (id: string) =>
		send({
			data: JSON.stringify({
				...raw,
				payload: { ...raw.payload, instance_id: id },
			}),
		});
	let detach: () => void = () => {};
	try {
		connect();
		open();
		expect(requests).toEqual([]);
		detach = listen("survival-main", a);
		frame("survival-main");
		expect(a).toHaveBeenCalledTimes(1);
		detach();
		frame("survival-main");
		expect(a).toHaveBeenCalledTimes(1);
		detach = listen("towny", b);
		frame("survival-main");
		frame("towny");
		expect(a).toHaveBeenCalledTimes(1);
		expect(b).toHaveBeenCalledTimes(1);
		detach();
		detach = listen("survival-main", a);
		frame("survival-main");
		expect(a).toHaveBeenCalledTimes(2);
		expect(requests).toEqual([
			{ type: "subscribe", instance_id: "survival-main" },
			{ type: "unsubscribe", instance_id: "survival-main" },
			{ type: "subscribe", instance_id: "towny" },
			{ type: "unsubscribe", instance_id: "towny" },
			{ type: "subscribe", instance_id: "survival-main" },
		]);
	} finally {
		detach();
		disconnect();
		vi.unstubAllGlobals();
	}
});
