import { describe, expect, it } from "vitest";
import { looksLikeChat, nextHiddenSeverities } from "./consoleFilters";

describe("console filters", () => {
	it("selects rather than hides the severity clicked from Chat", () => {
		expect(nextHiddenSeverities([], true, "WARN")).toEqual(["INFO", "ERROR", "FATAL", "DEBUG"]);
	});
	it("retains multi-select toggling outside Chat", () => {
		expect(nextHiddenSeverities(["WARN"], false, "WARN")).toEqual([]);
		expect(nextHiddenSeverities(["WARN"], false, "ERROR")).toEqual(["WARN", "ERROR"]);
	});
	it("recognizes familiar chat format without classifying ordinary messages as chat", () => {
		expect(looksLikeChat("<Guest1> Hello")).toBe(true);
		expect(looksLikeChat("Warning: connection lost")).toBe(false);
	});
});
