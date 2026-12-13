import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ApiInstanceSummary, fixtures } from "./contracts";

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
