import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ApiInstanceSummary, ApiVpsTasksLatest, ApiVpsTasksHistory, fixtures } from "./contracts";

describe("shared contracts", () => {
	for (const [name, schema] of Object.entries(fixtures)) {
		it(name, () => {
			const value: unknown = JSON.parse(
				readFileSync(
					new URL(`../../../contracts/fixtures/${name}.json`, import.meta.url),
					"utf8",
				),
			);
			expect(schema.parse(value)).toEqual(value);
			expect(schema.safeParse({ ...Object(value), extra: true }).success).toBe(
				false,
			);
		});
	}
	const example = ApiInstanceSummary.parse(
		JSON.parse(
			readFileSync(
				new URL(
					"../../../contracts/fixtures/api_instance_summary.json",
					import.meta.url,
				),
				"utf8",
			),
		),
	);
	it.each([
		{ status: "unknown" },
		{ edition: "pocket" },
		{ status_reason: 7 },
		{ last_crash: false },
	])("rejects invalid summary", (patch) => {
		expect(ApiInstanceSummary.safeParse({ ...example, ...patch }).success).toBe(
			false,
		);
	});
});

describe("task telemetry contracts", () => {
	const latest = ApiVpsTasksLatest.parse(JSON.parse(readFileSync(
		new URL("../../../contracts/fixtures/api_vps_tasks_latest.json", import.meta.url),
		"utf8",
	)));
	const history = ApiVpsTasksHistory.parse(JSON.parse(readFileSync(
		new URL("../../../contracts/fixtures/api_vps_tasks_history.json", import.meta.url),
		"utf8",
	)));
	it("separates group aggregates from process totals and preserves null metrics", () => {
		expect(latest.rows.filter((r) => r.counts_toward_process_totals)).toHaveLength(latest.process_count);
		const bedrock = latest.rows.find((r) => r.task_id === "instance:tonimbedrock");
		expect(bedrock?.rss_bytes).toBeNull();
		expect(bedrock?.pid).toBeNull();
		expect(bedrock?.resource_scope).toBe("container");
		expect(history.points[0]?.cpu_host_percent).toBeNull();
	});
	it("rejects malformed task rows, over-cap snapshots, and duplicate identities", () => {
		const first = latest.rows[0];
		if (!first) throw new Error("missing fixture row");
		for (const patch of [
			{ cpu_host_percent: 101 },
			{ task_id: "process:100:500" },
			{ parent_id: "instance:missing" },
			{ label: "<script>" },
			{ counts_toward_process_totals: true },
			{ argv: "secret" },
		]) {
			expect(ApiVpsTasksLatest.safeParse({ ...latest, rows: [{ ...first, ...patch }, ...latest.rows.slice(1)] }).success).toBe(false);
		}
		expect(ApiVpsTasksLatest.safeParse({ ...latest, rows: [...latest.rows, first] }).success).toBe(false);
		expect(ApiVpsTasksLatest.safeParse({ ...latest, rows: Array.from({ length: 513 }, () => first) }).success).toBe(false);
	});
	it("rejects invalid history identity or excessive samples", () => {
		expect(ApiVpsTasksHistory.safeParse({ ...history, task_id: "../../secret" }).success).toBe(false);
		expect(ApiVpsTasksHistory.safeParse({ ...history, points: Array.from({ length: 25 }, () => history.points[0]) }).success).toBe(false);
	});
});
