import { describe, expect, it } from "vitest";
import { focusScrollDelta } from "./settingsFocus";
describe("settings keyboard focus", () => {
	it("reveals controls above the topbar or behind the mobile dock", () => {
		expect(focusScrollDelta(20, 64, 68, 700)).toBe(-48);
		expect(focusScrollDelta(755, 799, 68, 700)).toBe(99);
	});
	it("does not scroll controls already visible", () => {
		expect(focusScrollDelta(80, 124, 68, 700)).toBe(0);
	});
});
