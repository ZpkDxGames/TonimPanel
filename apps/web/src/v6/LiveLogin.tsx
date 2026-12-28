import { type FormEvent, useEffect, useState } from "react";
import googleSignIn from "./google-signin.svg";
import { Icon } from "./Icon";
import "./styles/login.css";

export function LiveLogin({
	login,
}: {
	login: (username: string, password: string, totp: string) => Promise<unknown>;
}) {
	const [failure, fail] = useState("");
	const [busy, setBusy] = useState(false);
	const [methods, setMethods] = useState({
		google: false,
		local: true,
		localEmail: false,
	});
	const [googleFailure] = useState(
		() => new URLSearchParams(location.search).get("auth") === "google_failed",
	);
	useEffect(() => {
		if (googleFailure) {
			const url = new URL(location.href);
			url.searchParams.delete("auth");
			history.replaceState(history.state, "", url);
		}
		const request = new AbortController();
		void fetch("/api/auth/options", {
			signal: request.signal,
			credentials: "same-origin",
			cache: "no-store",
		})
			.then(async (response) => {
				if (!response.ok) return;
				const value: unknown = await response.json();
				if (
					value &&
					typeof value === "object" &&
					"google" in value &&
					"local" in value &&
					typeof value.google === "boolean" &&
					typeof value.local === "boolean" &&
					!request.signal.aborted
				)
					setMethods({
						google: value.google,
						local: value.local,
						localEmail: "local_email" in value && value.local_email === true,
					});
			})
			.catch(() => {
				/* Older daemons and temporary errors keep existing local sign-in. */
			});
		return () => request.abort();
	}, [googleFailure]);

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (busy) return;
		const form = event.currentTarget;
		const values = new FormData(form);
		setBusy(true);
		fail("");
		try {
			await login(
				String(values.get("username") ?? ""),
				String(values.get("password") ?? ""),
				String(values.get("totp") ?? ""),
			);
		} catch {
			fail(
				methods.localEmail
					? "Sign-in failed. Check your email or username, TonimPanel password, and authenticator code."
					: "Sign-in failed. Check your username, password, and authenticator code, then try again.",
			);
		} finally {
			setBusy(false);
			const password = form.elements.namedItem("password");
			const code = form.elements.namedItem("totp");
			if (password instanceof HTMLInputElement) password.value = "";
			if (code instanceof HTMLInputElement) code.value = "";
		}
	}

	return (
		<main className="access atlas-access" aria-labelledby="access-title">
			<div className="access-frame">
				<header className="access-brand">
					<span className="access-emblem" aria-hidden="true">
						<Icon name="shield" size={18} />
					</span>
					<span>TonimPanel</span>
					<span className="atlas-access-brand-note">Owner access</span>
				</header>
				<section className="access-card">
					<div className="access-intro">
						<span className="access-kicker">Network Atlas</span>
						<p className="atlas-access-title">
							Your network.
							<br /> One workspace.
						</p>
						<p>
							Manage instances, follow live readings and keep the network ready
							for your players.
						</p>
						<ul className="access-capabilities" aria-label="Workspace tools">
							{(
								[
									["system", "Fleet", "Instance status and operations"],
									["console", "Console", "Live command and event evidence"],
									["snapshot", "Backups", "Local snapshots and recovery"],
								] as const
							).map(([icon, label, detail]) => (
								<li key={label}>
									<span className="atlas-access-cap-icon">
										<Icon name={icon} size={20} />
									</span>
									<span>
										<strong>{label}</strong>
										<small>{detail}</small>
									</span>
								</li>
							))}
						</ul>
						<div className="atlas-access-private">
							<Icon name="lock" size={16} />
							<span>Access is restricted to the configured owner.</span>
						</div>
					</div>
					<div className="access-methods">
						<div className="atlas-access-method-heading">
							<span className="studio-kicker">
								<Icon name="shield" size={16} /> Owner sign-in
							</span>
							<h1 id="access-title">Sign in to TonimPanel</h1>
							<p>Continue with an available sign-in method.</p>
						</div>
						{googleFailure && (
							<p className="access-error" role="alert">
								Google sign-in could not be completed. Try again, or use your
								TonimPanel credentials if available.
							</p>
						)}
						{methods.google && (
							<a className="access-google" href="/api/auth/google/start">
								<img src={googleSignIn} alt="Sign in with Google" />
							</a>
						)}
						{methods.google && methods.local && (
							<p className="access-divider">or sign in with TonimPanel</p>
						)}
						{!methods.google && !methods.local && (
							<p className="access-error" role="alert">
								No sign-in method is currently available.
							</p>
						)}
						{methods.local && (
							<form className="access-form" onSubmit={submit} aria-busy={busy}>
								<label>
									<span>
										{methods.localEmail ? "Email or username" : "Username"}
									</span>
									<input
										name="username"
										autoComplete="username"
										autoCapitalize="none"
										spellCheck={false}
										required
									/>
								</label>
								<label>
									<span>
										{methods.google || methods.localEmail
											? "TonimPanel password"
											: "Password"}
									</span>
									<input
										name="password"
										type="password"
										autoComplete="current-password"
										required
									/>
								</label>
								<label>
									<span>Authenticator code</span>
									<input
										name="totp"
										inputMode="numeric"
										autoComplete="one-time-code"
										pattern="[0-9]{6}"
										maxLength={6}
										aria-describedby="access-code-hint"
										required
									/>
								</label>
								<p className="access-hint" id="access-code-hint">
									Enter the six-digit code from your authenticator app.
								</p>
								{failure && (
									<p className="access-error" role="alert">
										{failure}
									</p>
								)}
								<button type="submit" disabled={busy}>
									{busy ? "Signing in…" : "Sign in"}
								</button>
							</form>
						)}
					</div>
				</section>
			</div>
		</main>
	);
}
