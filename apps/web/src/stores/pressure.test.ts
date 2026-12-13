import { expect, it } from "vitest";
import { pressure } from "./pressure";

it("requires sustained pressure and a full clear interval below the margin", () => {
	const read = pressure(75, 90, 30);
	expect(read(80, 0)).toBe("Normal");
	expect(read(80, 30000)).toBe("Warning");
	expect(read(74, 31000)).toBe("Warning");
	expect(read(74, 50000)).toBe("Warning");
	expect(read(70, 51000)).toBe("Warning");
	expect(read(70, 66000)).toBe("Normal");
});
