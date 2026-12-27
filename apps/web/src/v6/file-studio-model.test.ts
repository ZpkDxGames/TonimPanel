import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
	StudioText,
	StudioSave,
	StudioListing,
	dirtyDraft,
	saveBody,
	staleDraft,
	savedDraft,
	validEditorText,
	joinPath,
	editorLanguage,
	highlight,
	diagnostics,
	diffLines,
	filterDirectory,
	directoryPage,
	directoryPageSize,
	findText,
	editorLineEndings,
	toEditorDisplay,
	fromEditorDisplay,
} from "./file-studio-model";

const a = "a".repeat(64),
	b = "b".repeat(64);
describe("file studio revisions and exact save preconditions", () => {
	const original = {
		path: "plugins/example/config.yml",
		content: "old\r\n",
		revision: a,
	};
	test("accepts only valid strict schemas and explicit mutually-exclusive save conditions", () => {
		expect(StudioText.safeParse(original).success).toBe(true);
		expect(
			StudioText.safeParse({ ...original, revision: "A".repeat(64) }).success,
		).toBe(false);
		expect(StudioText.safeParse({ ...original, extra: true }).success).toBe(
			false,
		);
		expect(
			saveBody({ path: original.path, content: "new\r\n", base: original }),
		).toEqual({
			path: original.path,
			content: "new\r\n",
			expected_revision: a,
			create_if_absent: false,
		});
		const fresh = { path: "config.yml", content: "", base: null };
		expect(dirtyDraft(fresh)).toBe(true);
		expect(saveBody(fresh)).toEqual({
			path: "config.yml",
			content: "",
			expected_revision: "",
			create_if_absent: true,
		});
		for (const [r, create] of [
			["", false],
			[a, true],
			[null, true],
			["g".repeat(64), false],
		])
			expect(
				StudioSave.safeParse({
					path: "config.yml",
					content: "",
					expected_revision: r,
					create_if_absent: create,
				}).success,
			).toBe(false);
		expect(() =>
			saveBody({ path: "wrong.yml", content: "new", base: original }),
		).toThrow();
	});
	test("detects observed staleness and verifies follow-up read before marking saved", () => {
		const draft = { path: original.path, content: "new", base: original };
		expect(dirtyDraft({ ...draft, content: original.content })).toBe(false);
		expect(staleDraft(draft, { ...original, revision: b })).toBe(true);
		expect(staleDraft(draft, null)).toBe(true);
		expect(staleDraft(draft, original)).toBe(false);
		expect(staleDraft({ ...draft, base: null }, original)).toBe(true);
		expect(staleDraft({ ...draft, base: null }, null)).toBe(false);
		expect(savedDraft(draft, original)).toBeNull();
		expect(
			savedDraft(draft, {
				...original,
				path: "other.yml",
				content: "new",
				revision: b,
			}),
		).toBeNull();
		expect(
			savedDraft(draft, { ...original, content: "new", revision: b })?.base
				?.revision,
		).toBe(b);
	});
});
describe("editor language, Unicode and bounded presentation", () => {
	test("preserves literal untrusted syntax tokens; diagnoses JSON generically only", () => {
		expect(editorLanguage("a.YML")).toBe("yaml");
		expect(editorLanguage("a.cfg")).toBe("plain");
		expect(editorLanguage("a.toml")).toBe("plain");
		const literal = '<img src=x onerror="alert(1)"> & <script>no</script>';
		const json = JSON.stringify({ literal });
		const h = highlight(json, "json");
		expect(h.fallback).toBe(false);
		expect(
			h.lines.map((line) => line.map((t) => t.text).join("")).join("\n"),
		).toBe(json);
		expect(
			highlight('"a": "<b>" # comment', "yaml").lines[0]?.map((t) => t.kind),
		).toContain("comment");
		expect(
			highlight("limit=20\n# comment", "properties").lines[0]?.[0]?.kind,
		).toBe("key");
		expect(diagnostics(json, "json")).toEqual([]);
		const error = diagnostics('{\n"secret-file-value": broken}', "json")[0];
		expect(error?.message).not.toContain("secret-file-value");
		expect(diagnostics("unparsed: yaml: structure", "yaml")).toEqual([]);
		expect(highlight("x".repeat(120001), "json").fallback).toBe(true);
		expect(highlight("\n".repeat(4001), "yaml").fallback).toBe(true);
	});
	test("validates UTF8 byte length, unpaired surrogates and relative path composition", () => {
		expect(validEditorText("😊".repeat(262144))).toBe(true);
		expect(validEditorText("😊".repeat(262145))).toBe(false);
		expect(validEditorText("\ud800")).toBe(false);
		expect(validEditorText("\udfff")).toBe(false);
		expect(validEditorText("a\0b")).toBe(false);
		expect(joinPath("plugins/Example", "config.yml")).toBe(
			"plugins/Example/config.yml",
		);
		expect(joinPath("", "config.yml")).toBe("config.yml");
		for (const path of [
			"../escape",
			"a/b",
			"a\\b",
			".hidden",
			"x%2fy",
			" a",
			"a\nb",
		])
			expect(joinPath("plugins", path)).toBeNull();
	});
	test("does not silently normalize an untouched file; uniform CRLF output retained", () => {
		expect(editorLineEndings("a\r\nb\r\n")).toBe("crlf");
		expect(editorLineEndings("a\nb\r\n")).toBe("mixed");
		expect(editorLineEndings("a\rb")).toBe("mixed");
		expect(toEditorDisplay("a\r\nb\rc")).toBe("a\nb\nc");
		expect(fromEditorDisplay("a\nb\n", "a\r\nb\r\n")).toBe("a\r\nb\r\n");
		expect(fromEditorDisplay("a\nc\n", "a\r\nb\r\n")).toBe("a\r\nc\r\n");
		expect(fromEditorDisplay("a\nb\n", "a\nb\r\n")).toBe("a\nb\r\n");
		expect(fromEditorDisplay("a\nc\n", "a\nb\r\n")).toBe("a\nc\n");
		expect(fromEditorDisplay("x\n", "", "a\r\n")).toBe("x\r\n");
	});
});
describe("bounded line diff", () => {
	test("preserves CRLF and absence of final newline as exact changed rows", () => {
		const result = diffLines("one\r\ntwo\r\nlast", "one\r\nnew\r\nlast\n");
		expect(result.added).toBe(2);
		expect(result.deleted).toBe(2);
		expect(result.rows).toEqual([
			{ kind: "context", text: "one", eol: "crlf", oldLine: 1, newLine: 1 },
			{ kind: "delete", text: "two", eol: "crlf", oldLine: 2, newLine: null },
			{ kind: "delete", text: "last", eol: "none", oldLine: 3, newLine: null },
			{ kind: "add", text: "new", eol: "crlf", oldLine: null, newLine: 2 },
			{ kind: "add", text: "last", eol: "lf", oldLine: null, newLine: 3 },
		]);
		expect(diffLines(null, "").baseMissing).toBe(true);
		expect(diffLines("", "").baseMissing).toBe(false);
		expect(diffLines("x\r\n", "x\n").added).toBe(1);
		expect(diffLines("x\n", "x").deleted).toBe(1);
	});
	test("exact fine LCS counts changes interleaved among common context; bounded coarse fallback", () => {
		const fine = diffLines("a\nb\nc\nd\n", "a\nB\nc\nD\n");
		expect(fine.added).toBe(2);
		expect(fine.deleted).toBe(2);
		expect(fine.coarse).toBe(false);
		const big = diffLines("a\n".repeat(10000), "b\n".repeat(10000));
		expect(big.coarse).toBe(true);
		expect(big.truncated).toBe(true);
		expect(big.added).toBe(10000);
		expect(big.deleted).toBe(10000);
		expect(big.rows.length).toBeLessThanOrEqual(3000);
		expect(
			diffLines(
				"z\n".repeat(4000) + "changed",
				"z\n".repeat(4000) + "new",
			).rows.some((x) => x.kind === "add"),
		).toBe(true);
	});
	test("literal Unicode find preserves UTF16 offsets, regex characters literal and result count bounded", () => {
		expect(findText("İx X 😊x", "x").matches).toEqual([
			{ start: 1, end: 2 },
			{ start: 3, end: 4 },
			{ start: 7, end: 8 },
		]);
		expect(findText("[.*] and [.*]", "[.*]").matches).toEqual([
			{ start: 0, end: 4 },
			{ start: 9, end: 13 },
		]);
		expect(findText("a".repeat(1001), "a").truncated).toBe(true);
		expect(findText("a", "a".repeat(257)).truncated).toBe(true);
	});
});

test("strict shared File Studio golden fixtures", () => {
	const fixture = (name: string): unknown =>
		JSON.parse(
			readFileSync(
				new URL(`../../../../contracts/fixtures/${name}.json`, import.meta.url),
				"utf8",
			),
		);
	const fixtures = [
		["api_files_studio_listing", StudioListing],
		["api_files_studio_text", StudioText],
		["api_files_studio_write", StudioSave],
		["api_files_studio_create", StudioSave],
	] as const;
	for (const [name, schema] of fixtures) {
		const value = fixture(name);
		expect(schema.parse(value)).toEqual(value);
		expect(schema.safeParse({ ...Object(value), extra: true }).success).toBe(
			false,
		);
	}
});

test("directory pagination filters all 10,000 entries then renders only one bounded page", () => {
	const all = Array.from({ length: 10000 }, (_, i) => ({
		name: "entry-" + String(i).padStart(5, "0") + ".yml",
		directory: false,
		editable: true,
		size: 1,
	}));
	const sorted = filterDirectory(all, "");
	const first = directoryPage(sorted, 0, "plugins");
	expect(first.visible).toHaveLength(directoryPageSize);
	expect(first.start).toBe(1);
	expect(first.total).toBe(10000);
	const last = directoryPage(sorted, 9999, "plugins");
	expect(last.end).toBe(10000);
	expect(last.visible.at(-1)?.path).toBe("plugins/entry-09999.yml");
	const match = directoryPage(filterDirectory(all, "09999"), 0, "plugins");
	expect(match.visible[0]?.entry.name).toBe("entry-09999.yml");
	expect(match.total).toBe(1);
	expect(directoryPage([], 9, "").start).toBe(0);
});
