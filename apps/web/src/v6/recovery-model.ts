import { z } from "zod";
import type { DriveJobData } from "../contracts";
const short = z.string().max(512),
	timestamp = z.string().datetime({ offset: true }).or(z.literal("")),
	bytes = z.number().int().nonnegative(),
	sha = z
		.string()
		.regex(/^[0-9a-f]{64}$/)
		.or(z.literal(""));
export const RegisteredItem = z
	.object({
		name: short,
		world: short,
		label: short,
		size: bytes,
		observed_size: bytes.nullable(),
		sha256: sha,
		timestamp: timestamp,
		verified_at: timestamp,
		metadata_state: z.enum(["registered", "invalid"]),
		archive_state: z.enum([
			"present",
			"missing",
			"unsafe",
			"size_mismatch",
			"unknown",
		]),
		destination_state: z.enum(["present", "missing_or_unsafe", "unknown"]),
		restore_state: z.enum([
			"blocked",
			"offline_required",
			"verify_required",
			"preflight_required",
		]),
		reason: short,
		provenance: z.enum(["registered_world_snapshot", "unconfirmed"]),
		creation_reason: short,
		protection: short,
	})
	.strict();
export const RegisteredCatalogue = z
	.object({
		scope: z.literal("registered_world_snapshots"),
		scanned_at: timestamp,
		complete: z.boolean(),
		reason: short,
		items: z.array(RegisteredItem).max(512),
	})
	.strict();
export const ExternalItem = z
	.object({
		id: short,
		label: short,
		instance_id: short,
		scope: z.enum(["instance", "panel", "external"]),
		created_at: timestamp,
		reason: short,
		declared_bytes: bytes,
		measured_bytes: bytes.nullable(),
		declared_sha256: sha,
		verified_at: timestamp,
		verification: z.enum(["operator-attested", "not-attested", "unavailable"]),
		pinned: z.boolean(),
		protected: z.boolean(),
		status: z.enum(["present", "missing", "changed", "unavailable"]),
		detail: short,
		modified_at: timestamp,
		declared_modified_at: timestamp,
		restore_eligibility: z.literal("manual-review-only"),
	})
	.strict();
export const ExternalCatalogue = z
	.object({
		enabled: z.boolean(),
		scanned_at: timestamp,
		complete: z.boolean(),
		reason: short,
		items: z.array(ExternalItem).max(512),
	})
	.strict();
export const Maintenance = z
	.object({
		instance_id: short,
		sampled_at: timestamp,
		status: z.enum(["complete", "partial", "unavailable"]),
		basis: z.literal("apparent-file-bytes"),
		items: z
			.array(
				z
					.object({
						category: z.enum([
							"worlds",
							"plugin-files",
							"plugin-data",
							"runtime",
							"cache",
							"logs",
							"registered-archives",
							"unclassified",
						]),
						bytes: bytes.nullable(),
						status: z.enum(["complete", "partial", "unavailable"]),
						protection: z.enum(["protected", "review-only", "unknown"]),
					})
					.strict(),
			)
			.max(8),
		excluded_entries: bytes,
		notes: z.array(short).max(32),
	})
	.strict();
export type Registered = z.infer<typeof RegisteredItem>;
export type RegisteredCatalogue = z.infer<typeof RegisteredCatalogue>;
export type External = z.infer<typeof ExternalItem>;
export type ExternalCatalogue = z.infer<typeof ExternalCatalogue>;
export type Maintenance = z.infer<typeof Maintenance>;
export const formatBytes = (n: number | null | undefined) =>
	n == null
		? "Not measured"
		: n >= 1024 ** 3
			? (n / 1024 ** 3).toFixed(2) + " GiB"
			: n >= 1024 ** 2
				? (n / 1024 ** 2).toFixed(1) + " MiB"
				: n >= 1024
					? (n / 1024).toFixed(1) + " KiB"
					: n + " B";
export const dateLabel = (v: string) =>
	v && Number.isFinite(Date.parse(v))
		? new Date(v).toLocaleString()
		: "Not recorded";
export const restoreText: Record<Registered["restore_state"], string> = {
	blocked: "Blocked",
	offline_required: "Stop + preflight",
	verify_required: "Verify required",
	preflight_required: "Preflight required",
};
export function localEvidence(a: Registered) {
	return a.metadata_state !== "registered"
		? "Unconfirmed record"
		: a.archive_state !== "present"
			? a.archive_state === "size_mismatch"
				? "Size mismatch"
				: a.archive_state === "unsafe"
					? "Unsafe path"
					: a.archive_state === "missing"
						? "Archive missing"
						: "Archive unconfirmed"
			: a.verified_at
				? "Previously verified"
				: "Not yet verified";
}
export function driveEvidence(
	job: DriveJobData | undefined,
	known: boolean,
	connected: boolean | undefined,
	archiveBytes?: number | null,
) {
	if (!known) return "Drive status unknown";
	if (!job) return "No recorded Drive copy";
	if (archiveBytes != null && job.total_bytes !== archiveBytes)
		return "Copy size differs";
	if (job.state === "uploaded") return "Offsite checksum recorded";
	if (job.state === "queued") return "Queued";
	if (job.state === "uploading") return "Uploading";
	if (connected === false) return "Reconnect required";
	return job.state === "failed"
		? "Failed · review/retry"
		: "Interrupted · review/retry";
}
export type RetentionRow = {
	name: string;
	label: string;
	world: string;
	timestamp: string;
	decision: "retain" | "review" | "blocked";
	reason: string;
};
const DAY = 86400000;
const day = (t: number) => Math.floor(t / DAY) * DAY;
const week = (t: number) => day(t) - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
const month = (t: number) => {
	const d = new Date(t);
	return d.getUTCFullYear() * 12 + d.getUTCMonth();
};
export function retentionPreview(c: RegisteredCatalogue): RetentionRow[] {
	const anchor = Date.parse(c.scanned_at),
		groups = new Map<string, Registered[]>();
	for (const a of c.items) {
		const list = groups.get(a.world) ?? [];
		list.push(a);
		groups.set(a.world, list);
	}
	const rows: RetentionRow[] = [];
	for (const [, items] of groups) {
		const sorted = [...items].sort(
			(a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp),
		);
		const daily = new Set<number>(),
			weekly = new Set<number>(),
			monthly = new Set<number>();
		let newest = false,
			latestVerified = false;
		for (const a of sorted) {
			const t = Date.parse(a.timestamp),
				base = {
					name: a.name,
					label: a.label || a.name,
					world: a.world,
					timestamp: a.timestamp,
				};
			if (
				!c.complete ||
				!Number.isFinite(anchor) ||
				!Number.isFinite(t) ||
				t > anchor ||
				a.metadata_state !== "registered" ||
				a.archive_state !== "present" ||
				!a.world ||
				a.observed_size !== a.size
			) {
				rows.push({
					...base,
					decision: "blocked",
					reason: "Incomplete or unconfirmed local evidence",
				});
				continue;
			}
			const reasons: string[] = [];
			if (!newest) {
				reasons.push("Latest registered");
				newest = true;
			}
			if (a.verified_at && !latestVerified) {
				reasons.push("Latest prior verification");
				latestVerified = true;
			}
			const d = day(t),
				w = week(t),
				m = month(t);
			if (d >= day(anchor) - 6 * DAY && !daily.has(d)) {
				daily.add(d);
				reasons.push("Daily");
			}
			if (w >= week(anchor) - 3 * 7 * DAY && !weekly.has(w)) {
				weekly.add(w);
				reasons.push("Weekly");
			}
			if (m >= month(anchor) - 2 && !monthly.has(m)) {
				monthly.add(m);
				reasons.push("Monthly");
			}
			rows.push({
				...base,
				decision: reasons.length ? "retain" : "review",
				reason: reasons.length
					? reasons.join(" · ")
					: "Outside preview windows; protection and recoverability not established",
			});
		}
	}
	return rows.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}
