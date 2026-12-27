import { z } from "zod";
const digest = z
	.string()
	.regex(/^[0-9a-f]{64}$/)
	.or(z.literal(""));
const stamp = z.string().datetime({ offset: true }).or(z.literal(""));
const safeText = z.string().max(512);
const release = z
	.object({
		id: safeText,
		version: safeText,
		date: stamp,
		channel: z.enum(["release", "beta", "alpha"]),
		notes: z.string().max(65536),
		sha512: z.string().regex(/^[0-9a-f]{128}$/),
		filename: safeText,
		dependencies: z
			.array(
				z.object({
					project_id: safeText,
					version_id: safeText,
					type: safeText,
				}),
			)
			.max(256),
	})
	.strict();
export const Advice = z
	.object({
		status: z.enum([
			"disabled",
			"unmapped",
			"pinned",
			"unsupported",
			"unknown",
			"current",
			"candidate",
			"unavailable",
			"ready",
		]),
		reason: safeText,
		checked_at: stamp,
		provider: safeText,
		project_id: safeText,
		release: release.nullable(),
	})
	.strict();
export const Artifact = z
	.object({
		filename: safeText,
		name: safeText,
		version: safeText,
		format: z.enum([
			"bukkit",
			"paper",
			"velocity",
			"fabric",
			"neoforge",
			"unknown",
			"launcher",
		]),
		disk_state: z.enum(["installed", "disabled"]),
		bytes: z.number().int().nonnegative(),
		modified_at: stamp,
		sha256: digest,
		provenance: safeText,
		metadata_status: z.enum(["read", "unknown", "invalid"]),
		reason: safeText,
		dependencies: z
			.array(z.object({ name: safeText, required: z.boolean() }))
			.max(256),
		policy: Advice,
	})
	.strict();
export const PluginInventory = z
	.object({
		folder: z.enum(["plugins", "mods"]),
		scanned_at: stamp,
		complete: z.boolean(),
		reason: safeText,
		restart_required: z.boolean(),
		platform: safeText,
		minecraft_target: safeText,
		items: z.array(Artifact).max(257),
	})
	.strict();
export const PluginRuntime = z
	.object({
		platform: safeText,
		state: z.enum(["offline", "starting", "observed", "unknown"]),
		generation: safeText,
		started_at: stamp.nullable(),
		completed_at: stamp.nullable(),
		sampled_at: stamp,
		truncated: z.boolean(),
		items: z
			.array(
				z.object({
					name: safeText,
					version: safeText,
					status: z.enum(["loaded", "failed", "unknown"]),
					observed_at: stamp,
					evidence: safeText,
				}),
			)
			.max(512),
	})
	.strict();
export type Artifact = z.infer<typeof Artifact>;
export type Inventory = z.infer<typeof PluginInventory>;
export type Runtime = z.infer<typeof PluginRuntime>;
export type Advisory = z.infer<typeof Advice>;
export type RuntimeLabel =
	| "Unknown"
	| "Failed at startup"
	| "Registered at startup"
	| "Pending restart"
	| "Not running";
export const pluginInventoryMaxAge = 120_000;
export function inventoryFresh(
	inv: Inventory | undefined,
	now: number,
): boolean {
	const at = Date.parse(inv?.scanned_at ?? "");
	return Number.isFinite(at) && Math.abs(now - at) <= pluginInventoryMaxAge;
}
export function inventoryActionable(
	inv: Inventory | undefined,
	now: number,
	fetching = false,
): boolean {
	return !!inv?.complete && !fetching && inventoryFresh(inv, now);
}
export function advisoryExpired(
	advice: Advisory | undefined,
	now: number,
): boolean {
	if (!advice || !["candidate", "current"].includes(advice.status))
		return false;
	const at = Date.parse(advice.checked_at);
	return !Number.isFinite(at) || Math.abs(now - at) > 15 * 60_000;
}
export function runtimeFor(
	a: Artifact,
	inv: Inventory,
	runtime: Runtime | undefined,
	now: number,
): { label: RuntimeLabel; detail: string; at?: string } {
	const r = runtime;
	if (
		!r ||
		!r.sampled_at ||
		Math.abs(now - Date.parse(r.sampled_at)) > 15_000 ||
		!inventoryFresh(inv, now)
	)
		return {
			label: "Unknown",
			detail: "A fresh runtime observation is unavailable.",
		};
	if (!inv.complete)
		return {
			label: "Unknown",
			detail: "Incomplete artifact scan; matching identity is not established.",
		};
	if (r.state === "offline")
		return {
			label: "Not running",
			detail: "The instance has no active supervised process.",
		};
	if (
		r.platform.toLowerCase() !== inv.platform.toLowerCase() ||
		!r.generation ||
		!r.started_at ||
		r.truncated
	)
		return {
			label: "Unknown",
			detail: "Incomplete or unavailable current-launch evidence.",
		};
	if (Date.parse(inv.scanned_at) < Date.parse(r.started_at))
		return {
			label: "Unknown",
			detail:
				"The runtime launched after this artifact scan. Refresh inventory.",
		};
	if (
		inv.restart_required ||
		Date.parse(a.modified_at) > Date.parse(r.started_at)
	)
		return {
			label: "Pending restart",
			detail:
				"The instance or this artifact changed after launch. Old startup evidence cannot confirm the current bytes.",
		};
	if (
		a.metadata_status !== "read" ||
		!a.sha256 ||
		!a.name ||
		!a.version ||
		!a.modified_at
	)
		return {
			label: "Unknown",
			detail: "The artifact has no unique verified declaration and digest.",
		};
	const same = inv.items.filter(
		(x) =>
			x.name === a.name && x.version === a.version && x.format !== "launcher",
	);
	const found = r.items.filter(
		(x) => x.name === a.name && x.version === a.version,
	);
	if (same.length !== 1 || found.length !== 1)
		return {
			label: "Unknown",
			detail:
				"No unique exact declared name/version in the captured startup records.",
		};
	const e = found[0];
	if (!e || Date.parse(e.observed_at) < Date.parse(r.started_at))
		return {
			label: "Unknown",
			detail: "Observation does not belong to the current launch.",
		};
	if (e.status === "failed")
		return {
			label: "Failed at startup",
			detail:
				"An exact enable failure was recorded for this declaration. Startup evidence, not a loaded-byte check.",
			at: e.observed_at,
		};
	if (e.status === "loaded" && r.completed_at && a.disk_state === "installed")
		return {
			label: "Registered at startup",
			detail:
				"The current launch recorded registration for this declaration, not continued health or loaded-byte identity.",
			at: e.observed_at,
		};
	return {
		label: "Unknown",
		detail:
			e.evidence === "paper-enable-observed"
				? "An enable attempt was observed; successful loading was not confirmed."
				: "The startup observation does not establish a current loaded state.",
		at: e.observed_at,
	};
}
export function compareArtifact(
	a: Artifact,
	own: Inventory,
	peer: Inventory | undefined,
	now: number,
): string {
	if (!peer) return "Not scanned";
	if (!inventoryFresh(own, now) || !inventoryFresh(peer, now))
		return "Scan aged";
	if (!own.complete || !peer.complete) return "Scan incomplete";
	if (
		a.format === "launcher" ||
		a.metadata_status !== "read" ||
		!a.name ||
		own.items.filter((x) => x.name === a.name && x.format === a.format)
			.length !== 1
	)
		return "Identity unverified";
	const matches = peer.items.filter(
		(x) =>
			x.format === a.format &&
			x.name === a.name &&
			x.metadata_status === "read",
	);
	if (!matches.length) return peer.complete ? "Not found" : "Scan incomplete";
	if (matches.length !== 1) return "Ambiguous identity";
	const b = matches[0];
	if (!b) return "Identity unverified";
	if (b.sha256 && a.sha256 && b.sha256 === a.sha256)
		return b.disk_state === a.disk_state
			? "Same artifact"
			: "Same bytes · different file state";
	if (!b.sha256 || !a.sha256) return "Digest unavailable";
	return b.version === a.version
		? "Different bytes · same version"
		: "Different versions: " + (b.version || "Unknown");
}
export function age(value: string) {
	const ms = Date.parse(value);
	return Number.isFinite(ms) ? new Date(ms).toLocaleString() : "Not recorded";
}
