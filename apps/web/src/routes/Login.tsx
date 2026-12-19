import { useState } from "react";
import { Eye, EyeOff, Server, KeyRound, ArrowRight } from "lucide-react";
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
				<section className="card login-card">
					<div className="login-mobile-brand">
						<Brand />
					</div>
					<h1>Owner sign-in</h1>
					<p className="login-description">
						Use the six-digit code from your authenticator.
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
						Private server management
					</div>
				</section>
			</div>
		</main>
	);
}
