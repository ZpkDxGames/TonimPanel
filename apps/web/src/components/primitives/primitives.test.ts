import { describe, expect, it } from "vitest";
import { floatingBounds } from "./floating";
import { clampNumber } from "./NumberStepper";
import { validateJar } from "./FileDropzone";
import { powerAllowed } from "./CommandPalette";

describe("Phase 2 primitives", () => {
	it("clamps a portaled list within a narrow visual viewport and flips above", () => {
		const rect = { top: 600, bottom: 644, left: 300, width: 140 };
		const bounds = floatingBounds(
			rect,
			{ top: 100, left: 20, width: 350, height: 600 },
			220,
		);
		expect(bounds.above).toBe(true);
		expect(bounds.left).toBe(142);
		expect(bounds.left + bounds.width).toBeLessThanOrEqual(362);
		expect(bounds.top - bounds.maxHeight).toBeGreaterThanOrEqual(108);
	});
	it("opens below if sufficient space and limits the height", () => {
		const result = floatingBounds(
			{ top: 50, bottom: 94, left: 15, width: 100 },
			{ top: 0, left: 0, width: 390, height: 844 },
			210,
		);
		expect(result).toMatchObject({
			above: false,
			left: 15,
			width: 210,
			top: 100,
			maxHeight: 360,
		});
	});
	it("clamps integer controls safely", () => {
		expect(clampNumber("1", 2, 32)).toBe(2);
		expect(clampNumber("17.8", 2, 32)).toBe(17);
		expect(clampNumber("999", 2, 32)).toBe(32);
		expect(clampNumber("bad", 2, 32)).toBe(2);
	});
	it("rejects invalid paths, zero byte jars and oversized uploads", () => {
		expect(validateJar({ name: "test.jar", size: 256 * 1024 * 1024 })).toBe("");
		expect(
			validateJar({ name: "test.jar", size: 256 * 1024 * 1024 + 1 }),
		).not.toBe("");
		expect(validateJar({ name: "test.jar", size: 0 })).not.toBe("");
		expect(validateJar({ name: "../bad.jar", size: 20 })).not.toBe("");
		expect(validateJar({ name: "test.exe", size: 20 })).not.toBe("");
	});
	it("only offers power confirmation actions permitted by live instance state", () => {
		expect(powerAllowed(null, "offline", "restart")).toBe(false);
		expect(powerAllowed(123, "stopping", "restart")).toBe(false);
		expect(powerAllowed(123, "starting", "restart")).toBe(false);
		expect(powerAllowed(123, "starting", "stop")).toBe(true);
		expect(powerAllowed(123, "online", "restart")).toBe(true);
		expect(powerAllowed(123, "restarting", "kill")).toBe(true);
	});
});
