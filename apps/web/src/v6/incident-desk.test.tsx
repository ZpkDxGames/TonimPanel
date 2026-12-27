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
