import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
// MobileIncidentSummary never mounts Modal. Keep unrelated browser-only skin code out of the Node renderer.
vi.mock("./UI", () => ({ Modal: () => null }));
import { MobileIncidentSummary } from "./IncidentDesk";
import type { Snapshot } from "./fixtures";
import type { Incident, Phase } from "./incidents";

const observation = (phase: Phase): Incident => ({
	key: "vps:cpu",
	scope: "vps",
	label: "Host CPU pressure",
	phase,
	onset: 1,
	at: 2,
	since: 1,
	severity: "Warning",
	evidence: "Synthetic observation",
	established: phase !== "Pending",
	observed: phase === "Unconfirmed" ? null : 91,
});
const render = (phases: Phase[]) => {
	const data: Snapshot = {
		authoritative: true,
		updatedAt: 2,
		servers: [],
		history: [],
		events: [],
		logs: [],
		players: [],
		backups: [],
		host: { cpu: 0, memory: 0, disk: 0, network: 0 },
		incidents: phases.map(observation),
	};
	return renderToStaticMarkup(
		<MobileIncidentSummary data={data} instances={[]} />,
	);
};
describe("Atlas compact incident evidence", () => {
	it.each([
		["Active", "1 active signal", "active"],
		["Recovering", "1 recovering signal", "recovering"],
		["Unconfirmed", "1 unconfirmed signal", "unconfirmed"],
		["Pending", "1 signal being observed", "pending"],
	] as const)("names %s without confusing incident phases", (phase, label, kind) => {
		const html = render([phase]);
		expect(html).toContain(label);
		expect(html).toContain('data-signal="' + kind + '"');
		expect(html).toContain("Coverage incomplete");
		expect(html).not.toContain("No open incidents");
		if (phase !== "Recovering") expect(html).not.toContain("recovering signal");
	});
	it("does not claim current recovery or healthy state for resolved history without fresh coverage", () => {
		const html = render(["Resolved"]);
		expect(html).toContain("Awaiting live evidence");
		expect(html).not.toContain("recovering signal");
		expect(html).not.toContain("No open incidents");
	});
	it("gives active and unconfirmed evidence precedence over other open observations", () => {
		expect(
			render(["Pending", "Recovering", "Unconfirmed", "Active"]),
		).toContain("1 active signal");
		expect(render(["Pending", "Recovering", "Unconfirmed"])).toContain(
			"1 unconfirmed signal",
		);
	});
});

import { IncidentDesk, incidentCoverage } from "./IncidentDesk";
import { selectableAtlasInstances } from "./atlas-topology";
import type { SampledInstance } from "./model";

const healthyPaper = (id: string): SampledInstance => ({
	id,
	name: "Synthetic Paper",
	software: "Paper",
	version: "26.4.1",
	state: "online",
	players: 0,
	capacity: 20,
	cpu: 0,
	memory: 1.5,
	tps: 20,
	ping: null,
	disk: 2,
	proxy: false,
	diskCapacity: 100,
	freeDisk: 80,
	allocated: 4,
	mspt: 0,
	uptimeSeconds: 600,
});
const fullEvidence: Snapshot = {
	authoritative: true,
	updatedAt: 1000,
	servers: [],
	history: [],
	events: [],
	logs: [],
	players: [],
	backups: [],
	host: { cpu: 0, memory: 1, disk: 2, network: 0 },
	observedSignals: ["vps:cpu", "vps:ram", "vps:disk", "known:tps"],
	hostData: {
		rows: [
			{
				at: 1000,
				cpu: 0,
				memory: 1,
				disk: 2,
				load: 0,
				networkRx: 0,
				networkTx: 0,
				diskRead: 0,
				diskWrite: 0,
				players: 0,
			},
		],
		hostname: "fixture",
		vcpus: 4,
		ramGiB: 24,
		availableRamGiB: 23,
		diskGiB: 100,
		freeDiskGiB: 98,
		swapGiB: null,
		uptimeSeconds: 600,
		stale: false,
	},
};
describe("Atlas inventory coverage qualification", () => {
	it.each([
		[
			healthyPaper("known"),
			healthyPaper("duplicate"),
			healthyPaper("duplicate"),
		],
		[healthyPaper("known"), healthyPaper("Bad/ID")],
	])("does not confirm all-clear when required inventory identities were rejected", (...inventory) => {
		const all = inventory.flat();
		const valid = selectableAtlasInstances(all);
		const identityIncomplete = valid.length !== all.length;
		expect(valid.map((s) => s.id)).toEqual(["known"]);
		expect(incidentCoverage(fullEvidence, valid).complete).toBe(true);
		expect(
			incidentCoverage(fullEvidence, valid, identityIncomplete).complete,
		).toBe(false);
		const mobile = renderToStaticMarkup(
			<MobileIncidentSummary
				data={fullEvidence}
				instances={valid}
				identityIncomplete={identityIncomplete}
			/>,
		);
		const desk = renderToStaticMarkup(
			<IncidentDesk
				data={fullEvidence}
				instances={valid}
				identityIncomplete={identityIncomplete}
				compact
			/>,
		);
		expect(mobile).toContain("Identity coverage incomplete");
		expect(desk).toContain('data-evidence="pending"');
		expect(desk).toContain("Identity coverage incomplete");
		expect(mobile + desk).not.toContain("No open incidents");
	});
	it("preserves inspectable exact-ID active evidence while qualifying omitted identity coverage", () => {
		const valid = [healthyPaper("known")];
		const data: Snapshot = {
			...fullEvidence,
			incidents: [
				{
					...observation("Active"),
					key: "known:tps",
					scope: "known",
					label: "Known tick alert",
				},
				{
					...observation("Active"),
					key: "duplicate:tps",
					scope: "duplicate",
					label: "Ambiguous tick alert",
				},
			],
		};
		const html = renderToStaticMarkup(
			<IncidentDesk data={data} instances={valid} identityIncomplete compact />,
		);
		expect(html).toContain("Known tick alert");
		expect(html).not.toContain("Ambiguous tick alert");
		expect(html).toContain("Identity coverage incomplete");
		expect(html).toContain("1 active");
	});
});
