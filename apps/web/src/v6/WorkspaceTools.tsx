import { SkeletonRows } from "./Skeleton";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { request } from "../api/request";
import {
	ApiInstanceCreate,
	ApiInstanceSummary,
	InstanceProfiles,
	Sessions,
} from "../contracts";
import { Icon } from "./Icon";
import { GoogleDriveSettings } from "./DriveBackup";
import { liveErrorMessage } from "./live";
import { useOperations } from "./Operations";
import { FormPicker, PageHeader, SegmentedControl, usePrompt } from "./UI";

const localTime = (date: string) => new Date(date).toLocaleString();
const instanceId = /^[a-z0-9][a-z0-9_-]{0,62}$/;

function GoogleAccount({ enabled }: { enabled: boolean }) {
	const [result] = useState(() => {
		const marker = new URLSearchParams(location.search).get("auth");
		return marker === "google_linked" || marker === "google_link_failed"
			? marker
			: null;
	});
	useEffect(() => {
		if (!result) return;
		const url = new URL(location.href);
		url.searchParams.delete("auth");
		history.replaceState(history.state, "", url);
	}, [result]);
	const options = useQuery({
		queryKey: ["v6", "google-account-options"],
		queryFn: async ({ signal }) => {
			const value: unknown = await request("/api/auth/options", {
				signal,
				cache: "no-store",
			});
			return {
				linked:
					!!value &&
					typeof value === "object" &&
					"google" in value &&
					value.google === true,
				linkable:
					!!value &&
					typeof value === "object" &&
					"google_link" in value &&
					value.google_link === true,
			};
		},
		enabled,
		gcTime: 0,
	});
	const linked = options.data?.linked === true;
	const linkable = options.data?.linkable === true;
	if (!enabled || (!result && !linked && !linkable)) return null;
	return (
		<section className="panel google-account atlas-owner-provider">
			<small className="studio-kicker">
				<Icon name="shield" size={15} /> Sign-in integration
			</small>
			<h2>Google sign-in</h2>
			{result === "google_link_failed" && (
				<p role="alert">
					Google sign-in could not be linked. Check your TonimPanel credentials
					and use the configured Google account.
				</p>
			)}
			{linked && (
				<output>Google sign-in connected. Local sign-in is unchanged.</output>
			)}
			{linkable && !linked && (
				<form
					action="/api/auth/google/link"
					method="post"
					className="access-form"
				>
					<p>
						Confirm this owner account to continue to Google. Use your
						TonimPanel credentials, not your Google password.
					</p>
					<label>
						<span>TonimPanel password</span>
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
							aria-describedby="google-link-code-hint"
							required
						/>
					</label>
					<p id="google-link-code-hint">
						If you just signed in, wait for your authenticator to show a new
						code.
					</p>
					<button type="submit">Continue to Google</button>
				</form>
			)}
		</section>
	);
}

export function OwnerSessions() {
	const { live } = useOperations();
	const ask = usePrompt();
	const [notice, showNotice] = useState("");
	const [busy, setBusy] = useState(false);
	const pending = useRef(false);
	const sessions = useQuery({
		queryKey: ["v6", "owner-devices"],
		queryFn: async ({ signal }) =>
			Sessions.parse(
				await request("/api/auth/sessions", { signal, cache: "no-store" }),
			),
		enabled: !!live?.owner,
		refetchInterval: 60_000,
		gcTime: 0,
	});
	async function revoke(id: string | null, current: boolean) {
		if (pending.current || !live?.owner) return;
		pending.current = true;
		try {
			if (
				!(await ask({
					title: id ? "Revoke this session?" : "Revoke all sessions?",
					detail: current
						? "The affected browser will need to sign in again."
						: "This will sign out the selected device.",
					accept: "Confirm revocation",
					danger: true,
				}))
			)
				return;
			setBusy(true);
			showNotice("");
			await request(
				id
					? `/api/auth/sessions/${encodeURIComponent(id)}`
					: "/api/auth/sessions/revoke-all",
				{
					method: id ? "DELETE" : "POST",
				},
			);
			if (current) {
				location.reload();
				return;
			}
			await sessions.refetch();
		} catch (e) {
			showNotice(liveErrorMessage(e));
		} finally {
			pending.current = false;
			setBusy(false);
		}
	}
	return (
		<div className="atlas-owner-workspace">
			<PageHeader
				title="Active sessions"
				subtitle="Owner access · signed-in devices and connected services"
			>
				<a className="button" href="#overview">
					<Icon name="back" size={15} /> Overview
				</a>
				<button
					className="button"
					type="button"
					onClick={() => void sessions.refetch()}
					disabled={!live?.owner || sessions.isFetching}
				>
					Refresh
				</button>
			</PageHeader>
			<section
				className="panel atlas-owner-devices"
				aria-label="Signed-in devices"
			>
				<header className="atlas-owner-section-heading">
					<div>
						<small className="studio-kicker">
							<Icon name="shield" size={15} /> Owner access
						</small>
						<h2>Signed-in devices</h2>
						<p>Manage the panel session, not your Minecraft account.</p>
					</div>
					{!sessions.isError && sessions.data && (
						<span className="atlas-owner-device-count">
							{sessions.data.sessions.length} reported sessions
						</span>
					)}
				</header>
				{!live?.owner ? (
					<p>Session management is available on the live panel.</p>
				) : sessions.isPending ? (
					<SkeletonRows label="Loading sessions…" rows={2} />
				) : sessions.isError ? (
					<p role="alert">{liveErrorMessage(sessions.error)}</p>
				) : sessions.data?.sessions.length === 0 ? (
					<p>No sessions were returned.</p>
				) : (
					<div className="atlas-owner-session-list">
						{sessions.data?.sessions.map((item) => (
							<article
								className="atlas-owner-session"
								data-current={item.current}
								key={item.id}
							>
								<div className="atlas-owner-device">
									<span className="atlas-owner-device-icon">
										<Icon name={item.current ? "shield" : "system"} size={20} />
									</span>
									<div>
										<div className="atlas-owner-device-name">
											<h3>{item.current ? "This device" : "Other device"}</h3>
											{item.current && (
												<span className="badge good">Current</span>
											)}
										</div>
										<p>{item.user_agent || "Unknown browser"}</p>
									</div>
								</div>
								<dl className="facts atlas-owner-session-times">
									<div>
										<dt>Created</dt>
										<dd>
											<time dateTime={item.created_at}>
												{localTime(item.created_at)}
											</time>
										</dd>
									</div>
									<div>
										<dt>Last active</dt>
										<dd>
											<time dateTime={item.last_active_at}>
												{localTime(item.last_active_at)}
											</time>
										</dd>
									</div>
									<div>
										<dt>Idle expiry</dt>
										<dd>
											<time dateTime={item.idle_expires_at}>
												{localTime(item.idle_expires_at)}
											</time>
										</dd>
									</div>
									<div>
										<dt>Session expiry</dt>
										<dd>
											<time dateTime={item.expires_at}>
												{localTime(item.expires_at)}
											</time>
										</dd>
									</div>
								</dl>
								<div className="atlas-owner-session-action">
									<button
										className="button danger"
										type="button"
										disabled={busy}
										onClick={() => void revoke(item.id, item.current)}
									>
										Revoke session
									</button>
								</div>
							</article>
						))}
					</div>
				)}
				{notice && <p role="alert">{notice}</p>}
				{!sessions.isError && !!sessions.data?.sessions.length && (
					<div className="atlas-owner-danger">
						<div>
							<strong>Sign out everywhere</strong>
							<p>Revoke all panel sessions, including this device.</p>
						</div>
						<button
							className="button danger"
							type="button"
							disabled={busy}
							onClick={() => void revoke(null, true)}
						>
							Revoke all sessions
						</button>
					</div>
				)}
			</section>
			<section
				className="atlas-owner-integrations"
				aria-label="Connected services"
			>
				<header className="atlas-owner-section-heading">
					<div>
						<small className="studio-kicker">
							<Icon name="layers" size={15} /> Integrations
						</small>
						<h2>Connected services</h2>
						<p>
							Google authentication and optional Drive backups are separate
							capabilities.
						</p>
					</div>
				</header>
				<div className="atlas-owner-connections">
					<GoogleAccount enabled={!!live?.owner} />
					<GoogleDriveSettings
						enabled={!!live?.owner}
						canWrite={!!live?.writeReady}
					/>
				</div>
			</section>
		</div>
	);
}

const profiles = [
	["paper", "Paper"],
	["vanilla", "Vanilla"],
	["fabric", "Fabric"],
	["neoforge", "NeoForge"],
	["velocity", "Velocity"],
] as const;
export function CreateInstance() {
	const { live } = useOperations();
	const [edition, setEdition] = useState<"java" | "bedrock">("java");
	const bedrock = edition === "bedrock";
	const profile = useQuery({
		queryKey: ["v6", "instance-profiles"],
		enabled: bedrock && !!live?.owner,
		gcTime: 0,
		queryFn: async ({ signal }) =>
			InstanceProfiles.parse(
				await request("/api/instance-profiles", { signal, cache: "no-store" }),
			),
	});
	const ports = profile.data?.bedrock_ports ?? [];
	const unavailable =
		bedrock &&
		(!profile.data?.bedrock_version || profile.isError || !ports.length);
	const [error, showError] = useState("");
	const [busy, setBusy] = useState(false);
	const pending = useRef(false);
	async function create(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (pending.current || unavailable || !live?.writeReady) return;
		const values = new FormData(event.currentTarget);
		const id = String(values.get("id") ?? "").trim();
		const min = Number(values.get("min"));
		const max = Number(values.get("max"));
		const name = String(values.get("name") ?? "").trim();
		if (
			!instanceId.test(id) ||
			!name ||
			new TextEncoder().encode(name).length > 100 ||
			min > max
		) {
			showError(
				bedrock
					? "Use a valid ID and display name of up to 100 bytes."
					: "Use a valid ID and name, and a maximum memory at least as large as the minimum.",
			);
			return;
		}
		const model = ApiInstanceCreate.safeParse({
			id,
			name,
			edition,
			software: bedrock ? "bds" : values.get("software"),
			version: bedrock
				? profile.data?.bedrock_version
				: String(values.get("version") ?? "").trim(),
			jar_file: bedrock ? "" : "server.jar",
			min_ram_mb: min,
			max_ram_mb: max,
			extra_args: [],
			port: Number(values.get("port")),
			exposure: bedrock ? "public" : values.get("exposure"),
			auto_restart: values.get("auto_restart") === "on",
		});
		if (!model.success) {
			showError("Check the instance configuration and required values.");
			return;
		}
		pending.current = true;
		setBusy(true);
		showError("");
		try {
			const created = ApiInstanceSummary.parse(
				await request("/api/instances", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(model.data),
				}),
			);
			await live.refreshInstances();
			location.hash = `server/${encodeURIComponent(created.id)}${bedrock ? "" : "/files"}`;
		} catch (e) {
			showError(
				bedrock
					? "Could not create this instance. Check the ID, runtime and both UDP ports. " +
							liveErrorMessage(e)
					: liveErrorMessage(e),
			);
			if (bedrock) void profile.refetch();
		} finally {
			pending.current = false;
			setBusy(false);
		}
	}
	return (
		<>
			<PageHeader
				title="Create instance"
				subtitle="Java Edition, Bedrock Edition or Velocity"
			>
				<a className="button" href="#fleet">
					<Icon name="back" size={15} /> Fleet
				</a>
			</PageHeader>
			<section className="panel" style={{ padding: "var(--s-4,16px)" }}>
				<div className="row edition-choice">
					<h2>Server configuration</h2>
					<SegmentedControl<"java" | "bedrock">
						label="Edition"
						value={edition}
						change={(value) => {
							if (!busy) {
								setEdition(value);
								showError("");
							}
						}}
						options={[
							["java", "Java Edition"],
							["bedrock", "Bedrock Edition"],
						]}
					/>
				</div>
				{bedrock ? (
					<div className="edition-info">
						<Icon name="layers" size={22} />
						<div>
							<h3>Bedrock Dedicated Server</h3>
							{profile.isPending ? (
								<output>Checking the VPS runtime…</output>
							) : profile.isError ? (
								<p role="alert">
									Could not read the VPS runtime profile.{" "}
									{liveErrorMessage(profile.error)}
								</p>
							) : profile.data.bedrock_rejected ? (
								<p role="alert">
									Bedrock setup failed host checks. Check the runtime files,
									permissions, hashes and UDP port configuration on the VPS.
									Java instances remain available.
								</p>
							) : !profile.data.bedrock_version ? (
								<p>
									Bedrock needs a verified server installation and reserved UDP
									ports on this host. Java instances remain available.
								</p>
							) : !ports.length ? (
								<p>
									All approved Bedrock port pairs are assigned. Reserve another
									pair on the VPS.
								</p>
							) : (
								<p>
									Build {profile.data.bedrock_version} · The server starts with
									the allowlist enabled. Add Xbox gamertags in Players.
								</p>
							)}
						</div>
						{unavailable && !profile.isPending && (
							<button
								type="button"
								className="button"
								disabled={profile.isFetching}
								onClick={() => void profile.refetch()}
							>
								Check again
							</button>
						)}
					</div>
				) : (
					<p>
						Create the instance directory and configuration. Upload the server
						JAR before starting it.
					</p>
				)}
				<form onSubmit={create} style={{ display: "grid", gap: "14px" }}>
					<div className="worlds">
						<label>
							Display name{" "}
							<span className="field">
								<input name="name" required maxLength={100} />
							</span>
						</label>
						<label>
							Instance ID{" "}
							<span className="field">
								<input
									name="id"
									required
									pattern="[a-z0-9][a-z0-9_\-]{0,62}"
									title="Lowercase letters, numbers, hyphens and underscores"
									maxLength={63}
								/>
							</span>
						</label>
						{bedrock ? (
							<label htmlFor="create-port">
								Game ports · UDP
								<FormPicker
									id="create-port"
									name="port"
									label="Game ports · UDP"
									disabled={unavailable}
									items={
										ports.length
											? ports.map((port) => [
													String(port),
													`${port} (IPv4) · ${port + 1} (IPv6)`,
												])
											: [["", "No available ports"]]
									}
								/>
							</label>
						) : (
							<>
								<label htmlFor="create-software">
									Server software{" "}
									<FormPicker
										id="create-software"
										name="software"
										label="Server software"
										defaultValue="paper"
										items={profiles}
									/>
								</label>
								<label>
									Version{" "}
									<span className="field">
										<input name="version" maxLength={64} required />
									</span>
								</label>
								<label>
									Minimum RAM (MiB){" "}
									<span className="field">
										<input
											name="min"
											type="number"
											min={64}
											max={65536}
											defaultValue={512}
											required
										/>
									</span>
								</label>
								<label>
									Maximum RAM (MiB){" "}
									<span className="field">
										<input
											name="max"
											type="number"
											min={64}
											max={65536}
											defaultValue={2048}
											required
										/>
									</span>
								</label>
								<label>
									Game port{" "}
									<span className="field">
										<input
											name="port"
											type="number"
											min={1024}
											max={65535}
											defaultValue={25565}
											required
										/>
									</span>
								</label>
								<label htmlFor="create-exposure">
									Binding{" "}
									<FormPicker
										id="create-exposure"
										name="exposure"
										label="Binding"
										defaultValue="private"
										items={[
											["private", "Private (loopback)"],
											["public", "Public"],
										]}
									/>
								</label>
							</>
						)}
					</div>
					<label>
						<input name="auto_restart" type="checkbox" /> Restart automatically
						after a crash
					</label>
					{bedrock && !unavailable && (
						<label className="edition-consent">
							<input name="confirm_udp" required type="checkbox" /> I understand
							that starting this server binds both UDP ports on all interfaces.
							Anyone allowed through the firewall can reach it. I have reviewed
							the{" "}
							<a
								className="link"
								href="https://www.minecraft.net/eula"
								target="_blank"
								rel="noreferrer"
							>
								Minecraft EULA
							</a>
							.
						</label>
					)}
					{error && <p role="alert">{error}</p>}
					{!live?.writeReady && (
						<p>Connect to the live panel before creating an instance.</p>
					)}
					<div className="actions">
						<button
							className="primary"
							type="submit"
							disabled={busy || unavailable || !live?.writeReady}
						>
							{busy ? "Creating…" : "Create instance"}
						</button>
					</div>
				</form>
			</section>
		</>
	);
}
