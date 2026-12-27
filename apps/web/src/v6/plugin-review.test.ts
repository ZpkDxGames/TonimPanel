import { describe, it, expect } from "vitest";
import {
	runtimeFor,
	compareArtifact,
	inventoryActionable,
	advisoryExpired,
	PluginInventory,
	PluginRuntime,
	type Artifact,
	type Inventory,
	type Runtime,
} from "./plugin-review";
const now = Date.parse("2026-12-27T18:00:00Z"),
	s = (offset = 0) => new Date(now + offset).toISOString();
const a: Artifact = {
	filename: "example.jar",
	name: "Example",
	version: "1.2.3",
	format: "bukkit",
	disk_state: "installed",
	bytes: 20,
	modified_at: s(-10000),
	sha256: "a".repeat(64),
	provenance: "local-unverified",
	metadata_status: "read",
	reason: "",
	dependencies: [],
	policy: {
		status: "pinned",
		reason: "Reviewed pin",
		checked_at: "",
		provider: "",
		project_id: "",
		release: null,
	},
};
const inv: Inventory = {
	folder: "plugins",
	scanned_at: s(),
	complete: true,
	reason: "",
	platform: "paper",
	minecraft_target: "26.4.1",
	restart_required: false,
	items: [a],
};
const observation = {
	name: a.name,
	version: a.version,
	status: "failed" as const,
	observed_at: s(-8000),
	evidence: "paper-enable-failed",
};
const rt: Runtime = {
	platform: "paper",
	state: "observed",
	generation: "run-2",
	truncated: false,
	started_at: s(-9000),
	completed_at: s(-6000),
	sampled_at: s(),
	items: [
		{
			name: a.name,
			version: a.version,
			status: "failed",
			observed_at: s(-8000),
			evidence: "paper-enable-failed",
		},
	],
};
describe("V10.2 trustworthy artifact evidence", () => {
	it("separates a failed current startup record from installed disk state", () => {
		expect(PluginInventory.parse(inv)).toEqual(inv);
		expect(PluginRuntime.parse(rt)).toEqual(rt);
		expect(runtimeFor(a, inv, rt, now).label).toBe("Failed at startup");
	});
	it("does not promote enables, mismatches, stale snapshots or incomplete launch logs", () => {
		expect(
			runtimeFor(
				a,
				inv,
				{
					...rt,
					items: [
						{
							...observation,
							status: "unknown",
							evidence: "paper-enable-observed",
						},
					],
				},
				now,
			).label,
		).toBe("Unknown");
		expect(runtimeFor(a, inv, rt, now + 16000).label).toBe("Unknown");
		expect(
			runtimeFor(a, { ...inv, scanned_at: s(-180000) }, rt, now).label,
		).toBe("Unknown");
		expect(runtimeFor(a, inv, { ...rt, truncated: true }, now).label).toBe(
			"Unknown",
		);
		expect(runtimeFor({ ...a, version: "2.0" }, inv, rt, now).label).toBe(
			"Unknown",
		);
		expect(
			runtimeFor(a, { ...inv, scanned_at: s(-20000) }, rt, now).label,
		).toBe("Unknown");
		expect(
			runtimeFor(
				a,
				{ ...inv, items: [a, { ...a, filename: "second.jar" }] },
				rt,
				now,
			).label,
		).toBe("Unknown");
	});
	it("separates restart requirements, offline and startup registration", () => {
		expect(
			runtimeFor(a, { ...inv, restart_required: true }, rt, now).label,
		).toBe("Pending restart");
		expect(
			runtimeFor({ ...a, modified_at: s(-4000) }, inv, rt, now).label,
		).toBe("Pending restart");
		expect(runtimeFor(a, inv, { ...rt, state: "offline" }, now).label).toBe(
			"Not running",
		);
		const v = {
			...rt,
			platform: "velocity",
			items: [
				{
					...observation,
					status: "loaded" as const,
					evidence: "velocity-loaded",
				},
			],
		};
		expect(runtimeFor(a, { ...inv, platform: "velocity" }, v, now).label).toBe(
			"Registered at startup",
		);
	});
	it("compares exact unique declarations and fingerprints, not filename aliases or releases", () => {
		expect(
			compareArtifact(
				a,
				inv,
				{
					...inv,
					items: [{ ...a, filename: "renamed.jar" }],
				},
				now,
			),
		).toBe("Same artifact");
		expect(
			compareArtifact(
				a,
				inv,
				{
					...inv,
					items: [{ ...a, sha256: "b".repeat(64) }],
				},
				now,
			),
		).toBe("Different bytes · same version");
		expect(
			compareArtifact(
				a,
				inv,
				{ ...inv, items: [{ ...a, name: "different" }] },
				now,
			),
		).toBe("Not found");
		expect(
			compareArtifact(a, inv, { ...inv, complete: false, items: [] }, now),
		).toBe("Scan incomplete");
	});
});

it("withholds controls, comparisons and startup identity on partial or aged inventory", () => {
	expect(inventoryActionable(inv, now)).toBe(true);
	expect(inventoryActionable(inv, now, true)).toBe(false);
	expect(inventoryActionable({ ...inv, complete: false }, now)).toBe(false);
	expect(inventoryActionable({ ...inv, scanned_at: "" }, now)).toBe(false);
	expect(inventoryActionable(inv, now + 120001)).toBe(false);
	expect(compareArtifact(a, inv, { ...inv, scanned_at: s(-120001) }, now)).toBe(
		"Scan aged",
	);
	expect(compareArtifact(a, { ...inv, complete: false }, inv, now)).toBe(
		"Scan incomplete",
	);
	expect(runtimeFor(a, { ...inv, complete: false }, rt, now).label).toBe(
		"Unknown",
	);
	expect(
		advisoryExpired(
			{ ...a.policy, status: "candidate", checked_at: s() },
			now + 900001,
		),
	).toBe(true);
	expect(
		advisoryExpired({ ...a.policy, status: "current", checked_at: s() }, now),
	).toBe(false);
	expect(
		advisoryExpired({ ...a.policy, status: "candidate", checked_at: "" }, now),
	).toBe(true);
});
