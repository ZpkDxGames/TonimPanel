import { z } from "zod";

// The dashboard CSP disallows runtime-generated validator code.
z.config({ jitless: true });

export const editorTextLimit = 1024 * 1024;
const highlightLimit = 120_000;
const highlightLinesLimit = 4_000;
const diffLineLimit = 8_192;
const diffRowsLimit = 3_000;
const lcsCellsLimit = 250_000;
const matchLimit = 1_000;

const encoder = new TextEncoder();
export function validEditorText(text: string): boolean {
	// TextEncoder replaces unpaired UTF-16 surrogates rather than preserving
	// them across JSON/Go, so refuse those explicitly instead of corrupting.
	return (
		text.length <= editorTextLimit &&
		!text.includes("\0") &&
		!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(
			text,
		) &&
		encoder.encode(text).byteLength <= editorTextLimit
	);
}

function safeSegment(name: string): boolean {
	return (
		!!name &&
		validEditorText(name) &&
		encoder.encode(name).length <= 255 &&
		name.trim() === name &&
		!name.startsWith(".") &&
		!name.includes("..") &&
		!/[/\\%:]/u.test(name) &&
		!Array.from(name).some(
			(c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
		)
	);
}
function validPath(path: string): boolean {
	return (
		path.length <= 2_048 &&
		encoder.encode(path).length <= 2_048 &&
		path.split("/").every(safeSegment)
	);
}

// The daemon is the authoritative jail. This guard prevents composing a
// malformed or escaping path from an unexpected directory entry in the UI.
export function joinPath(folder: string, name: string): string | null {
	if (!safeSegment(name) || (folder !== "" && !validPath(folder))) return null;
	const result = folder ? folder + "/" + name : name;
	return validPath(result) ? result : null;
}
const pathSchema = z.string().refine(validPath);
const revisionSchema = z.string().regex(/^[a-f0-9]{64}$/);
const contentSchema = z.string().refine(validEditorText);
export const StudioListing = z
	.object({
		entries: z
			.array(
				z
					.object({
						name: z.string().max(255),
						directory: z.boolean(),
						size: z.number().int().nonnegative(),
						editable: z.boolean(),
						modified_at: z
							.string()
							.datetime({ offset: true })
							.or(z.literal(""))
							.optional(),
					})
					.strict(),
			)
			.max(10000),
	})
	.strict();

export const StudioText = z
	.object({
		path: pathSchema,
		content: contentSchema,
		revision: revisionSchema,
	})
	.strict();
export type StudioText = z.infer<typeof StudioText>;

export const StudioSave = z
	.object({
		path: pathSchema,
		content: contentSchema,
		expected_revision: z.string(),
		create_if_absent: z.boolean(),
	})
	.strict()
	.refine((v) =>
		v.create_if_absent
			? v.expected_revision === ""
			: revisionSchema.safeParse(v.expected_revision).success,
	);

export type StudioDraft = {
	path: string;
	content: string;
	base: StudioText | null;
};
export function dirtyDraft(draft: StudioDraft): boolean {
	return draft.base === null || draft.content !== draft.base.content;
}
export function saveBody(draft: StudioDraft): z.infer<typeof StudioSave> {
	if (draft.base && draft.path !== draft.base.path)
		throw new Error("Base path changed");
	return StudioSave.parse({
		path: draft.path,
		content: draft.content,
		expected_revision: draft.base?.revision ?? "",
		create_if_absent: draft.base === null,
	});
}
export function staleDraft(
	draft: StudioDraft,
	latest: StudioText | null,
): boolean {
	if (draft.base === null || latest === null) return draft.base !== latest;
	return (
		draft.path !== latest.path ||
		draft.base.path !== draft.path ||
		draft.base.revision !== latest.revision
	);
}
export function savedDraft(
	draft: StudioDraft,
	latest: StudioText,
): StudioDraft | null {
	// Only a follow-up read proving the exact bytes can mark the draft saved.
	if (latest.path !== draft.path || latest.content !== draft.content)
		return null;
	return { path: latest.path, content: latest.content, base: latest };
}

export type EditorLanguage = "json" | "yaml" | "properties" | "plain";
export function editorLanguage(path: string): EditorLanguage {
	const leaf = path.toLowerCase().split("/").at(-1) ?? "";
	const ext = leaf.includes(".") ? leaf.split(".").at(-1) : "";
	switch (ext) {
		case "json":
			return "json";
		case "yml":
		case "yaml":
			return "yaml";
		case "properties":
			return "properties";
		default:
			return "plain";
	}
}
export function editorLineEndings(
	text: string,
): "lf" | "crlf" | "mixed" | "none" {
	let lf = false,
		crlf = false;
	for (const match of text.matchAll(/\r\n|\n|\r/g)) {
		if (match[0] === "\r") return "mixed";
		if (match[0] === "\r\n") crlf = true;
		else lf = true;
		if (lf && crlf) return "mixed";
	}
	return crlf ? "crlf" : lf ? "lf" : "none";
}
export function toEditorDisplay(text: string): string {
	return text.replace(/\r\n|\r/g, "\n");
}
export function fromEditorDisplay(
	value: string,
	prior: string,
	opened?: string,
): string {
	const normalized = toEditorDisplay(value);
	if (toEditorDisplay(prior) === normalized) return prior;
	const ending = editorLineEndings(prior);
	return ending === "crlf" ||
		(ending === "none" &&
			opened !== undefined &&
			editorLineEndings(opened) === "crlf")
		? normalized.replace(/\n/g, "\r\n")
		: normalized;
}
export const normalizeEditorInput = (
	previous: string,
	textarea: string,
): string => fromEditorDisplay(textarea, previous);

export type TokenKind =
	| "plain"
	| "key"
	| "string"
	| "number"
	| "keyword"
	| "comment"
	| "punctuation";
export type Token = { kind: TokenKind; text: string };
export type Highlight = { lines: Token[][]; fallback: boolean };
function pushToken(tokens: Token[], kind: TokenKind, text: string): void {
	if (!text) return;
	// Keep long plain spans in one token; avoid a node for every character.
	const previous = tokens.at(-1);
	if (previous && previous.kind === kind) previous.text += text;
	else tokens.push({ kind, text });
}

function lexicalLine(line: string, language: EditorLanguage): Token[] {
	const out: Token[] = [];
	if (language === "plain") return [{ kind: "plain", text: line }];
	if (language === "properties") {
		if (/^\s*[#!]/u.test(line)) return [{ kind: "comment", text: line }];
		// Lexical color only. No interpretation of continuation lines, escapes or
		// substitutions, and no claim the properties syntax is validated here.
		const p = /^(\s*)([^:=\s\\]+)(\s*[:=]\s*|\s+)(.*)$/u.exec(line);
		if (!p) return [{ kind: "plain", text: line }];
		pushToken(out, "plain", p[1] ?? "");
		pushToken(out, "key", p[2] ?? "");
		pushToken(out, "punctuation", p[3] ?? "");
		pushToken(out, "plain", p[4] ?? "");
		return out;
	}
	// Deliberately lexical rather than a YAML parser. Scan one line at a time;
	// quoted spans and character offsets remain literal.
	let cursor = 0;
	const word = /[A-Za-z_$][A-Za-z0-9_$.-]*/y;
	const num = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
	while (cursor < line.length) {
		const ch = line[cursor] ?? "";
		if (
			language === "yaml" &&
			ch === "#" &&
			(cursor === 0 || /\s/u.test(line[cursor - 1] ?? ""))
		) {
			pushToken(out, "comment", line.slice(cursor));
			break;
		}
		if (ch === '"' || (language === "yaml" && ch === "'")) {
			let end = cursor + 1;
			while (end < line.length) {
				const c = line[end];
				if (ch === '"' && c === "\\") {
					end = Math.min(line.length, end + 2);
					continue;
				}
				if (c === ch) {
					if (language === "yaml" && ch === "'" && line[end + 1] === "'") {
						end += 2;
						continue;
					}
					end++;
					break;
				}
				end++;
			}
			const key = /^\s*:/u.test(line.slice(end));
			pushToken(out, key ? "key" : "string", line.slice(cursor, end));
			cursor = end;
			continue;
		}
		if (
			/[{}\[\]:,]/u.test(ch) ||
			(language === "yaml" && /[|>&*!?]/u.test(ch))
		) {
			pushToken(out, "punctuation", ch);
			cursor++;
			continue;
		}
		word.lastIndex = cursor;
		const w = word.exec(line);
		if (w) {
			const kind: TokenKind =
				language === "yaml" && /^\s*:/u.test(line.slice(word.lastIndex))
					? "key"
					: ["true", "false", "null"].includes(w[0])
						? "keyword"
						: "plain";
			pushToken(out, kind, w[0]);
			cursor = word.lastIndex;
			continue;
		}
		num.lastIndex = cursor;
		const n = num.exec(line);
		if (n && (cursor === 0 || !/[A-Za-z_0-9]/u.test(line[cursor - 1] ?? ""))) {
			pushToken(out, "number", n[0]);
			cursor = num.lastIndex;
			continue;
		}
		// Consume whitespace in one span. All text is emitted literally.
		let end = cursor + 1;
		if (/\s/u.test(ch))
			while (end < line.length && /\s/u.test(line[end] ?? "")) end++;
		pushToken(out, "plain", line.slice(cursor, end));
		cursor = end;
	}
	return out.length ? out : [{ kind: "plain", text: "" }];
}
export function highlight(text: string, language: EditorLanguage): Highlight {
	if (text.length > highlightLimit) return { lines: [], fallback: true };
	const lines = toEditorDisplay(text).split("\n");
	if (lines.length > highlightLinesLimit) return { lines: [], fallback: true };
	// Rendering many tiny token spans can cost more than scanning text. Bound
	// the token count independently of both bytes and line count.
	let total = 0;
	const result: Token[][] = [];
	for (const line of lines) {
		const tokens = lexicalLine(line, language);
		total += tokens.length;
		if (total > 12_000) return { lines: [], fallback: true };
		result.push(tokens);
	}
	return { lines: result, fallback: false };
}

export type Diagnostic = { line: number | null; message: string };
export function diagnostics(
	text: string,
	language: EditorLanguage,
): Diagnostic[] {
	if (!validEditorText(text))
		return [
			{
				line: null,
				message:
					"Text must be valid Unicode, contain no NUL characters and fit within 1 MiB.",
			},
		];
	if (language !== "json") return [];
	if (text.length > highlightLimit)
		return [
			{ line: null, message: "JSON syntax check skipped for this large file." },
		];
	try {
		JSON.parse(text);
		return [];
	} catch (error: unknown) {
		// Engine errors can include private file excerpts. Never echo error.message.
		const details = error instanceof SyntaxError ? error.message : "";
		const byPosition = /\bat position\s+([0-9]+)\b/u.exec(details);
		const byLine = /\bat line\s+([0-9]+)\b/u.exec(details);
		let line: number | null = null;
		if (byPosition) {
			const pos = Number(byPosition[1]);
			if (Number.isSafeInteger(pos) && pos <= text.length)
				line = toEditorDisplay(text.slice(0, pos)).split("\n").length;
		} else if (byLine) {
			const n = Number(byLine[1]);
			if (
				Number.isSafeInteger(n) &&
				n > 0 &&
				n <= toEditorDisplay(text).split("\n").length
			)
				line = n;
		}
		return [
			{
				line,
				message:
					"JSON syntax could not be parsed. Check punctuation, quoting and structure.",
			},
		];
	}
}

export type EOL = "lf" | "crlf" | "cr" | "none";
type Line = { text: string; eol: EOL };
export type DiffRow = Line & {
	kind: "context" | "add" | "delete";
	oldLine: number | null;
	newLine: number | null;
};
export type StudioDiff = {
	rows: DiffRow[];
	truncated: boolean;
	coarse: boolean;
	baseMissing: boolean;
	added: number;
	deleted: number;
};
function splitDiff(text: string): { lines: Line[]; count: number } {
	const lines: Line[] = [];
	let count = 0,
		start = 0;
	for (const match of text.matchAll(/\r\n|\n|\r/g)) {
		if (lines.length < diffLineLimit)
			lines.push({
				text: text.slice(start, match.index),
				eol: match[0] === "\r\n" ? "crlf" : match[0] === "\r" ? "cr" : "lf",
			});
		start = match.index + match[0].length;
		count++;
	}
	if (start < text.length) {
		if (lines.length < diffLineLimit)
			lines.push({ text: text.slice(start), eol: "none" });
		count++;
	}
	return { lines, count };
}
const equal = (a: Line | undefined, b: Line | undefined): boolean =>
	a !== undefined && b !== undefined && a.text === b.text && a.eol === b.eol;

// Prefix/suffix + bounded LCS. Large changed middles intentionally use an
// exact delete/add replacement (not minimum edit distance). Counts reflect
// those operations even when the visual rows are capped; never auto-merge.
export function diffLines(base: string | null, draft: string): StudioDiff {
	const result: StudioDiff = {
		rows: [],
		truncated: false,
		coarse: false,
		baseMissing: base === null,
		added: 0,
		deleted: 0,
	};
	if ((base !== null && !validEditorText(base)) || !validEditorText(draft)) {
		result.truncated = true;
		result.coarse = true;
		return result;
	}
	const old = splitDiff(base ?? ""),
		next = splitDiff(draft);
	const a = old.lines,
		b = next.lines;
	let prefix = 0;
	while (prefix < a.length && prefix < b.length && equal(a[prefix], b[prefix]))
		prefix++;
	if (base !== null && base === draft) {
		const count = Math.min(a.length, diffRowsLimit);
		for (let i = 0; i < count; i++) {
			const l = a[i];
			if (l)
				result.rows.push({
					...l,
					kind: "context",
					oldLine: i + 1,
					newLine: i + 1,
				});
		}
		result.truncated = old.count > count;
		return result;
	}
	let suffix = 0;
	const bounded = old.count === a.length && next.count === b.length;
	if (bounded)
		while (
			suffix < a.length - prefix &&
			suffix < b.length - prefix &&
			equal(a[a.length - 1 - suffix], b[b.length - 1 - suffix])
		)
			suffix++;
	const an = old.count - prefix - suffix,
		bn = next.count - prefix - suffix;
	const fine = bounded && (an + 1) * (bn + 1) <= lcsCellsLimit;
	result.coarse = !fine;
	const changes: DiffRow[] = [];
	let i = prefix,
		j = prefix;
	function emit(
		kind: DiffRow["kind"],
		line: Line | undefined,
		oldLine: number | null,
		newLine: number | null,
	) {
		if (kind === "add") result.added++;
		if (kind === "delete") result.deleted++;
		if (!line || changes.length >= diffRowsLimit) {
			result.truncated = true;
			return;
		}
		changes.push({ ...line, kind, oldLine, newLine });
	}
	if (fine) {
		const width = bn + 1,
			table = new Uint32Array((an + 1) * width);
		for (let x = an - 1; x >= 0; x--)
			for (let y = bn - 1; y >= 0; y--) {
				const offset = x * width + y;
				table[offset] = equal(a[prefix + x], b[prefix + y])
					? 1 + (table[(x + 1) * width + y + 1] ?? 0)
					: Math.max(
							table[(x + 1) * width + y] ?? 0,
							table[x * width + y + 1] ?? 0,
						);
			}
		while (i < prefix + an || j < prefix + bn) {
			const x = i - prefix,
				y = j - prefix;
			if (i < prefix + an && j < prefix + bn && equal(a[i], b[j])) {
				emit("context", a[i], i + 1, j + 1);
				i++;
				j++;
			} else if (
				i < prefix + an &&
				(j >= prefix + bn ||
					(table[(x + 1) * width + y] ?? 0) >= (table[x * width + y + 1] ?? 0))
			) {
				emit("delete", a[i], i + 1, null);
				i++;
			} else {
				emit("add", b[j], null, j + 1);
				j++;
			}
		}
	} else {
		// Missing rows beyond the line cap are reflected in exact coarse counts.
		for (; i < Math.min(prefix + an, a.length); i++)
			emit("delete", a[i], i + 1, null);
		for (; j < Math.min(prefix + bn, b.length); j++)
			emit("add", b[j], null, j + 1);
		const restOld = prefix + an - i,
			restNew = prefix + bn - j;
		result.deleted += restOld;
		result.added += restNew;
		if (restOld || restNew) result.truncated = true;
	}
	// Show useful surrounding context while reserving the bounded row budget
	// for changed lines. Omitted context is explicitly marked truncated.
	const available = diffRowsLimit - changes.length;
	const before = Math.min(
		prefix,
		Math.ceil(available / 2),
		prefix > 30 ? 5 : prefix,
	);
	const after = Math.min(suffix, available - before, suffix > 30 ? 5 : suffix);
	const rows: DiffRow[] = [];
	for (let k = prefix - before; k < prefix; k++) {
		const l = a[k];
		if (l) rows.push({ ...l, kind: "context", oldLine: k + 1, newLine: k + 1 });
	}
	rows.push(...changes);
	for (let k = 0; k < after; k++) {
		const l = a[old.count - suffix + k];
		if (l)
			rows.push({
				...l,
				kind: "context",
				oldLine: old.count - suffix + k + 1,
				newLine: next.count - suffix + k + 1,
			});
	}
	if (before < prefix || after < suffix) result.truncated = true;
	result.rows = rows;
	return result;
}

export type FindResult = {
	matches: { start: number; end: number }[];
	truncated: boolean;
};
export function findText(text: string, query: string): FindResult {
	const result: FindResult = { matches: [], truncated: false };
	if (!query) return result;
	if (query.length > 256 || !validEditorText(text) || !validEditorText(query))
		return { matches: [], truncated: true };
	const literal = query.replace(/[.*+?^\${}()|[\]\\]/g, "\\$&");
	// Use literal Unicode-aware regular expression search rather than lowercasing
	// the entire source: case conversion can change original UTF-16 offsets.
	const expr = new RegExp(literal, "giu");
	for (const m of text.matchAll(expr)) {
		if (result.matches.length === matchLimit) {
			result.truncated = true;
			break;
		}
		result.matches.push({ start: m.index, end: m.index + m[0].length });
	}
	return result;
}

export type DirectoryEntry = z.infer<typeof StudioListing>["entries"][number];
export const directoryPageSize = 120;
export function filterDirectory(
	entries: readonly DirectoryEntry[],
	filter: string,
): DirectoryEntry[] {
	const term = filter.trim().toLowerCase();
	return entries
		.filter((e) => e.name.toLowerCase().includes(term))
		.sort(
			(a, b) =>
				Number(b.directory) - Number(a.directory) ||
				a.name.localeCompare(b.name),
		);
}
export function directoryPage(
	entries: readonly DirectoryEntry[],
	requested: number,
	folder: string,
) {
	const pages = Math.max(1, Math.ceil(entries.length / directoryPageSize));
	const page = Math.min(
		pages - 1,
		Math.max(0, Number.isSafeInteger(requested) ? requested : 0),
	);
	const start = page * directoryPageSize;
	const visible = entries
		.slice(start, start + directoryPageSize)
		.map((entry) => ({ entry, path: joinPath(folder, entry.name) }));
	return {
		page,
		pages,
		start: visible.length ? start + 1 : 0,
		end: start + visible.length,
		total: entries.length,
		visible,
	};
}
