import { useState } from "react";
import {
	Eye,
	EyeOff,
	LockKeyhole,
	ShieldCheck,
	Server,
	KeyRound,
	ArrowRight,
	Terminal,
} from "lucide-react";
import "./login.css";
import { RequestError, request } from "../api/request";
import { Brand } from "../components/Brand";
import { ApiAuthMe } from "../contracts";
export function Login({ done }: { done: () => void }) {
	const [error, setError] = useState(""),
		[busy, setBusy] = useState(false),
		[showPassword, reveal] = useState(false);
	async function submit(e: React.FormEvent<HTMLFormElement>) {
		e.preventDefault();
		if (busy) return;
		const form = new FormData(e.currentTarget);
		setBusy(true);
		setError("");
		try {
			ApiAuthMe.parse(
				await request("/api/auth/login", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(Object.fromEntries(form)),
				}),
			);
			done();
		} catch (e) {
			setError(
				e instanceof RequestError && e.status === 429
					? "Too many attempts. Try again in one minute."
					: "Sign-in failed. Check your details and try again.",
			);
		} finally {
			setBusy(false);
		}
	}
	return (
		<main className="login login-shell">
			<div className="login-layout">
				<section className="login-aside" aria-label="TonimPanel introduction">
					<Brand />
					<div className="login-art" aria-hidden="true">
						<span className="login-orbit login-orbit-a" />
						<span className="login-orbit login-orbit-b" />
						<span className="login-orbit login-orbit-c" />
						<span className="login-art-core">
							<Terminal size={54} strokeWidth={1.3} />
						</span>
					</div>
					<span className="login-eyebrow">PRIVATE INFRASTRUCTURE CONSOLE</span>
					<h2>
						Manage your servers.
						<br />
						Own your infrastructure.
					</h2>
					<p>
						One control plane for VPS telemetry, Minecraft instances and
						operational history.
					</p>
					<div className="login-aside-footer">
						<ShieldCheck size={20} aria-hidden="true" />
						Owner access · Authenticator required
					</div>
				</section>
				<section className="card login-card">
					<div className="login-mobile-brand">
						<Brand />
					</div>
					<span className="login-lock">
						<LockKeyhole size={26} aria-hidden="true" />
					</span>
					<span className="login-eyebrow">SECURE ACCESS</span>
					<h1>Owner sign-in</h1>
					<p className="login-description">
						Enter your account credentials and current authenticator code.
					</p>
					<form onSubmit={submit}>
						<label>
							Username
							<input name="username" autoComplete="username" required />
						</label>
						<div className="login-field">
							<label htmlFor="owner-password">Password</label>
							<div className="login-password">
								<input
									name="password"
									id="owner-password"
									type={showPassword ? "text" : "password"}
									autoComplete="current-password"
									required
								/>
								<button
									type="button"
									aria-label={showPassword ? "Hide password" : "Show password"}
									aria-pressed={showPassword}
									onClick={() => reveal(!showPassword)}
								>
									{showPassword ? (
										<EyeOff size={20} aria-hidden="true" />
									) : (
										<Eye size={20} aria-hidden="true" />
									)}
								</button>
							</div>
						</div>
						<label>
							Authenticator code
							<div className="login-code">
								<KeyRound size={18} aria-hidden="true" />
								<input
									name="totp"
									inputMode="numeric"
									pattern="[0-9]{6}"
									maxLength={6}
									autoComplete="one-time-code"
									required
									placeholder="000000"
								/>
							</div>
						</label>
						{error && (
							<p className="login-error" role="alert">
								{error}
							</p>
						)}
						<button type="submit" className="primary" disabled={busy}>
							{busy ? "Signing in…" : "Sign in"}
							<ArrowRight size={17} aria-hidden="true" />
						</button>
					</form>
					<div className="login-note">
						<Server size={16} aria-hidden="true" />
						Self-hosted panel · Authorized owner only
					</div>
				</section>
			</div>
		</main>
	);
}
