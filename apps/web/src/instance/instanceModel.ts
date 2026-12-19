import type { ApiInstanceSummary } from "../contracts";
import type { GaugeState } from "../deck/Gauge";
import { tickSeverity } from "../routes/readings";

export type InstanceSummary = ReturnType<typeof ApiInstanceSummary.parse>;

export type InstanceHeroPlan =
	| {
			mode: "start";
			secondaryLabel: "Console" | "Crash log";
			secondaryHref: string;
			statusHint: string;
	  }
	| {
			mode: "console";
			ctaLabel: "Open console";
			ctaHref: string;
			statusHint: string;
	  }
	| {
			mode: "transition";
			progressLabel: string;
			secondaryLabel: "View log";
			secondaryHref: string;
	  };

export type InstanceHeaderActionPlan =
	| InstanceHeroPlan
	| {
			mode: "active-console";
			badgeLabel: string;
			badgeTone: "online" | "warn";
			secondaryLabel: "Worlds & backups";
			secondaryHref: string;
			statusHint: string;
	  }
	| {
			mode: "console-transition";
			progressLabel: string;
	  }
	| {
			mode: "console-start";
			secondaryLabel: "Worlds & backups";
			secondaryHref: string;
			statusHint: string;
	  }
	| {
			mode: "subview-online";
			secondaryLabel: "Open console";
			secondaryHref: string;
			statusHint: string;
	  };

export type TabLoadPoint = {
	at: number;
	cpuPercent: number | null;
	rssMiB: number | null;
};

export type TabLoadBuffer = {
	pid: number | null;
	startedAt: number | null;
	points: readonly TabLoadPoint[];
};

export type GaugeReadout = {
	displayValue: string;
	gaugePercent: number | null;
	gaugeCenterText?: string;
	gaugeState: GaugeState;
	primaryBasis: string;
	secondaryBasis: string;
	severityLabel: string;
};

export type MetricReadout = {
	displayValue: string | null;
	caption: string;
};

export type EngineTile = {
	key: "TPS" | "MSPT" | "MSPT p95" | "Chunks" | "Entities";
	displayValue: string;
	caption: string;
	severity: "" | "Warning" | "Critical";
};

export type EngineStripModel =
	| {
			mode: "unavailable";
			headline: "Deep metrics unavailable";
			detail: string;
	  }
	| {
			mode: "metrics";
			isStale: boolean;
			staleAgeSeconds: number | null;
			targetTps: number | null;
			tiles: readonly EngineTile[];
	  };

export function isTransitionalStatus(
	status: InstanceSummary["status"],
): boolean {
	return (
		status === "starting" || status === "stopping" || status === "restarting"
	);
}

export function selectInstanceHeroPlan(
	server: Pick<InstanceSummary, "id" | "status" | "pid" | "status_reason">,
): InstanceHeroPlan {
	const base = `/instances/${server.id}`;
	if (isTransitionalStatus(server.status)) {
		const verb =
			server.status === "starting"
				? "Starting process…"
				: server.status === "stopping"
					? "Stopping gracefully…"
					: "Restarting process…";
		return {
			mode: "transition",
			progressLabel: verb,
			secondaryLabel: "View log",
			secondaryHref: `${base}/console`,
		};
	}

	if (
		server.pid === null ||
		server.status === "offline" ||
		server.status === "crashed"
	) {
		return {
			mode: "start",
			secondaryLabel: server.status === "crashed" ? "Crash log" : "Console",
			secondaryHref: `${base}/console`,
			statusHint:
				server.status === "crashed"
					? "Process exited unexpectedly · review crash log or start again."
					: "Process stopped · ready to start.",
		};
	}

	return {
		mode: "console",
		ctaLabel: "Open console",
		ctaHref: `${base}/console`,
		statusHint:
			server.status === "degraded"
				? (server.status_reason ??
					"Process running with degraded telemetry · inspect console or adapter.")
				: "Process running · power transitions require confirmation.",
	};
}

export function describeInstanceSection(section: string): string {
	switch (section) {
		case "":
		case "dashboard":
			return "Dashboard";
		case "console":
			return "Console";
		case "players":
			return "Players";
		case "worlds":
			return "Worlds & backups";
		case "mods":
			return "Mods & files";
		case "settings":
			return "Settings";
		default:
			return section.charAt(0).toUpperCase() + section.slice(1);
	}
}

export function selectInstanceHeaderActions(
	server: Pick<InstanceSummary, "id" | "status" | "pid" | "status_reason">,
	section: string,
): InstanceHeaderActionPlan {
	if (!section || section === "dashboard") {
		return selectInstanceHeroPlan(server);
	}

	const base = `/instances/${server.id}`;
	const heroPlan = selectInstanceHeroPlan(server);

	if (section === "console") {
		if (heroPlan.mode === "transition") {
			return {
				mode: "console-transition",
				progressLabel: heroPlan.progressLabel,
			};
		}
		if (heroPlan.mode === "start") {
			return {
				mode: "console-start",
				secondaryLabel: "Worlds & backups",
				secondaryHref: `${base}/worlds`,
				statusHint: heroPlan.statusHint,
			};
		}
		return {
			mode: "active-console",
			badgeLabel:
				server.status === "degraded" ? "Degraded stream" : "Console active",
			badgeTone: server.status === "degraded" ? "warn" : "online",
			secondaryLabel: "Worlds & backups",
			secondaryHref: `${base}/worlds`,
			statusHint: heroPlan.statusHint,
		};
	}

	if (heroPlan.mode === "start") {
		return {
			...heroPlan,
			secondaryLabel: server.status === "crashed" ? "Crash log" : "Console",
			statusHint:
				section === "worlds" && server.status === "offline"
					? "Offline · ready for consistent backup or world restore."
					: heroPlan.statusHint,
		};
	}

	if (heroPlan.mode === "transition") {
		return heroPlan;
	}

	return {
		mode: "subview-online",
		secondaryLabel: "Open console",
		secondaryHref: `${base}/console`,
		statusHint:
			section === "worlds"
				? "Running · stop the server first to restore a world snapshot."
				: heroPlan.statusHint,
	};
}

export function formatInstanceUptime(
	uptimeSeconds: number,
	alive: boolean,
): MetricReadout {
	if (!alive) {
		return { displayValue: null, caption: "Stopped" };
	}
	const safe = Math.max(0, Math.floor(uptimeSeconds));
	const days = Math.floor(safe / 86400);
	const hours = String(Math.floor(safe / 3600) % 24).padStart(2, "0");
	const mins = String(Math.floor(safe / 60) % 60).padStart(2, "0");
	return {
		displayValue: `${days}d ${hours}h ${mins}m`,
		caption: "Active process uptime",
	};
}

/** Legacy model retained for the original regression suite only. The live UI uses memoryReadout. */
export function describeInstanceMemory(
	resources: InstanceSummary["resources"],
	status: InstanceSummary["status"],
	pid: number | null,
	memorySeverity: string,
): GaugeReadout {
	const heapGiB = (resources.ram_allocated_bytes / 2 ** 30).toFixed(1);
	const transitional = isTransitionalStatus(status);
	const alive = pid !== null;

	if (!alive && !transitional) {
		return {
			displayValue: "—",
			gaugePercent: null,
			gaugeState: "stopped",
			primaryBasis: "Process RSS · Stopped",
			secondaryBasis: `${heapGiB} GiB configured JVM heap`,
			severityLabel: "",
		};
	}

	if (resources.ram_used_bytes === null) {
		return {
			displayValue: "—",
			gaugePercent: null,
			gaugeState: transitional ? "transition" : "unknown",
			primaryBasis: transitional
				? `Process RSS · ${status}…`
				: "Process RSS · Not collected",
			secondaryBasis: `${heapGiB} GiB configured JVM heap`,
			severityLabel: "",
		};
	}

	const rssGiB = resources.ram_used_bytes / 2 ** 30;
	const rawPct =
		resources.ram_allocated_bytes > 0
			? (100 * resources.ram_used_bytes) / resources.ram_allocated_bytes
			: null;
	const clampedPct =
		rawPct === null ? null : Math.max(0, Math.min(100, rawPct));
	const gaugeState: GaugeState =
		memorySeverity === "Critical"
			? "crit"
			: memorySeverity === "Warning"
				? "warn"
				: "nominal";

	return {
		displayValue: `${rssGiB.toFixed(1)} GiB`,
		gaugePercent: clampedPct,
		gaugeCenterText:
			rawPct !== null && rawPct > 100
				? ">100%"
				: clampedPct !== null
					? `${Math.round(clampedPct)}%`
					: undefined,
		gaugeState,
		primaryBasis:
			rawPct !== null && rawPct > 100
				? "Process RSS (includes native/off-heap)"
				: "Process RSS (OS resident memory)",
		secondaryBasis: `${heapGiB} GiB JVM heap limit`,
		severityLabel:
			memorySeverity === "Warning" || memorySeverity === "Critical"
				? memorySeverity
				: "Normal",
	};
}

export function describeInstanceCpu(
	cpuPercent: number | null,
	status: InstanceSummary["status"],
	pid: number | null,
	cores: number | null | undefined,
	sustainedLevel: string,
): GaugeReadout {
	const transitional = isTransitionalStatus(status);
	const alive = pid !== null;
	const coreBasis = cores ? `100% per core · ${cores} cores` : "100% per core";

	if (!alive && !transitional) {
		return {
			displayValue: "—",
			gaugePercent: null,
			gaugeState: "stopped",
			primaryBasis: "Stopped",
			secondaryBasis: coreBasis,
			severityLabel: "",
		};
	}

	if (cpuPercent === null) {
		return {
			displayValue: "—",
			gaugePercent: null,
			gaugeState: transitional ? "transition" : "unknown",
			primaryBasis: transitional ? `${status}…` : "Not collected",
			secondaryBasis: coreBasis,
			severityLabel: "",
		};
	}

	const normalizedPct =
		cores && cores > 0 ? Math.max(0, Math.min(100, cpuPercent / cores)) : null;
	const gaugeState: GaugeState =
		sustainedLevel === "Critical"
			? "crit"
			: sustainedLevel === "Warning"
				? "warn"
				: "nominal";

	return {
		displayValue: `${cpuPercent.toFixed(0)}%`,
		gaugePercent: normalizedPct,
		gaugeState,
		primaryBasis: coreBasis,
		secondaryBasis:
			normalizedPct === null
				? "Host capacity not available"
				: "Share of total CPU capacity",
		severityLabel:
			sustainedLevel === "Warning" || sustainedLevel === "Critical"
				? sustainedLevel
				: "",
	};
}

export function describeInstancePlayers(
	players: InstanceSummary["players"],
	capabilities: InstanceSummary["capabilities"],
	status: InstanceSummary["status"],
	pid: number | null,
): MetricReadout {
	const transitional = isTransitionalStatus(status);
	if (pid === null && !transitional) {
		return { displayValue: null, caption: "Stopped" };
	}
	if (!capabilities.management_protocol) {
		return { displayValue: null, caption: "Needs management protocol" };
	}
	if (players.online === null) {
		return {
			displayValue: null,
			caption: transitional ? `${status}…` : "Not collected",
		};
	}
	return {
		displayValue:
			players.max !== null
				? `${players.online} / ${players.max}`
				: `${players.online}`,
		caption: "Management protocol",
	};
}

export function createEmptyTabLoadBuffer(): TabLoadBuffer {
	return { pid: null, startedAt: null, points: [] };
}

export function appendTabLoadSample(
	prev: TabLoadBuffer,
	input: {
		pid: number | null;
		at: number;
		cpuPercent: number | null;
		ramUsedBytes: number | null;
	},
	maxPoints = 60,
): TabLoadBuffer {
	if (input.pid === null) {
		if (prev.pid === null && prev.points.length === 0) return prev;
		return { pid: null, startedAt: null, points: [] };
	}

	const rssMiB =
		input.ramUsedBytes === null ? null : input.ramUsedBytes / 1048576;
	const base: TabLoadBuffer =
		prev.pid !== input.pid
			? { pid: input.pid, startedAt: input.at, points: [] }
			: prev;

	if (!input.at || !Number.isFinite(input.at)) return base;

	const last = base.points.at(-1);
	if (
		last &&
		input.at - last.at < 1000 &&
		input.cpuPercent !== null &&
		last.cpuPercent !== null
	) {
		return base;
	}
	if (last && input.at <= last.at) {
		return base;
	}

	const nextPoint: TabLoadPoint = {
		at: input.at,
		cpuPercent: input.cpuPercent,
		rssMiB,
	};
	const points = [...base.points.slice(-(maxPoints - 1)), nextPoint];
	return {
		pid: input.pid,
		startedAt: base.startedAt ?? points[0]?.at ?? input.at,
		points,
	};
}

export function describeEngineStrip(
	server: Pick<InstanceSummary, "pid" | "capabilities" | "game_metrics">,
	staleSnapshot:
		| {
				pid: number | null;
				at: number;
				metrics: InstanceSummary["game_metrics"];
		  }
		| undefined,
	sampledAt: number,
): EngineStripModel {
	const alive = server.pid !== null;
	if (!server.capabilities.deep_metrics_adapter && !staleSnapshot) {
		return {
			mode: "unavailable",
			headline: "Deep metrics unavailable",
			detail: alive
				? "No adapter heartbeat · server operates normally without optional mc-adapter."
				: "Start the server to collect metrics.",
		};
	}

	const isStale = Boolean(staleSnapshot);
	const staleAgeSeconds = staleSnapshot
		? Math.max(0, Math.floor((sampledAt - staleSnapshot.at) / 1000))
		: null;
	const values = staleSnapshot?.metrics ?? server.game_metrics;
	const targetTps = values.configured_tick_rate || null;

	const rawEntries: readonly [EngineTile["key"], number | null][] = [
		["TPS", values.tps],
		["MSPT", values.mspt_avg],
		["MSPT p95", values.mspt_p95],
		["Chunks", values.loaded_chunks],
		["Entities", values.entity_count],
	];

	const tiles: EngineTile[] = rawEntries.map(([key, n]) => {
		const severity = isStale ? "" : tickSeverity(key, n, targetTps);
		const displayValue =
			n === null
				? "—"
				: key.startsWith("MSPT")
					? `${n.toFixed(1)} ms`
					: key === "TPS"
						? n.toFixed(1)
						: String(n);
		const caption =
			n === null
				? "Not collected"
				: isStale
					? "Retained sample"
					: key === "Chunks" || key === "Entities"
						? "Collected"
						: !targetTps
							? "Target unknown"
							: severity || "Nominal";
		return { key, displayValue, caption, severity };
	});

	return {
		mode: "metrics",
		isStale,
		staleAgeSeconds,
		targetTps,
		tiles,
	};
}
