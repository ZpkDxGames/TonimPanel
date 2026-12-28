import type { SampledInstance } from "./model";

export type AtlasMode = "map" | "list";
export type AtlasRoutingMap = Readonly<Record<string, readonly string[]>>;
export type AtlasViewState = {
	selectedId?: string;
	mode: AtlasMode;
	routing: AtlasRoutingMap;
};

const idPattern = /^[a-z0-9][a-z0-9_-]{0,62}$/;
const maxProxies = 64;
const maxEdges = 256;

function blank(): Record<string, string[]> {
	return Object.create(null) as Record<string, string[]>;
}
export function emptyAtlasView(): AtlasViewState {
	return { mode: "map", routing: blank() };
}

/** Structural check only; this does NOT establish a route or imply inventory freshness. */
function readRouting(value: unknown): AtlasRoutingMap | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	const proto = Object.getPrototypeOf(value);
	if (proto !== null && proto !== Object.prototype) return null;
	const keys = Object.keys(value);
	if (keys.length > maxProxies) return null;
	const result = blank();
	let total = 0;
	for (const key of keys) {
		if (!idPattern.test(key)) return null;
		const descriptor = Object.getOwnPropertyDescriptor(value, key);
		if (
			!descriptor ||
			!("value" in descriptor) ||
			!Array.isArray(descriptor.value)
		)
			return null;
		const children = descriptor.value as unknown[];
		total += children.length;
		if (total > maxEdges) return null;
		const ids: string[] = [];
		for (let i = 0; i < children.length; i++) {
			const item = Object.getOwnPropertyDescriptor(children, String(i));
			if (
				!item ||
				!("value" in item) ||
				typeof item.value !== "string" ||
				!idPattern.test(item.value)
			)
				return null;
			ids.push(item.value);
		}
		if (ids.length) result[key] = ids;
	}
	return result;
}
export function parseAtlasRouting(value: unknown): AtlasRoutingMap {
	return readRouting(value) ?? blank();
}

export type AtlasRole = "proxy" | "java" | "bedrock" | "other";
export function atlasRole(s: SampledInstance): AtlasRole {
	const kind = s.software.toLowerCase();
	if (s.bedrock || kind === "bedrock" || kind === "bds") return "bedrock";
	if (s.proxy && kind === "velocity") return "proxy";
	if (!s.proxy && ["paper", "vanilla", "fabric", "neoforge"].includes(kind))
		return "java";
	return "other";
}

export type AtlasGroup = { proxy: SampledInstance; targets: SampledInstance[] };
export type AtlasTopologyModel = {
	proxies: AtlasGroup[];
	unassigned: SampledInstance[];
	bedrock: SampledInstance[];
	other: SampledInstance[];
	ignoredInstances: number;
	rejectedEdges: number;
	deferredEdges: number;
	edgeCount: number;
	/** Just the edges with exact, unique, eligible current identities. */
	currentRouting: AtlasRoutingMap;
	stale: boolean;
};

export function selectableAtlasInstances(
	instances: readonly SampledInstance[],
): SampledInstance[] {
	const active = instances.filter((s) => !s.deleted);
	const counts = new Map<string, number>();
	for (const s of active) counts.set(s.id, (counts.get(s.id) ?? 0) + 1);
	return active.filter((s) => idPattern.test(s.id) && counts.get(s.id) === 1);
}

/** No server address, filename, display name, port, or assumed default proxy participates. */
export function buildAtlasTopology(
	instances: readonly SampledInstance[],
	routing: AtlasRoutingMap,
): AtlasTopologyModel {
	const active = instances.filter((s) => !s.deleted);
	const valid = selectableAtlasInstances(active);
	const byId = new Map(valid.map((s) => [s.id, s]));
	const proxies = valid
		.filter((s) => atlasRole(s) === "proxy")
		.map((proxy) => ({ proxy, targets: [] as SampledInstance[] }));
	const worlds = valid.filter((s) => atlasRole(s) === "java");
	const proxyGroups = new Map(proxies.map((g) => [g.proxy.id, g]));
	const incoming = new Map<string, number>();
	const config = readRouting(routing);
	let rejectedEdges = config ? 0 : 1;
	let deferredEdges = 0;
	const candidate = config ?? blank();
	// Even a conflict involving a missing/invalid source is not resolved by guessing.
	for (const targets of Object.values(candidate)) {
		for (const target of targets)
			incoming.set(target, (incoming.get(target) ?? 0) + 1);
	}
	const currentRouting = blank();
	const assigned = new Set<string>();
	for (const [proxyId, targetIds] of Object.entries(candidate)) {
		const group = proxyGroups.get(proxyId);
		for (const targetId of targetIds) {
			const target = byId.get(targetId);
			if (
				!group ||
				!target ||
				atlasRole(target) !== "java" ||
				incoming.get(targetId) !== 1 ||
				proxyId === targetId
			) {
				rejectedEdges++;
				continue;
			}
			if (group.proxy.telemetryStale || target.telemetryStale) {
				deferredEdges++;
				continue;
			}
			group.targets.push(target);
			assigned.add(targetId);
			currentRouting[proxyId] ??= [];
			currentRouting[proxyId]?.push(targetId);
		}
	}
	return {
		proxies,
		unassigned: worlds.filter((s) => !assigned.has(s.id)),
		bedrock: valid.filter((s) => atlasRole(s) === "bedrock"),
		other: valid.filter((s) => atlasRole(s) === "other"),
		ignoredInstances: active.length - valid.length,
		rejectedEdges,
		deferredEdges,
		edgeCount: assigned.size,
		currentRouting,
		stale: valid.some((s) => s.telemetryStale === true),
	};
}

/** Assign one backend to a single explicitly chosen proxy, or remove its assignment. */
export function setAtlasAssignment(
	routing: AtlasRoutingMap,
	backendId: string,
	proxyId: string,
): AtlasRoutingMap {
	if (
		!idPattern.test(backendId) ||
		(proxyId !== "" && !idPattern.test(proxyId))
	)
		return parseAtlasRouting(routing);
	const next = blank();
	for (const [source, targets] of Object.entries(parseAtlasRouting(routing))) {
		const retained = targets.filter((id) => id !== backendId);
		if (retained.length) next[source] = retained;
	}
	if (proxyId !== "" && proxyId !== backendId) {
		next[proxyId] ??= [];
		next[proxyId]?.push(backendId);
	}
	return parseAtlasRouting(next);
}
