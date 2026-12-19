import {
	SquareTerminal,
	Search,
	ChevronUp,
	ChevronDown,
	Pause,
	Play,
	WrapText,
	Copy,
	Download,
	Trash2,
} from "lucide-react";
import "./console-workspace.css";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
	memo,
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import type { WsConsoleBatchPayloadLinesItem } from "../contracts";
import { listen, retryNow, useStream } from "../stores/telemetry";
import { consoleConnection } from "./consoleConnection";
import { looksLikeChat, nextHiddenSeverities } from "./consoleFilters";
import { submit } from "./Instances";

type Line = ReturnType<typeof WsConsoleBatchPayloadLinesItem.parse> & {
	boundary?: boolean;
};
function highlight(text: string, term: string) {
	if (!term) return text;
	const result = [];
	const haystack = text.toLowerCase(),
		needle = term.toLowerCase();
	let offset = 0;
	for (
		let at = haystack.indexOf(needle);
		at >= 0;
		at = haystack.indexOf(needle, offset)
	) {
		result.push(
			text.slice(offset, at),
			<mark key={at}>{text.slice(at, at + term.length)}</mark>,
		);
		offset = at + term.length;
	}
	return (
		<>
			{result}
			{text.slice(offset)}
		</>
	);
}

// Chat is a format-based filter; the daemon contract exposes severity, not chat category.

const formatCode = new RegExp(
	`(${String.fromCharCode(27)}\\[[0-9;]*m|§[a-fr0-9k-o])`,
	"gi",
);
const colors: Record<string, string> = {
	"31": "crit",
	"32": "ok",
	"33": "warn",
	"34": "series-1",
	"35": "accent",
	"36": "series-2",
	a: "ok",
	c: "crit",
	e: "warn",
	b: "series-2",
	"9": "series-1",
};
const LogText = memo(function LogText({
	text,
	term,
}: {
	text: string;
	term: string;
}) {
	if (!text.includes("§") && !text.includes(String.fromCharCode(27)))
		return highlight(text, term);
	let tone = "",
		offset = 0;
	return text.split(formatCode).map((part) => {
		offset += part.length;
		if (part.startsWith(String.fromCharCode(27)) || part.startsWith("§")) {
			const key = part.startsWith("§")
				? part.slice(1).toLowerCase()
				: part.slice(2, -1).split(";").pop();
			tone = colors[key ?? ""] ?? "";
			return null;
		}
		return (
			<span key={offset} style={{ color: tone ? `var(--${tone})` : undefined }}>
				{highlight(part, term)}
			</span>
		);
	});
});
export default function Console({
	id,
	name,
	sampledAt,
	enabled,
}: {
	id: string;
	name: string;
	sampledAt: number;
	enabled: boolean;
}) {
	const demo =
		import.meta.env.DEV &&
		new URLSearchParams(location.search).get("studioStream") === "1";
	const [dense, setDense] = useState(false);
	const gapPending = useRef(false);
	const status = useStream((s) => s.status);
	const transport = useStream((s) => s.transport);
	const stale = useStream((s) => s.stale);
	const { writable, canRetry, message, commandHint, phase } = consoleConnection(
		{ status, transport, stale },
		enabled && !demo,
	);
	useEffect(() => {
		if (
			phase === "reconnecting" ||
			phase === "disconnected" ||
			phase === "stale"
		)
			gapPending.current = true;
	}, [phase]);
	const statusId = useId();
	const sending = useRef(false);
	const streamOutput = useRef<HTMLOutputElement>(null);
	const buffer = useRef<Line[]>([]),
		viewport = useRef<HTMLElement>(null),
		history = useRef<string[]>([]),
		index = useRef(0);
	// While reading, keep the displayed snapshot fixed even when the live ring rolls over.
	const frozen = useRef(false);
	const [waiting, setWaiting] = useState(0);
	const [lines, setLines] = useState<Line[]>([]),
		[lost, loss] = useState(0),
		[paused, setPaused] = useState(false),
		[wrap, toggle] = useState(() => localStorage.getItem("wrap") === "true"),
		[term, search] = useState(""),
		[hidden, hide] = useState<string[]>([]),
		[chatOnly, setChatOnly] = useState(false),
		[cursor, select] = useState(0),
		[error, report] = useState(""),
		[pending, setPending] = useState(false);
	useEffect(() => {
		let scheduled = 0,
			dropped = 0,
			unread = 0,
			last = 0;
		const receive = (payload: { lines: Line[] }) => {
			const fresh = payload.lines.filter((l) => {
				if (l.seq <= last) return false;
				dropped += l.seq - last - 1;
				last = l.seq;
				return true;
			});
			if (!fresh.length) return;
			if (gapPending.current && fresh[0]) {
				fresh[0] = { ...fresh[0], boundary: true };
				gapPending.current = false;
			}
			buffer.current.push(...fresh);
			if (buffer.current.length > 10000) {
				const overflow = buffer.current.length - 10000;
				dropped += overflow;
				buffer.current.splice(0, buffer.current.length - 10000);
			}
			if (frozen.current) unread += fresh.length;
			if (!scheduled)
				scheduled = requestAnimationFrame(() => {
					scheduled = 0;
					const count = dropped;
					if (count) loss((n) => n + count);
					dropped = 0;
					if (frozen.current) {
						const added = unread;
						setWaiting((n) => n + added);
						unread = 0;
						return;
					}
					unread = 0;
					setLines([...buffer.current]);
				});
		};
		let disposed = false;
		let detach: () => void;
		if (import.meta.env.DEV && demo) {
			void import("../dev/mock/stream").then(({ simulate }) => {
				if (!disposed) detach = simulate((lines) => receive({ lines }));
			});
		} else detach = listen(id, ({ payload }) => receive(payload));
		return () => {
			disposed = true;
			cancelAnimationFrame(scheduled);
			detach?.();
		};
	}, [id, demo]);
	function pause(value: boolean) {
		frozen.current = value;
		setPaused(value);
		if (!value) {
			setLines([...buffer.current]);
			setWaiting(0);
		}
	}
	const counts = useMemo(() => {
		const totals = new Map<string, number>();
		for (const line of lines)
			totals.set(line.level, (totals.get(line.level) ?? 0) + 1);
		return totals;
	}, [lines]);
	// Common streams contain independent, equally sized messages. Reuse their
	// row objects across batches instead of allocating 10,000 objects per flush.
	const [rowCache] = useState(
		() =>
			new WeakMap<
				Line,
				{ line: Line; count: number; gap: number; stack: string[] }
			>(),
	);
	const { rows, variable } = useMemo(() => {
		let variable = false;
		const result: {
			line: Line;
			count: number;
			gap: number;
			stack: string[];
		}[] = [];
		let previous: number | undefined;
		let gap = 0,
			boundary = false;
		for (const line of lines) {
			if (previous !== undefined) gap += line.seq - previous - 1;
			previous = line.seq;
			boundary ||= !!line.boundary;
			if (
				hidden.includes(line.level) ||
				(chatOnly && !looksLikeChat(line.message))
			)
				continue;
			if (gap || boundary) variable = true;
			const prev = gap || boundary ? undefined : result[result.length - 1];
			if (prev && /^\s*(at |Caused by:|\.\.\. \d+ more)/.test(line.message)) {
				variable = true;
				if (prev.stack.length === 0)
					result[result.length - 1] = { ...prev, stack: [line.message] };
				else prev.stack.push(line.message);
			} else if (
				prev &&
				prev.line.message === line.message &&
				prev.line.level === line.level
			)
				result[result.length - 1] = { ...prev, count: prev.count + 1 };
			else if (!gap && !boundary) {
				let row = rowCache.get(line);
				if (!row) {
					row = { line, count: 1, gap: 0, stack: [] };
					rowCache.set(line, row);
				}
				result.push(row);
			} else
				result.push({
					line: boundary ? { ...line, boundary } : line,
					count: 1,
					gap,
					stack: [],
				});
			boundary = false;
			gap = 0;
		}
		return { rows: result, variable };
	}, [lines, hidden, chatOnly, rowCache]);
	// TanStack keys invalidate the size cache when their function changes.
	const rowKey = useCallback(
		(index: number) => rows[index]?.line.seq ?? index,
		[rows],
	);
	const dynamic = wrap || variable;
	const virtual = useVirtualizer({
		count: rows.length,
		getScrollElement: () => viewport.current,
		estimateSize: () => (dense ? 20 : 26),
		overscan: 10,
		...(dynamic ? { getItemKey: rowKey } : {}),
	});
	useEffect(() => {
		if (!paused && rows.length)
			virtual.scrollToIndex(rows.length - 1, { align: "end" });
	}, [paused, rows, virtual]);
	// Keyboard users can pause and page the scrolling viewport, then press End to follow.
	useEffect(() => {
		const el = viewport.current;
		if (el) el.tabIndex = 0;
	}, []);
	const displayKey = `${dense}-${dynamic}`;
	const previousLayout = useRef(displayKey);
	useEffect(() => {
		if (previousLayout.current !== displayKey) {
			previousLayout.current = displayKey;
			virtual.measure();
		}
	}, [displayKey, virtual]);
	const scrollState = useRef({ top: 0, height: 0 });
	useEffect(() => {
		const element = viewport.current;
		if (!element || paused) return;
		scrollState.current = {
			top: element.scrollTop,
			height: element.clientHeight,
		};
		const follow = new ResizeObserver(() => {
			element.scrollTop = element.scrollHeight;
			scrollState.current = {
				top: element.scrollTop,
				height: element.clientHeight,
			};
		});
		follow.observe(element);
		if (element.firstElementChild) follow.observe(element.firstElementChild);
		return () => follow.disconnect();
	}, [paused]);
	const matches = useMemo(() => {
		const indices: number[] = [];
		if (!term) return indices;
		const needle = term.toLowerCase();
		rows.forEach(({ line, stack }, i) => {
			if (
				line.message.toLowerCase().includes(needle) ||
				stack.some((t) => t.toLowerCase().includes(needle))
			)
				indices.push(i);
		});
		return indices;
	}, [term, rows]);
	function jump(delta: number) {
		const n =
			((cursor < 0 && delta < 0 ? 0 : cursor) + delta + matches.length) %
			matches.length;
		select(n);
		pause(true);
		virtual.scrollToIndex(matches[n] ?? 0, { align: "center" });
	}
	const output = () =>
		lines
			.filter(
				(l) =>
					!hidden.includes(l.level) && (!chatOnly || looksLikeChat(l.message)),
			)
			.map((l) => [l.timestamp, l.level, l.message].join(" "))
			.join("\n");
	return (
		<section className="console" data-dense={dense} aria-label="Server console">
			<header className="console-heading">
				<div className="console-heading-title">
					<span className="console-heading-icon">
						<SquareTerminal size={20} aria-hidden="true" />
					</span>
					<div>
						<h2>Console {demo && "· Simulation"}</h2>
					</div>
				</div>
				<div className="console-status" data-phase={phase}>
					<output id={statusId} ref={streamOutput} tabIndex={-1}>
						<span aria-hidden="true" className="console-signal" />
						{phase === "live" && !enabled ? "Read-only console" : message}
					</output>
					<small>
						{lines.length} lines · {lost} outside buffer
						{term && ` · ${matches.length} matches`}
					</small>
					{canRetry && (
						<button
							type="button"
							onClick={() => {
								streamOutput.current?.focus({ preventScroll: true });
								retryNow();
							}}
						>
							Reconnect stream
						</button>
					)}
				</div>
			</header>
			<div className="tools console-tools">
				<button
					type="button"
					className="console-follow"
					aria-pressed={paused}
					onClick={() => pause(!paused)}
				>
					{paused ? (
						<Play size={15} aria-hidden="true" />
					) : (
						<Pause size={15} aria-hidden="true" />
					)}
					{paused ? "Jump to latest" : "Pause scrolling"}
					{paused && waiting > 0 && <span> +{waiting}</span>}
				</button>
				<div className="console-search-group">
					<span className="console-search-icon">
						<Search size={16} aria-hidden="true" />
					</span>
					<input
						aria-label="Search logs"
						placeholder="Search logs"
						value={term}
						onChange={(e) => {
							search(e.target.value);
							select(-1);
						}}
					/>
					<button
						type="button"
						aria-label="Previous match"
						disabled={!matches.length}
						onClick={() => jump(-1)}
					>
						<ChevronUp size={16} aria-hidden="true" /> <span>Previous</span>
					</button>
					<button
						type="button"
						aria-label="Next match"
						disabled={!matches.length}
						onClick={() => jump(1)}
					>
						<ChevronDown size={16} aria-hidden="true" /> <span>Next</span>
					</button>
				</div>
				<div className="console-options">
					<button
						type="button"
						aria-pressed={dense}
						onClick={() => setDense(!dense)}
					>
						Compact
					</button>
					<fieldset className="console-filter-group" aria-label="Log severity">
						<button
							type="button"
							aria-pressed={!chatOnly && hidden.length === 0}
							onClick={() => {
								hide([]);
								setChatOnly(false);
							}}
						>
							All
						</button>
						<button
							type="button"
							aria-pressed={chatOnly}
							title="Chat-like lines identified by Minecraft player message format; not a protocol category"
							onClick={() => {
								hide([]);
								setChatOnly(!chatOnly);
							}}
						>
							Chat
						</button>
						{["INFO", "WARN", "ERROR", "FATAL", "DEBUG"].map((level) => (
							<button
								type="button"
								key={level}
								aria-label={`${level} ${counts.get(level) ?? 0}`}
								aria-description={`${counts.get(level) ?? 0} lines`}
								aria-pressed={!chatOnly && !hidden.includes(level)}
								onClick={() => {
									setChatOnly(false);
									hide((previous) =>
										nextHiddenSeverities(previous, chatOnly, level),
									);
								}}
							>
								{level}{" "}
								<span className="level-count">{counts.get(level) ?? 0}</span>
							</button>
						))}
					</fieldset>
					<fieldset
						className="console-action-group"
						aria-label="Log view actions"
					>
						<button
							type="button"
							aria-pressed={wrap}
							onClick={() => {
								toggle(!wrap);
								virtual.measure();
							}}
						>
							<WrapText size={15} aria-hidden="true" /> Wrap
						</button>
						<button
							type="button"
							onClick={() =>
								navigator.clipboard
									.writeText(output())
									.catch(() =>
										report(
											"Clipboard unavailable. Use Download to save the visible logs.",
										),
									)
							}
						>
							<Copy size={15} aria-hidden="true" /> Copy logs
						</button>
						<button
							type="button"
							onClick={() => {
								const a = document.createElement("a");
								a.href = URL.createObjectURL(
									new Blob([output()], { type: "text/plain" }),
								);
								a.download = `${id}.log`;
								a.click();
								setTimeout(() => URL.revokeObjectURL(a.href), 1000);
							}}
						>
							<Download size={15} aria-hidden="true" /> Download
						</button>
						<button
							type="button"
							onClick={() => {
								buffer.current = [];
								setLines([]);
								pause(false);
								loss(0);
							}}
						>
							<Trash2 size={15} aria-hidden="true" /> Clear view
						</button>
					</fieldset>
				</div>
			</div>
			<div className="terminal">
				{paused && (
					<button
						type="button"
						className="jump-live"
						onClick={() => pause(false)}
					>
						Jump to live {waiting > 0 && ` · ${waiting}`}
					</button>
				)}
				<section
					className="logs"
					data-fixed={!dynamic}
					onKeyDown={(e) => {
						if (e.target !== e.currentTarget) return;
						const area = e.currentTarget;
						if (e.key === "End") {
							e.preventDefault();
							area.scrollTop = area.scrollHeight;
							pause(false);
						} else if (["PageUp", "Home", "ArrowUp"].includes(e.key)) {
							e.preventDefault();
							pause(true);
							area.scrollTop =
								e.key === "Home"
									? 0
									: area.scrollTop -
										(e.key === "PageUp" ? area.clientHeight : 26);
						}
					}}
					aria-label="Console output"
					ref={viewport}
					onWheel={(e) => {
						if (e.deltaY < 0) pause(true);
					}}
					onScroll={(event) => {
						const view = event.currentTarget;
						const prev = scrollState.current;
						scrollState.current = {
							top: view.scrollTop,
							height: view.clientHeight,
						};
						if (
							view.clientHeight === prev.height &&
							view.scrollTop < prev.top &&
							view.scrollHeight - view.clientHeight - view.scrollTop > 24
						)
							pause(true);
					}}
				>
					{!lines.length &&
						(enabled || demo
							? "Waiting for console output…"
							: "No console output. Start the server to receive logs.")}
					<div style={{ height: virtual.getTotalSize(), position: "relative" }}>
						{virtual.getVirtualItems().map((item) => {
							const row = rows[item.index];
							if (!row) return null;
							const { line, count, stack } = row;
							return (
								<div
									key={dynamic ? line.seq : item.index}
									data-index={item.index}
									data-seq={line.seq}
									data-severity={line.level}
									ref={dynamic ? virtual.measureElement : undefined}
									style={{
										position: "absolute",
										top: 0,
										width: "100%",
										transform: `translateY(${item.start}px)`,
										whiteSpace: wrap ? "pre-wrap" : "pre",
										background:
											item.index === matches[cursor]
												? "var(--accent-soft)"
												: undefined,
									}}
								>
									{line.boundary && (
										<span className="console-gap">
											Connection restored · Output may be incomplete
										</span>
									)}
									{row.gap > 0 && (
										<span className="console-gap">
											Gap · {row.gap} {row.gap === 1 ? "line" : "lines"}{" "}
											unavailable
										</span>
									)}
									<time>{line.timestamp.slice(11, 19)}</time>{" "}
									<strong data-level={line.level}>{line.level}</strong>{" "}
									<span className="log-source">{line.source}</span>{" "}
									<LogText term={term} text={line.message} />{" "}
									{count > 1 && `×${count}`}
									{stack.length > 0 && (
										<details>
											<summary>{stack.length} stack lines</summary>
											<LogText term={term} text={stack.join("\n")} />
										</details>
									)}
								</div>
							);
						})}
					</div>
				</section>
				<form
					onSubmit={async (e) => {
						e.preventDefault();
						const input = e.currentTarget.querySelector("input");
						if (
							!input?.value.trim() ||
							!writable ||
							sending.current ||
							!navigator.onLine ||
							location.pathname !== `/instances/${id}/console`
						)
							return;
						if (Date.now() - sampledAt > 3500) {
							report(
								"Process state is stale. Check the target before retrying.",
							);
							return;
						}
						const command = input.value;
						sending.current = true;
						setPending(true);
						try {
							await submit(`/${id}/command`, { command });
							report("");
							input.value = "";
							if (!/pass|token|login|secret|auth|register/i.test(command))
								history.current = [...history.current.slice(-99), command];
							index.current = history.current.length;
						} catch {
							report("Command rejected");
						} finally {
							sending.current = false;
							setPending(false);
						}
					}}
				>
					<label
						className="command-target"
						htmlFor="console-command"
						title={`${name} (${id})`}
					>
						{name.length > 12 && id.length < name.length ? id : name} ›
					</label>
					<input
						id="console-command"
						autoComplete="off"
						list="server-commands"
						aria-label="Command"
						enterKeyHint="send"
						autoCorrect="off"
						autoCapitalize="off"
						aria-describedby={statusId}
						aria-description={`Command target: ${name} (${id})`}
						placeholder={commandHint}
						disabled={!writable}
						readOnly={pending}
						maxLength={2048}
						onKeyDown={(e) => {
							if (sending.current || !["ArrowUp", "ArrowDown"].includes(e.key))
								return;
							e.preventDefault();
							index.current = Math.max(
								0,
								Math.min(
									history.current.length,
									index.current + (e.key === "ArrowUp" ? -1 : 1),
								),
							);
							e.currentTarget.value = history.current[index.current] ?? "";
						}}
					/>
					<datalist id="server-commands">
						{[...new Set(["help", "list", ...history.current])].map((cmd) => (
							<option key={cmd} value={cmd} />
						))}
					</datalist>
					<button type="submit" disabled={!writable || pending}>
						{pending ? "Sending…" : "Send"}
					</button>
				</form>
			</div>
			{error && <p role="alert">{error}</p>}
		</section>
	);
}
