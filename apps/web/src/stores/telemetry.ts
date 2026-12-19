import { WsConsoleBatch } from "../contracts";

type Receive = (batch: ReturnType<typeof WsConsoleBatch.parse>) => void;
let transport: WebSocket | undefined;
let subscription: { id: string; receive: Receive } | undefined;
function signal(type: string) {
	if (subscription && transport?.readyState === WebSocket.OPEN)
		transport.send(JSON.stringify({ type, instance_id: subscription.id }));
}
export function listen(id: string, receive: Receive) {
	subscription = { id, receive };
	signal("subscribe");
	return () => {
		signal("unsubscribe");
		subscription = undefined;
	};
}

import { useSyncExternalStore } from "react";
import type { z } from "zod";
import { WsVpsTelemetry } from "../contracts";
import { healthThresholds as limits } from "../health-thresholds";
import { type Level, pressure } from "./pressure";

type Frame = z.infer<typeof WsVpsTelemetry>;
export type Stream = {
	sample: Frame | null;
	transport: "WebSocket" | "HTTPS polling" | null;
	cpu: Level;
	ram: Level;
	disk: Level;
	status: "connecting" | "connected" | "reconnecting" | "disconnected";
	stale: boolean;
	attempt: number;
};
const initial: Stream = {
	sample: null,
	transport: null,
	cpu: "Unavailable",
	ram: "Unavailable",
	disk: "Unavailable",
	status: "disconnected",
	stale: true,
	attempt: 0,
};
let state = initial,
	stop: (() => void) | undefined,
	last = 0;
const watchers = new Set<() => void>();
function emit(patch: Partial<Stream>) {
	state = { ...state, ...patch };
	if (!document.hidden) for (const watch of watchers) watch();
}
export function subscribeSelection<T>(
	select: (s: Stream) => T,
	notify: () => void,
) {
	let current = select(state);
	const watch = () => {
		const next = select(state);
		if (!Object.is(current, next)) {
			current = next;
			notify();
		}
	};

	watchers.add(watch);
	return () => {
		watchers.delete(watch);
	};
}
export function useStream<T>(select: (s: Stream) => T) {
	return useSyncExternalStore(
		(watch) => subscribeSelection(select, watch),
		() => select(state),
	);
}
export function connect() {
	stop?.();
	const cpu = pressure(
			limits.cpu.warnAbovePercent,
			limits.cpu.criticalAbovePercent,
			limits.cpu.sustainedSeconds,
		),
		ram = pressure(
			limits.memory.warnAbovePercent,
			limits.memory.criticalAbovePercent,
		),
		disk = pressure(
			limits.disk.warnAbovePercent,
			limits.disk.criticalAbovePercent,
		);
	let active = true,
		socket: WebSocket | undefined,
		retry: ReturnType<typeof setTimeout> | undefined,
		attempt = 0;
	let fetching = false;
	const controller = new AbortController();
	function accept(frame: Frame, transport: "WebSocket" | "HTTPS polling") {
		if (
			!active ||
			(state.sample &&
				Date.parse(frame.timestamp) < Date.parse(state.sample.timestamp))
		)
			return;
		last = Date.now();
		const time = Date.parse(frame.timestamp);
		const stale = last - time >= 3000;
		if (
			stale ||
			(state.sample && time - Date.parse(state.sample.timestamp) > 3000)
		) {
			cpu(null, time);
			ram(null, time);
			disk(null, time);
		}
		const m = frame.payload.memory,
			d = frame.payload.disk;
		emit({
			cpu: cpu(stale ? null : frame.payload.cpu.total_percent, time),
			ram: ram(
				!stale && m.total_bytes && m.used_bytes != null
					? (100 * m.used_bytes) / m.total_bytes
					: null,
				time,
			),
			disk: disk(
				!stale && d.total_bytes && d.used_bytes != null
					? (100 * d.used_bytes) / d.total_bytes
					: null,
				time,
			),
			sample: frame,
			status: transport === "WebSocket" ? "connected" : "reconnecting",
			transport,
			stale,
			attempt,
		});
	}
	async function poll() {
		if (
			fetching ||
			!active ||
			document.hidden ||
			state.status === "connected" ||
			attempt === 0
		)
			return;
		fetching = true;
		try {
			const response = await fetch("/api/vps/telemetry/latest", {
				credentials: "same-origin",
				signal: controller.signal,
			});
			if (response.status === 200) {
				const frame = WsVpsTelemetry.parse(await response.json());
				if (socket?.readyState !== WebSocket.OPEN)
					accept(frame, "HTTPS polling");
			} else if (response.status === 401) {
				disconnect();
				for (const watch of watchers) watch();
			}
		} catch {
			if (active && Date.now() - last >= 3000) emit({ stale: true });
		} finally {
			fetching = false;
		}
	}
	let queued: Frame | undefined;
	let paint: number | undefined;
	function clearQueued() {
		if (paint !== undefined) cancelAnimationFrame(paint);
		paint = undefined;
		queued = undefined;
	}
	function open() {
		if (!active) return;
		emit({ status: attempt ? "reconnecting" : "connecting", attempt });
		socket = new WebSocket(
			`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/telemetry`,
		);
		socket.onopen = () => {
			transport = socket;
			signal("subscribe");
		};
		socket.onmessage = (e) => {
			try {
				const raw = JSON.parse(e.data);
				if (raw.type === "instance.console.batch") {
					const batch = WsConsoleBatch.parse(raw);
					if (subscription?.id === batch.payload.instance_id)
						subscription.receive(batch);
					return;
				}
				const frame = WsVpsTelemetry.parse(raw);
				attempt = 0;
				if (typeof requestAnimationFrame === "undefined") {
					accept(frame, "WebSocket");
					return;
				}
				if (
					!queued ||
					Date.parse(queued.timestamp) <= Date.parse(frame.timestamp)
				)
					queued = frame;
				if (paint === undefined)
					paint = requestAnimationFrame(() => {
						paint = undefined;
						const latest = queued;
						queued = undefined;
						if (latest) accept(latest, "WebSocket");
					});
			} catch {
				socket?.close(1000, "Invalid frame");
			}
		};
		socket.onclose = () => {
			clearQueued();
			if (!active) return;
			attempt++;
			emit({
				status: "reconnecting",
				stale: state.stale || Date.now() - last >= 3000,
				attempt,
			});
			retry = setTimeout(
				open,
				Math.min(30000, 500 * 2 ** Math.min(attempt, 6)) *
					(0.75 + Math.random() * 0.5),
			);
		};
	}
	const refresh = () => {
		if (!document.hidden) {
			emit({ stale: true });
			if (socket?.readyState === WebSocket.CLOSED) {
				clearTimeout(retry);
				open();
			}
			for (const watch of watchers) watch();
		}
	};
	document.addEventListener("visibilitychange", refresh);
	const timer = setInterval(() => {
		if (!state.stale && Date.now() - last >= 3000) emit({ stale: true });
	}, 500);
	const polling = setInterval(poll, 1000);
	open();
	stop = () => {
		active = false;
		clearQueued();
		controller.abort();
		clearInterval(polling);
		clearInterval(timer);
		clearTimeout(retry);
		document.removeEventListener("visibilitychange", refresh);
		if (socket) {
			socket.onclose = null;
			socket.onopen = null;
			transport = undefined;
			socket.onmessage = null;
			socket.close();
		}
		state = initial;
		stop = undefined;
	};
	return stop;
}
export function retryNow() {
	stop?.();
	connect();
}
export function disconnect() {
	stop?.();
}
