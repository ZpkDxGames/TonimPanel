import { describe, expect, it } from "vitest";
import {
	countByStatus,
	type FleetServer,
	formatStateLegend,
	selectFleetHero,
	summarizeFleetPlayers,
	summarizeRunningHeap,
} from "./fleetModel";

function makeServer(overrides: Partial<FleetServer> = {}): FleetServer {
	return {
		id: "survival",
		name: "Survival",
		edition: "java",
		software: "paper",
		version: "1.21.11",
		runtime_driver: "local_process",
		status: "online",
		status_reason: null,
		exposure: "public",
		address: "127.0.0.1:25565",
		uptime_seconds: 3600,
		players: { online: 4, max: 20 },
		resources: {
			cpu_percent: 14.2,
			ram_used_bytes: 2147483648,
			ram_allocated_bytes: 4294967296,
		},
		capabilities: {
			management_protocol: true,
			deep_metrics_adapter: false,
		},
		game_metrics: {
			tps: null,
			mspt_avg: null,
			configured_tick_rate: 20,
			mspt_p95: null,
			loaded_chunks: null,
			entity_count: null,
		},
		last_crash: null,
		pid: 1234,
		headroom_warning: false,
		...overrides,
	};
}

describe("fleetModel", () => {
	const fixedNow = Date.parse("2026-12-14T14:00:00Z");

	it("prioritizes most recent crashed instance for hero Start action", () => {
		const older = makeServer({
			id: "older",
			name: "Older",
			status: "crashed",
			pid: null,
			last_crash: {
				crashed_at: "2026-12-14T13:40:00Z",
				exit_code: 1,
				signal: null,
				lines: ["boom"],
			},
		});
		const newer = makeServer({
			id: "valley",
			name: "Valley",
			status: "crashed",
			pid: null,
			last_crash: {
				crashed_at: "2026-12-14T13:57:00Z",
				exit_code: 42,
				signal: null,
				lines: ["fatal"],
			},
		});
		const hero = selectFleetHero({
			servers: [older, newer, makeServer()],
			isLoading: false,
			isErrorWithoutData: false,
			recentInstanceId: "survival",
			nowMs: fixedNow,
		});
		expect(hero.headline).toBe("2 instances crashed");
		expect(hero.tone).toBe("crit");
		expect(hero.action).toEqual({
			kind: "start",
			instanceId: "valley",
			instanceName: "Valley",
			label: "Start Valley",
			logHref: "/instances/valley/console",
		});
		expect(hero.detail).toContain("Exit 42");
		expect(hero.detail).toContain("3m ago");
	});

	it("selects Inspect when degraded and no instance is crashed", () => {
		const quarry = makeServer({
			id: "quarry",
			name: "Quarry",
			status: "degraded",
			status_reason: "Management protocol disconnected",
		});
		const hero = selectFleetHero({
			servers: [makeServer(), quarry],
			isLoading: false,
			isErrorWithoutData: false,
			recentInstanceId: null,
			nowMs: fixedNow,
		});
		expect(hero.headline).toBe("Quarry is degraded");
		expect(hero.action).toEqual({
			kind: "inspect",
			instanceId: "quarry",
			instanceName: "Quarry",
			label: "Inspect Quarry",
			href: "/instances/quarry",
		});
	});

	it("suppresses filled hero action when all instances are stopped so + New Instance owns CTA", () => {
		const stopped = makeServer({
			id: "towny",
			name: "Towny",
			status: "offline",
			pid: null,
		});
		const hero = selectFleetHero({
			servers: [stopped],
			isLoading: false,
			isErrorWithoutData: false,
			recentInstanceId: "towny",
			nowMs: fixedNow,
		});
		expect(hero.headline).toBe("Instance stopped");
		expect(hero.action).toEqual({ kind: "new", label: "+ New Instance" });
	});

	it("offers Open console for matching recent online instance when healthy, else + New Instance", () => {
		const srv = makeServer({ id: "smp", name: "Survival SMP" });
		const withRecent = selectFleetHero({
			servers: [srv],
			isLoading: false,
			isErrorWithoutData: false,
			recentInstanceId: "smp",
			nowMs: fixedNow,
		});
		expect(withRecent.action.kind).toBe("console");

		const withoutRecent = selectFleetHero({
			servers: [srv],
			isLoading: false,
			isErrorWithoutData: false,
			recentInstanceId: "other",
			nowMs: fixedNow,
		});
		expect(withoutRecent.action).toEqual({
			kind: "new",
			label: "+ New Instance",
		});
	});

	it("sums configured heap only for running instances (pid !== null)", () => {
		const running = makeServer({
			pid: 1001,
			resources: {
				cpu_percent: 10,
				ram_used_bytes: 1073741824,
				ram_allocated_bytes: 4294967296,
			},
		});
		const stopped = makeServer({
			id: "towny",
			status: "offline",
			pid: null,
			headroom_warning: true,
			resources: {
				cpu_percent: null,
				ram_used_bytes: null,
				ram_allocated_bytes: 8589934592,
			},
		});
		const heap = summarizeRunningHeap([running, stopped]);
		expect(heap.runningAllocatedBytes).toBe(4294967296);
		expect(heap.runningCount).toBe(1);
		expect(heap.anyHeadroomWarning).toBe(true);
	});

	it("never fabricates 0 players when an active instance does not report player count", () => {
		const s1 = makeServer({ players: { online: 4, max: 20 } });
		const s2 = makeServer({
			id: "lobby",
			players: { online: null, max: null },
		});
		const partial = summarizeFleetPlayers([s1, s2], null);
		expect(partial.value).toBeNull();
		expect(partial.caption).toBe("1 of 2 reporting");

		const complete = summarizeFleetPlayers(
			[s1, makeServer({ id: "lobby", players: { online: 3, max: 50 } })],
			null,
		);
		expect(complete.value).toBe(7);
		expect(complete.caption).toBe("2 of 2 reporting");
	});

	it("formats state counts legend truthfully", () => {
		const counts = countByStatus([
			makeServer({ status: "online" }),
			makeServer({ id: "b", status: "crashed", pid: null }),
			makeServer({ id: "c", status: "offline", pid: null }),
		]);
		expect(formatStateLegend(counts, 3)).toBe(
			"1 online · 1 crashed · 1 stopped",
		);
	});
});
