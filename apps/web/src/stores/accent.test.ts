import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { accentPreferenceKey, accentPresets, normalizeAccent } from "./accent";

const bootstrap = readFileSync(
	new URL("../../public/theme.js", import.meta.url),
	"utf8",
);

function prepaint(
	mode: string | null,
	accent: string | null,
	prefersLight = false,
	blocked = false,
) {
	const dataset: Record<string, string> = {};
	runInNewContext(bootstrap, {
		document: { documentElement: { dataset, toggleAttribute: () => {} } },
		matchMedia: (query: string) => ({
			matches: query.includes("color-scheme") && prefersLight,
			addEventListener: () => {},
		}),
		localStorage: {
			getItem(key: string) {
				if (blocked) throw new Error("Storage denied");
				return key === accentPreferenceKey ? accent : mode;
			},
		},
	});
	return dataset;
}

describe("independent color mode and accent bootstrapping", () => {
	it.each(
		accentPresets,
	)("keeps persisted %s across either color mode", (accent) => {
		expect(prepaint("light", accent)).toEqual({
			colorMode: "light",
			theme: accent,
		});
		expect(prepaint("dark", accent, true)).toEqual({
			colorMode: "dark",
			theme: accent,
		});
		expect(normalizeAccent(accent)).toBe(accent);
	});
	it("ignores invalid preferences and paints the safe defaults with blocked storage", () => {
		expect(prepaint("invalid", "invalid", true)).toEqual({
			colorMode: "light",
			theme: "sapphire",
		});
		expect(prepaint("light", "indigo", false, true)).toEqual({
			colorMode: "dark",
			theme: "sapphire",
		});
		expect(normalizeAccent(null)).toBe("sapphire");
	});
});

it("sets opaque glass preference before application paint and listens for changes", () => {
	let reduced = true;
	let attr = false;
	let change = () => {};
	runInNewContext(bootstrap, {
		document: {
			documentElement: {
				dataset: {},
				toggleAttribute(key: string, value: boolean) {
					expect(key).toBe("data-reduced-transparency");
					attr = value;
				},
			},
		},
		matchMedia: (query: string) =>
			query.includes("transparency")
				? {
						get matches() {
							return reduced;
						},
						addEventListener(_type: string, callback: () => void) {
							change = callback;
						},
					}
				: { matches: false },
		localStorage: { getItem: () => null },
	});
	expect(attr).toBe(true);
	reduced = false;
	change();
	expect(attr).toBe(false);
});
