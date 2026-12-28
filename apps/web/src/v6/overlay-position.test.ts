import { describe, expect, it } from "vitest";
import { placeOverlay } from "./overlay-position";
describe("overlay viewport bounds", () => {
	it("preserves an in-bounds anchor and clamps both edges", () => {
		const b = { left: 0, top: 0, width: 400, height: 600 };
		expect(placeOverlay(b, 200, 100, 50, 20)).toEqual({ left: 50, top: 20 });
		expect(placeOverlay(b, 200, 100, 390, 590)).toEqual({
			left: 192,
			top: 492,
		});
		expect(placeOverlay(b, 200, 100, -5, -5)).toEqual({ left: 8, top: 8 });
	});
	it("handles offset visual viewports and tiny bounds without offscreen negative placement", () => {
		expect(
			placeOverlay(
				{ left: 40, top: 70, width: 300, height: 200 },
				100,
				90,
				900,
				900,
			),
		).toEqual({ left: 232, top: 172 });
		expect(
			placeOverlay(
				{ left: 5, top: 9, width: 10, height: 10 },
				100,
				100,
				-100,
				-100,
			),
		).toEqual({ left: 10, top: 14 });
	});
});
