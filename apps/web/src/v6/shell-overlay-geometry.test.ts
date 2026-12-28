import { describe, expect, it } from "vitest";
import {
	belowAnchor,
	cascadeAnchor,
	dockSafeBounds,
} from "./shell-overlay-geometry";
const rect = (left: number, top: number, width: number, height: number) => ({
	left,
	top,
	width,
	height,
	right: left + width,
	bottom: top + height,
});
describe("anchored shell controls", () => {
	it("keeps a desktop settings cascade adjacent to the real account", () => {
		const bounds = dockSafeBounds({
			left: 0,
			top: 0,
			width: 1440,
			height: 900,
		});
		const account = belowAnchor(rect(20, 10, 160, 42), 310, bounds);
		expect(account).toMatchObject({
			left: 20,
			top: 60,
			width: 310,
			maxHeight: 832,
		});
		expect(
			cascadeAnchor(
				rect(20, 60, 310, 200),
				rect(28, 125, 290, 42),
				434,
				450,
				bounds,
			),
		).toMatchObject({
			left: 336,
			top: 119,
			width: 434,
			beside: true,
			maxHeight: 773,
		});
	});
	it("stacks inside mobile dock-safe viewport with positive bounded scrolling", () => {
		const bounds = dockSafeBounds(
			{ left: 0, top: 0, width: 390, height: 844 },
			772,
		);
		const account = belowAnchor(rect(18, 8, 150, 46), 310, bounds);
		expect(account.top).toBe(62);
		const child = cascadeAnchor(
			rect(18, 62, 310, 220),
			rect(26, 120, 290, 44),
			434,
			800,
			bounds,
		);
		expect(child.beside).toBe(false);
		expect(child.width).toBe(374);
		expect(child.left).toBe(8);
		expect(child.top).toBe(288);
		expect(child.top + child.maxHeight).toBe(764);
	});
	it("clamps right-aligned suggestions and never uses a negative size in a shortened viewport", () => {
		const bounds = dockSafeBounds({
			left: 20,
			top: 80,
			width: 320,
			height: 210,
		});
		const pos = belowAnchor(rect(230, 102, 100, 44), 410, bounds, "right");
		expect(pos).toEqual({ left: 28, top: 154, width: 304, maxHeight: 128 });
	});
});
