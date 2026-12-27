import {
	useMemo,
	useRef,
	useState,
	useEffect,
	type KeyboardEvent,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { request, RequestError } from "../api/request";
import { Icon } from "./Icon";
import { SkeletonRows } from "./Skeleton";
import { Modal, SegmentedControl, usePrompt } from "./UI";
import {
	useFileStudioSession,
	tabDirty,
	type StudioTab,
} from "./FileStudioSession";
import {
	StudioText,
	StudioSave,
	StudioListing,
	saveBody,
	joinPath,
	editorLanguage,
	highlight,
	diagnostics,
	diffLines,
	findText,
	validEditorText,
	editorLineEndings,
	toEditorDisplay,
	fromEditorDisplay,
	filterDirectory,
	directoryPage,
	type DirectoryEntry,
} from "./file-studio-model";
import "./styles/file-studio.css";
type Props = {
	base: string;
	bedrock?: boolean;
	offline?: boolean;
	writeReady: boolean;
	reportExpired: () => void;
};
const title = (path: string) => path.split("/").at(-1) || "Root";
const bytes = (n: number) =>
	n >= 1024 ** 2
		? (n / 1024 ** 2).toFixed(1) + " MiB"
		: n >= 1024
			? (n / 1024).toFixed(1) + " KiB"
			: n + " B";
const when = (s?: string) =>
	s && Number.isFinite(Date.parse(s))
		? new Date(s).toLocaleString()
		: "Not reported";
const u = (path: string) =>
	"?path=" + encodeURIComponent(path) + "&view=studio";
const timeout = () => AbortSignal.timeout(15000);
async function getText(base: string, path: string) {
	const t = StudioText.parse(
		await request(base + "/text" + u(path), {
			signal: timeout(),
			cache: "no-store",
		}),
	);
	if (t.path !== path) throw Error("Unexpected file path");
	return t;
}
const maxTabs = 8;
const emptyDirectory: DirectoryEntry[] = [];
const message = (e: unknown) =>
	e instanceof RequestError
		? e.status === 401
			? "Session expired"
			: e.status === 403
				? "Protected or unavailable path"
				: e.status === 404
					? "File no longer exists"
					: e.status === 409 || e.status === 412
						? "Revision or file state changed"
						: "The server could not complete the request"
		: "The connection or file response could not be verified";
function Editor({
	tab,
	disabled,
	change,
	onReview,
}: {
	tab: StudioTab;
	disabled: boolean;
	change: (value: string) => void;
	onReview: () => void;
}) {
	const display = toEditorDisplay(tab.content),
		lang = editorLanguage(tab.path);
	const colored = useMemo(() => highlight(display, lang), [display, lang]),
		checks = useMemo(() => diagnostics(display, lang), [display, lang]);
	const [query, find] = useState(""),
		[index, setIndex] = useState(0);
	const results = useMemo(() => findText(display, query), [display, query]);
	const area = useRef<HTMLTextAreaElement>(null),
		numbers = useRef<HTMLDivElement>(null),
		pre = useRef<HTMLPreElement>(null),
		search = useRef<HTMLInputElement>(null);
	const count = colored.fallback ? 0 : colored.lines.length;
	function sync() {
		const e = area.current;
		if (!e) return;
		if (pre.current)
			pre.current.style.transform =
				"translate(" + -e.scrollLeft + "px," + -e.scrollTop + "px)";
		if (numbers.current)
			numbers.current.style.transform = "translateY(" + -e.scrollTop + "px)";
	}

	function match(step: number) {
		if (!results.matches.length || !area.current) return;
		const i =
				((((index < 0 && step < 0 ? 0 : index) + step) %
					results.matches.length) +
					results.matches.length) %
				results.matches.length,
			m = results.matches[i];
		if (!m) return;
		setIndex(i);
		area.current.focus();
		area.current.setSelectionRange(m.start, m.end);
		const line = display.slice(0, m.start).split("\n").length - 1;
		area.current.scrollTop = Math.max(0, line * 22 - 45);
		sync();
	}
	function keys(e: KeyboardEvent) {
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
			e.preventDefault();
			onReview();
		} else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
			e.preventDefault();
			search.current?.focus();
		}
	}
	return (
		<div className="code-editor">
			<div className="studio-editor-toolbar">
				<span className="studio-language">
					{lang.toUpperCase()} ·{" "}
					{colored.fallback ? "Plain view" : "Syntax view"}
				</span>
				<div className="studio-find">
					<Icon name="search" size={14} />
					<input
						ref={search}
						type="search"
						aria-label="Find within file"
						placeholder="Find in file"
						value={query}
						onChange={(e) => {
							find(e.target.value);
							setIndex(-1);
						}}
						onKeyDown={(e) => {
							if (e.key === "Enter") {
								e.preventDefault();
								match(e.shiftKey ? -1 : 1);
							}
						}}
					/>
					<small>
						{query
							? results.matches.length + (results.truncated ? "+" : "")
							: ""}
					</small>
					<button
						className="square"
						type="button"
						aria-label="Previous match"
						disabled={!results.matches.length}
						onClick={() => match(-1)}
					>
						<Icon name="back" size={13} />
					</button>
					<button
						className="square"
						type="button"
						aria-label="Next match"
						disabled={!results.matches.length}
						onClick={() => match(1)}
					>
						<Icon name="arrow" size={13} />
					</button>
				</div>
			</div>
			<div className={"studio-code-body" + (colored.fallback ? " plain" : "")}>
				{!colored.fallback && (
					<div className="studio-gutter" aria-hidden="true">
						<div ref={numbers}>
							{Array.from({ length: count }, (_, i) => i + 1).map((line) => (
								<div key={line}>{line}</div>
							))}
						</div>
					</div>
				)}
				<div className="studio-code-area">
					{!colored.fallback && (
						<pre aria-hidden="true" ref={pre} className="studio-highlight">
							{colored.lines
								.map((line, i) => ({ line, number: i + 1 }))
								.map(({ line, number }) => {
									let offset = 0;
									return (
										<span className="studio-line" key={number}>
											{line.map((token) => {
												const key = offset;
												offset += Math.max(1, token.text.length);
												return (
													<span className={"syntax-" + token.kind} key={key}>
														{token.text}
													</span>
												);
											})}
										</span>
									);
								})}
						</pre>
					)}
					<textarea
						aria-label={"Text editor: " + tab.path}
						ref={area}
						value={display}
						wrap="off"
						readOnly={disabled}
						spellCheck={false}
						autoCapitalize="off"
						autoComplete="off"
						onChange={(e) =>
							change(
								fromEditorDisplay(
									e.target.value,
									tab.content,
									tab.base?.content,
								),
							)
						}
						onScroll={sync}
						onKeyDown={keys}
						className="studio-textarea"
					/>
				</div>
			</div>
			<div className="studio-editor-foot">
				<small>
					{bytes(new TextEncoder().encode(tab.content).length)} ·{" "}
					{display.split("\n").length} lines ·{" "}
					{editorLineEndings(tab.content).toUpperCase()}
				</small>
				<small>
					{checks.length
						? checks.length + " syntax advisory"
						: lang === "json"
							? "JSON syntax: valid"
							: "No full parser · lexical highlighting"}
					{colored.fallback && " · highlighting limited"}
				</small>
			</div>
			{checks.length > 0 && (
				<output className="studio-diagnostics">
					{checks.map((d) => (
						<span key={String(d.line) + ":" + d.message}>
							{d.line != null ? "Line " + d.line + " · " : ""}
							{d.message}
						</span>
					))}
				</output>
			)}
		</div>
	);
}
function Diff({ tab }: { tab: StudioTab }) {
	const base =
		tab.state !== "ready" && tab.latest
			? tab.latest.content
			: (tab.base?.content ?? null);
	const d = useMemo(() => diffLines(base, tab.content), [base, tab.content]);
	return (
		<section className="studio-diff" aria-label="File change review">
			<div className="studio-diff-head">
				<div>
					<strong>
						{tab.state !== "ready" && tab.latest
							? "Current server revision → local draft"
							: tab.base
								? "Opened revision → local draft"
								: "New file → local draft"}
					</strong>
					<small>Review only · no merge or write is performed here</small>
				</div>
				<span>
					<b className="studio-add">+{d.added}</b>{" "}
					<b className="studio-del">−{d.deleted}</b>
				</span>
			</div>
			{d.coarse && (
				<p>
					Large change: exact changed middle is shown without computing a
					minimal edit script.
				</p>
			)}
			{d.truncated && (
				<output className="studio-diff-note">
					Review is bounded; some lines are omitted. You can inspect the full
					draft in Editor.
				</output>
			)}
			<section
				className="studio-diff-scroll"
				// biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard access to bounded scrollable diff.
				tabIndex={0}
				aria-label="Review changed lines"
			>
				{d.rows.length ? (
					d.rows.map((r) => (
						<div
							key={r.kind + ":" + r.oldLine + ":" + r.newLine}
							className={"studio-diff-row " + r.kind}
						>
							<span>{r.oldLine ?? ""}</span>
							<span>{r.newLine ?? ""}</span>
							<code>
								{r.kind === "add" ? "+ " : r.kind === "delete" ? "− " : "  "}
								{r.text}
								{r.eol === "none" ? (
									<small> · no final newline</small>
								) : (
									r.kind !== "context" && (
										<small> · {r.eol.toUpperCase()}</small>
									)
								)}
							</code>
						</div>
					))
				) : (
					<p>No text changes.</p>
				)}
			</section>
		</section>
	);
}
export function FileStudio(p: Props) {
	const { view, change, count } = useFileStudioSession(p.base),
		ask = usePrompt(),
		[filter, findFiles] = useState(""),
		[directoryIndex, setDirectoryIndex] = useState(0),
		[notice, notify] = useState<{ text: string; bad?: boolean } | null>(null),
		[mode, setMode] = useState<"editor" | "review">("editor"),
		[newDialog, setNew] = useState(false),
		[mobileEditor, setMobileEditor] = useState(false);
	const folder = view.folder,
		tab = view.tabs.find((t) => t.path === view.active),
		canWrite = (path: string) =>
			p.writeReady &&
			(!p.bedrock || (p.offline && path.split("/")[0] !== "worlds"));
	const listing = useQuery({
		queryKey: ["file-studio-list", p.base, folder],
		queryFn: async ({ signal }) =>
			StudioListing.parse(
				await request(p.base + "/files" + u(folder), {
					signal: AbortSignal.any([signal, timeout()]),
					cache: "no-store",
				}),
			),
		refetchOnMount: "always",
		refetchOnWindowFocus: false,
		retry: false,
		staleTime: 20000,
	});
	const entries = listing.isError
		? emptyDirectory
		: (listing.data?.entries ?? emptyDirectory);
	const shown = useMemo(
		() => filterDirectory(entries, filter),
		[entries, filter],
	);
	const page = useMemo(
		() => directoryPage(shown, directoryIndex, folder),
		[shown, directoryIndex, folder],
	);
	const dirty = view.tabs.filter(tabDirty).length;
	function report(e: unknown) {
		if (e instanceof RequestError && e.status === 401) p.reportExpired();
		notify({ text: message(e), bad: true });
	}
	useEffect(() => {
		if (listing.error instanceof RequestError && listing.error.status === 401)
			p.reportExpired();
	}, [listing.error, p.reportExpired]);
	function begin(task: string) {
		let ok = false;
		change((v) => {
			if (v.busy) return v;
			ok = true;
			return { ...v, busy: task };
		});
		return ok;
	}
	function end(task: string) {
		change((v) => (v.busy === task ? { ...v, busy: null } : v));
	}
	function patch(path: string, f: (t: StudioTab) => StudioTab) {
		change((v) => ({
			...v,
			tabs: v.tabs.map((t) => (t.path === path ? f(t) : t)),
		}));
	}
	function reveal(path: string) {
		change((v) => ({ ...v, active: path }));
		setMode("editor");
		setMobileEditor(true);
	}
	function cd(path: string) {
		change((v) => ({ ...v, folder: path }));
		findFiles("");
		setDirectoryIndex(0);
		setMobileEditor(false);
	}
	async function openFile(name: string) {
		const path = joinPath(folder, name);
		if (!path) {
			notify({ text: "Invalid path", bad: true });
			return;
		}
		if (view.tabs.some((t) => t.path === path)) {
			reveal(path);
			return;
		}
		if (count() >= maxTabs) {
			notify({
				text: "Eight tabs are open across this session. Close a tab before opening another.",
				bad: true,
			});
			return;
		}
		const token = "read:" + path;
		if (!begin(token)) return;
		try {
			const text = await getText(p.base, path);
			if (count() >= maxTabs) throw Error("Tab limit");
			change((v) => ({
				...v,
				tabs: [
					...v.tabs,
					{ path, content: text.content, base: text, state: "ready" },
				],
				active: path,
			}));
			setMode("editor");
			setMobileEditor(true);
			notify(null);
		} catch (e) {
			report(e);
		} finally {
			end(token);
		}
	}
	function openNew(name: string) {
		if (
			!/^[A-Za-z0-9_]+[.](txt|json|yml|yaml|cfg|toml|md)$/.test(name) ||
			name.length > 88
		) {
			notify({ text: "Use a safe supported text filename.", bad: true });
			return;
		}
		const path = joinPath(folder, name);
		if (
			!path ||
			!canWrite(path) ||
			listing.isError ||
			!listing.data ||
			entries.some((e) => e.name === name) ||
			view.tabs.some((t) => t.path === path) ||
			count() >= maxTabs
		) {
			notify({
				text: "The name, write scope, directory reading or tab limit does not permit a new draft.",
				bad: true,
			});
			return;
		}
		change((v) => ({
			...v,
			tabs: [...v.tabs, { path, content: "", base: null, state: "ready" }],
			active: path,
		}));
		setMode("editor");
		setMobileEditor(true);
		setNew(false);
		notify({
			text: "New local draft. The server will require this exact path to remain absent.",
		});
	}
	async function closeTab(t: StudioTab) {
		if (view.busy) return;
		if (
			tabDirty(t) &&
			!(await ask({
				title: "Discard this unsaved draft?",
				detail: t.path + " · No file write will be made.",
				accept: "Discard and close",
				danger: true,
			}))
		)
			return;
		change((v) => {
			const tabs = v.tabs.filter((x) => x.path !== t.path);
			return {
				...v,
				tabs,
				active: v.active === t.path ? (tabs.at(-1)?.path ?? null) : v.active,
			};
		});
		notify(null);
	}
	function review() {
		if (tab && tabDirty(tab)) setMode("review");
	}
	async function readCurrent(t: StudioTab, afterConflict = false) {
		const token = "refresh:" + t.path;
		if (!begin(token)) return;
		try {
			const latest = await getText(p.base, t.path);
			patch(t.path, (current) => {
				if (
					current.state === "ready" &&
					current.base &&
					current.content === current.base.content
				) {
					return {
						...current,
						base: latest,
						content: latest.content,
						latest: undefined,
						normalized: false,
						notice: "Read the current file.",
					};
				}
				if (
					current.base?.revision === latest.revision &&
					current.state === "ready"
				) {
					return {
						...current,
						notice: "The current revision still matches your base.",
					};
				}
				return {
					...current,
					latest,
					state: current.state === "uncertain" ? "uncertain" : "conflict",
					notice:
						"Current file fetched. Your draft was retained; compare and explicitly choose how to proceed.",
				};
			});
			if (afterConflict || tabDirty(t)) setMode("review");
			notify(null);
		} catch (e) {
			patch(t.path, (current) => ({
				...current,
				state: current.state === "uncertain" ? "uncertain" : "conflict",
				latest: undefined,
				notice:
					"Current file could not be read. Your draft is retained; no automatic create or overwrite.",
			}));
			report(e);
			setMode("review");
		} finally {
			end(token);
		}
	}
	async function save(t: StudioTab) {
		if (
			!canWrite(t.path) ||
			t.state !== "ready" ||
			!tabDirty(t) ||
			!validEditorText(t.content)
		) {
			notify({
				text: "The draft is not eligible for this revision-checked save. Review text size, permission and conflict state.",
				bad: true,
			});
			return;
		}
		const token = "save:" + t.path;
		if (!begin(token)) return;
		try {
			let result: unknown;
			try {
				result = await request(p.base + "/text", {
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(StudioSave.parse(saveBody(t))),
					signal: timeout(),
				});
			} catch (e) {
				if (
					e instanceof RequestError &&
					(e.status === 409 || e.status === 412 || e.status === 404)
				) {
					patch(t.path, (c) => ({
						...c,
						state: "conflict",
						notice:
							"The server did not confirm the revision-checked save. Your draft is unchanged.",
					}));
					try {
						const latest = await getText(p.base, t.path);
						patch(t.path, (c) => ({ ...c, latest }));
					} catch {
						/* keep draft with unavailable latest */
					}
					setMode("review");
					notify({
						text: "Save not confirmed. Review the current server revision before deciding.",
						bad: true,
					});
					return;
				}
				if (
					e instanceof RequestError &&
					[400, 401, 403, 413].includes(e.status)
				) {
					report(e);
					return;
				}
				patch(t.path, (c) => ({
					...c,
					state: "uncertain",
					latest: undefined,
					notice:
						"The save outcome is uncertain. Refresh the file; do not retry blindly.",
				}));
				report(e);
				setMode("review");
				return;
			}
			if (result !== null) throw Error("Unexpected write response");
			let committed: Awaited<ReturnType<typeof getText>> | undefined;
			try {
				committed = await getText(p.base, t.path);
			} catch {
				/* explicit uncertain state below */
			}
			if (!committed || committed.content !== t.content) {
				patch(t.path, (c) => ({
					...c,
					state: "uncertain",
					latest: committed,
					notice:
						"Write accepted, but a matching current revision could not be confirmed. Your draft is retained.",
				}));
				setMode("review");
				notify({
					text: "Save confirmation incomplete; refresh current file.",
					bad: true,
				});
				return;
			}
			patch(t.path, (c) => ({
				...c,
				base: committed,
				content: committed.content,
				state: "ready",
				latest: undefined,
				notice: "Saved and reread at the confirmed revision.",
			}));
			setMode("editor");
			notify({ text: "Saved and reread successfully." });
			void listing.refetch();
		} catch (e) {
			patch(t.path, (c) => ({
				...c,
				state: "uncertain",
				notice: "Response not verified. Your draft is retained.",
			}));
			report(e);
			setMode("review");
		} finally {
			end(token);
		}
	}
	async function resolve(t: StudioTab, keep: boolean) {
		if (!t.latest || view.busy) return;
		const latest = t.latest;
		if (
			!(await ask({
				title: keep
					? "Use the current server revision?"
					: "Load current file and discard draft?",
				detail: keep
					? "Your draft text is retained, but the newly observed server file becomes the comparison base. Review carefully: this is not an automatic merge."
					: "Replace the unsaved draft with the observed current file.",
				accept: keep ? "Use current base" : "Discard draft and load",
				danger: !keep,
			}))
		)
			return;
		patch(t.path, (c) => ({
			...c,
			base: latest,
			content: keep ? c.content : latest.content,
			state: "ready",
			latest: undefined,
			normalized: false,
			notice: keep
				? "Current revision selected. Review the new diff before saving."
				: "Loaded observed current revision.",
		}));
		notify(null);
		setMode(keep ? "review" : "editor");
	}
	async function remove(t: StudioTab) {
		if (!canWrite(t.path) || !t.base || tabDirty(t) || view.busy) return;
		const name = title(t.path);
		const confirm = await ask({
			title: "Delete this text file?",
			detail:
				"This permanently deletes /" +
				t.path +
				". Type " +
				name +
				" to confirm. External writers still require coordination.",
			accept: "Delete file",
			input: "Type " + name,
			danger: true,
		});
		if (confirm !== name) return;
		const token = "delete:" + t.path;
		if (!begin(token)) return;
		try {
			const current = await getText(p.base, t.path);
			if (current.revision !== t.base.revision) {
				patch(t.path, (c) => ({
					...c,
					state: "conflict",
					latest: current,
					notice: "File changed; deletion not requested.",
				}));
				setMode("review");
				return;
			}
			const out = await request(p.base + "/text", {
				method: "DELETE",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ path: t.path, confirm: true }),
				signal: timeout(),
			});
			if (out !== null) throw Error("Unexpected response");
			change((v) => {
				const tabs = v.tabs.filter((x) => x.path !== t.path);
				return { ...v, tabs, active: tabs.at(-1)?.path ?? null };
			});
			notify({ text: "Delete request succeeded. Refreshing directory." });
			void listing.refetch();
		} catch (e) {
			report(e);
			patch(t.path, (c) => ({
				...c,
				state: "uncertain",
				notice:
					"Delete outcome could not be confirmed. Refresh before another action.",
			}));
			setMode("review");
		} finally {
			end(token);
		}
	}
	const mixed =
		tab && editorLineEndings(tab.content) === "mixed" && !tab.normalized;
	return (
		<section className="panel file-studio" aria-label="File Studio">
			<header className="file-studio-head">
				<div>
					<span className="studio-kicker">
						<Icon name="layers" size={13} /> Instance workspace
					</span>
					<h2>File Studio</h2>
					<p>
						{p.bedrock
							? "Bedrock worlds are read-only; stop the instance before editing allowed text."
							: "Browse and review jailed text files. Saves require the exact opened revision."}
					</p>
				</div>
				<div className="file-studio-actions">
					<button
						type="button"
						className="button"
						onClick={() => void listing.refetch()}
						disabled={listing.isFetching || !!view.busy}
					>
						Refresh directory
					</button>
					<button
						type="button"
						className="button"
						onClick={() => setNew(true)}
						disabled={
							!canWrite(folder + "/new.txt") ||
							!!view.busy ||
							listing.isError ||
							!listing.data
						}
					>
						New file
					</button>
				</div>
			</header>
			<nav
				className="studio-breadcrumb"
				aria-label="File directory breadcrumbs"
			>
				<button className="link" type="button" onClick={() => cd("")}>
					<Icon name="home" size={15} /> Instance root
				</button>
				{folder
					.split("/")
					.filter(Boolean)
					.map((part, i, parts) => (
						<span key={parts.slice(0, i + 1).join("/")}>
							<Icon name="arrow" size={12} />
							<button
								className="link"
								type="button"
								aria-current={i === parts.length - 1 ? "location" : undefined}
								onClick={() => cd(parts.slice(0, i + 1).join("/"))}
							>
								{part}
							</button>
						</span>
					))}
				<small>
					{view.tabs.length} open · {dirty} unsaved
				</small>
			</nav>
			{notice && (
				<output
					className={"studio-notice" + (notice.bad ? " bad" : "")}
					role={notice.bad ? "alert" : "status"}
				>
					{notice.text}
				</output>
			)}
			<div
				className={
					"studio-file-workbench" + (mobileEditor && tab ? " show-editor" : "")
				}
			>
				<aside className="studio-explorer" aria-label="File explorer">
					<div className="studio-explorer-head">
						<strong>Explorer</strong>
						<small>
							{shown.length}
							{filter.trim() ? " of " + entries.length : ""} entries
						</small>
					</div>
					<label className="studio-file-filter">
						<Icon name="search" size={15} />
						<input
							type="search"
							aria-label="Filter directory"
							value={filter}
							onChange={(e) => {
								findFiles(e.target.value);
								setDirectoryIndex(0);
							}}
							placeholder="Filter current folder…"
						/>
					</label>
					{folder && (
						<button
							className="studio-parent link"
							type="button"
							onClick={() => cd(folder.split("/").slice(0, -1).join("/"))}
						>
							<Icon name="back" size={15} /> Parent folder
						</button>
					)}
					<div className="studio-file-list">
						{listing.isError ? (
							<div className="studio-empty">
								<strong>Directory unavailable</strong>
								<p>Protected or stale entries are not substituted.</p>
								<button
									className="button"
									type="button"
									onClick={() => void listing.refetch()}
								>
									Try again
								</button>
							</div>
						) : listing.isPending ? (
							<SkeletonRows label="Reading directory" />
						) : shown.length ? (
							page.visible.map(({ entry: e, path }) => {
								const open = view.tabs.some((t) => t.path === path),
									active = tab?.path === path;
								return (
									<button
										type="button"
										className="studio-file-row"
										key={e.name}
										aria-pressed={active}
										title={e.name + " · " + when(e.modified_at)}
										aria-label={
											(e.directory
												? "Open folder "
												: e.editable
													? "Open file "
													: "Read-only item ") + e.name
										}
										disabled={
											!path || (!e.directory && !e.editable) || !!view.busy
										}
										onClick={() =>
											e.directory && path ? cd(path) : void openFile(e.name)
										}
									>
										<span
											className="studio-file-icon"
											data-kind={
												e.directory ? "folder" : editorLanguage(e.name)
											}
										>
											<Icon name={e.directory ? "folder" : "file"} size={16} />
										</span>
										<div>
											<strong>{e.name}</strong>
											<small>
												{e.directory
													? "Folder"
													: editorLanguage(e.name) + " · " + bytes(e.size)}
												{open
													? " · Open"
													: !e.directory && !e.editable
														? " · Read-only"
														: ""}
											</small>
										</div>
										<small className="studio-file-date">
											{e.modified_at
												? new Date(e.modified_at).toLocaleDateString()
												: ""}
										</small>
									</button>
								);
							})
						) : (
							<div className="studio-empty">No matching entries.</div>
						)}
					</div>
					<footer>
						{!listing.isError && !listing.isPending && page.pages > 1 && (
							<nav
								className="studio-directory-pagination"
								aria-label="Directory pages"
								style={{
									display: "flex",
									gap: 8,
									alignItems: "center",
									justifyContent: "space-between",
									flexWrap: "wrap",
								}}
							>
								<button
									className="button"
									type="button"
									aria-label="Previous directory page"
									disabled={page.page === 0}
									onClick={() => setDirectoryIndex(page.page - 1)}
								>
									Previous
								</button>
								<small aria-live="polite">
									{page.start}–{page.end} of {page.total}
								</small>
								<button
									className="button"
									type="button"
									aria-label="Next directory page"
									disabled={page.page + 1 >= page.pages}
									onClick={() => setDirectoryIndex(page.page + 1)}
								>
									Next
								</button>
							</nav>
						)}
						<small>
							Only permitted directory entries. No recursive discovery or shell
							access.
						</small>
					</footer>
				</aside>
				<section className="studio-editor-pane" aria-label="Text workspace">
					<div className="studio-mobile-bar">
						<button
							type="button"
							className="link"
							onClick={() => setMobileEditor(false)}
						>
							<Icon name="back" size={15} /> Explorer
						</button>
						<small>{dirty} unsaved</small>
					</div>
					<fieldset className="studio-tabs" aria-label="Open file tabs">
						{view.tabs.map((t) => (
							<div
								className="studio-tab"
								data-active={t.path === tab?.path}
								key={t.path}
							>
								<button
									type="button"
									className="studio-tab-select"
									aria-pressed={t.path === tab?.path}
									title={t.path}
									onClick={() => reveal(t.path)}
								>
									<span
										className={
											tabDirty(t) ? "studio-dirty-dot" : "studio-clean-dot"
										}
									/>
									{title(t.path)}
									{t.state !== "ready" && (
										<span className="studio-tab-warning">!</span>
									)}
								</button>
								<button
									type="button"
									className="square"
									aria-label={"Close " + title(t.path)}
									disabled={!!view.busy}
									onClick={() => void closeTab(t)}
								>
									<Icon name="close" size={13} />
								</button>
							</div>
						))}
						{!view.tabs.length && <small>No open files</small>}
					</fieldset>
					{tab ? (
						<>
							<div className="studio-document-head">
								<div>
									<span className="studio-kicker">
										{editorLanguage(tab.path)} document
									</span>
									<h3>{tab.path}</h3>
									<small>
										{!tab.base
											? "New file · path must remain absent"
											: tab.state === "ready"
												? "Opened revision " + tab.base.revision.slice(0, 10)
												: "Current file revision unresolved"}
									</small>
								</div>
								<div className="file-studio-actions">
									<SegmentedControl
										label="Editor view"
										value={mode}
										change={setMode}
										options={[
											["editor", "Editor"],
											["review", "Review"],
										]}
									/>
									<button
										className="button"
										type="button"
										disabled={
											!!view.busy || (!tab.base && tab.state === "ready")
										}
										onClick={() => void readCurrent(tab)}
									>
										Read current
									</button>
								</div>
							</div>
							{mixed && (
								<div className="studio-conflict">
									<strong>Mixed line endings detected</strong>
									<p>
										Editing will normalize mixed endings to LF. Until you
										explicitly allow that, this draft remains read-only.
									</p>
									<button
										className="button"
										type="button"
										disabled={!canWrite(tab.path)}
										onClick={async () => {
											if (
												await ask({
													title: "Allow LF normalization while editing?",
													detail:
														"Unchanged bytes remain intact until you edit; modified mixed line endings will become LF and appear in Review.",
													accept: "Allow editing",
												})
											)
												patch(tab.path, (c) => ({ ...c, normalized: true }));
										}}
									>
										Allow normalization
									</button>
								</div>
							)}
							{tab.state !== "ready" && (
								<section
									className="studio-conflict"
									aria-label="File revision conflict"
								>
									<strong>
										{tab.state === "conflict"
											? "Revision conflict"
											: "Outcome uncertain"}
									</strong>
									<p>{tab.notice || "Your unsaved text is preserved."}</p>
									{tab.latest && (
										<div className="file-studio-actions">
											<button
												className="button"
												type="button"
												disabled={!!view.busy}
												onClick={() => void resolve(tab, true)}
											>
												Keep draft · use current base
											</button>
											<button
												className="button"
												type="button"
												disabled={!!view.busy}
												onClick={() => void resolve(tab, false)}
											>
												Load current · discard draft
											</button>
										</div>
									)}
									{!tab.latest && (
										<small>
											Read the current file to inspect its state. No blind retry
											is available.
										</small>
									)}
								</section>
							)}
							{mode === "editor" ? (
								<Editor
									key={tab.path}
									tab={tab}
									disabled={
										!!view.busy ||
										!canWrite(tab.path) ||
										!!mixed ||
										tab.state !== "ready"
									}
									change={(value) => {
										if (!validEditorText(value)) {
											notify({
												text: "Text must be valid UTF-8, no NUL and at most 1 MiB; previous draft retained.",
												bad: true,
											});
											return;
										}
										patch(tab.path, (c) => ({
											...c,
											content: value,
											notice: undefined,
										}));
									}}
									onReview={review}
								/>
							) : (
								<Diff tab={tab} />
							)}
							<footer className="studio-document-actions">
								<div>
									<small>
										{tabDirty(tab)
											? "Unsaved local draft"
											: "Matches opened revision"}{" "}
										·{" "}
										{canWrite(tab.path) ? "Writable scope" : "Read-only scope"}
									</small>
									{tab.notice && tab.state === "ready" && (
										<small>{tab.notice}</small>
									)}
								</div>
								<div className="file-studio-actions">
									{tab.base && !tabDirty(tab) && (
										<button
											type="button"
											className="button danger"
											disabled={!canWrite(tab.path) || !!view.busy}
											onClick={() => void remove(tab)}
										>
											Delete file
										</button>
									)}
									{tab.state === "ready" && mode === "editor" ? (
										<button
											className="primary"
											type="button"
											disabled={
												!tabDirty(tab) || !canWrite(tab.path) || !!view.busy
											}
											onClick={review}
										>
											Review changes
										</button>
									) : (
										<button
											className="primary"
											type="button"
											disabled={
												tab.state !== "ready" ||
												!tabDirty(tab) ||
												!canWrite(tab.path) ||
												!!view.busy ||
												!validEditorText(tab.content)
											}
											onClick={() => void save(tab)}
										>
											Save file
										</button>
									)}
								</div>
							</footer>
						</>
					) : (
						<div className="studio-empty welcome">
							<Icon name="file" size={34} />
							<h3>Open a text file</h3>
							<p>
								Select a permitted file in the Explorer or create a local draft.
								The exact server revision is checked at save time.
							</p>
						</div>
					)}
				</section>
			</div>
			<footer className="file-studio-footer">
				Drafts stay in this authenticated browser session only, across dashboard
				pages. Coordinate external SSHFS edits: revision checks detect previous
				changes, but cannot prevent a non-cooperating write in the final rename
				gap.
			</footer>
			{newDialog && (
				<Modal title="Create text draft" dismiss={() => setNew(false)}>
					{() => (
						<form
							className="studio-new-form"
							onSubmit={(e) => {
								e.preventDefault();
								const value = new FormData(e.currentTarget).get("name");
								if (typeof value === "string") openNew(value);
							}}
						>
							<label>
								Filename
								<input
									name="name"
									aria-label="New file name"
									required
									maxLength={88}
									pattern="[A-Za-z0-9_]+[.](txt|json|yml|yaml|cfg|toml|md)"
									placeholder="notes.txt"
								/>
							</label>
							<p>
								Folder: /{folder} · The server requires the path to remain
								absent when saving.
							</p>
							<button type="submit" className="primary">
								Create draft
							</button>
						</form>
					)}
				</Modal>
			)}
		</section>
	);
}
