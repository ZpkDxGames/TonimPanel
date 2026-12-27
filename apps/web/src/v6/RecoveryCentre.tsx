import { useRef, useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { request, RequestError } from "../api/request";
import type { Workspace, SampledInstance } from "./model";
import { useOperations } from "./Operations";
import { PageHeader, Picker, SegmentedControl } from "./UI";
import { Icon } from "./Icon";
import { SkeletonRows } from "./Skeleton";
import { useDriveJobs, useDriveStatus, driveProgress } from "./DriveBackup";
import type { DriveJobData } from "../contracts";
import {
	RegisteredCatalogue,
	ExternalCatalogue,
	Maintenance,
	formatBytes,
	dateLabel,
	restoreText,
	localEvidence,
	driveEvidence,
	retentionPreview,
	type Registered,
	type External,
} from "./recovery-model";
import "./styles/recovery-centre.css";
type Mode = "catalogue" | "maintenance" | "retention";
type Row = {
	key: string;
	kind: "world" | "instance" | "panel" | "external";
	label: string;
	scope: string;
	bytes: number | null;
	state: string;
	record: Registered | External;
	job?: DriveJobData;
};
const categories: Record<Row["kind"], string> = {
	world: "World snapshot",
	instance: "Cold instance",
	panel: "Panel / database",
	external: "External backup",
};
const storageLabels: Record<string, string> = {
	worlds: "World data",
	"plugin-files": "Plugin / mod files",
	"plugin-data": "Plugin / mod data",
	runtime: "Managed runtime",
	cache: "Cache",
	logs: "Logs",
	"registered-archives": "Registered archives",
	unclassified: "Unclassified / excluded roots",
};
function Tag({ text }: { text: string }) {
	const tone = /blocked|missing|unsafe|mismatch|changed|failed/i.test(text)
		? "bad"
		: /^(Offsite checksum recorded|Retain|Measured scope)$/i.test(text)
			? "good"
			: /review|pending|required|incomplete|partial|aged|interrupted|unknown|unavailable/i.test(
						text,
					)
				? "warn"
				: "neutral";
	return (
		<span className="recovery-tag" data-tone={tone}>
			{text}
		</span>
	);
}
const asWorld = (r: Row) =>
	r.kind === "world" ? (r.record as Registered) : undefined;
function Metadata({
	row,
	instance,
	driveKnown,
	connected,
}: {
	row: Row;
	instance?: SampledInstance;
	driveKnown: boolean;
	connected?: boolean;
}) {
	const local = asWorld(row),
		ext = local ? undefined : (row.record as External),
		job = row.job;
	return (
		<aside className="recovery-inspector" aria-label="Recovery evidence">
			<header>
				<button
					type="button"
					className="link recovery-back"
					onClick={() =>
						document
							.querySelector(".recovery-list")
							?.scrollIntoView({ block: "start" })
					}
				>
					<Icon name="back" size={14} /> Recovery records
				</button>
				<span className="studio-kicker">{categories[row.kind]}</span>
				<h3>{row.label}</h3>
				<p>{row.scope}</p>
			</header>
			<div className="recovery-group">
				<div className="recovery-inline">
					<h4>Local evidence</h4>
					<Tag text={row.state} />
				</div>
				{local ? (
					<>
						<dl>
							<div>
								<dt>Recorded size</dt>
								<dd>{formatBytes(local.size)}</dd>
							</div>
							<div>
								<dt>Observed file size</dt>
								<dd>{formatBytes(local.observed_size)}</dd>
							</div>
							<div>
								<dt>Created</dt>
								<dd>{dateLabel(local.timestamp)}</dd>
							</div>
							<div>
								<dt>Last recorded verification</dt>
								<dd>{dateLabel(local.verified_at)}</dd>
							</div>
							<div>
								<dt>Creation reason</dt>
								<dd>Not recorded</dd>
							</div>
						</dl>
						<p>
							Prior verification is not a fresh checksum. Registration,
							destination and archive preflight still apply.
						</p>
					</>
				) : (
					ext && (
						<>
							<dl>
								<div>
									<dt>Declared size</dt>
									<dd>{formatBytes(ext.declared_bytes)}</dd>
								</div>
								<div>
									<dt>Observed file size</dt>
									<dd>{formatBytes(ext.measured_bytes)}</dd>
								</div>
								<div>
									<dt>Created</dt>
									<dd>{dateLabel(ext.created_at)}</dd>
								</div>
								<div>
									<dt>Attested verification</dt>
									<dd>
										{ext.verification === "operator-attested"
											? dateLabel(ext.verified_at)
											: "Not established"}
									</dd>
								</div>
								<div>
									<dt>Declared file modification</dt>
									<dd>{dateLabel(ext.declared_modified_at)}</dd>
								</div>
								<div>
									<dt>Observed modification</dt>
									<dd>{dateLabel(ext.modified_at)}</dd>
								</div>
								<div>
									<dt>Creation reason</dt>
									<dd>{ext.reason || "Not recorded"}</dd>
								</div>
							</dl>
							<p>
								{ext.detail ||
									"Operator manifest; archive contents were not read."}
							</p>
						</>
					)
				)}
				<details>
					<summary>
						{local ? "Recorded SHA-256" : "Operator-declared SHA-256"}
					</summary>
					<code>{local?.sha256 || ext?.declared_sha256 || "Unavailable"}</code>
				</details>
			</div>
			<div className="recovery-group">
				<div className="recovery-inline">
					<h4>Recovery access</h4>
					<Tag
						text={
							local ? restoreText[local.restore_state] : "Manual review only"
						}
					/>
				</div>
				<p>
					{local
						? local.reason ||
							"Open the scoped world vault to verify and review an offline restore. The centre cannot restore files."
						: "External records are informational. No import, extraction, download or restore through TonimPanel."}
				</p>
				<small>
					{local
						? "Protection/pin metadata not recorded; no cleanup eligibility established."
						: ext?.pinned
							? "Operator pin · protected"
							: ext?.protected
								? "Operator-protected"
								: "Protection not established · not eligible for automatic cleanup"}
				</small>
				{local && local.metadata_state === "registered" && instance && (
					<a
						className="button"
						href={"#server/" + encodeURIComponent(instance.id) + "/backups"}
					>
						Open instance vault <Icon name="arrow" size={14} />
					</a>
				)}
			</div>
			<div className="recovery-group">
				<div className="recovery-inline">
					<h4>Offsite copy</h4>
					<Tag
						text={
							local
								? driveEvidence(job, driveKnown, connected, local.observed_size)
								: "Not tracked"
						}
					/>
				</div>
				{local && job && (
					<>
						<small>
							{formatBytes(job.uploaded_bytes)} / {formatBytes(job.total_bytes)}{" "}
							· {dateLabel(job.updated_at)}
						</small>
						{job.state === "uploading" && (
							<progress
								max={100}
								value={driveProgress(job) || 0}
								aria-label="Recorded Drive progress"
							/>
						)}
					</>
				)}
				<p>
					{local
						? "Only recorded Google Drive jobs are shown. An uploaded checksum is historical, not confirmation of present remote health or quota. Local archive retention is independent."
						: "External backup copies are not managed or verified by the panel’s Google Drive integration."}
				</p>
			</div>
		</aside>
	);
}
function Empty({
	title,
	detail,
	action,
}: {
	title: string;
	detail: string;
	action?: () => void;
}) {
	return (
		<div className="recovery-empty">
			<Icon name="snapshot" size={24} />
			<strong>{title}</strong>
			<p>{detail}</p>
			{action && (
				<button className="button" type="button" onClick={action}>
					Try again
				</button>
			)}
		</div>
	);
}
export function RecoveryCentre({ all, data, pilot }: Workspace) {
	const live = useOperations().live,
		enabled = !!live && !!data.authoritative;
	const [mode, setMode] = useState<Mode>("catalogue"),
		[instanceId, setInstance] = useState(""),
		[search, setSearch] = useState(""),
		[kind, setKind] = useState("all"),
		[selection, setSelection] = useState(""),
		[scan, setScan] = useState<{ id: string; n: number } | null>(null);
	const instance =
			all.find((s) => s.id === instanceId) ??
			all.find((s) => !s.proxy) ??
			all[0],
		id = instance?.id ?? "",
		base = "/api/instances/" + encodeURIComponent(id);
	const registered = useQuery({
		queryKey: ["v103-registered", id],
		queryFn: async ({ signal }) =>
			RegisteredCatalogue.parse(
				await request(base + "/recovery", {
					signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
					cache: "no-store",
				}),
			),
		enabled: enabled && !!id && !instance?.proxy && mode !== "maintenance",
		retry: false,
		staleTime: 45000,
		refetchOnWindowFocus: false,
		refetchOnReconnect: false,
	});
	const external = useQuery({
		queryKey: ["v103-external"],
		queryFn: async ({ signal }) =>
			ExternalCatalogue.parse(
				await request("/api/recovery/catalogue", {
					signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
					cache: "no-store",
				}),
			),
		enabled: enabled && mode === "catalogue",
		retry: false,
		staleTime: 45000,
		refetchOnWindowFocus: false,
		refetchOnReconnect: false,
	});
	const maintenance = useQuery({
		queryKey: ["v103-maintenance", scan],
		queryFn: async ({ signal }) => {
			if (!scan || scan.id !== id) throw Error("No selected scan");
			const result = Maintenance.parse(
				await request(base + "/maintenance", {
					signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
					cache: "no-store",
				}),
			);
			if (result.instance_id !== id) throw Error("Unexpected instance scope");
			return result;
		},
		enabled: enabled && mode === "maintenance" && scan?.id === id,
		staleTime: Infinity,
		gcTime: 0,
		retry: false,
		refetchOnWindowFocus: false,
		refetchOnReconnect: false,
	});
	const drive = useDriveStatus(enabled && mode === "catalogue"),
		jobs = useDriveJobs(
			id,
			enabled &&
				mode === "catalogue" &&
				!!id &&
				!instance?.proxy &&
				drive.data?.available === true,
		);
	const reportExpired = live?.retry;
	useEffect(() => {
		for (const e of [
			registered.error,
			external.error,
			maintenance.error,
			drive.error,
			jobs.error,
		])
			if (e instanceof RequestError && e.status === 401) reportExpired?.();
	}, [
		registered.error,
		external.error,
		maintenance.error,
		drive.error,
		jobs.error,
		reportExpired,
	]);
	const reg = registered.isError ? undefined : registered.data,
		cat = external.isError ? undefined : external.data,
		maint = maintenance.isError ? undefined : maintenance.data,
		driveKnown =
			drive.isSuccess &&
			!drive.isError &&
			(!drive.data?.available || (jobs.isSuccess && !jobs.isError)),
		jobBy = new Map(
			(jobs.isError ? [] : (jobs.data?.jobs ?? [])).map((j) => [j.archive, j]),
		);
	const registeredRows: Row[] = (reg?.items ?? []).map((a) => ({
		key: "world:" + id + ":" + a.name,
		kind: "world",
		label: a.label || a.name,
		scope: instance?.name + " · " + (a.world || "Unconfirmed world"),
		bytes: a.observed_size,
		state: localEvidence(a),
		record: a,
		job: jobBy.get(a.name),
	}));
	const allRows: Row[] = [
		...registeredRows,
		...(cat?.items ?? []).map(
			(a): Row => ({
				key: "external:" + a.id,
				kind: a.scope,
				label: a.label,
				scope:
					(a.instance_id
						? all.find((s) => s.id === a.instance_id)?.name || a.instance_id
						: "Operator catalogue") +
					(a.pinned ? " · Pinned" : a.protected ? " · Protected" : ""),
				bytes: a.measured_bytes,
				state:
					a.status === "present"
						? a.verification === "operator-attested"
							? "Present · attested"
							: "Present · unverified"
						: a.status === "changed"
							? "Changed since manifest"
							: a.status === "missing"
								? "Archive missing"
								: "Unavailable",
				record: a,
			}),
		),
	];
	const rows = allRows.filter(
		(r) =>
			(kind === "all" || kind === r.kind) &&
			(r.label + " " + r.scope + " " + r.state)
				.toLowerCase()
				.includes(search.trim().toLowerCase()),
	);
	const aged = (v: string | undefined) =>
		!v ||
		!Number.isFinite(Date.parse(v)) ||
		Math.abs(Date.now() - Date.parse(v)) > 120000;
	const selected = rows.find((r) => r.key === selection) ?? rows[0],
		verified = reg?.items
			.filter((a) => a.archive_state === "present" && a.verified_at)
			.sort((a, b) => Date.parse(b.verified_at) - Date.parse(a.verified_at))[0],
		total = maint?.items.reduce((n, a) => n + (a.bytes ?? 0), 0) ?? 0;
	const refresh = () => {
		if (mode !== "maintenance") {
			if (!instance?.proxy && id) void registered.refetch();
			if (mode === "catalogue") {
				void external.refetch();
				void drive.refetch();
				if (drive.data?.available && id && !instance?.proxy)
					void jobs.refetch();
			}
		} else if (id) setScan({ id, n: Date.now() });
	};
	const detailsRef = useRef<HTMLDivElement>(null);
	return (
		<>
			<div className="crumb">
				<a className="link" href="#fleet">
					<Icon name="back" size={15} /> Fleet
				</a>
				<span>Recovery & maintenance</span>
			</div>
			<PageHeader
				title="Recovery centre"
				subtitle="Local archives, evidence & storage review"
			>
				<span className="live">
					<i className="dot" /> Read-only centre
				</span>
				{mode !== "maintenance" && (
					<button
						type="button"
						className="button"
						onClick={refresh}
						disabled={!enabled || registered.isFetching || external.isFetching}
					>
						Refresh records
					</button>
				)}
			</PageHeader>
			{!enabled ? (
				<section className="panel">
					<Empty
						title="Live collector required"
						detail="Preview data is not substituted for real backups or disk measurements."
					/>
				</section>
			) : (
				<>
					<section className="panel recovery-scope">
						<div>
							<span className="studio-kicker">Workspace scope</span>
							<Picker
								label="Recovery instance"
								value={id}
								change={(v) => {
									setInstance(v);
									setSelection("");
									setScan(null);
								}}
								items={all.map((s) => [s.id, s.name])}
							/>
							{instance && (
								<small>
									{instance.telemetryStale
										? "Instance reading stale"
										: instance.proxy
											? "Proxy · no worlds"
											: instance.players == null
												? "Player presence unavailable"
												: instance.players + " players reported"}{" "}
									· {instance?.state || "Unknown"}
								</small>
							)}
						</div>
						<SegmentedControl
							label="Recovery view"
							value={mode}
							change={setMode}
							options={[
								["catalogue", "Catalogue"],
								["maintenance", "Maintenance"],
								["retention", "Retention preview"],
							]}
						/>
					</section>
					{pilot && !all.some((s) => s.id === "tonimbedrock") && (
						<p className="recovery-note">
							Independent Bedrock pilot storage is outside this managed
							filesystem scope. It is not treated as empty.
						</p>
					)}
					{mode === "catalogue" ? (
						<section
							className="panel recovery-workspace"
							aria-label="Backup catalogue"
						>
							<div className="recovery-summary">
								<div>
									<small>Registered world records</small>
									<strong>
										{instance?.proxy
											? "—"
											: reg
												? reg.items.filter(
														(a) => a.metadata_state === "registered",
													).length + (reg.complete ? "" : "+")
												: "—"}
									</strong>
									<span>{instance?.name || "Select a managed instance"}</span>
								</div>
								<div>
									<small>Last recorded verification</small>
									<strong className="recovery-date">
										{verified
											? dateLabel(verified.verified_at)
											: "Not established"}
									</strong>
									<span>Local world archive · prior evidence</span>
								</div>
								<div>
									<small>Operator catalogue</small>
									<strong>
										{cat?.enabled
											? cat.items.length + (cat.complete ? "" : "+")
											: "—"}
									</strong>
									<span>
										{cat?.enabled
											? cat.complete
												? "Manifest records"
												: "Incomplete"
											: "Not enabled / unavailable"}
									</span>
								</div>
								<div>
									<small>Drive copies recorded</small>
									<strong>
										{driveKnown && drive.data?.available
											? [...jobBy.values()].filter(
													(j) => j.state === "uploaded",
												).length
											: "—"}
									</strong>
									<span>
										{drive.isError
											? "Connection unknown"
											: drive.data?.connected
												? "Permission stored · quota untested"
												: drive.data?.available
													? "Not connected"
													: "Not configured"}
									</span>
								</div>
							</div>
							<div className="recovery-source">
								<span>
									<b>World vault</b>{" "}
									{instance?.proxy
										? "Proxy has no worlds"
										: registered.isError
											? "Unavailable"
											: reg
												? dateLabel(reg.scanned_at) +
													(reg.complete ? "" : " · partial") +
													(aged(reg.scanned_at) ? " · aged snapshot" : "")
												: "Reading…"}
								</span>
								<span>
									<b>External catalogue</b>{" "}
									{external.isError
										? "Unavailable"
										: cat
											? cat.enabled
												? dateLabel(cat.scanned_at) +
													(cat.complete ? "" : " · incomplete") +
													(aged(cat.scanned_at) ? " · aged snapshot" : "")
												: "Not configured"
											: "Reading…"}
								</span>
								{reg && !reg.complete && (
									<p className="warn">
										{reg.reason || "Registered list is incomplete."}
									</p>
								)}
								{cat && !cat.complete && (
									<p>
										{cat.reason || "External records not fully established."}
									</p>
								)}
							</div>
							<div className="recovery-toolbar">
								<label className="recovery-search">
									<Icon name="search" size={16} />
									<input
										type="search"
										aria-label="Search backup records"
										placeholder="Find archive, scope or status…"
										value={search}
										onChange={(e) => setSearch(e.target.value)}
									/>
								</label>
								<Picker
									label="Archive type"
									value={kind}
									change={setKind}
									items={[
										["all", "All sources"],
										["world", "World snapshots"],
										["instance", "Cold instance"],
										["panel", "Panel rollback"],
										["external", "External archives"],
									]}
								/>
							</div>
							<div className="recovery-workbench">
								<section
									className="recovery-list"
									aria-label="Recovery records"
								>
									<div className="recovery-column" aria-hidden="true">
										<span>Archive / provenance</span>
										<span>Local evidence</span>
										<span>Observed size</span>
									</div>
									{rows.length ? (
										rows.map((row) => (
											<button
												className="recovery-row"
												type="button"
												key={row.key}
												aria-pressed={selected?.key === row.key}
												onClick={() => {
													setSelection(row.key);
													if (matchMedia("(max-width:850px)").matches)
														requestAnimationFrame(() =>
															detailsRef.current?.scrollIntoView({
																block: "start",
															}),
														);
												}}
											>
												<div className="recovery-identity">
													<span className="recovery-symbol">
														<Icon
															name={
																row.kind === "world" ? "snapshot" : "layers"
															}
															size={16}
														/>
													</span>
													<div>
														<strong>{row.label}</strong>
														<small>
															{categories[row.kind]} · {row.scope}
														</small>
														{row.kind === "world" && (
															<small>
																{driveEvidence(
																	row.job,
																	driveKnown,
																	drive.data?.connected,
																	row.bytes,
																)}
															</small>
														)}
													</div>
												</div>
												<Tag text={row.state} />
												<span className="recovery-numeric">
													{formatBytes(row.bytes)}
												</span>
											</button>
										))
									) : registered.isFetching || external.isFetching ? (
										<SkeletonRows label="Reading recovery records" />
									) : (
										<Empty
											title="No matching records"
											detail={
												registered.isError ||
												external.isError ||
												!reg?.complete ||
												!cat?.complete
													? "One or more sources are unavailable, incomplete or not configured. This does not establish that no backups exist."
													: "No records match the selected source and filter. Other archives may exist outside configured scope."
											}
										/>
									)}
								</section>
								<div className="recovery-detail" ref={detailsRef}>
									{selected ? (
										<Metadata
											row={selected}
											instance={instance}
											driveKnown={driveKnown}
											connected={drive.data?.connected}
										/>
									) : (
										<Empty
											title="Select a record"
											detail="Inspect scope, provenance, local evidence and separate offsite status."
										/>
									)}
								</div>
							</div>
							<footer className="recovery-footer">
								<span>
									Registered vaults are scoped by instance. Operator manifests
									are reference-only; no arbitrary archive import.
								</span>
								{instance && !instance.proxy && (
									<a
										className="link"
										href={"#server/" + encodeURIComponent(id) + "/backups"}
									>
										Scoped backup tools <Icon name="arrow" size={14} />
									</a>
								)}
							</footer>
						</section>
					) : mode === "maintenance" ? (
						<section
							className="panel recovery-workspace"
							aria-label="Maintenance inventory"
						>
							<header className="recovery-section-head">
								<div>
									<span className="studio-kicker">
										<Icon name="chart" size={14} /> Storage inventory
									</span>
									<h2>Managed disk map</h2>
									<p>
										Apparent file sizes from allowed categories only. No
										reclaimable-space estimates.
									</p>
								</div>
								<button
									className="button"
									type="button"
									disabled={!id || maintenance.isFetching}
									onClick={() => setScan({ id, n: Date.now() })}
								>
									{maintenance.isFetching
										? "Scanning…"
										: maint
											? "Rescan scope"
											: "Scan selected instance"}
								</button>
							</header>
							{maintenance.isFetching ? (
								<SkeletonRows label="Measuring allowed paths" />
							) : maintenance.isError ? (
								<Empty
									title="Scan unavailable"
									detail="A bounded scanner may be busy or this scope cannot be read safely. No previous result is substituted."
									action={() => setScan({ id, n: Date.now() })}
								/>
							) : !maint ? (
								<Empty
									title="Ready to inspect"
									detail="Choose a managed instance and run a read-only bounded scan. No repeated background scan is added."
								/>
							) : (
								<>
									<div className="recovery-disk-top">
										<div>
											<span className="studio-kicker">
												{maint.status === "complete"
													? "Observed apparent bytes"
													: "Observed lower bound"}
											</span>
											<strong>
												{maint.status === "unavailable" ||
												!maint.items.some((a) => a.bytes !== null)
													? "Not measured"
													: formatBytes(total)}
											</strong>
											<small>
												{dateLabel(maint.sampled_at)}
												{aged(maint.sampled_at) ? " · aged snapshot" : ""} ·{" "}
												{maint.excluded_entries} excluded roots / entries
											</small>
										</div>
										<Tag
											text={
												maint.status === "complete"
													? "Measured scope"
													: maint.status === "partial"
														? "Partial scan"
														: "Unavailable"
											}
										/>
									</div>
									<div className="recovery-storage-table">
										<div className="recovery-column">
											<span>Category</span>
											<span>Evidence / scope</span>
											<span>Apparent bytes</span>
										</div>
										{maint.items.map((a) => (
											<div className="recovery-storage-row" key={a.category}>
												<div>
													<strong>{storageLabels[a.category]}</strong>
													<small>
														{a.protection === "protected"
															? "Protected operational data"
															: a.protection === "review-only"
																? "Review-only · not safe to delete"
																: "Unknown / not a cleanup candidate"}
													</small>
												</div>
												<div>
													<div className="recovery-meter" aria-hidden="true">
														{a.bytes !== null && total > 0 && (
															<span
																data-protection={a.protection}
																style={{ width: (100 * a.bytes) / total + "%" }}
															/>
														)}
													</div>
													<small>
														{a.bytes === null
															? "Not measured"
															: a.status === "complete"
																? "Measured"
																: a.status === "partial"
																	? "Lower bound"
																	: "Not measured"}
													</small>
												</div>
												<span className="recovery-numeric">
													{formatBytes(a.bytes)}
												</span>
											</div>
										))}
									</div>
									<details className="recovery-notes">
										<summary>Measurement boundaries</summary>
										<ul>
											{maint.notes.map((n) => (
												<li key={n}>{n}</li>
											))}
										</ul>
									</details>
								</>
							)}
							<footer className="recovery-footer">
								No arbitrary paths, cleanup commands, deletions, Docker prune or
								process termination.
							</footer>
						</section>
					) : (
						<section
							className="panel recovery-workspace"
							aria-label="Retention preview"
						>
							<header className="recovery-section-head">
								<div>
									<span className="studio-kicker">Policy sandbox</span>
									<h2>Retention preview</h2>
									<p>
										Illustrative UTC calendar windows per registered world. This
										is not a schedule or deletion plan.
									</p>
								</div>
								<Tag text="Not activated" />
							</header>
							<div className="recovery-policy">
								{[
									["7", "Daily"],
									["4", "Weekly"],
									["3", "Monthly"],
								].map(([n, t]) => (
									<div key={t}>
										<strong>{n}</strong>
										<small>{t}</small>
									</div>
								))}
								<div>
									<Icon name="check" size={19} />
									<small>Latest + prior verification</small>
								</div>
							</div>
							{!id ? (
								<Empty
									title="No managed scope"
									detail="Select an available managed instance for a retention preview."
								/>
							) : instance?.proxy ? (
								<Empty
									title="No registered world scope"
									detail="Velocity hosts no worlds."
								/>
							) : registered.isError ? (
								<Empty
									title="World catalogue unavailable"
									detail="No retention decision can be made without verified scope."
									action={() => void registered.refetch()}
								/>
							) : !reg ? (
								<SkeletonRows label="Reading local registration" />
							) : reg.items.length === 0 ? (
								<Empty
									title="No registered records in this scope"
									detail="Operator-owned and unregistered archives are outside this preview."
								/>
							) : (
								<>
									<div className="recovery-source">
										<span>
											Snapshot · {dateLabel(reg.scanned_at)} ·{" "}
											{reg.complete && !aged(reg.scanned_at)
												? "Complete registered scope"
												: "Incomplete or aged; preview blocked"}
										</span>
										<span>
											{instance?.telemetryStale || instance?.players == null
												? "Occupancy unconfirmed"
												: instance.players > 0
													? "Players reported online"
													: "Reported empty; actual maintenance requires fresh preflight"}
										</span>
									</div>
									<div className="recovery-retention-list">
										{retentionPreview(
											aged(reg.scanned_at) ? { ...reg, complete: false } : reg,
										).map((r) => (
											<div className="recovery-retention-row" key={r.name}>
												<div>
													<strong>{r.label}</strong>
													<small>
														{r.world} · {dateLabel(r.timestamp)}
													</small>
												</div>
												<div>
													<Tag
														text={
															r.decision === "retain"
																? "Retain"
																: r.decision === "review"
																	? "Review only"
																	: "Blocked"
														}
													/>
													<small>{r.reason}</small>
												</div>
											</div>
										))}
									</div>
								</>
							)}
							<footer className="recovery-footer">
								Nothing will be deleted or scheduled. External records, unknown
								protection and incomplete evidence never become automatic
								candidates.
							</footer>
						</section>
					)}
				</>
			)}
		</>
	);
}
