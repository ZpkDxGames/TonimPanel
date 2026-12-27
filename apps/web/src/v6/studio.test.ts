import { describe, it, expect } from "vitest";
import { advance, IncidentBook, type Reading } from "./incidents";
import { notifications } from "./activity/notifications";
import { eventId } from "./model";
import { archiveCSV, seriesFor, archiveMarkers } from "./archive-data";
import { auditModel, type Rollup } from "./live-adapters";

const r = (t: number, value: number | null, grace = false): Reading => ({
	key: "game:tps",
	scope: "game",
	label: "TPS",
	at: t * 1000,
	value,
	warn: 5,
	critical: 25,
	hold: 15000,
	grace,
	evidence: String(value),
});
describe("observed incident lifecycle", () => {
	it("ignores a brief dip and requires continuous fresh observations", () => {
		const b = new IncidentBook();
		b.read([r(1, 6), r(4, 1)]);
		expect(b.current).toHaveLength(0);
		expect(b.events).toHaveLength(0);
		b.read([r(5, 10), r(30, 11)]);
		expect(b.current[0]?.phase).toBe("Pending");
		b.read([r(36, 11), r(42, 11), r(45, 11)]);
		expect(b.current[0]?.phase).toBe("Active");
		b.read([r(48, 3), r(55, 2), r(59, null), r(62, 1)]);
		expect(b.current[0]?.phase).toBe("Recovering");
		b.read([r(68, 1), r(74, 1), r(77, 1)]);
		expect(b.current).toHaveLength(0);
		expect(b.events.map((e) => e.level)).toEqual(["good", "warn"]);
	});
	it("does not count grace, stale or duplicate samples as recovery", () => {
		const b = new IncidentBook();
		b.read([r(1, 9, true), r(5, 9, true)]);
		expect(b.current).toEqual([]);
		b.read([r(10, 9), r(15, 9), r(20, 9), r(25, 9)]);
		b.read([r(28, null)]);
		expect(b.current[0]?.phase).toBe("Unconfirmed");
		b.read([r(29, 1), r(29, 1), r(47, 1), r(51, 1)]);
		expect(b.current[0]?.phase).toBe("Recovering");
		b.read([r(52, 4.9)]);
		expect(b.current[0]?.phase).toBe("Active");
		b.retain(new Set());
		expect(b.current).toEqual([]);
	});
	it("requires a baseline and breaks pending/recovery streaks when observations pause", () => {
		const b = new IncidentBook();
		b.read([r(1, 0), r(7, 0), r(13, 0)]);
		expect(b.readyKeys).toEqual([]);
		b.read([r(16, 0)]);
		expect(b.readyKeys).toEqual(["game:tps"]);
		b.read([r(19, 9), r(25, 9)]);
		b.interrupt(false);
		expect(b.readyKeys).toEqual([]);
		expect(b.current).toEqual([]);
		b.read([r(28, 9), r(34, 9), r(40, 9), r(43, 9), r(46, 1), r(52, 1)]);
		b.interrupt(false);
		expect(b.current[0]?.phase).toBe("Unconfirmed");
		b.read([r(55, 1), r(61, 1)]);
		expect(b.current[0]?.phase).toBe("Recovering");
		expect(b.readyKeys).toEqual([]);
	});
	it("retains onset on escalation and bounds the event journal", () => {
		let i = advance(undefined, r(1, 8));
		for (const t of [5, 10, 16]) i = advance(i, r(t, 9));
		i = advance(i, r(19, 30));
		expect(i).toMatchObject({
			onset: 1000,
			severity: "Critical",
			phase: "Active",
		});
		const b = new IncidentBook();
		for (let t = 1; t < 4000; t++) b.read([r(t, t % 60 < 30 ? 20 : 0)]);
		expect(b.events).toHaveLength(60);
	});
});
describe("operation evidence", () => {
	const row = (
		id: number,
		stage: "success" | "requested" | "failure",
		op?: number,
	) =>
		auditModel({
			id,
			timestamp: new Date(id * 1000).toISOString(),
			operation_id: op,
			instance_id: "test",
			action: "instance.command",
			summary: "Console submission (contents redacted)",
			outcome: stage,
		});
	it("groups interleaved exact operations, never legacy lookalikes or immutable history", () => {
		const rows = [
			row(1, "requested", 1),
			row(2, "requested", 2),
			row(3, "success", 1),
			row(4, "failure", 2),
			row(5, "requested"),
			row(6, "success"),
		];
		const n = notifications(rows, [], []);
		if (!rows[0] || !rows[2]) throw new Error("expected fixture stages");
		expect(n.unread).toBe(4);
		expect(n.history).toHaveLength(6);
		expect(n.inbox[2]?.level).toBe("warn");
		expect(n.inbox[3]?.acceptance).toContain("not verified");
		expect(notifications(rows, [eventId(rows[0])], []).unread).toBe(4);
		expect(notifications(rows, [], [eventId(rows[2])]).unread).toBe(3);
	});
});
describe("archive evidence", () => {
	const point = {
		timestamp: "2026-01-01T00:00:00Z",
		cpu_avg_percent: 12,
		cpu_min_percent: 0,
		cpu_max_percent: 31,
		ram_used_avg_bytes: null,
		ram_used_max_bytes: null,
		net_rx_avg_bps: 0,
		net_tx_avg_bps: null,
	};
	const h: Rollup = {
		range: "1h",
		bucket_seconds: 60,
		points: [
			point,
			{
				...point,
				timestamp: "2026-01-01T00:01:00Z",
				cpu_avg_percent: null,
				cpu_min_percent: null,
				cpu_max_percent: null,
			},
		],
		markers: [
			{
				timestamp: "2026-01-01T00:01:30Z",
				label: "Restart",
				kind: "restart",
				instance_id: "",
			},
			{
				timestamp: "2026-01-01T00:02:00Z",
				label: "Outside",
				kind: "crash",
				instance_id: "",
			},
		],
	};
	it("retains zero, gaps, extrema and only in-window annotations", () => {
		expect(seriesFor(h, "cpu").map((p) => p.value)).toEqual([12, null]);
		expect(seriesFor(h, "cpu")[0]?.minimum).toBe(0);
		expect(seriesFor(h, "networkRx")[0]?.value).toBe(0);
		expect(seriesFor(h, "networkTx")[0]?.value).toBeNull();
		expect(archiveMarkers(h)).toHaveLength(1);
		expect(archiveCSV(h).split("\r\n")[2]).toContain(",60,,,,,,0,");
	});
});
