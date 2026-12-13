import { useState } from "react";
import { RequestError, request } from "../api/request";
import { Brand } from "../components/Brand";
import { ApiAuthMe } from "../contracts";
export function Login({ done }: { done: () => void }) {
	const [error, setError] = useState(""),
		[busy, setBusy] = useState(false);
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
		<main className="login">
			<section className="card">
				<Brand />
				<h1>Owner sign-in</h1>
				<form onSubmit={submit}>
					<label>
						Username
						<input name="username" autoComplete="username" required />
					</label>
					<label>
						Password
						<input
							name="password"
							type="password"
							autoComplete="current-password"
							required
						/>
					</label>
					<label>
						Authenticator code
						<input
							name="totp"
							inputMode="numeric"
							pattern="[0-9]{6}"
							maxLength={6}
							autoComplete="one-time-code"
							required
						/>
					</label>
					{error && <p role="alert">{error}</p>}
					<button type="submit" className="primary" disabled={busy}>
						{busy ? "Signing in…" : "Sign in"}
					</button>
				</form>
			</section>
		</main>
	);
}
