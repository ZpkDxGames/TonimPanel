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
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { WsConsoleBatchPayloadLinesItem } from "../contracts";
import { listen, retryNow, useStream } from "../stores/telemetry";
import { consoleConnection } from "./consoleConnection";
import { looksLikeChat, nextHiddenSeverities } from "./consoleFilters";
import { submit } from "./Instances";

type Line = ReturnType<typeof WsConsoleBatchPayloadLinesItem.parse>;
// Chat is a format-based filter; the daemon contract exposes severity, not chat category.

function rich(text: string) {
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
	let tone = "",
		offset = 0;
	// biome-ignore lint/suspicious/noControlCharactersInRegex: parse ANSI escape sequences as inert spans
	return text.split(/(\u001b\[[\d;]*m|§[a-fr0-9k-o])/gi).map((part) => {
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
				{part}
			</span>
		);
	});
}
export default function Console({
	id,
	enabled,
}: {
	id: string;
	enabled: boolean;
}) {
	const status = useStream((s) => s.status);
	const transport = useStream((s) => s.transport);
	const stale = useStream((s) => s.stale);
	const { writable, canRetry, message, commandHint, phase } = consoleConnection(
		{ status, transport, stale },
		enabled,
	);
	const statusId = useId();
	const sending = useRef(false);
	const streamOutput = useRef<HTMLOutputElement>(null);
	const buffer = useRef<Line[]>([]),
		viewport = useRef<HTMLDivElement>(null),
		history = useRef<string[]>([]),
		index = useRef(0);
	const [lines, setLines] = useState<Line[]>([]),
		[lost, loss] = useState(0),
		[paused, pause] = useState(false),
		[wrap, toggle] = useState(() => localStorage.getItem("wrap") === "true"),
		[term, search] = useState(""),
		[hidden, hide] = useState<string[]>([]),
		[chatOnly, setChatOnly] = useState(false),
		[cursor, select] = useState(0),
		[error, report] = useState(""),
		[pending, setPending] = useState(false);
	useEffect(() => {
		let scheduled = 0,
			last = 0;
		const detach = listen(id, ({ payload }) => {
			const fresh = payload.lines.filter((l) => l.seq > last);
			if (!fresh.length) return;
			const first = fresh[0]?.seq ?? last + 1;
			if (first > last + 1) {
				const gap = first - last - 1;
				loss((n) => n + gap);
			}
			last = fresh.at(-1)?.seq ?? last;
			buffer.current.push(...fresh);
			if (buffer.current.length > 10000) {
				const overflow = buffer.current.length - 10000;
				loss((n) => n + overflow);
				buffer.current.splice(0, buffer.current.length - 10000);
			}
			if (!scheduled)
				scheduled = requestAnimationFrame(() => {
					scheduled = 0;
					setLines([...buffer.current]);
				});
		});
		return () => {
			cancelAnimationFrame(scheduled);
			detach();
		};
	}, [id]);
	const counts = useMemo(() => {
		const totals = new Map<string, number>();
		for (const line of lines)
			totals.set(line.level, (totals.get(line.level) ?? 0) + 1);
		return totals;
	}, [lines]);
	const rows = useMemo(() => {
		const result: { line: Line; count: number; stack: string[] }[] = [];
		for (const line of lines) {
			if (
				hidden.includes(line.level) ||
				(chatOnly && !looksLikeChat(line.message))
			)
				continue;
			const prev = result[result.length - 1];
			if (prev && /^\s*(at |Caused by:|\.\.\. \d+ more)/.test(line.message))
				prev.stack.push(line.message);
			else if (
				prev &&
				prev.line.message === line.message &&
				prev.line.level === line.level
			)
				prev.count++;
			else result.push({ line, count: 1, stack: [] });
		}
		return result;
	}, [lines, hidden, chatOnly]);
	const virtual = useVirtualizer({
		count: rows.length,
		getScrollElement: () => viewport.current,
		estimateSize: () => 26,
		overscan: 10,
		getItemKey: (i) => rows[i]?.line.seq ?? i,
	});
	useEffect(() => {
		if (!paused && rows.length)
			virtual.scrollToIndex(rows.length - 1, { align: "end" });
	}, [paused, rows, virtual]);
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
	const matches = useMemo(
		() =>
			term
				? rows.flatMap(({ line, stack }, i) =>
						[line.message, ...stack].some((t) =>
							t.toLowerCase().includes(term.toLowerCase()),
						)
							? [i]
							: [],
					)
				: [],
		[term, rows],
	);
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
		<section className="console" aria-label="Server console">
			<header className="console-heading">
				<div className="console-heading-title">
					<span className="console-heading-icon">
						<SquareTerminal size={20} aria-hidden="true" />
					</span>
					<div>
						<h2>Live console</h2>
						<p>Server output and commands</p>
					</div>
				</div>
				<div className="console-status" data-phase={phase}>
					<output id={statusId} ref={streamOutput} tabIndex={-1}>
						<span aria-hidden="true" className="console-signal" />
						{message}
					</output>
					<small>
						{lines.length} lines · {lost} dropped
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
						disabled={!matches.length}
						onClick={() => jump(-1)}
					>
						<ChevronUp size={16} aria-hidden="true" /> Previous
					</button>
					<button
						type="button"
						disabled={!matches.length}
						onClick={() => jump(1)}
					>
						<ChevronDown size={16} aria-hidden="true" /> Next
					</button>
					{term && <small>{matches.length} matches</small>}
				</div>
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
					<button type="button" onClick={() => pause(!paused)}>
						{paused ? (
							<Play size={15} aria-hidden="true" />
						) : (
							<Pause size={15} aria-hidden="true" />
						)}
						{paused ? "Jump to latest" : "Pause scrolling"}
					</button>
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
							loss(0);
						}}
					>
						<Trash2 size={15} aria-hidden="true" /> Clear view
					</button>
				</fieldset>
			</div>
			<div className="terminal">
				<div
					className="logs"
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
					{!lines.length && "Waiting for console output…"}
					<div style={{ height: virtual.getTotalSize(), position: "relative" }}>
						{virtual.getVirtualItems().map((item) => {
							const row = rows[item.index];
							if (!row) return null;
							const { line, count, stack } = row;
							return (
								<div
									key={line.seq}
									data-index={item.index}
									data-severity={line.level}
									ref={virtual.measureElement}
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
									<time>{line.timestamp.slice(11, 19)}</time>{" "}
									<strong data-level={line.level}>{line.level}</strong>{" "}
									<span className="log-source">{line.source}</span>{" "}
									{rich(line.message)} {count > 1 && `×${count}`}
									{stack.length > 0 && (
										<details>
											<summary>{stack.length} stack lines</summary>
											{rich(stack.join("\n"))}
										</details>
									)}
								</div>
							);
						})}
					</div>
				</div>
				<form
					onSubmit={async (e) => {
						e.preventDefault();
						const input = e.currentTarget.querySelector("input");
						if (!input?.value.trim() || !writable || sending.current) return;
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
					<span aria-hidden="true">&gt;</span>
					<input
						aria-label="Command"
						enterKeyHint="send"
						autoCorrect="off"
						autoCapitalize="off"
						aria-describedby={statusId}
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
					<button type="submit" disabled={!writable || pending}>
						{pending ? "Sending…" : "Send"}
					</button>
				</form>
			</div>
			{error && <p role="alert">{error}</p>}
		</section>
	);
}
