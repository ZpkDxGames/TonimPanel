import { useToastMotion } from "../motion/useMotion";
import { trapTab } from "./primitives/focus";
import { useQuery } from "@tanstack/react-query";
import {
	AlertTriangle,
	Bell,
	CheckCircle2,
	Clock,
	RefreshCw,
	X,
} from "lucide-react";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useRef,
	useState,
} from "react";
import { request } from "../api/request";
import { AuditPage } from "../contracts";
import "./interactions.css";

type Notice = { title: string; detail: string; tone: "success" | "error" };
type Entry = Notice & { id: number };
const NotifyContext = createContext<(notice: Notice) => void>(() => {});

export function useNotify() {
	return useContext(NotifyContext);
}

export function NotificationProvider({ children }: { children: ReactNode }) {
	const next = useRef(0);
	const [entries, setEntries] = useState<Entry[]>([]);
	const publish = useCallback((notice: Notice) => {
		const id = ++next.current;
		setEntries((prev) => [...prev.slice(-3), { ...notice, id }]);
	}, []);
	const dismiss = useCallback(
		(id: number) =>
			setEntries((prev) => prev.filter((entry) => entry.id !== id)),
		[],
	);
	return (
		<NotifyContext.Provider value={publish}>
			{children}
			{entries.length > 0 && <ToastStack entries={entries} dismiss={dismiss} />}
		</NotifyContext.Provider>
	);
}

export function ToastStack({
	entries,
	dismiss,
}: {
	entries: Entry[];
	dismiss: (id: number) => void;
}) {
	const stack = useToastMotion();
	return (
		<section
			ref={stack}
			className="notice-stack"
			aria-label="Operation messages"
			aria-live="polite"
		>
			{entries.map((entry) => (
				<NoticeCard key={entry.id} entry={entry} dismiss={dismiss} />
			))}
		</section>
	);
}
function NoticeCard({
	entry,
	dismiss,
}: {
	entry: Entry;
	dismiss: (id: number) => void;
}) {
	const startX = useRef(0);
	const [hovered, hover] = useState(false);
	const [focused, focus] = useState(false);
	const [hidden, hide] = useState(document.hidden);
	const paused = hovered || focused || hidden;
	const expires = entry.tone === "success" && !paused;
	const remaining = useRef(8000);
	useEffect(() => {
		const update = () => hide(document.hidden);
		document.addEventListener("visibilitychange", update);
		return () => document.removeEventListener("visibilitychange", update);
	}, []);
	useEffect(() => {
		if (!expires) return;
		const start = performance.now();
		const id = window.setTimeout(() => dismiss(entry.id), remaining.current);
		return () => {
			window.clearTimeout(id);
			remaining.current = Math.max(
				0,
				remaining.current - (performance.now() - start),
			);
		};
	}, [entry.id, expires, dismiss]);
	const Icon = entry.tone === "success" ? CheckCircle2 : AlertTriangle;
	return (
		<article
			className="notice-card"
			onTouchStart={(e) => {
				startX.current = e.touches[0]?.clientX ?? 0;
			}}
			onTouchEnd={(e) => {
				if (
					Math.abs(
						(e.changedTouches[0]?.clientX ?? startX.current) - startX.current,
					) > 80
				)
					dismiss(entry.id);
			}}
			data-tone={entry.tone}
			onMouseEnter={() => hover(true)}
			onMouseLeave={() => hover(false)}
			onFocus={() => focus(true)}
			onBlur={(e) => {
				if (!e.currentTarget.contains(e.relatedTarget)) focus(false);
			}}
		>
			<Icon size={21} aria-hidden="true" />
			<div>
				<strong>{entry.title}</strong>
				<p>{entry.detail}</p>
			</div>
			<button
				type="button"
				aria-label={`Dismiss ${entry.title}`}
				onClick={() => dismiss(entry.id)}
			>
				<X size={18} aria-hidden="true" />
			</button>
			{entry.tone === "success" && (
				<span
					className="notice-countdown"
					aria-hidden="true"
					style={{ animationPlayState: paused ? "paused" : "running" }}
				/>
			)}
		</article>
	);
}

export function NotificationCenter({
	openActivity,
}: {
	openActivity: () => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const [open, setOpen] = useState(false);
	const [failures, setFailures] = useState(false);
	const [read, setRead] = useState<Set<number>>(() => new Set());
	const audit = useQuery({
		queryKey: ["recent-activity"],
		enabled: open,
		queryFn: async () => AuditPage.parse(await request("/api/audit")),
		refetchOnWindowFocus: false,
		retry: false,
	});
	const unread = audit.isError
		? 0
		: (audit.data?.items ?? []).filter((e) => !read.has(e.id)).length;
	const events = audit.isError
		? []
		: (audit.data?.items ?? []).filter(
				(event) => !failures || event.outcome === "failure",
			);
	return (
		<>
			<button
				type="button"
				className="notice-trigger"
				title="Notifications"
				aria-label={
					unread > 0
						? `Notifications · ${unread} unread recent records`
						: "Notifications"
				}
				aria-haspopup="dialog"
				aria-expanded={open}
				ref={trigger}
				onClick={() => {
					setFailures(false);
					setOpen(true);
					dialog.current?.showModal();
				}}
			>
				<Bell size={19} aria-hidden="true" />
				{unread > 0 && (
					<span className="tp-unread" aria-hidden="true">
						{unread}
					</span>
				)}
			</button>
			<dialog
				ref={dialog}
				aria-label="Notifications"
				aria-modal="true"
				onKeyDown={trapTab}
				className="notice-center"
				onClose={() => {
					setOpen(false);
					trigger.current?.focus({ preventScroll: true });
				}}
			>
				<div className="notice-header">
					<span className="notice-icon">
						<Bell size={21} aria-hidden="true" />
					</span>
					<div>
						<h2>Notifications</h2>
						<p>Recent recorded operations</p>
					</div>
					<button
						type="button"
						aria-label="Close notifications"
						onClick={() => dialog.current?.close()}
					>
						<X size={20} aria-hidden="true" />
					</button>
				</div>
				<div className="notice-tabs">
					<button
						type="button"
						aria-pressed={!failures}
						onClick={() => setFailures(false)}
					>
						All recent
					</button>
					<button
						type="button"
						aria-pressed={failures}
						onClick={() => setFailures(true)}
					>
						Alerts
					</button>
					<button
						type="button"
						className="notice-refresh"
						aria-label="Refresh notifications"
						disabled={audit.isFetching}
						onClick={() => audit.refetch()}
					>
						<RefreshCw size={16} aria-hidden="true" />
					</button>
				</div>
				<button
					className="tp-mark-read"
					type="button"
					disabled={!unread}
					onClick={() =>
						setRead(
							(old) =>
								new Set([
									...old,
									...(audit.data?.items ?? []).map((e) => e.id),
								]),
						)
					}
				>
					Mark all read
				</button>
				<div className="notice-feed" aria-busy={audit.isFetching}>
					{audit.isError ? (
						<p role="alert">Activity unavailable. Refresh to retry.</p>
					) : audit.isPending ? (
						<p>Reading recent activity…</p>
					) : events.length === 0 ? (
						<p>
							{failures
								? "No failures in recent records."
								: "No recorded operations yet."}
						</p>
					) : (
						<ul>
							{events.map((event) => {
								const Icon =
									event.outcome === "success"
										? CheckCircle2
										: event.outcome === "failure"
											? AlertTriangle
											: Clock;
								return (
									<li key={event.id} data-outcome={event.outcome}>
										<Icon size={20} aria-hidden="true" />
										<div>
											<div className="notice-row-heading">
												<strong>{event.action}</strong>
												<span>{event.outcome}</span>
											</div>
											<p>{event.summary}</p>
											<small>
												{event.instance_id || "Panel"} ·{" "}
												<time dateTime={event.timestamp}>
													{event.timestamp.slice(0, 19).replace("T", " ")} UTC
												</time>
											</small>
										</div>
									</li>
								);
							})}
						</ul>
					)}
				</div>
				<div className="notice-footer">
					<small>
						{audit.data?.more
							? "Latest page only. Open activity for older records."
							: "From the owner activity log."}
					</small>
					<button
						type="button"
						onClick={() => {
							dialog.current?.close();
							openActivity();
						}}
					>
						View activity
					</button>
				</div>
			</dialog>
		</>
	);
}
