import { it, expect } from "vitest";
import { tickSeverity, sustained, severity } from "./readings";
it("scales tick thresholds and respects unavailable values", () => {
	expect(tickSeverity("TPS", 19, 20)).toBe("");
	expect(tickSeverity("TPS", 9, 10)).toBe("Warning");
	expect(tickSeverity("MSPT", 101, 10)).toBe("Critical");
	expect(tickSeverity("TPS", 0, null)).toBe("");
	expect(severity(null, 80, 92)).toBe("");
});
it("breaks sustained CPU evidence across gaps and changes", () => {
	let sample = { from: 0, last: 0, level: "Warning" };
	for (let i = 1; i <= 20; i++) sample = sustained(sample, i * 1500, "Warning");
	expect(sample.last - sample.from).toBe(30000);
	expect(sustained(sample, 36000, "Warning").from).toBe(36000);
	expect(sustained(sample, 31500, "Critical").from).toBe(31500);
});
