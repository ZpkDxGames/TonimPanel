import { useQuery } from "@tanstack/react-query";
import { Sessions } from "../contracts";
import { request } from "../api/request";
import { useState, useRef } from "react";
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
				Sessions expire after 30 days of inactivity or 90 days from sign-in.
				Background updates do not extend the session.
			</p>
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
	const [error, fail] = useState(false);
	const dialog = useRef<HTMLDialogElement>(null);
	const [target, setTarget] = useState<{ id?: string; current: boolean }>({
		current: false,
	});
	function ask(id?: string, current = false) {
		setTarget({ id, current });
		dialog.current?.showModal();
	}
	async function revoke() {
		const { id, current } = target;
		dialog.current?.close();
		try {
			fail(false);
			await request("/api/auth/sessions/" + (id ?? "revoke-all"), {
				method: id ? "DELETE" : "POST",
			});
			if (!id || current) location.reload();
			else await list.refetch();
		} catch {
			fail(true);
		}
	}
	return (
		<section>
			<h2>Active sessions</h2>
			<dialog aria-labelledby="revoke-title" ref={dialog}>
				<h2 id="revoke-title">
					{target.id ? "Revoke session?" : "Revoke all sessions?"}
				</h2>
				<p>
					{!target.id || target.current
						? "You will need to sign in again."
						: "This will sign out the selected device."}
				</p>
				<button type="button" onClick={() => dialog.current?.close()}>
					Cancel
				</button>
				<button type="button" onClick={() => void revoke()}>
					Confirm revocation
				</button>
			</dialog>
			{list.isPending && <p>Loading sessions…</p>}
			{(list.isError || error) && (
				<p role="alert">Could not update sessions.</p>
			)}
			{list.data?.sessions.map((s) => (
				<article className="surface device" key={s.id}>
					<strong>{s.current ? "This device" : "Other session"}</strong>
					<p>{s.user_agent || "Unknown browser"}</p>
					<p>
						Created {s.created_at} · Active {s.last_active_at}
					</p>
					<p>
						Idle expiry {s.idle_expires_at} · Absolute expiry {s.expires_at}
					</p>
					<button type="button" onClick={() => ask(s.id, s.current)}>
						Revoke session
					</button>
				</article>
			))}
			<button type="button" onClick={() => ask()}>
				Revoke all sessions
			</button>
		</section>
	);
}
