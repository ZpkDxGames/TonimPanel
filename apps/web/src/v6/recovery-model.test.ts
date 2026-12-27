import { describe, it, expect } from "vitest";
import {
	RegisteredCatalogue,
	ExternalCatalogue,
	Maintenance,
	retentionPreview,
	localEvidence,
	driveEvidence,
	type Registered,
} from "./recovery-model";
const at = Date.parse("2026-12-27T12:00:00Z"),
	iso = (days: number) => new Date(at - days * 86400000).toISOString();
const item = (days: number, patch: Partial<Registered> = {}): Registered => ({
	name: days + "-id",
	world: "world",
	label: "Snapshot " + days,
	size: 10,
	observed_size: 10,
	sha256: "a".repeat(64),
	timestamp: iso(days),
	verified_at: iso(days),
	metadata_state: "registered",
	archive_state: "present",
	destination_state: "present",
	restore_state: "preflight_required",
	reason: "Prior check",
	provenance: "registered_world_snapshot",
	creation_reason: "unknown",
	protection: "unknown",
	...patch,
});
const catalogue = (
	items: Registered[],
	complete = true,
): RegisteredCatalogue => ({
	scope: "registered_world_snapshots",
	scanned_at: iso(0),
	complete,
	reason: "",
	items,
});
describe("V10.3 recovery evidence", () => {
	it("keeps prior verification separate from current file state and restore permission", () => {
		expect(localEvidence(item(1))).toBe("Previously verified");
		expect(localEvidence(item(1, { archive_state: "size_mismatch" }))).toBe(
			"Size mismatch",
		);
		expect(localEvidence(item(1, { metadata_state: "invalid" }))).toBe(
			"Unconfirmed record",
		);
		expect(RegisteredCatalogue.parse(catalogue([item(1)]))).toEqual(
			catalogue([item(1)]),
		);
	});
	it("previews rolling UTC calendar windows independently per world; no deletion eligibility", () => {
		const items = [
			...Array.from({ length: 100 }, (_, i) => item(i)),
			item(98, { name: "other", world: "other" }),
		];
		const rows = retentionPreview(catalogue(items));
		expect(rows.find((r) => r.name === "0-id")?.reason).toContain(
			"Latest registered",
		);
		expect(rows.find((r) => r.name === "other")?.decision).toBe("retain");
		expect(rows.find((r) => r.name === "99-id")?.decision).toBe("review");
		expect(rows.filter((r) => r.decision === "retain").length).toBeLessThan(15);
	});
	it("blocks incomplete catalogs and mismatched/invalid records before any preview", () => {
		expect(retentionPreview(catalogue([item(1)], false))[0]?.decision).toBe(
			"blocked",
		);
		expect(
			retentionPreview(catalogue([item(1, { observed_size: 99 })]))[0]
				?.decision,
		).toBe("blocked");
		expect(retentionPreview(catalogue([item(-1)]))[0]?.decision).toBe(
			"blocked",
		);
	});
	it("distinguishes recorded offsite verification, missing evidence, disconnected failure and mismatched copy", () => {
		const j = {
			instance_id: "smp",
			archive: "a".repeat(32) + ".tar.zst",
			state: "uploaded" as const,
			uploaded_bytes: 10,
			total_bytes: 10,
			error: "",
			updated_at: iso(0),
		};
		expect(driveEvidence(j, true, false, 10)).toBe("Offsite checksum recorded");
		expect(driveEvidence(j, true, true, 12)).toBe("Copy size differs");
		expect(driveEvidence({ ...j, state: "failed" }, true, false)).toBe(
			"Reconnect required",
		);
		expect(driveEvidence(undefined, false, false)).toBe("Drive status unknown");
	});
	it("requires explicit disabled and unknown source metadata rather than a fabricated zero", () => {
		expect(
			ExternalCatalogue.parse({
				enabled: false,
				complete: false,
				reason: "Not configured",
				items: [],
				scanned_at: iso(0),
			}).complete,
		).toBe(false);
		const x = {
			instance_id: "smp",
			sampled_at: iso(0),
			status: "partial",
			basis: "apparent-file-bytes",
			items: [
				{
					category: "worlds",
					bytes: null,
					status: "partial",
					protection: "protected",
				},
			],
			excluded_entries: 1,
			notes: ["Unknown"],
		};
		expect(Maintenance.parse(x).items[0]?.bytes).toBeNull();
	});
});
