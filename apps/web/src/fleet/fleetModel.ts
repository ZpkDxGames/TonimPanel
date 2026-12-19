import type { ApiInstanceSummary } from "../contracts";

export type FleetServer = ReturnType<typeof ApiInstanceSummary.parse>;
export type FleetStatus = FleetServer["status"];

export const STATUS_ORDER: readonly FleetStatus[] = [
	"crashed",
	"degraded",
	"starting",
	"stopping",
	"restarting",
	"online",
	"offline",
] as const;

export type StateCounts = Record<FleetStatus, number>;

export type HeroActionPlan =
	| { kind: "none" }
	| { kind: "retry"; label: "Retry" }
	| {
			kind: "start";
			instanceId: string;
			instanceName: string;
			label: string;
			logHref: string;
	  }
	| {
			kind: "inspect";
			instanceId: string;
			instanceName: string;
			label: string;
			href: string;
	  }
	| {
			kind: "console";
			instanceId: string;
			instanceName: string;
			label: string;
			href: string;
	  }
	| { kind: "new"; label: "+ New Instance" };

export type FleetHeroModel = {
	headline: string;
	detail: string;
	tone: "normal" | "warn" | "crit" | "idle";
	action: HeroActionPlan;
	attentionQueue: FleetServer[];
};

export function countByStatus(servers: readonly FleetServer[]): StateCounts {
	const counts: StateCounts = {
		offline: 0,
		starting: 0,
		online: 0,
		degraded: 0,
		stopping: 0,
		restarting: 0,
		crashed: 0,
	};
	for (const s of servers) {
		counts[s.status] += 1;
	}
	return counts;
}

export function formatStateLegend(counts: StateCounts, total: number): string {
	if (total === 0) return "0 registered instances";
	const parts: string[] = [];
	const transitional = counts.starting + counts.stopping + counts.restarting;
	if (counts.online > 0) parts.push(`${counts.online} online`);
	if (counts.crashed > 0) parts.push(`${counts.crashed} crashed`);
	if (counts.degraded > 0) parts.push(`${counts.degraded} degraded`);
	if (transitional > 0) parts.push(`${transitional} transitioning`);
	if (counts.offline > 0) parts.push(`${counts.offline} stopped`);
	return parts.join(" · ");
}

export function formatCrashDetail(server: FleetServer, nowMs: number): string {
	const parts: string[] = [];
	const crash = server.last_crash;
	if (crash) {
		if (crash.exit_code !== null) parts.push(`Exit ${crash.exit_code}`);
		if (crash.signal) parts.push(`Signal ${crash.signal}`);
		const at = Date.parse(crash.crashed_at);
		if (Number.isFinite(at)) {
			parts.push(formatRelativeAge(Math.max(0, nowMs - at)));
		}
	} else if (server.status_reason) {
		parts.push(server.status_reason);
	}
	return parts.join(" · ") || "Process exited unexpectedly";
}

export function formatRelativeAge(ageMs: number): string {
	const sec = Math.max(0, Math.floor(ageMs / 1000));
	if (sec < 60) return `${sec}s ago`;
	const min = Math.floor(sec / 60);
	if (min < 60) return `${min}m ago`;
	const hr = Math.floor(min / 60);
	if (hr < 48) return `${hr}h ago`;
	return `${Math.floor(hr / 24)}d ago`;
}

export function selectFleetHero(opts: {
	servers: readonly FleetServer[] | undefined;
	isLoading: boolean;
	isErrorWithoutData: boolean;
	recentInstanceId: string | null;
	nowMs: number;
}): FleetHeroModel {
	const { servers, isLoading, isErrorWithoutData, recentInstanceId, nowMs } =
		opts;

	if (isLoading && !servers) {
		return {
			headline: "Reading fleet…",
			detail: "Checking registered instances and runtime processes.",
			tone: "idle",
			action: { kind: "none" },
			attentionQueue: [],
		};
	}

	if (isErrorWithoutData || !servers) {
		return {
			headline: "Fleet state unavailable",
			detail: "Check daemon configuration and session, then retry.",
			tone: "crit",
			action: { kind: "retry", label: "Retry" },
			attentionQueue: [],
		};
	}

	if (servers.length === 0) {
		return {
			headline: "No instances yet",
			detail: "Create a Java instance to provision a fresh confined directory.",
			tone: "idle",
			action: { kind: "new", label: "+ New Instance" },
			attentionQueue: [],
		};
	}

	const crashed = [...servers]
		.filter((s) => s.status === "crashed")
		.sort((a, b) => {
			const ta = a.last_crash ? Date.parse(a.last_crash.crashed_at) : 0;
			const tb = b.last_crash ? Date.parse(b.last_crash.crashed_at) : 0;
			return (
				(Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0) ||
				a.name.localeCompare(b.name)
			);
		});

	const degraded = [...servers]
		.filter((s) => s.status === "degraded")
		.sort((a, b) => a.name.localeCompare(b.name));

	const attentionQueue = [...crashed, ...degraded];

	const primaryCrash = crashed[0];
	if (primaryCrash) {
		const headline =
			crashed.length === 1
				? `${primaryCrash.name} crashed`
				: `${crashed.length} instances crashed`;
		const prefix =
			crashed.length > 1
				? `${primaryCrash.name} · `
				: `1 of ${servers.length} · `;
		return {
			headline,
			detail: `${prefix}${formatCrashDetail(primaryCrash, nowMs)}`,
			tone: "crit",
			action: {
				kind: "start",
				instanceId: primaryCrash.id,
				instanceName: primaryCrash.name,
				label: `Start ${primaryCrash.name}`,
				logHref: `/instances/${primaryCrash.id}/console`,
			},
			attentionQueue,
		};
	}

	const primaryDegraded = degraded[0];
	if (primaryDegraded) {
		const headline =
			degraded.length === 1
				? `${primaryDegraded.name} is degraded`
				: `${degraded.length} instances degraded`;
		const reason =
			primaryDegraded.status_reason ||
			(!primaryDegraded.capabilities.deep_metrics_adapter
				? "Deep metrics adapter offline or unconfigured"
				: "Health signal degraded");
		return {
			headline,
			detail: `${primaryDegraded.name} · ${reason}`,
			tone: "warn",
			action: {
				kind: "inspect",
				instanceId: primaryDegraded.id,
				instanceName: primaryDegraded.name,
				label: `Inspect ${primaryDegraded.name}`,
				href: `/instances/${primaryDegraded.id}`,
			},
			attentionQueue,
		};
	}

	const transitional = servers.find((s) =>
		["starting", "stopping", "restarting"].includes(s.status),
	);
	if (transitional) {
		return {
			headline: `${transitional.name} is ${transitional.status}`,
			detail: "Lifecycle transition in progress on the host.",
			tone: "warn",
			action: { kind: "none" },
			attentionQueue: [],
		};
	}

	const counts = countByStatus(servers);
	if (counts.offline === servers.length) {
		return {
			headline:
				servers.length === 1
					? "Instance stopped"
					: `All ${servers.length} instances stopped`,
			detail:
				"No running JVM processes. Start an instance below or provision a new one.",
			tone: "idle",
			action: { kind: "new", label: "+ New Instance" },
			attentionQueue: [],
		};
	}

	const headline =
		counts.online === servers.length
			? servers.length === 1
				? `${servers[0]?.name ?? "Instance"} online`
				: `All ${servers.length} instances online`
			: `${counts.online} online · ${counts.offline} stopped`;

	const recentOnline = recentInstanceId
		? servers.find((s) => s.id === recentInstanceId && s.status === "online")
		: undefined;

	const action: HeroActionPlan = recentOnline
		? {
				kind: "console",
				instanceId: recentOnline.id,
				instanceName: recentOnline.name,
				label: `Open console · ${recentOnline.name}`,
				href: `/instances/${recentOnline.id}/console`,
			}
		: { kind: "new", label: "+ New Instance" };

	return {
		headline,
		detail: `${servers.length} registered on this host · all running checks nominal.`,
		tone: "normal",
		action,
		attentionQueue: [],
	};
}

export type HeapSummary = {
	runningAllocatedBytes: number;
	runningCount: number;
	anyHeadroomWarning: boolean;
};

export function summarizeRunningHeap(
	servers: readonly FleetServer[],
): HeapSummary {
	let runningAllocatedBytes = 0;
	let runningCount = 0;
	let anyHeadroomWarning = false;
	for (const s of servers) {
		if (s.headroom_warning) anyHeadroomWarning = true;
		if (s.pid !== null) {
			runningAllocatedBytes += s.resources.ram_allocated_bytes;
			runningCount += 1;
		}
	}
	return { runningAllocatedBytes, runningCount, anyHeadroomWarning };
}

export type PlayersSummary = {
	value: number | null;
	caption: string;
};

export function summarizeFleetPlayers(
	servers: readonly FleetServer[],
	wsTotalPlayers: number | null | undefined,
): PlayersSummary {
	const active = servers.filter(
		(s) => s.status === "online" || s.status === "degraded",
	);
	if (active.length === 0) {
		return { value: null, caption: "No active instances" };
	}
	const reporting = active.filter((s) => s.players.online !== null);
	if (wsTotalPlayers != null && reporting.length === active.length) {
		return {
			value: wsTotalPlayers,
			caption: `Across ${active.length} active`,
		};
	}
	if (reporting.length === active.length) {
		const sum = reporting.reduce((acc, s) => acc + (s.players.online ?? 0), 0);
		return {
			value: sum,
			caption: `${reporting.length} of ${active.length} reporting`,
		};
	}
	if (wsTotalPlayers != null) {
		return {
			value: wsTotalPlayers,
			caption: `${reporting.length} of ${active.length} reporting`,
		};
	}
	return {
		value: null,
		caption: `${reporting.length} of ${active.length} reporting`,
	};
}

export function orderFleet(
	list: readonly FleetServer[],
	pins: readonly string[],
	sort: "name" | "status" = "status",
) {
	const pinned = new Set(pins);
	return [...list].sort((a, b) => {
		if (sort === "status") {
			const priority =
				STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status);
			if (priority) return priority;
			const pin = Number(pinned.has(b.id)) - Number(pinned.has(a.id));
			if (pin) return pin;
		}
		return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
	});
}
// Freeze identity and order only. Status, measurements and guards always use the latest response.
export function keepOrder(
	rows: readonly FleetServer[],
	held: readonly string[] | null,
) {
	if (!held) return rows;
	const byId = new Map(rows.map((row) => [row.id, row]));
	return held
		.flatMap((id) => {
			const row = byId.get(id);
			if (!row) return [];
			byId.delete(id);
			return [row];
		})
		.concat([...byId.values()]);
}
export function gib(n: number | null | undefined) {
	return n == null ? "—" : `${(n / 2 ** 30).toFixed(1)} GiB`;
}
