import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { request } from "../api/request";
import { Sessions } from "../contracts";
import "./admin.css";
export default function Preferences(p: {
	light: boolean;
	theme: (b: boolean) => void;
	compact: boolean;
	sidebar: (b: boolean) => void;
	owner: string;
	version: string;
}) {
	const [wrap, set] = useState(() => localStorage.getItem("wrap") === "true");
	return (
		<section className="admin">
			<h2>Display on this browser</h2>
			<label>
				Theme
				<select
					value={p.light ? "Light" : "Dark"}
					onChange={(e) => p.theme(e.target.value === "Light")}
				>
					<option>Dark</option>
					<option>Light</option>
				</select>
			</label>
			<label>
				<input
					type="checkbox"
					checked={p.compact}
					onChange={(e) => p.sidebar(e.target.checked)}
				/>{" "}
				Compact sidebar by default
			</label>
			<label>
				<input
					type="checkbox"
					checked={wrap}
					onChange={(e) => {
						set(e.target.checked);
						localStorage.setItem("wrap", String(e.target.checked));
					}}
				/>{" "}
				Wrap console lines by default
			</label>
			<h2>Current session</h2>
			<p>
				Signed in as <strong>{p.owner}</strong> · Daemon {p.version}
			</p>
			<p>
				Session expiry is enforced by the server. Background updates do not
				extend the session.
			</p>
			<ActiveSessions />
		</section>
	);
}

type RevokeTarget = { id: string | null; current: boolean };

function ActiveSessions() {
	const sessions = useQuery({
		queryKey: ["active-sessions"],
		queryFn: async () => Sessions.parse(await request("/api/auth/sessions")),
		refetchInterval: 60_000,
	});
	const dialog = useRef<HTMLDialogElement>(null);
	const invoker = useRef<HTMLButtonElement>(null);
	const refreshButton = useRef<HTMLButtonElement>(null);
	const pending = useRef(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState(false);
	const [target, setTarget] = useState<RevokeTarget | null>(null);
	function open(trigger: HTMLButtonElement, next: RevokeTarget) {
		invoker.current = trigger;
		setError(false);
		setTarget(next);
		dialog.current?.showModal();
	}
	async function revoke() {
		if (!target || pending.current) return;
		pending.current = true;
		setBusy(true);
		try {
			await request(
				target.id
					? `/api/auth/sessions/${encodeURIComponent(target.id)}`
					: "/api/auth/sessions/revoke-all",
				{
					method: target.id ? "DELETE" : "POST",
				},
			);
			if (!target.id || target.current) {
				location.reload();
				return;
			}
			await sessions.refetch();
			dialog.current?.close();
		} catch {
			setError(true);
			dialog.current?.close();
		} finally {
			pending.current = false;
			setBusy(false);
		}
	}
	const format = (stamp: string) => new Date(stamp).toLocaleString();
	return (
		<section aria-labelledby="active-sessions-title">
			<h2 id="active-sessions-title">Active sessions</h2>
			<button
				type="button"
				ref={refreshButton}
				disabled={sessions.isFetching}
				onClick={() => void sessions.refetch()}
			>
				Refresh sessions
			</button>
			{sessions.isPending && <output>Loading sessions…</output>}
			{(sessions.isError || error) && (
				<p role="alert">Could not update sessions. Refresh to retry.</p>
			)}
			{sessions.data?.sessions.length === 0 && (
				<p>No active sessions returned.</p>
			)}
			{!sessions.isError &&
				sessions.data?.sessions.map((session) => (
					<article key={session.id}>
						<h3>{session.current ? "This device" : "Other session"}</h3>
						<p>{session.user_agent || "Unknown browser"}</p>
						<p>
							Last active{" "}
							<time dateTime={session.last_active_at}>
								{format(session.last_active_at)}
							</time>{" "}
							· Expires{" "}
							<time dateTime={session.expires_at}>
								{format(session.expires_at)}
							</time>
						</p>
						<button
							type="button"
							disabled={busy}
							onClick={(e) =>
								open(e.currentTarget, {
									id: session.id,
									current: session.current,
								})
							}
						>
							Revoke session
						</button>
					</article>
				))}
			{sessions.data?.sessions.length ? (
				<p>
					<button
						type="button"
						disabled={busy}
						onClick={(e) => open(e.currentTarget, { id: null, current: true })}
					>
						Revoke all sessions
					</button>
				</p>
			) : null}
			<dialog
				ref={dialog}
				aria-labelledby="revoke-session-title"
				onCancel={(e) => {
					if (pending.current) e.preventDefault();
				}}
				onClose={() => {
					setTarget(null);
					(invoker.current?.isConnected
						? invoker.current
						: refreshButton.current
					)?.focus();
				}}
			>
				<h2 id="revoke-session-title">
					{target?.id ? "Revoke session?" : "Revoke all sessions?"}
				</h2>
				<p>
					{target?.current
						? "Affected browsers will need to sign in again."
						: "This will sign out the selected browser."}
				</p>
				<button
					type="button"
					disabled={busy}
					onClick={() => dialog.current?.close()}
				>
					Cancel
				</button>{" "}
				<button type="button" disabled={busy} onClick={() => void revoke()}>
					{busy ? "Revoking…" : "Confirm revocation"}
				</button>
			</dialog>
		</section>
	);
}
