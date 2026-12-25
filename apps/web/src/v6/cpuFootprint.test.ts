import { describe, expect, it } from "vitest";
import { alignedCpuFootprint, cpuIdlePercent, CpuFootprint } from "./cpuFootprint";

const at = Date.parse("2026-12-19T22:00:00Z");
const sample = CpuFootprint.parse({
	sampled_at: "2026-12-19T22:00:00Z",
	window_seconds: 10,
	host_percent: 50,
	instances: [{ instance_id: "tonimsmp", cpu_percent: 28 }, { instance_id: "lobby", cpu_percent: 0 }],
	untracked_percent: 22,
	complete: true,
});

describe("same-window CPU footprint", () => {
	it("uses already normalized host-capacity shares, including a reported offline zero", () => {
		const cpu = alignedCpuFootprint(sample, ["tonimsmp", "lobby"], at + 2000);
		expect(cpu).toMatchObject({ host: 50, complete: true, untracked: 22, windowSeconds: 10 });
		expect(cpu?.instances.get("tonimsmp")).toBe(28);
		expect(cpu?.instances.get("lobby")).toBe(0);
	});
	it("shows trustworthy rows on a partial window without inventing missing rows or untracked usage", () => {
		const cpu = alignedCpuFootprint({ ...sample, complete: false, host_percent: 9 }, ["tonimsmp", "offline"], at);
		expect(cpu).toMatchObject({ host: 9, complete: false, untracked: null });
		expect(cpu?.instances.get("tonimsmp")).toBe(28);
		expect(cpu?.instances.has("offline")).toBe(false);
		expect(alignedCpuFootprint(sample, ["tonimsmp", "new-server"], at)?.complete).toBe(false);
	});
	it("withholds reconciliation for an extra instance or mismatched remainder", () => {
        expect(alignedCpuFootprint(sample, ["tonimsmp"], at)?.complete).toBe(false);
        expect(alignedCpuFootprint(sample, ["tonimsmp","tonimsmp"], at)?.complete).toBe(false);
        expect(alignedCpuFootprint({...sample, untracked_percent:21}, ["tonimsmp","lobby"], at)?.untracked).toBeNull();
    });
    it("rejects absent, expired, future and duplicate reports", () => {
		expect(alignedCpuFootprint(undefined, [], at)).toBeNull();
		expect(alignedCpuFootprint(sample, [], at + 6000)).toBeNull();
		expect(alignedCpuFootprint(sample, [], at - 3100)).toBeNull();
		expect(alignedCpuFootprint({ ...sample, sampled_at: null }, [], at)).toBeNull();
		expect(alignedCpuFootprint({ ...sample, instances: [...sample.instances, ...sample.instances] }, [], at)).toBeNull();
	});
});

describe("idle host capacity", () => {
	it("complements the measured host share, including exact endpoints", () => {
		expect(cpuIdlePercent(31)).toBe(69);
		expect(cpuIdlePercent(0)).toBe(100);
		expect(cpuIdlePercent(100)).toBe(0);
		expect(cpuIdlePercent(alignedCpuFootprint({ ...sample, complete: false }, [], at)?.host ?? null)).toBe(50);
	});
	it("never turns unknown or invalid usage into an idle percentage", () => {
		for (const value of [null, Number.NaN, -1, 101]) expect(cpuIdlePercent(value)).toBeNull();
	});
});
