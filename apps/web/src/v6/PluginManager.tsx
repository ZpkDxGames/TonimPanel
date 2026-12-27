import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { request, RequestError } from "../api/request";
import { Picker } from "./UI";
import { Icon } from "./Icon";
import { SkeletonRows } from "./Skeleton";
import {
	Advice,
	age,
	compareArtifact,
	PluginInventory,
	PluginRuntime,
	runtimeFor,
	inventoryFresh,
	inventoryActionable,
	advisoryExpired,
	type Artifact,
	type Inventory,
	type Runtime,
	type Advisory,
} from "./plugin-review";
import "./styles/plugin-manager.css";

type Peer = { id: string; name: string };
type Props = {
	base: string;
	label: "Plugins" | "Mods";
	peers: Peer[];
	offline: boolean;
	writeReady: boolean;
	busy: boolean;
	status: ReactNode;
	progress: number | null;
	upload: (file: File, launcher: boolean) => Promise<boolean>;
	toggle: (a: Artifact) => Promise<boolean>;
	reportExpired: () => void;
};
const mb = (n: number) =>
	n >= 1048576
		? (n / 1048576).toFixed(1) + " MiB"
		: n >= 1024
			? (n / 1024).toFixed(1) + " KiB"
			: n + " B";
const policyLabels: Record<Advisory["status"], string> = {
	disabled: "Advisor off",
	unmapped: "Unmapped",
	pinned: "Pinned",
	unsupported: "Unsupported",
	unknown: "Unknown",
	current: "No newer reviewed release",
	candidate: "Candidate",
	unavailable: "Unavailable",
	ready: "Review available",
};
const badge = (state: string) =>
	state === "Failed at startup"
		? "bad"
		: state === "Pending restart" || state === "Candidate"
			? "warn"
			: state === "Registered at startup" || state === "Installed"
				? "good"
				: "neutral";
function Tag({ children }: { children: string }) {
	return (
		<span className="plugin-chip" data-tone={badge(children)}>
			{children}
		</span>
	);
}
function useInventory(base: string, enabled = true) {
	return useQuery({
		queryKey: ["plugins-v10", base],
		queryFn: async ({ signal }) =>
			PluginInventory.parse(
				await request(base + "/plugins", {
					signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
					cache: "no-store",
				}),
			),
		enabled,
		staleTime: Infinity,
		refetchOnMount: "always",
		refetchOnWindowFocus: false,
		refetchOnReconnect: false,
		retry: false,
	});
}
function FilePick({
	launcher,
	disabled,
	upload,
}: {
	launcher: boolean;
	disabled: boolean;
	upload: (f: File, l: boolean) => void;
}) {
	return (
		<label className="button plugin-file-pick" aria-disabled={disabled}>
			<Icon name="up" size={15} />
			{launcher ? "Replace launcher" : "Upload JAR"}
			<input
				type="file"
				accept=".jar"
				aria-label={
					launcher ? "Select replacement server.jar" : "Select plugin JAR"
				}
				disabled={disabled}
				onChange={(e) => {
					const f = e.target.files?.[0];
					e.target.value = "";
					if (f) upload(f, launcher);
				}}
			/>
		</label>
	);
}
function Evidence({
	item,
	inventory,
	runtime,
	advice,
	adviceError,
	checking,
	onCheck,
	onToggle,
	writeReady,
	busy,
}: {
	item: Artifact;
	inventory: Inventory;
	runtime: Runtime | undefined;
	advice: Advisory | undefined;
	adviceError: boolean;
	checking: boolean;
	onCheck: () => void;
	onToggle: () => void;
	writeReady: boolean;
	busy: boolean;
}) {
	const state = runtimeFor(item, inventory, runtime, Date.now()),
		policy = advice ?? item.policy;
	const expired = advisoryExpired(advice, Date.now());
	const result = advice && !adviceError && !expired ? advice.release : null;
	return (
		<aside className="plugin-inspector" aria-label="Artifact inspector">
			<div className="plugin-inspector-title">
				<button
					className="link plugin-back"
					type="button"
					onClick={() =>
						document
							.querySelector(".plugin-list")
							?.scrollIntoView({ block: "start" })
					}
				>
					<Icon name="back" size={14} /> Artifact list
				</button>
				<span className="studio-kicker">Artifact evidence</span>
				<h3 tabIndex={-1}>{item.name || item.filename}</h3>
				<p>
					{item.version || "Version unknown"} · {item.filename}
				</p>
			</div>
			<div className="plugin-inspector-group">
				<h4>Runtime observation</h4>
				<Tag>{state.label}</Tag>
				<p className="plugin-description">{state.detail}</p>
				{state.at && <small>Recorded {age(state.at)}</small>}
			</div>
			<div className="plugin-inspector-group plugin-advisor">
				<div className="plugin-inline">
					<h4>Update advisor</h4>
					<Tag>
						{expired
							? "Check aged"
							: adviceError
								? "Unavailable"
								: policyLabels[policy.status]}
					</Tag>
				</div>
				<p>
					{expired
						? "The last provider check is older than 15 minutes. Refresh before using it."
						: adviceError
							? "The selected artifact or provider check could not be verified. Refresh before retrying."
							: policy.reason ||
								"Review mapped provider metadata without installing anything."}
				</p>
				{policy.project_id && (
					<small>
						{policy.provider || "Reviewed provider"} · {policy.project_id}
					</small>
				)}
				{item.policy.status === "ready" && (
					<button
						type="button"
						className="button"
						onClick={onCheck}
						disabled={
							busy ||
							checking ||
							!item.sha256 ||
							!inventoryActionable(inventory, Date.now())
						}
					>
						{checking
							? "Checking…"
							: adviceError
								? "Retry check"
								: advice
									? "Refresh advice"
									: "Check reviewed source"}
					</button>
				)}
				{advice?.checked_at && !adviceError && (
					<small>Checked {age(advice.checked_at)} · metadata only</small>
				)}
				{result && (
					<div className="plugin-release">
						<h4>
							{result.version} <Tag>{result.channel}</Tag>
						</h4>
						<small>
							{age(result.date)} · {result.filename}
						</small>
						<details>
							<summary>Expected SHA-512</summary>
							<code className="plugin-digest">{result.sha512}</code>
						</details>
						{result.dependencies.length > 0 && (
							<details>
								<summary>
									Provider dependencies ({result.dependencies.length})
								</summary>
								<ul>
									{[
										...new Map(
											result.dependencies.map((d) => [
												d.project_id + ":" + d.version_id + ":" + d.type,
												d,
											]),
										).entries(),
									].map(([key, d]) => (
										<li key={key}>
											{d.project_id ||
												d.version_id ||
												"Unidentified dependency"}{" "}
											· {d.type}
										</li>
									))}
								</ul>
							</details>
						)}
						{result.notes && (
							<details>
								<summary>Release notes</summary>
								<p className="plugin-notes">{result.notes}</p>
							</details>
						)}
					</div>
				)}
				<small>
					Compatibility is provider-declared for the configured target, not a
					local startup test.
				</small>
			</div>
			<details className="plugin-inspector-group plugin-disclosure">
				<summary>Disk identity and fingerprint</summary>
				<dl>
					<div>
						<dt>Declared version</dt>
						<dd>{item.version || "Unknown"}</dd>
					</div>
					<div>
						<dt>Descriptor</dt>
						<dd>{item.format}</dd>
					</div>
					<div>
						<dt>Size</dt>
						<dd>{mb(item.bytes)}</dd>
					</div>
					<div>
						<dt>Modified</dt>
						<dd>{age(item.modified_at)}</dd>
					</div>
					<div>
						<dt>Origin</dt>
						<dd>
							{item.provenance === "local-unverified"
								? "Local · unverified"
								: item.provenance}
						</dd>
					</div>
				</dl>
				<details>
					<summary>SHA-256 fingerprint</summary>
					<code className="plugin-digest">{item.sha256 || "Unavailable"}</code>
				</details>
				{item.reason && <p className="plugin-description">{item.reason}</p>}
			</details>
			<details className="plugin-inspector-group plugin-disclosure">
				<summary>
					Declared dependencies <span>{item.dependencies.length}</span>
				</summary>
				{item.dependencies.length ? (
					<ul className="plugin-deps">
						{[
							...new Map(
								item.dependencies.map((d) => [d.name + ":" + d.required, d]),
							).entries(),
						].map(([key, d]) => (
							<li key={key}>
								<strong>{d.name}</strong>
								<small>{d.required ? "Required" : "Optional"}</small>
							</li>
						))}
					</ul>
				) : (
					<p>
						{item.metadata_status === "read"
							? "None declared in inspected metadata."
							: "Metadata unavailable."}
					</p>
				)}
			</details>
			<div className="plugin-inspector-actions">
				<button
					type="button"
					className="button"
					disabled={
						!writeReady ||
						busy ||
						!item.modified_at ||
						(item.disk_state === "disabled" &&
							item.metadata_status === "invalid")
					}
					onClick={onToggle}
				>
					{item.disk_state === "installed" ? "Disable file" : "Enable file"}
				</button>
				<small>
					Changes use the existing guarded file action, not a live reload.
				</small>
			</div>
		</aside>
	);
}
export function PluginManager(p: Props) {
	const inv = useInventory(p.base),
		rt = useQuery({
			queryKey: ["plugin-runtime-v10", p.base],
			queryFn: async ({ signal }) =>
				PluginRuntime.parse(
					await request(p.base + "/plugin-runtime", {
						signal,
						cache: "no-store",
					}),
				),
			refetchInterval: 5000,
			staleTime: 0,
			refetchOnWindowFocus: false,
			retry: false,
		});
	const [search, find] = useState(""),
		[filter, setFilter] = useState("all"),
		[selected, choose] = useState(""),
		[peerId, peerSelect] = useState(""),
		[checking, check] = useState<{
			filename: string;
			sha: string;
			seq: number;
		} | null>(null);
	const peer = useInventory(
		"/api/instances/" + encodeURIComponent(peerId),
		!!peerId,
	);
	const advise = useQuery({
		queryKey: ["plugin-advice-v10", p.base, checking],
		queryFn: async ({ signal }) => {
			if (!checking) throw Error("No selection");
			return Advice.parse(
				await request(
					p.base +
						"/plugin-advice?filename=" +
						encodeURIComponent(checking.filename) +
						"&sha256=" +
						checking.sha,
					{
						signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
						cache: "no-store",
					},
				),
			);
		},
		enabled: !!checking,
		refetchOnWindowFocus: false,
		refetchOnReconnect: false,
		retry: false,
		staleTime: Infinity,
		gcTime: 0,
	});
	useEffect(() => {
		for (const e of [inv.error, rt.error, peer.error, advise.error])
			if (e instanceof RequestError && e.status === 401) p.reportExpired();
	}, [inv.error, rt.error, peer.error, advise.error, p.reportExpired]);
	const data = inv.isError ? undefined : inv.data,
		runtime = rt.isError ? undefined : rt.data,
		plugins = data?.items.filter((a) => a.format !== "launcher") ?? [],
		launcher = data?.items.find((a) => a.format === "launcher");
	const scanReady = inventoryActionable(data, Date.now(), inv.isFetching),
		peerReady = inventoryActionable(
			peer.isError ? undefined : peer.data,
			Date.now(),
			peer.isFetching,
		);
	const peerOnly =
		!scanReady || !peerReady || !peer.data
			? []
			: peer.data.items.filter(
					(a) =>
						a.format !== "launcher" &&
						a.name &&
						a.metadata_status === "read" &&
						!plugins.some((p) => p.name === a.name && p.format === a.format) &&
						peer.data?.items.filter(
							(x) => x.name === a.name && x.format === a.format,
						).length === 1,
				);
	const rows = plugins.filter((a) => {
		const hay = (a.name + " " + a.filename + " " + a.version).toLowerCase();
		if (!hay.includes(search.trim().toLowerCase())) return false;
		if (filter === "disabled") return a.disk_state === "disabled";
		if (filter === "pinned") return a.policy.status === "pinned";
		if (filter === "failed" && data)
			return (
				runtimeFor(a, data, runtime, Date.now()).label === "Failed at startup"
			);
		if (filter === "attention")
			return (
				a.metadata_status !== "read" ||
				a.policy.status === "ready" ||
				(data &&
					["Failed at startup", "Pending restart"].includes(
						runtimeFor(a, data, runtime, Date.now()).label,
					))
			);
		return true;
	});
	const item = rows.find((a) => a.filename === selected) ?? rows[0],
		selectedAdvice =
			item &&
			checking?.filename === item.filename &&
			checking.sha === item.sha256 &&
			scanReady
				? advise.data
				: undefined;
	const selectedCheck =
		!!item &&
		checking?.filename === item.filename &&
		checking.sha === item.sha256;
	const busy = p.busy || inv.isFetching;
	const refresh = () => {
		check(null);
		void inv.refetch();
		void rt.refetch();
	};
	async function upload(f: File, l: boolean) {
		if (!p.writeReady || !inventoryActionable(data, Date.now(), inv.isFetching))
			return;
		if (await p.upload(f, l)) {
			refresh();
			if (peerId) void peer.refetch();
		}
	}
	async function toggle(a: Artifact) {
		if (!p.writeReady || !inventoryActionable(data, Date.now(), inv.isFetching))
			return;
		if (await p.toggle(a)) {
			refresh();
			if (peerId) void peer.refetch();
		}
	}
	const failCount = data
		? plugins.filter(
				(a) =>
					runtimeFor(a, data, runtime, Date.now()).label ===
					"Failed at startup",
			).length
		: 0;
	return (
		<section
			className="panel plugin-studio"
			aria-label={p.label + " workspace"}
		>
			<header className="plugin-head">
				<div>
					<span className="studio-kicker">
						<Icon name="layers" size={13} /> Software inventory
					</span>
					<h2>{p.label}</h2>
					<p>
						{data
							? data.minecraft_target
								? data.platform +
									" · configured target " +
									data.minecraft_target
								: data.platform + " · proxy version is not a game target"
							: "On-disk inventory and independent startup evidence"}
					</p>
				</div>
				<div className="plugin-inline">
					<button
						type="button"
						className="button"
						onClick={refresh}
						disabled={busy}
					>
						Refresh
					</button>
					<FilePick
						launcher={false}
						disabled={busy || !p.writeReady || !scanReady}
						upload={(f, l) => void upload(f, l)}
					/>
				</div>
			</header>
			{p.status && <div className="plugin-feedback">{p.status}</div>}
			{p.progress !== null && (
				<progress
					aria-label="JAR upload progress"
					value={p.progress}
					max={100}
				/>
			)}
			{inv.isError ? (
				<div className="plugin-empty">
					<strong>Inventory unavailable</strong>
					<p>No stale artifact state or digest is being substituted.</p>
					<button className="button" type="button" onClick={refresh}>
						Try again
					</button>
				</div>
			) : !data ? (
				<div className="plugin-loading">
					<SkeletonRows label="Inspecting local JARs" />
				</div>
			) : (
				<>
					<div className="plugin-stats">
						<div>
							<small>Installed files</small>
							<strong>
								{plugins.filter((a) => a.disk_state === "installed").length}
								{!data.complete && "+"}
							</strong>
						</div>
						<div>
							<small>Disabled files</small>
							<strong>
								{plugins.filter((a) => a.disk_state === "disabled").length}
								{!data.complete && "+"}
							</strong>
						</div>
						<div>
							<small>Startup failures observed</small>
							<strong>
								{runtime &&
								["observed", "starting"].includes(runtime.state) &&
								!runtime.truncated &&
								Math.abs(Date.now() - Date.parse(runtime.sampled_at)) <=
									15000 &&
								scanReady
									? failCount
									: "—"}
							</strong>
							<span>Matched declarations only</span>
						</div>
						<div>
							<small>Reviewed pins</small>
							<strong>
								{plugins.filter((a) => a.policy.status === "pinned").length}
							</strong>
						</div>
					</div>
					<div className="plugin-freshness">
						<small>
							Disk snapshot · {age(data.scanned_at)}
							{!inventoryFresh(data, Date.now()) && " · aged"}
						</small>
						<small>
							{runtime?.state === "offline" &&
							Math.abs(Date.now() - Date.parse(runtime.sampled_at)) <= 15000
								? "Instance stopped"
								: runtime &&
										Math.abs(Date.now() - Date.parse(runtime.sampled_at)) <=
											15000
									? "Startup evidence · " + runtime.state
									: "Runtime evidence unavailable"}
						</small>
						{data.restart_required && <Tag>Pending restart</Tag>}
						{!scanReady && (
							<small>
								Refresh a complete current snapshot before file actions or
								advice.
							</small>
						)}
						{!data.complete && (
							<span className="warn">
								Incomplete scan ·{" "}
								{data.reason || "Some paths or digests were unavailable."}
							</span>
						)}
					</div>
					<div className="plugin-toolbar">
						<label className="plugin-search">
							<Icon name="search" size={16} />
							<input
								aria-label="Search plugins"
								placeholder="Filter name, version or file…"
								type="search"
								value={search}
								onChange={(e) => find(e.target.value)}
							/>
						</label>
						<Picker
							label="Artifact filter"
							value={filter}
							change={setFilter}
							items={[
								["all", "All files"],
								["attention", "Needs attention"],
								["failed", "Startup failures"],
								["disabled", "Disabled files"],
								["pinned", "Reviewed pins"],
							]}
						/>
						<Picker
							label="Compare instance"
							value={peerId}
							change={peerSelect}
							items={[
								["", "No comparison"],
								...p.peers.map((a) => [a.id, a.name] as [string, string]),
							]}
						/>
					</div>
					{peerId && (
						<div className="plugin-compare">
							<strong>
								Comparison ·{" "}
								{p.peers.find((a) => a.id === peerId)?.name || "Peer"}
							</strong>
							<span>
								{peer.isError
									? "Peer inventory unavailable"
									: peer.data
										? "Peer snapshot " + age(peer.data.scanned_at)
										: "Scanning peer inventory…"}
							</span>
							<button
								className="link"
								type="button"
								disabled={peer.isFetching}
								onClick={() => void peer.refetch()}
							>
								Rescan peer
							</button>
							{peer.data && !peer.isError && (
								<details className="plugin-peer-only">
									<summary>
										{scanReady && peerReady
											? peerOnly.length + " peer-only declared identities"
											: "Partial, aged or refreshing scan · absence unverified"}
									</summary>
									{!scanReady || !peerReady ? (
										<small>
											Rescan both inventories before comparing absence.
										</small>
									) : peerOnly.length > 0 ? (
										<ul>
											{peerOnly.map((a) => (
												<li key={a.filename}>
													{a.name} · {a.version || "Unknown"}
												</li>
											))}
										</ul>
									) : (
										<small>
											No additional unique declarations observed in this
											comparison.
										</small>
									)}
									{!peer.data.complete && <p>Peer inventory is incomplete.</p>}
								</details>
							)}
						</div>
					)}
					<div className="plugin-workbench">
						<section
							className="plugin-list"
							aria-label="Installed artifact list"
						>
							<div className="plugin-column-head" aria-hidden="true">
								<span>Artifact / version</span>
								<span>Disk</span>
								<span>Startup evidence</span>
							</div>
							{rows.length ? (
								rows.map((a) => {
									const state = runtimeFor(a, data, runtime, Date.now());
									return (
										<button
											key={a.filename}
											type="button"
											className="plugin-row"
											aria-pressed={item?.filename === a.filename}
											onClick={() => {
												choose(a.filename);
												if (item?.filename !== a.filename) check(null);
												if (window.matchMedia("(max-width:880px)").matches)
													requestAnimationFrame(() => {
														const heading = document.querySelector<HTMLElement>(
															".plugin-inspector h3",
														);
														heading?.focus({ preventScroll: true });
														heading?.scrollIntoView({ block: "start" });
													});
											}}
										>
											<div className="plugin-primary">
												<div className="plugin-mini">
													<Icon name="layers" size={15} />
												</div>
												<div>
													<strong>{a.name || a.filename}</strong>
													<small>
														{a.version || "Version unknown"} · {a.format}
													</small>
													{peerId && (
														<small className="plugin-peer">
															{compareArtifact(
																a,
																data,
																peer.isError ||
																	peer.isFetching ||
																	inv.isFetching
																	? undefined
																	: peer.data,
																Date.now(),
															)}
														</small>
													)}
													{a.policy.status === "pinned" && (
														<small className="plugin-peer">Reviewed pin</small>
													)}
												</div>
											</div>
											<Tag>
												{a.disk_state === "installed"
													? "Installed"
													: "Disabled"}
											</Tag>
											<Tag>{state.label}</Tag>
										</button>
									);
								})
							) : (
								<div className="plugin-empty">
									No matching inspected plugin files.
								</div>
							)}
						</section>
						{item ? (
							<Evidence
								item={item}
								inventory={data}
								runtime={runtime}
								advice={selectedAdvice}
								adviceError={selectedCheck && advise.isError}
								checking={selectedCheck && advise.isFetching}
								onCheck={() => {
									if (!inventoryActionable(data, Date.now(), inv.isFetching))
										return;
									check({
										filename: item.filename,
										sha: item.sha256,
										seq: Date.now(),
									});
								}}
								onToggle={() => void toggle(item)}
								writeReady={p.writeReady && scanReady}
								busy={busy || !scanReady}
							/>
						) : (
							<aside className="plugin-inspector plugin-empty">
								<strong>Select an artifact</strong>
								<p>
									Inspect its declared identity and what the current launch
									actually reported.
								</p>
							</aside>
						)}
					</div>
					<details className="plugin-launcher">
						<summary>
							<span>
								<Icon name="layers" size={16} /> Minecraft launcher
							</span>
							<small>{launcher ? mb(launcher.bytes) : "Not found"}</small>
						</summary>
						<p>
							The launcher is not a plugin. Replacement is a separate reviewed
							action and requires the instance to be stopped.
						</p>
						{launcher && (
							<details>
								<summary>Launcher fingerprint</summary>
								<code className="plugin-digest">
									{launcher.sha256 || "Unavailable"}
								</code>
							</details>
						)}
						<FilePick
							launcher
							disabled={busy || !p.writeReady || !p.offline || !scanReady}
							upload={(f, l) => void upload(f, l)}
						/>
					</details>
					<footer className="plugin-footer">
						Startup logs do not establish runtime health or exact loaded bytes.
						Unknown is not failed. No automatic updates.
					</footer>
				</>
			)}
		</section>
	);
}
