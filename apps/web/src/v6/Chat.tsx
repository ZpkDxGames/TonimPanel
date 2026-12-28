import * as Menu from "@radix-ui/react-dropdown-menu";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	type CSSProperties,
	type Dispatch,
	type SetStateAction,
	type FormEvent,
	Fragment,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { z } from "zod";
import { request, RequestError } from "../api/request";
import {
	ApiChatClearResult,
	ApiChatMessage,
	type ApiChatSegment,
	ApiChatSnapshot,
} from "../contracts";
import { Icon } from "./Icon";
import { liveErrorMessage, useRosterQueries } from "./live";
import {
	activeBackend,
	currentRoster,
	rosterGeneration,
} from "./player-directory";
import { usePrefs } from "./Overlays";
import type { Instance } from "./live-adapters";
import { PlayerSkin } from "./PlayerSkin";
import { ChatSkeleton, SkeletonRows } from "./Skeleton";
import { useChatViewport } from "./chat-viewport";
import { Modal, Picker, usePrompt } from "./UI";
import { dayLabel, localDay, rosterSummary } from "./presentation-groups";
import {
	appendedCount,
	continuesSender,
	threadMessages,
	updateDraft,
	getDraft,
	settleOperation,
	type ChatOperation,
	type ChatOperationStatus,
	type ChatViewState,
} from "./chat-thread";

export { defaultChatView, type ChatViewState } from "./chat-thread";

type Message = z.infer<typeof ApiChatMessage>;
type Segment = z.infer<typeof ApiChatSegment>;
const deliveryLabels = {
	received: "",
	queued: "Queued",
	sending: "Sending",
	delivered: "Delivered",
	partial: "Partially delivered",
	failed: "Delivery failed",
	no_recipients: "No players online",
	unavailable: "Server unavailable",
	denied: "Server declined delivery",
	unknown: "Delivery unconfirmed",
};
const named: Record<string, string> = {
	black: "#000000",
	dark_blue: "#0000aa",
	dark_green: "#00aa00",
	dark_aqua: "#00aaaa",
	dark_red: "#aa0000",
	dark_purple: "#aa00aa",
	gold: "#ffaa00",
	gray: "#aaaaaa",
	dark_gray: "#555555",
	blue: "#5555ff",
	green: "#55ff55",
	aqua: "#55ffff",
	red: "#ff5555",
	light_purple: "#ff55ff",
	yellow: "#ffff55",
	white: "#ffffff",
};
const luminance = (rgb: number[]) =>
	rgb.reduce((result, value, index) => {
		const channel = value / 255;
		return (
			result +
			(channel <= 0.04045
				? channel / 12.92
				: ((channel + 0.055) / 1.055) ** 2.4) *
				([0.2126, 0.7152, 0.0722][index] ?? 0)
		);
	}, 0);
function readableColor(rgb: number[], background: number[], edge: number) {
	const bg = luminance(background);
	for (let i = 0; i <= 20; i++) {
		const candidate = rgb.map((value) =>
			Math.round(value + ((edge - value) * i) / 20),
		);
		const fg = luminance(candidate);
		if ((Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) >= 4.5)
			return `rgb(${candidate.join(" ")})`;
	}
}
function SegmentText({ part }: { part: Segment }) {
	const rgb =
		part.color &&
		(Object.hasOwn(named, part.color) ? named[part.color] : part.color);
	const channels =
		rgb && /^#[\da-f]{6}$/i.test(rgb)
			? [1, 3, 5].map((i) => Number.parseInt(rgb.slice(i, i + 2), 16))
			: null;
	const style = {
		...(channels
			? {
					"--chat-color-dark": readableColor(channels, [30, 41, 61], 255),
					"--chat-color-light": readableColor(channels, [227, 234, 249], 0),
				}
			: {}),
		fontWeight: part.bold ? 700 : undefined,
		fontStyle: part.italic ? "italic" : undefined,
		textDecorationLine:
			[part.underlined && "underline", part.strikethrough && "line-through"]
				.filter(Boolean)
				.join(" ") || undefined,
	} as CSSProperties;
	return (
		<span className="chat-segment" style={style}>
			{part.text}
		</span>
	);
}
const timeFormat = new Intl.DateTimeFormat(undefined, {
	hour: "numeric",
	minute: "2-digit",
});
function time(value: string) {
	const date = new Date(value);
	return Number.isNaN(date.valueOf()) ? "" : timeFormat.format(date);
}

function PlayerRoster({
	data,
	selected,
	stale,
	instances,
	openPlayer,
}: {
	openPlayer: (player: { id: string; name: string }) => void;
	data: z.infer<typeof ApiChatSnapshot> | undefined;
	selected: string;
	stale: boolean;
	instances: readonly Instance[];
}) {
	const servers =
		data?.targets.filter(
			(item) => selected === "universal" || selected === item.id,
		) ?? [];
	const [now, tick] = useState(Date.now);
	useEffect(() => {
		const timer = window.setInterval(() => tick(Date.now()), 2000);
		return () => window.clearInterval(timer);
	}, []);
	const prefs = usePrefs();
	const managed = new Map(instances.map((server) => [server.id, server]));
	const canRead = (id: string) => {
		const instance = managed.get(id);
		return !instance || activeBackend(instance);
	};
	const queries = useRosterQueries(
		servers.map((server) => ({
			id: server.id,
			enabled:
				server.connected && !stale && !!data?.available && canRead(server.id),
			generation: rosterGeneration(managed.get(server.id)),
		})),
		prefs.cadence !== "paused",
	);
	const rows = servers.map((server, index) => {
		const players = queries[index];
		const names = players?.data?.connected
			? Array.from(
					new Map(
						players.data.online.map((player) => [player.id, player]),
					).values(),
				)
			: null;
		const fresh = currentRoster(
			players?.data,
			players?.dataUpdatedAt ?? 0,
			now,
			players?.isError ?? false,
			!!data?.available && !stale && server.connected && canRead(server.id),
		);

		return {
			server,
			players,
			names,
			fresh,
			ids: names?.map((player) => player.id) ?? [],
		};
	});
	const summary = rosterSummary(rows);
	const count = summary.complete
		? `${summary.count} online`
		: summary.reporting
			? `${summary.count} observed online · ${summary.reporting}/${summary.total} targets reporting`
			: "Online count unavailable";
	return (
		<aside className="chat-roster" aria-labelledby="chat-roster-title">
			<header>
				<Icon name="users" size={17} />
				<h2 id="chat-roster-title">Players by chat target</h2>
			</header>
			<div className="chat-roster-summary">
				<strong>{count}</strong>
				<small>
					{selected === "universal"
						? "Java chat targets · unique player IDs"
						: "Selected Java chat target"}
				</small>
			</div>
			{rows.length ? (
				rows.map(({ server, players, names, fresh }) => {
					const status = fresh
						? `${names?.length ?? 0} online`
						: names
							? `Last reported: ${names.length} online`
							: !server.connected
								? "Chat connection offline"
								: !canRead(server.id)
									? "Server not running"
									: players?.isPending && !stale
										? "Loading roster…"
										: "Roster unavailable";
					return (
						<section
							key={server.id}
							className="chat-roster-group"
							aria-label={server.name}
						>
							<h3>{server.name}</h3>
							<p>{status}</p>
							{!names &&
								players?.isPending &&
								server.connected &&
								!stale &&
								canRead(server.id) && (
									<SkeletonRows label="Loading roster…" rows={2} />
								)}
							{names && names.length > 0 && (
								<ul
									aria-label={
										fresh ? "Online players" : "Last reported players"
									}
								>
									{names.map((player) => (
										<li key={player.id}>
											{fresh ? (
												<button
													type="button"
													className="chat-player-link"
													onClick={() =>
														openPlayer({ id: player.id, name: player.name })
													}
													aria-label={`Inspect ${player.name} on ${server.name}`}
												>
													<PlayerSkin player={player} network />
													<Icon name="chevron" size={14} />
												</button>
											) : (
												<PlayerSkin player={player} network />
											)}
										</li>
									))}
								</ul>
							)}
						</section>
					);
				})
			) : (
				<p>
					{!data?.available
						? "Player lists are unavailable."
						: "No player roster for this destination."}
				</p>
			)}
		</aside>
	);
}

const detailTime = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeStyle: "medium",
});
function MessageInfo({
	item,
	scope,
	dismiss,
}: {
	item: Message;
	scope: string | null;
	dismiss: () => void;
}) {
	const peers = item.destinations ?? [];
	const counts = new Map<(typeof peers)[number]["status"], number>();
	for (const peer of peers)
		counts.set(peer.status, (counts.get(peer.status) ?? 0) + 1);
	const stamp = new Date(item.at);
	return (
		<Modal title="Message info" kind="chat-info" dismiss={dismiss}>
			{() => (
				<>
					<dl className="chat-info-fields">
						<div>
							<dt>{item.kind === "player" ? "Source" : "Destination"}</dt>
							<dd>{scope ?? "Not reported"}</dd>
						</div>
						<div>
							<dt>Time</dt>
							<dd>
								{Number.isNaN(stamp.valueOf()) ? (
									"Not reported"
								) : (
									<time dateTime={item.at}>{detailTime.format(stamp)}</time>
								)}
							</dd>
						</div>
						<div>
							<dt>Overall status</dt>
							<dd>
								{item.delivery === "received"
									? "Received from Minecraft"
									: deliveryLabels[item.delivery]}
							</dd>
						</div>
					</dl>
					<section aria-labelledby="chat-info-delivery">
						<h3 id="chat-info-delivery">Delivery by server</h3>
						{item.kind === "player" ? (
							<p>
								Per-server delivery is not tracked for incoming Minecraft
								messages.
							</p>
						) : !peers.length ? (
							<p>No per-server delivery details were reported.</p>
						) : (
							<>
								<p>Counts are by server, not player.</p>
								<ul
									className="chat-info-totals"
									aria-label="Server counts by result"
								>
									{Array.from(counts, ([status, count]) => (
										<li key={status}>
											{deliveryLabels[status]}: <strong>{count}</strong>
										</li>
									))}
								</ul>
								<ul
									className="chat-info-peers"
									aria-label="Per-server delivery"
								>
									{peers.map((peer) => (
										<li key={peer.id}>
											<strong>{peer.name}</strong>
											<span>{deliveryLabels[peer.status]}</span>
										</li>
									))}
								</ul>
							</>
						)}
					</section>
				</>
			)}
		</Modal>
	);
}
function ChatMessage({
	item,
	scope,
	retryReady,
	retryBusy,
	retry,
	clearReady,
	clear,
	continuation,
	continues,
}: {
	continuation: boolean;
	continues: boolean;
	item: Message;
	scope: string | null;
	retryReady: boolean;
	retryBusy: boolean;
	retry: () => void;
	clearReady: boolean;
	clear: () => void;
}) {
	const [menuOpen, setMenuOpen] = useState(false);
	const [infoOpen, setInfoOpen] = useState(false);
	const row = useRef<HTMLLIElement>(null);
	const afterMenu = useRef<(() => void) | null>(null);
	const press = useRef<{ timer: number; x: number; y: number } | null>(null);
	function cancelPress() {
		if (press.current) window.clearTimeout(press.current.timer);
		press.current = null;
	}
	useEffect(
		() => () => {
			if (press.current) window.clearTimeout(press.current.timer);
		},
		[],
	);
	const canOffer = retryReady && item.retryable && item.kind !== "player";
	const isDashboard = item.kind === "dashboard";
	return (
		<Menu.Root modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
			<li
				ref={row}
				// biome-ignore lint/a11y/noNoninteractiveTabindex: Every message has keyboard access to its context menu.
				tabIndex={0}
				className={`chat-line chat-line--${item.kind}`}
				data-continuation={continuation}
				data-continues={continues}
				aria-haspopup="menu"
				aria-keyshortcuts="Shift+F10 ContextMenu"
				onPointerDown={(event) => {
					if (
						event.pointerType !== "touch" ||
						!(event.target instanceof Element) ||
						!event.target.closest(".chat-entry")
					)
						return;
					cancelPress();
					press.current = {
						x: event.clientX,
						y: event.clientY,
						timer: window.setTimeout(() => {
							cancelPress();
							row.current?.focus({ preventScroll: true });
							setMenuOpen(true);
						}, 550),
					};
				}}
				onPointerMove={(event) => {
					if (
						press.current &&
						Math.hypot(
							press.current.x - event.clientX,
							press.current.y - event.clientY,
						) > 10
					)
						cancelPress();
				}}
				onPointerUp={cancelPress}
				onPointerCancel={cancelPress}
				onContextMenu={(event) => {
					cancelPress();
					const messageArea =
						event.target instanceof Element &&
						event.target.closest(".chat-entry, .player-name");
					if (!messageArea || !row.current?.contains(messageArea)) return;
					event.preventDefault();
					row.current?.focus({ preventScroll: true });
					setMenuOpen(true);
				}}
				onKeyDown={(event) => {
					if (
						event.target === row.current &&
						(event.key === "ContextMenu" ||
							(event.shiftKey && event.key === "F10"))
					) {
						event.preventDefault();
						setMenuOpen(true);
					}
				}}
			>
				{item.kind === "player" && (
					<span className="chat-avatar-slot">
						{!continuation && (
							<PlayerSkin player={{ name: item.author }} headOnly network />
						)}
					</span>
				)}
				<div className="chat-entry">
					<Menu.Trigger asChild>
						<span
							className="chat-menu-anchor"
							tabIndex={-1}
							aria-hidden="true"
						/>
					</Menu.Trigger>
					<header
						className={`chat-byline${continuation ? " chat-byline--continuation" : ""}`}
					>
						{!isDashboard && (
							<strong>
								{item.kind === "announcement" ? "System message" : item.author}
							</strong>
						)}
						{item.channel === "universal" && (
							<span
								className="chat-channel"
								role="img"
								aria-label="Universal chat"
							>
								[U]
							</span>
						)}
						{scope && <span>{scope}</span>}
						{time(item.at) && <time dateTime={item.at}>{time(item.at)}</time>}
					</header>
					<div className="chat-bubble">
						{isDashboard && (
							<span className="chat-in-game-prefix">
								<b>[Dashboard]</b>{" "}
								<span className="chat-author">{item.author}</span>{" "}
								<span className="chat-arrow" aria-hidden="true">
									»
								</span>{" "}
							</span>
						)}
						{item.segments.map((part, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: a style run has no identity beyond its immutable position within this message.
							<SegmentText key={index} part={part} />
						))}
					</div>
					{item.delivery !== "received" && (
						<div className="chat-receipt">
							<small className="chat-delivery" data-state={item.delivery}>
								<Icon
									name={
										item.delivery === "delivered"
											? "check"
											: item.delivery === "queued" ||
													item.delivery === "sending"
												? "clock"
												: "chat-info"
									}
									size={12}
								/>
								{deliveryLabels[item.delivery]}
							</small>
						</div>
					)}
				</div>
				{infoOpen && (
					<MessageInfo
						item={item}
						scope={scope}
						dismiss={() => setInfoOpen(false)}
					/>
				)}
			</li>
			<Menu.Portal>
				<Menu.Content
					align="end"
					collisionPadding={10}
					sideOffset={6}
					className="glass menu"
					onCloseAutoFocus={(event) => {
						event.preventDefault();
						const action = afterMenu.current;
						afterMenu.current = null;
						if (action || document.activeElement === document.body)
							row.current?.focus({ preventScroll: true });
						action?.();
					}}
				>
					<Menu.Item
						onSelect={() => {
							afterMenu.current = () => setInfoOpen(true);
						}}
					>
						<Icon name="chat-info" size={16} />
						Info
					</Menu.Item>
					{canOffer && (
						<Menu.Item disabled={retryBusy} onSelect={retry}>
							<Icon name="retry" size={16} />
							Resend to undelivered servers
						</Menu.Item>
					)}
					{clearReady && (
						<Menu.Item
							onSelect={() => {
								afterMenu.current = clear;
							}}
						>
							<Icon name="trash" size={16} />
							Clear chat history
						</Menu.Item>
					)}
				</Menu.Content>
			</Menu.Portal>
		</Menu.Root>
	);
}

export function Chat({
	enabled,
	writeReady,
	scopeLabel,
	privatePilot,
	instances,
	view,
	change,
	openPlayer,
}: {
	view: ChatViewState;
	change: Dispatch<SetStateAction<ChatViewState>>;
	openPlayer: (player: { id: string; name: string }) => void;
	enabled: boolean;
	writeReady: boolean;
	scopeLabel?: string;
	privatePilot?: boolean;
	instances: readonly Instance[];
}) {
	const queryClient = useQueryClient();
	const query = useQuery({
		queryKey: ["v6-chat"],
		queryFn: async ({ signal }) =>
			ApiChatSnapshot.parse(
				await request("/api/chat", {
					cache: "no-store",
					signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
				}),
			),
		enabled,
		refetchInterval: 3000,
		refetchOnReconnect: true,
		gcTime: 0,
	});
	const ask = usePrompt();
	const ref = useRef<HTMLOListElement>(null);
	const composer = useRef<HTMLTextAreaElement>(null);
	const destinations = useRef<HTMLElement>(null);
	useChatViewport(composer);
	const follow = useRef(true);
	const { target } = view;
	const [conversationsOpen, setConversationsOpen] = useState(true);
	useLayoutEffect(() => {
		if (query.isPending || !conversationsOpen) return;
		const list = destinations.current;
		const selected = list?.querySelector<HTMLElement>(
			`[data-chat-target="${CSS.escape(target)}"]`,
		);
		if (!list || !selected || list.scrollWidth <= list.clientWidth) return;
		const outer = list.getBoundingClientRect(),
			inner = selected.getBoundingClientRect();
		if (inner.right > outer.right) list.scrollLeft += inner.right - outer.right;
		else if (inner.left < outer.left)
			list.scrollLeft -= outer.left - inner.left;
	}, [target, query.isPending, conversationsOpen]);
	const setTarget = (next: string) =>
		change((current) => ({ ...current, target: next }));
	const [requestedKind, setKind] = useState<"chat" | "announcement">("chat");
	const draft = getDraft(view, target);
	const setDraft = (value: string) =>
		change((current) => updateDraft(current, target, value));
	const [unread, setUnread] = useState(0);
	const priorThread = useRef<{ target: string; ids: string[] } | null>(null);
	const [rosterOpen, setRosterOpen] = useState(false);
	const [lastSent, setLastSent] = useState<Message["id"] | null>(null);
	const localLock = useRef<string | null>(null);
	const operation = view.operation;
	const busy = !!operation;
	const [optimistic, setOptimistic] = useState<Message[]>([]);
	const mounted = useRef(false);
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);
	function beginOperation(kind: ChatOperation["kind"]) {
		if (busy || localLock.current) return null;
		const id = crypto.randomUUID();
		localLock.current = id;
		change((current) => ({
			...current,
			operation: { id, kind },
			operationStatus: undefined,
		}));
		return id;
	}
	function finishOperation(
		id: string,
		status?: ChatOperationStatus,
		sent?: { target: string; draft: string },
	) {
		change((current) => settleOperation(current, id, status, sent));
		if (localLock.current === id) localLock.current = null;
	}
	const refreshChat = () =>
		queryClient.invalidateQueries({ queryKey: ["v6-chat"], exact: true });
	const data = query.data;
	const targets = data?.targets ?? [];
	const kind = data?.can_announce ? requestedKind : "chat";
	const destination = targets.find((item) => item.id === target);
	const onlineCount = targets.filter((item) => item.connected).length;
	const chatStale = query.isError || !enabled || !writeReady;
	const targetItems = [
		["universal", "Universal"],
		...(target !== "universal" && !destination
			? [[target, `${target} · unavailable`]]
			: []),
		...targets.map((server) => [
			server.id,
			server.connected ? server.name : `${server.name} · offline`,
		]),
	];
	const kindItems = data?.can_announce
		? [
				["chat", "Chat message"],
				["announcement", "Announcement"],
			]
		: [["chat", "Chat message"]];
	const permitted = kind === "chat" ? data?.can_send : data?.can_announce;
	const ready = Boolean(
		enabled &&
			writeReady &&
			!query.isError &&
			data?.available &&
			permitted &&
			(target === "universal" ? onlineCount > 0 : destination?.connected),
	);
	const readyNow = useRef(ready);
	useEffect(() => {
		readyNow.current = ready;
	}, [ready]);
	const serverMessages = data?.messages;
	const allMessages = useMemo(
		() => [
			...(serverMessages ?? []),
			...optimistic.filter(
				(item) => !serverMessages?.some((row) => row.id === item.id),
			),
		],
		[serverMessages, optimistic],
	);
	const messages = useMemo(
		() => threadMessages(allMessages, target),
		[allMessages, target],
	);
	const latestByTarget = useMemo(
		() =>
			new Map(
				["universal", ...targets.map((item) => item.id), target].map((id) => [
					id,
					threadMessages(allMessages, id).at(-1),
				]),
			),
		[allMessages, targets, target],
	);
	const messageIds = useMemo(
		() => messages.map((item) => String(item.id)),
		[messages],
	);
	const lastDelivery =
		lastSent === null
			? null
			: messages.find((item) => item.id === lastSent)?.delivery;
	const mutationReady = Boolean(
		enabled && writeReady && data?.available && !query.isError,
	);
	const mutationReadyNow = useRef(mutationReady);
	useEffect(() => {
		mutationReadyNow.current = mutationReady;
	}, [mutationReady]);
	const retryReady = mutationReady && !busy;
	const clearReady = mutationReady && !busy;
	async function clearHistory() {
		if (!clearReady) return;
		const id = beginOperation("clear");
		if (!id) return;
		let status: ChatOperationStatus | undefined;
		try {
			if (
				!(await ask({
					title: "Clear chat history?",
					detail:
						"This clears only the dashboard history for all servers, not Minecraft logs or messages already sent. Pending sends will still continue.",
					accept: "Clear history",
					danger: true,
				}))
			)
				return;
			if (!mutationReadyNow.current) {
				status = {
					text: "The panel connection changed. Chat history was not cleared.",
					error: true,
				};
				return;
			}
			await request("/api/chat/history", {
				method: "DELETE",
				signal: AbortSignal.timeout(20_000),
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ confirm: true }),
			}).then((result) => ApiChatClearResult.parse(result));
			if (mounted.current) {
				setOptimistic([]);
				setLastSent(null);
			}
			status = { text: "Dashboard chat history cleared.", error: false };
		} catch (error) {
			status = {
				text:
					error instanceof RequestError && error.status < 500
						? liveErrorMessage(error)
						: "Could not confirm the history was cleared. Reconnect to check before trying again.",
				error: true,
			};
		} finally {
			void refreshChat();
			finishOperation(id, status);
		}
	}
	async function retry(item: Message) {
		if (!retryReady || !item.retryable || item.kind === "player") return;
		const id = String(item.id);
		if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return;
		const token = beginOperation("retry");
		if (!token) return;
		let status: ChatOperationStatus | undefined;
		try {
			const result = ApiChatMessage.parse(
				await request(`/api/chat/${encodeURIComponent(id)}/retry`, {
					method: "POST",
					signal: AbortSignal.timeout(20_000),
				}),
			);
			if (String(result.id) !== id) throw new Error("Unexpected receipt");
			status = {
				text: "Retry accepted. Check delivery by server for its result.",
				error: false,
			};
		} catch {
			status = {
				text: "Retry could not be confirmed. Check delivery by server before trying again.",
				error: true,
			};
		} finally {
			void refreshChat();
			finishOperation(token, status);
		}
	}
	const jumpToLatest = useCallback(() => {
		follow.current = true;
		setUnread(0);
		if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
	}, []);
	useLayoutEffect(() => {
		const previous = priorThread.current;
		priorThread.current = { target, ids: messageIds };
		if (
			!previous ||
			previous.target !== target ||
			follow.current ||
			messageIds.length === 0
		) {
			jumpToLatest();
			return;
		}
		const appended = appendedCount(previous.ids, messageIds);
		if (appended) setUnread((count) => count + appended);
	}, [target, messageIds, jumpToLatest]);
	// Receipt-only entries are provisional only until the next successful,
	// authoritative snapshot (including an empty history from another session).
	const dataUpdatedAt = query.dataUpdatedAt;
	// biome-ignore lint/correctness/useExhaustiveDependencies: even structurally identical successful snapshots must retire provisional entries.
	useEffect(() => {
		setOptimistic([]);
	}, [dataUpdatedAt]);
	async function send(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!ready || busy || !draft.trim()) return;
		const token = beginOperation("send");
		if (!token) return;
		let status: ChatOperationStatus | undefined;
		let sent: { target: string; draft: string } | undefined;
		try {
			if (kind === "announcement" && target === "universal") {
				const audience =
					onlineCount === 1
						? "1 connected server"
						: `${onlineCount} connected servers`;
				const confirmed = await ask({
					title: "Send a universal announcement?",
					detail: `This sends a System message to all connected Minecraft servers (currently ${audience}). Players on those servers will see it in chat.`,
					accept: "Send announcement",
				});
				if (!confirmed || !readyNow.current) {
					if (confirmed)
						status = {
							text: "The chat connection changed. The announcement was not sent.",
							error: true,
						};
					return;
				}
			}
			const result = ApiChatMessage.parse(
				await request("/api/chat", {
					method: "POST",
					signal: AbortSignal.timeout(20_000),
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ target, kind, message: draft.trim() }),
				}),
			);
			sent = { target, draft };
			status = {
				text: "Message submitted. Check the conversation for confirmed server delivery.",
				error: false,
			};
			if (mounted.current) {
				await queryClient.cancelQueries({ queryKey: ["v6-chat"], exact: true });
				if (mounted.current) {
					follow.current = true;
					setOptimistic((items) => [...items.slice(-19), result]);
					setLastSent(result.id);
				}
			}
		} catch (error) {
			status = {
				text:
					error instanceof RequestError && error.status < 500
						? liveErrorMessage(error)
						: "Delivery could not be confirmed. Check the conversation before trying again.",
				error: true,
			};
		} finally {
			void refreshChat();
			finishOperation(token, status, sent);
		}
	}
	const qstatus = !enabled
		? "Chat is not available in preview."
		: query.isPending
			? "Loading chat…"
			: query.isError
				? data
					? "Chat connection interrupted. Showing the last received messages."
					: liveErrorMessage(query.error)
				: !data?.available
					? "Chat is not enabled on this server."
					: !writeReady
						? "Last reported chat connection · panel not ready"
						: !targets.some((item) => item.connected)
							? "No game servers are connected to chat."
							: "Connected";
	return (
		<section
			className="panel chat-panel atlas-chat"
			aria-labelledby="chat-heading"
		>
			<header className="chat-header atlas-chat-pagehead">
				<div>
					<h1 id="chat-heading">Chat</h1>
					<p>
						{scopeLabel ? `${scopeLabel} · ` : ""}Configured Java chat targets
						{privatePilot ? " · Private pilot not connected to chat" : ""}.
					</p>
				</div>
				<output
					className="chat-connection atlas-chat-status"
					data-connection={
						!enabled || query.isPending
							? "waiting"
							: chatStale
								? "stale"
								: data?.available && onlineCount > 0
									? "connected"
									: "unavailable"
					}
				>
					<Icon name="chat" size={17} />
					<span>{qstatus}</span>
				</output>
			</header>
			{query.isError && (
				<div className="chat-retry">
					<button
						className="button"
						type="button"
						onClick={() => void query.refetch()}
					>
						Retry chat connection
					</button>
				</div>
			)}
			<div className="chat-room atlas-chat-room">
				<aside
					className="chat-sidebar"
					aria-label="Conversations"
					data-conversations-open={conversationsOpen}
				>
					<header className="chat-sidebar-header">
						<h2>Conversations</h2>
						<span>
							{data ? `${targets.length} Java targets` : "Targets unavailable"}
						</span>
						<button
							type="button"
							className="button atlas-chat-list-toggle"
							aria-label={
								conversationsOpen ? "Hide conversations" : "Show conversations"
							}
							aria-controls="atlas-chat-destinations"
							aria-expanded={conversationsOpen}
							onClick={() => setConversationsOpen((open) => !open)}
						>
							<Icon name="chevron" size={14} />
							{conversationsOpen ? "Hide" : "Show"}
						</button>
					</header>
					<nav
						id="atlas-chat-destinations"
						ref={destinations}
						className="chat-destinations"
						aria-label="Chat destinations"
					>
						{enabled && query.isPending ? (
							<SkeletonRows label="Loading conversations…" rows={3} />
						) : (
							targetItems.map(([id, label]) => {
								const peer = targets.find((server) => server.id === id);
								const isAll = id === "universal";
								const recent = latestByTarget.get(id ?? "");
								const hasDraft = Boolean(id && getDraft(view, id).trim());
								return (
									<button
										key={id}
										type="button"
										className="chat-destination"
										data-chat-target={id}
										data-connection={
											chatStale
												? "stale"
												: data?.available &&
														(isAll ? onlineCount > 0 : peer?.connected)
													? "connected"
													: "unavailable"
										}
										aria-pressed={target === id}
										disabled={busy || !id || !data?.available}
										onClick={() => id && setTarget(id)}
									>
										<span className="chat-destination-icon">
											<Icon name={isAll ? "chat" : "layers"} size={20} />
											<i aria-hidden="true" className="atlas-chat-peer-dot" />
										</span>
										<span className="chat-destination-text">
											<strong>{label}</strong>
											<small>
												{hasDraft
													? "Draft · not sent"
													: isAll
														? data?.available
															? `${onlineCount}/${targets.length} ${chatStale ? "last reported connected" : "connected"}`
															: "Unavailable"
														: peer?.connected
															? chatStale
																? "Last reported connected"
																: "Connected"
															: "Unavailable"}
											</small>
											{recent && (
												<span className="chat-destination-preview">
													{recent.author}:{" "}
													{recent.segments.map((part) => part.text).join("")}
												</span>
											)}
										</span>
										{recent && (
											<time dateTime={recent.at}>{time(recent.at)}</time>
										)}
									</button>
								);
							})
						)}
					</nav>
					<div className="chat-roster-toggle">
						<button
							type="button"
							className="button"
							aria-controls="atlas-chat-roster"
							aria-expanded={rosterOpen}
							onClick={() => setRosterOpen((value) => !value)}
						>
							<Icon name="users" size={16} />{" "}
							{rosterOpen ? "Hide players" : "Show players"}
						</button>
					</div>
					<div
						id="atlas-chat-roster"
						className="chat-sidebar-roster"
						data-open={rosterOpen}
					>
						<PlayerRoster
							instances={instances}
							data={data}
							selected={target}
							stale={query.isError || !enabled || !writeReady}
							openPlayer={openPlayer}
						/>
					</div>
				</aside>
				<div className="chat-conversation">
					<header className="chat-thread-header">
						<span className="chat-thread-icon">
							<Icon name="chat" size={22} />
						</span>
						<div>
							<h2>
								{target === "universal"
									? "Universal"
									: (destination?.name ?? "Unavailable destination")}
							</h2>
							<p>
								{target === "universal"
									? "All recorded messages · broadcasts to connected servers"
									: "Messages from this server and broadcasts targeted to it"}
							</p>
						</div>
						<span
							className="chat-thread-audience"
							data-connection={
								chatStale
									? "stale"
									: data?.available &&
											(target === "universal"
												? onlineCount > 0
												: destination?.connected)
										? "connected"
										: "unavailable"
							}
						>
							{data?.available
								? target === "universal"
									? `${onlineCount}/${targets.length} ${chatStale ? "last reported connected" : "connected"}`
									: destination?.connected
										? chatStale
											? "Last reported connected"
											: "Connected"
										: chatStale
											? "Last reported offline"
											: "Offline"
								: "Unavailable"}
						</span>
					</header>
					<div className="chat-history">
						<ol
							className="chat-stream"
							aria-label="Conversation"
							aria-describedby="chat-action-hint"
							role="log"
							aria-relevant="additions"
							aria-busy={enabled && query.isPending}
							ref={ref}
							// biome-ignore lint/a11y/noNoninteractiveTabindex: The scrollable history must be reachable by keyboard.
							tabIndex={0}
							onScroll={(event) => {
								const list = event.currentTarget;
								follow.current =
									list.scrollHeight - list.scrollTop - list.clientHeight < 36;
								if (follow.current) setUnread(0);
							}}
						>
							{!messages.length &&
								(enabled && query.isPending ? (
									<li aria-hidden="true">
										<ChatSkeleton />
									</li>
								) : (
									<li className="chat-empty atlas-chat-empty">
										<span className="atlas-chat-empty-icon">
											<Icon name="chat" size={27} />
										</span>
										<strong>
											{data?.available && !chatStale
												? "No messages in this conversation yet."
												: "No current chat history"}
										</strong>
										<span>
											{data?.available && !chatStale
												? "New game chat will appear here."
												: qstatus}
										</span>
									</li>
								))}
							{messages.map((item, index) => {
								const scope =
									item.kind === "player"
										? item.server_name || item.server_id
										: item.target === "universal"
											? "Universal"
											: (targets.find((server) => server.id === item.target)
													?.name ??
												item.server_name ??
												item.target);
								const previous = messages[index - 1];
								const newDay =
									!previous || localDay(previous.at) !== localDay(item.at);
								return (
									<Fragment key={item.id}>
										{newDay && (
											<li className="chat-date-divider">
												<span>{dayLabel(item.at)}</span>
											</li>
										)}
										<ChatMessage
											item={item}
											scope={scope}
											continuation={continuesSender(previous, item)}
											continues={continuesSender(item, messages[index + 1])}
											retryReady={retryReady}
											retryBusy={busy}
											retry={() => void retry(item)}
											clearReady={clearReady}
											clear={() => void clearHistory()}
										/>
									</Fragment>
								);
							})}
						</ol>
						{unread > 0 && (
							<button
								className="button chat-jump"
								type="button"
								onClick={() => {
									jumpToLatest();
									ref.current?.focus({ preventScroll: true });
								}}
							>
								<Icon name="received" size={16} /> Jump to latest ({unread} new)
							</button>
						)}
					</div>
					<form className="chat-composer" onSubmit={send}>
						<div className="chat-options atlas-chat-compose-tools">
							<div className="chat-option">
								<span>Destination</span>
								<Picker
									label="Destination"
									items={targetItems}
									value={target}
									change={setTarget}
									disabled={!data?.available || busy}
								/>
							</div>
							<div className="chat-option">
								<span>Message type</span>
								<Picker
									label="Message type"
									items={kindItems}
									value={kind}
									change={(value) =>
										setKind(value === "announcement" ? "announcement" : "chat")
									}
									disabled={!data?.can_announce || !data.available || busy}
								/>
							</div>
						</div>
						<div className="chat-send">
							<label>
								<span className="chat-visually-hidden">Message</span>
								<textarea
									ref={composer}
									value={draft}
									onChange={(event) => setDraft(event.target.value)}
									maxLength={400}
									rows={1}
									readOnly={busy}
									aria-describedby="chat-hint"
									placeholder={
										kind === "announcement"
											? "Write a system announcement…"
											: "Write a message to Minecraft…"
									}
								/>
							</label>
							<button
								className="button primary chat-plane"
								type="submit"
								title={
									kind === "announcement" ? "Send announcement" : "Send message"
								}
								aria-label={
									operation?.kind === "send"
										? "Sending…"
										: kind === "announcement"
											? "Announce"
											: "Send"
								}
								disabled={!ready || busy || !draft.trim()}
							>
								<Icon name="send" size={21} />
							</button>
						</div>
						<p id="chat-hint" className="atlas-chat-hint">
							{data?.available && !ready && (
								<>
									Sending is currently unavailable for this destination or
									message type.
									<br />
								</>
							)}
							MiniMessage formatting only. No click actions or commands.
							Delivery confirms server dispatch, not reading.
						</p>
						<span className="chat-visually-hidden" id="chat-action-hint">
							Right-click, touch and hold, or focus a message and press
							Shift+F10 for message actions and precise delivery details.
						</span>
						{operation && (
							<output className="chat-operation-status">
								{operation.kind === "send"
									? "Sending message…"
									: operation.kind === "retry"
										? "Retrying delivery…"
										: "Clearing history…"}{" "}
								You can return to check its result.
							</output>
						)}
						{view.operationStatus &&
							(view.operationStatus.error ? (
								<p role="alert">{view.operationStatus.text}</p>
							) : (
								<output className="chat-operation-status">
									{view.operationStatus.text}
								</output>
							))}
						<output className="chat-live-receipt">
							{lastDelivery ? deliveryLabels[lastDelivery] : ""}
						</output>
					</form>
				</div>
			</div>
		</section>
	);
}
