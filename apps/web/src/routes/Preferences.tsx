import { useState } from "react";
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
				Sessions expire after 30 minutes of inactivity or 12 hours from sign-in.
				Background updates do not extend the session.
			</p>
		</section>
	);
}
