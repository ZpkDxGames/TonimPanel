import { OtpInput, Button } from "../ui";
import { useState, useRef, useLayoutEffect } from "react";
import { Eye, EyeOff, Server, ArrowRight } from "lucide-react";
import "./login.css";
import { RequestError, request } from "../api/request";
import { Brand } from "../components/Brand";
import { ApiAuthMe } from "../contracts";
export function Login({ done }: { done: () => void }) {
	const [verify, step] = useState(false);
	const formRef = useRef<HTMLFormElement>(null);
	const [error, setError] = useState(""),
		[busy, setBusy] = useState(false),
		[showPassword, reveal] = useState(false);
	useLayoutEffect(() => {
		if (verify)
			formRef.current?.querySelector<HTMLInputElement>("[name=totp]")?.focus();
	}, [verify]);
	async function submit(e: React.FormEvent<HTMLFormElement>) {
		e.preventDefault();
		if (busy) return;
		if (!verify) {
			reveal(false);
			step(true);
			return;
		}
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
						{verify
							? "Enter the six-digit code from your authenticator."
							: "Enter your username and password to continue."}
					</p>
					<form ref={formRef} onSubmit={submit}>
						<div className="auth-step" hidden={verify}>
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
										aria-label={
											showPassword ? "Hide password" : "Show password"
										}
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
						</div>
						{verify && (
							<div className="auth-step">
								<OtpInput />
								<button
									type="button"
									disabled={busy}
									onClick={() => {
										setError("");
										step(false);
										requestAnimationFrame(() =>
											formRef.current
												?.querySelector<HTMLInputElement>("[name=password]")
												?.focus(),
										);
									}}
								>
									Back to password
								</button>
							</div>
						)}
						{error && (
							<p className="login-error" role="alert">
								{error}
							</p>
						)}
						<Button type="submit" variant="primary" loading={busy}>
							{verify ? "Sign in" : "Continue"}
							<ArrowRight size={17} aria-hidden="true" />
						</Button>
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
