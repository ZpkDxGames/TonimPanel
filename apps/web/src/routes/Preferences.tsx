import { useDisplay } from "../styles/Display";
import { useQuery } from "@tanstack/react-query";
import {
	Monitor,
	Moon,
	Sun,
	PanelLeft,
	Terminal,
	ShieldCheck,
	Laptop,
	LogOut,
	Settings,
	AlertTriangle,
	RefreshCw,
} from "lucide-react";
import { Sessions } from "../contracts";
import { request } from "../api/request";
import { useState, useRef } from "react";
import { AdminIntro, AdminPanel, UtcTime } from "../components/AdminSurface";
import {
	ManageSelect,
	ManagementDialog,
} from "../components/ManagementControls";

export default function Preferences(p: {
	light: boolean;
	theme: (b: boolean) => void;
	compact: boolean;
	sidebar: (b: boolean) => void;
	owner: string;
	version: string;
}) {
	const { mode, setMode, compact, setCompact } = useDisplay();
	const [wrap, set] = useState(() => localStorage.getItem("wrap") === "true");
	return (
		<section className="admin sapphire-admin">
			<AdminIntro
				Icon={Settings}
				eyebrow="THIS BROWSER"
				title="Settings & security"
				description="Choose display defaults and review signed-in devices."
			/>
			<div className="admin-preferences-grid">
				<AdminPanel
					Icon={Monitor}
					title="Display on this browser"
					description="Stored locally for this browser."
				>
					<div className="admin-theme-previews" aria-hidden="true">
						<div
							className="admin-theme-preview"
							data-preview="dark"
							data-selected={!p.light}
						>
							<div className="admin-preview-frame">
								<i />
								<span />
								<span />
							</div>
							<span>
								<Moon size={15} /> Dark
							</span>
						</div>
						<div
							className="admin-theme-preview"
							data-preview="light"
							data-selected={p.light}
						>
							<div className="admin-preview-frame">
								<i />
								<span />
								<span />
							</div>
							<span>
								<Sun size={15} /> Light
							</span>
						</div>
					</div>
					<label className="admin-theme-label" htmlFor="preference-theme">
						Theme
						<ManageSelect
							id="preference-theme"
							value={mode}
							onValue={(v) => {
								if (v === "system" || v === "light" || v === "dark") setMode(v);
							}}
						>
							<option value="system">System</option>
							<option value="light">Light</option>
							<option value="dark">Dark</option>
						</ManageSelect>
					</label>
					<label className="admin-toggle-row">
						<Monitor size={21} />
						<span>
							<strong>Compact density</strong>
							<small>Reduce spacing between controls and rows.</small>
						</span>
						<input
							type="checkbox"
							className="admin-toggle"
							checked={compact}
							onChange={(e) => setCompact(e.target.checked)}
						/>
					</label>
					<label className="admin-toggle-row">
						<PanelLeft size={21} aria-hidden="true" />
						<span>
							<strong>Compact sidebar by default</strong>
							<small>Keep navigation in the narrow rail.</small>
						</span>
						<input
							type="checkbox"
							className="admin-toggle"
							aria-label="Compact sidebar by default"
							checked={p.compact}
							onChange={(e) => p.sidebar(e.target.checked)}
						/>
					</label>
					<label className="admin-toggle-row">
						<Terminal size={21} aria-hidden="true" />
						<span>
							<strong>Wrap console lines by default</strong>
							<small>Wrap long log messages in the console.</small>
						</span>
						<input
							type="checkbox"
							className="admin-toggle"
							aria-label="Wrap console lines by default"
							checked={wrap}
							onChange={(e) => {
								set(e.target.checked);
								localStorage.setItem("wrap", String(e.target.checked));
							}}
						/>
					</label>
				</AdminPanel>
				<AdminPanel
					Icon={ShieldCheck}
					title="Current session"
					description="Owner authentication and session limits."
				>
					<div className="admin-info-row">
						<span className="admin-icon">
							<ShieldCheck size={21} aria-hidden="true" />
						</span>
						<div>
							<small>Signed in as</small>
							<strong>{p.owner}</strong>
						</div>
					</div>
					<div className="admin-readouts">
						<div>
							<span>Daemon version</span>
							<strong>{p.version}</strong>
						</div>
						<div>
							<span>Absolute session limit</span>
							<strong>90 days</strong>
						</div>
						<div>
							<span>Idle session limit</span>
							<strong>30 days</strong>
						</div>
					</div>
					<p className="admin-muted">
						Background updates do not extend the session. Revoke any device you
						no longer recognize.
					</p>
				</AdminPanel>
			</div>
			<Devices />
		</section>
	);
}
function Devices() {
	const list = useQuery({
		queryKey: ["sessions"],
		queryFn: async () => Sessions.parse(await request("/api/auth/sessions")),
		refetchInterval: 60000,
	});
	const [error, fail] = useState(false),
		[busy, lock] = useState(false);
	const [target, setTarget] = useState<{
		id?: string;
		current: boolean;
		label: string;
	} | null>(null);
	const invoker = useRef<HTMLButtonElement | null>(null);
	const allButton = useRef<HTMLButtonElement | null>(null);
	function close() {
		if (busy) return;
		setTarget(null);
		requestAnimationFrame(() => {
			(invoker.current?.isConnected
				? invoker.current
				: allButton.current
			)?.focus({ preventScroll: true });
		});
	}
	async function revoke() {
		if (!target || busy) return;
		const { id, current } = target;
		lock(true);
		fail(false);
		try {
			await request(`/api/auth/sessions/${id ?? "revoke-all"}`, {
				method: id ? "DELETE" : "POST",
			});
			if (!id || current) location.reload();
			else {
				await list.refetch();
				setTarget(null);
				requestAnimationFrame(() =>
					allButton.current?.focus({ preventScroll: true }),
				);
			}
		} catch {
			fail(true);
			setTarget(null);
			requestAnimationFrame(() =>
				invoker.current?.focus({ preventScroll: true }),
			);
		} finally {
			lock(false);
		}
	}
	return (
		<AdminPanel
			Icon={Laptop}
			title="Active sessions"
			description="Review browser sessions and revoke access when needed."
		>
			<div className="admin-session-toolbar">
				<span>
					{list.isError || !list.data
						? "Session count unavailable"
						: `${list.data.sessions.length} active session${list.data.sessions.length === 1 ? "" : "s"}`}
				</span>
				<button
					type="button"
					disabled={list.isFetching}
					onClick={() => void list.refetch()}
				>
					<RefreshCw size={16} aria-hidden="true" />
					Refresh sessions
				</button>
			</div>
			{list.isPending && (
				<output className="admin-empty">Loading sessions…</output>
			)}
			{(list.isError || error) && (
				<p role="alert" className="admin-error">
					<AlertTriangle size={18} aria-hidden="true" />
					Could not update sessions. Use Refresh sessions to retry.
				</p>
			)}
			{!list.isError && list.data?.sessions.length === 0 && (
				<p className="admin-empty">No sessions returned.</p>
			)}
			{!list.isError &&
				list.data?.sessions.map((s) => (
					<article className="admin-device" key={s.id}>
						<div className="admin-device-main">
							<span className="admin-icon">
								<Laptop size={23} aria-hidden="true" />
							</span>
							<div>
								<strong>{s.current ? "This device" : "Other session"}</strong>
								{s.current && (
									<span className="admin-outcome" data-outcome="success">
										Current
									</span>
								)}
								<p>{s.user_agent || "Unknown browser"}</p>
							</div>
							<button
								type="button"
								disabled={busy}
								onClick={(e) => {
									invoker.current = e.currentTarget;
									fail(false);
									setTarget({
										id: s.id,
										current: s.current,
										label: s.current
											? "This device"
											: s.user_agent || "Other session",
									});
								}}
							>
								<LogOut size={16} aria-hidden="true" />
								Revoke session
							</button>
						</div>
						<div className="admin-device-times">
							<div>
								<small>Created</small>
								<UtcTime value={s.created_at} />
							</div>
							<div>
								<small>Last active</small>
								<UtcTime value={s.last_active_at} />
							</div>
							<div>
								<small>Idle expiry</small>
								<UtcTime value={s.idle_expires_at} />
							</div>
							<div>
								<small>Absolute expiry</small>
								<UtcTime value={s.expires_at} />
							</div>
						</div>
					</article>
				))}
			<div className="admin-session-footer">
				<div>
					<strong>Revoke all sessions</strong>
					<p>Every signed-in browser will need to authenticate again.</p>
				</div>
				<button
					type="button"
					className="admin-danger"
					ref={allButton}
					disabled={busy}
					onClick={(e) => {
						invoker.current = e.currentTarget;
						fail(false);
						setTarget({ current: false, label: "All active sessions" });
					}}
				>
					<LogOut size={17} aria-hidden="true" />
					Revoke all sessions
				</button>
			</div>
			{target && (
				<ManagementDialog
					danger
					busy={busy}
					title={target.id ? "Revoke session?" : "Revoke all sessions?"}
					description={
						!target.id || target.current
							? "You will need to sign in again."
							: "This will sign out the selected device."
					}
					close={close}
					footerHint="Revocation cannot be undone."
					action={
						<button
							className="admin-danger"
							type="button"
							disabled={busy}
							onClick={() => void revoke()}
						>
							{busy ? "Revoking…" : "Confirm revocation"}
						</button>
					}
				>
					<div className="mg-target-card">
						<Laptop size={22} aria-hidden="true" />
						<div>
							<small>Target</small>
							<strong>{target.label}</strong>
						</div>
					</div>
				</ManagementDialog>
			)}
		</AdminPanel>
	);
}
