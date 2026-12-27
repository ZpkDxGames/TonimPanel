import { healthThresholds as limits } from "../health-thresholds";
import type { Event } from "./fixtures";
import {
	tickMeasurement,
	tickPressureLimits,
	usage,
	type Frame,
	type Instance,
} from "./live-adapters";

export type Phase =
	| "Pending"
	| "Active"
	| "Recovering"
	| "Resolved"
	| "Unconfirmed";
export type Reading = {
	key: string;
	scope: string;
	label: string;
	at: number;
	value: number | null;
	warn: number;
	critical: number;
	evidence: string;
	hold: number;
	grace?: boolean;
};
export type Incident = {
	key: string;
	scope: string;
	label: string;
	phase: Phase;
	onset: number;
	at: number;
	since: number;
	severity: "Warning" | "Critical";
	evidence: string;
	established: boolean;
	observed: number | null;
};
const clearMs = limits.clear.sustainedSeconds * 1000;
export const graceSeconds = 30;
export function advance(
	previous: Incident | undefined,
	r: Reading,
): Incident | undefined {
	if (previous && r.at <= previous.at) return previous;
	const invalid = r.value === null || !Number.isFinite(r.value);
	const continuous = !!previous && r.at - previous.at <= 9_000;
	const established = !!previous?.established && previous.phase !== "Resolved";
	const base = {
		key: r.key,
		scope: r.scope,
		label: r.label,
		at: r.at,
		evidence: r.evidence,
		observed: r.value,
	};
	if (invalid || r.grace) {
		if (!established) return undefined;
		return { ...previous, ...base, phase: "Unconfirmed", since: r.at };
	}
	const v = r.value as number;
	if (v > r.warn) {
		const same = continuous && previous?.phase === "Pending";
		const since = same ? previous.since : r.at;
		const active = established || r.at - since >= r.hold;
		return {
			...base,
			phase: active ? "Active" : "Pending",
			established: active,
			onset: (established || same) && previous ? previous.onset : r.at,
			since,
			severity: v > r.critical ? "Critical" : "Warning",
		};
	}
	if (!established)
		return previous?.phase === "Resolved" ? previous : undefined;
	if (v > r.warn * (1 - limits.clear.marginPercent / 100))
		return { ...previous, ...base, phase: "Active", since: r.at };
	const since =
		continuous && previous.phase === "Recovering" ? previous.since : r.at;
	const resolved = r.at - since >= clearMs;
	return {
		...previous,
		...base,
		phase: resolved ? "Resolved" : "Recovering",
		since,
		established: !resolved,
	};
}
export function hostReadings(frame: Frame): Reading[] {
	const p = frame.payload,
		at = Date.parse(frame.timestamp);
	const sources = [
		[
			"cpu",
			"CPU utilization",
			p.cpu.total_percent,
			limits.cpu.warnAbovePercent,
			limits.cpu.criticalAbovePercent,
			limits.cpu.sustainedSeconds,
		],
		[
			"ram",
			"Memory pressure",
			usage(p.memory.used_bytes, p.memory.total_bytes),
			limits.memory.warnAbovePercent,
			limits.memory.criticalAbovePercent,
			15,
		],
		[
			"disk",
			"Disk capacity",
			usage(p.disk.used_bytes, p.disk.total_bytes),
			limits.disk.warnAbovePercent,
			limits.disk.criticalAbovePercent,
			15,
		],
	] as const;
	return sources.map(([key, label, value, warn, critical, hold]) => ({
		key: "vps:" + key,
		scope: "vps",
		label,
		at,
		value,
		warn,
		critical,
		hold: hold * 1000,
		evidence:
			value === null
				? "No current host reading"
				: value.toFixed(1) +
					"% of host " +
					(key === "cpu" ? "capacity" : key === "ram" ? "RAM" : "disk"),
	}));
}
export function paperReadings(instances: Instance[], at: number): Reading[] {
	return instances
		.filter((s) => s.software.toLowerCase() === "paper")
		.map((s) => {
			const sample = tickMeasurement(s),
				grace =
					s.status === "starting" ||
					s.status === "restarting" ||
					s.status === "stopping" ||
					(s.pid !== null && s.uptime_seconds < graceSeconds);
			return {
				key: s.id + ":tps",
				scope: s.id,
				label: "Tick rate",
				at,
				value: sample?.deficit ?? null,
				warn: tickPressureLimits.warning,
				critical: tickPressureLimits.critical,
				hold: 15_000,
				grace,
				evidence: grace
					? "Lifecycle transition or first 30 s of runtime"
					: sample
						? sample.tps.toFixed(1) + " / " + sample.target.toFixed(1) + " TPS"
						: "No current tick reading",
			};
		});
}
// Ephemeral, bounded observation journal. Recorded daemon audit is independent.
export class IncidentBook {
	private entries = new Map<string, Incident>();
	private latest = new Map<string, number>();
	events: Event[] = [];
	private baselines = new Map<
		string,
		{ since: number; last: number; hold: number }
	>();
	get readyKeys() {
		return [...this.baselines]
			.filter(([, b]) => b.last - b.since >= b.hold)
			.map(([key]) => key);
	}
	// A stale or paused feed invalidates streaks without manufacturing timestamps or recovery.
	interrupt(host: boolean) {
		for (const [key] of this.latest) {
			if (key.startsWith("vps:") !== host) continue;
			this.baselines.delete(key);
			const old = this.entries.get(key);
			if (!old?.established) this.entries.delete(key);
			else if (old.phase !== "Unconfirmed")
				this.entries.set(key, {
					...old,
					phase: "Unconfirmed",
					evidence: "Awaiting fresh observations",
				});
		}
	}
	read(readings: Reading[]) {
		for (const r of readings) {
			if (!Number.isFinite(r.at) || r.at <= (this.latest.get(r.key) ?? 0))
				continue;
			this.latest.set(r.key, r.at);
			const prior = this.baselines.get(r.key);
			if (r.value == null || !Number.isFinite(r.value) || r.grace)
				this.baselines.delete(r.key);
			else
				this.baselines.set(r.key, {
					since: prior && r.at - prior.last <= 9000 ? prior.since : r.at,
					last: r.at,
					hold: r.hold,
				});
			const before = this.entries.get(r.key),
				now = advance(before, r);
			if (!now) {
				this.entries.delete(r.key);
				continue;
			}
			this.entries.set(r.key, now);
			if (
				(now.phase === "Active" || now.phase === "Resolved") &&
				(before?.phase !== now.phase || before.severity !== now.severity)
			) {
				this.events = [
					{
						id: "incident:" + r.key + ":" + r.at,
						serverId: r.scope,
						category: "Performance",
						urgency:
							now.phase === "Resolved"
								? "Low"
								: now.severity === "Critical"
									? "High"
									: "Medium",
						level: now.phase === "Resolved" ? "good" : "warn",
						title:
							r.label + (now.phase === "Resolved" ? " recovered" : " alert"),
						message: r.evidence,
						at: r.at,
					} satisfies Event,
					...this.events,
				].slice(0, 60);
			}
		}
	}
	retain(keys: Set<string>) {
		for (const k of this.latest.keys())
			if (!keys.has(k)) {
				this.latest.delete(k);
				this.baselines.delete(k);
				this.entries.delete(k);
			}
	}
	get current() {
		return [...this.entries.values()]
			.filter((s) => s.phase !== "Resolved")
			.sort(
				(a, b) =>
					Number(b.severity === "Critical") -
						Number(a.severity === "Critical") || b.at - a.at,
			);
	}
}
