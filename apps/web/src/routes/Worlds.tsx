import { Stepper, Card, Progress, Button } from "../ui";
import { CopyValue } from "../components/CopyValue";
import { PopupMenu } from "../components/primitives/PopupMenu";
import { useQuery } from "@tanstack/react-query";
import {
	AlertTriangle,
	Archive,
	Download,
	Globe2,
	HardDrive,
	ShieldCheck,
	Trash2,
} from "lucide-react";
import { useState } from "react";
import { request } from "../api/request";
import {
	ManagementPanel,
	ManagementWorkspace,
} from "../components/ManagementWorkspace";
import { FileBackups } from "../contracts";
import { ConfirmDialog } from "../components/primitives/Modal";
import { send, size, useJob } from "./FileTools";

async function download(path: string, name: string, bytes: number) {
	const picker = (
		window as Window & {
			showSaveFilePicker?: (opts: {
				suggestedName: string;
			}) => Promise<FileSystemFileHandle>;
		}
	).showSaveFilePicker;
	const handle =
		bytes > 256 * 1024 * 1024 && picker
			? await picker.call(window, { suggestedName: name })
			: null;
	if (!handle && bytes > 256 * 1024 * 1024) throw Error();
	const r = await fetch(`${path}/download?path=${encodeURIComponent(name)}`, {
		credentials: "same-origin",
	});
	if (!r.ok || !r.body) throw Error();
	if (handle) {
		await r.body.pipeTo(await handle.createWritable());
		return;
	}
	const url = URL.createObjectURL(await r.blob()),
		a = document.createElement("a");
	a.href = url;
	a.download = name;
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export default function Worlds({
	base,
	name,
	offline,
	stop,
	sampledAt,
}: {
	base: string;
	name: string;
	offline: boolean;
	stop?: () => void;
	sampledAt: number;
}) {
	const q = useQuery({
		queryKey: [base, "backups"],
		queryFn: async () => FileBackups.parse(await request(`${base}/backups`)),
		retry: false,
	});
	const [result, outcome] = useState<"pending" | "done" | "failed">();
	const [copied, setCopied] = useState(false);
	const [confirm, set] = useState<{
			op: string;
			file: string;
			match: string;
		}>(),
		[typed, type] = useState("");
	const { run, busy, status } = useJob(
		`Worlds & backups · ${base.split("/").at(-1)}`,
	);
	const ready =
		!!confirm &&
		typed === confirm.match &&
		(confirm.op !== "restore" ||
			(offline &&
				!q.isError &&
				confirm.match === name &&
				Date.now() - sampledAt <= 3500)) &&
		!!q.data?.items.some((i) => i.name === confirm.file);
	function act(operation: string, file: string) {
		if (busy || location.pathname !== `${base.slice(4)}/worlds`) return;
		if (
			["restore", "delete"].includes(operation) &&
			(!ready || operation !== confirm?.op || file !== confirm.file)
		)
			return;
		if (operation === "restore" && (!offline || Date.now() - sampledAt > 3500))
			return;
		set(undefined);
		if (operation === "restore") outcome("pending");
		void run(async () => {
			await send(`${base}/backups`, {
				operation,
				name: file,
				confirm_name: typed,
			});
			await q.refetch();
		}, "Backup operation complete").then((ok) => {
			if (operation === "restore") outcome(ok ? "done" : "failed");
		});
	}
	return (
		<ManagementWorkspace
			title="Worlds & backups"
			description="Create, verify and restore confined world snapshots."
			Icon={Archive}
			summary={
				<>
					<span>{offline ? "Offline" : "Server running or transitioning"}</span>
					<span>
						<strong>{q.data?.items.length ?? "—"}</strong>{" "}
						{q.data?.items.length === 1 ? "snapshot" : "snapshots"}
					</span>
				</>
			}
		>
			<Card className="restore">
				<h3>Offline world restore</h3>
				<Stepper
					steps={["Pre-flight", "Snapshot", "Confirm", "Restore", "Outcome"]}
					current={
						result === "pending"
							? 3
							: result
								? 4
								: !offline
									? 0
									: confirm?.op === "restore"
										? 2
										: 1
					}
				/>
				{result === "pending" ? (
					<output>
						Restore requested. Waiting for the daemon.
						<Progress label="Restoring world" />
					</output>
				) : result ? (
					<output>
						{result === "done"
							? "Restore completed. Review the world, then start the server when ready."
							: "Restore could not be confirmed. Check server state and verify the archive before trying again."}
						<Button onClick={() => outcome(undefined)}>Dismiss</Button>
					</output>
				) : !offline ? (
					<div>
						<strong>Restore locked</strong> · {name} must be stopped.{" "}
						{stop && <Button onClick={stop}>Stop server first</Button>}
					</div>
				) : (
					<p>
						{name} is stopped · {q.data?.items.length ?? "—"} archives. Choose a
						snapshot below. Confirm the exact server name before replacement.
					</p>
				)}
			</Card>
			<div className="manage-grid tp-world-layout">
				<ManagementPanel
					title="World directories"
					description="Choose a world to create a snapshot."
					Icon={Globe2}
				>
					<p className="manage-note">
						{offline
							? "Offline · ready for restore"
							: "Stop the server for a consistent snapshot or to restore."}
					</p>
					{q.isError ? (
						<button type="button" onClick={() => q.refetch()}>
							Retry loading backups
						</button>
					) : !q.data ? (
						<p>Reading worlds…</p>
					) : (
						<>
							{!q.data.worlds.length && (
								<p>No world found. Start the server to generate level.dat.</p>
							)}
							<div className="manage-world-list">
								{q.data.worlds.map((w) => (
									<button
										key={w}
										type="button"
										disabled={busy}
										onClick={() => act("create", w)}
									>
										Back up {w} <Archive size={15} aria-hidden="true" />
									</button>
								))}
							</div>
							{busy && <progress aria-label="Backup operation" />}
							{status}
						</>
					)}
				</ManagementPanel>
				<ManagementPanel
					title="Snapshot library"
					description="Verify and download before considering destructive actions."
					Icon={HardDrive}
				>
					{q.data ? (
						<div className="manage-backup-list">
							{!q.data.items.length && <p>No snapshots yet.</p>}
							{q.data.items.map((b) => (
								<article className="server tp-snapshot" key={b.name}>
									<div className="manage-backup-head">
										<h3>
											<Archive size={16} aria-hidden="true" />
											{b.world}
										</h3>
										<strong>{size(b.size)}</strong>
									</div>
									<CopyValue label="snapshot filename" value={b.name} />
									<span>
										Created {new Date(b.timestamp).toLocaleString()} · Verified{" "}
										{new Date(b.verified_at).toLocaleString()}
									</span>
									<small>SHA-256 digest</small>
									<CopyValue label="SHA-256 digest" value={b.sha256} />
									<div className="manage-backup-actions">
										<small>
											{offline
												? "Restore available while stopped"
												: "Restore locked · stop the server first"}
										</small>
										{offline && (
											<Button
												disabled={busy || q.isError}
												onClick={() => {
													type("");
													setCopied(false);
													outcome(undefined);
													set({ op: "restore", file: b.name, match: name });
												}}
											>
												Restore world
											</Button>
										)}
										<PopupMenu
											accessibleLabel={`Actions for snapshot ${b.name}`}
											disabled={busy}
											items={[
												{
													label: "Verify",
													icon: <ShieldCheck size={15} />,
													action: () => act("verify", b.name),
												},
												{
													label: "Download",
													icon: <Download size={15} />,
													action: () => {
														void run(
															() => download(base, b.name, b.size),
															"Download prepared",
														);
													},
												},
												{
													label: "Delete",
													icon: <Trash2 size={15} />,
													danger: true,
													action: () => {
														type("");
														setCopied(false);
														set({ op: "delete", file: b.name, match: b.name });
													},
												},
											]}
										/>
									</div>
								</article>
							))}
						</div>
					) : (
						<p className="manage-note">Snapshot list unavailable.</p>
					)}
				</ManagementPanel>
			</div>
			{confirm && (
				<ConfirmDialog
					danger
					description={`${name} · ${base.split("/").at(-1)} · ${offline ? "Offline" : "Online or transitioning"}`}
					title={
						confirm.op === "restore"
							? "Replace the current world?"
							: "Permanently delete this backup?"
					}
					close={() => set(undefined)}
					footerHint={
						<output className="mg-confirm-state" data-match={ready}>
							{confirm.op === "restore" && !offline
								? "Server must be offline."
								: ready
									? "Confirmation matched"
									: "Enter the exact confirmation text to continue."}
						</output>
					}
					action={
						<button
							type="button"
							disabled={busy || !ready}
							onClick={() => act(confirm.op, confirm.file)}
						>
							{confirm.op === "restore" ? "Restore world" : "Delete backup"}
						</button>
					}
				>
					{confirm.op === "restore" && (
						<Stepper
							steps={[
								"Pre-flight",
								"Snapshot",
								"Confirm",
								"Restore",
								"Outcome",
							]}
							current={2}
						/>
					)}
					<div className="manage-risk">
						<AlertTriangle size={20} aria-hidden="true" />
						<p>
							{confirm.op === "restore"
								? "This replaces the current world using the selected snapshot. The server must remain offline."
								: "This permanently removes the selected snapshot."}
						</p>
					</div>
					<div className="mg-target-card">
						<Archive size={24} aria-hidden="true" />
						<div>
							<small>Selected snapshot</small>
							<code>{confirm.file}</code>
							{q.data?.items
								.filter((b) => b.name === confirm.file)
								.map((b) => (
									<small key={b.name}>
										{b.world} · {size(b.size)} · {b.timestamp}
									</small>
								))}
							<button
								type="button"
								onClick={async () => {
									try {
										await navigator.clipboard.writeText(confirm.match);
										setCopied(true);
									} catch {
										setCopied(false);
									}
								}}
							>
								{copied ? "Copied" : "Copy confirmation text"}
							</button>
						</div>
					</div>
					<label
						className="mg-confirm-input"
						data-match={typed === confirm.match}
					>
						Type {confirm.match}
						<input
							autoComplete="off"
							spellCheck={false}
							value={typed}
							onChange={(e) => type(e.target.value)}
						/>
					</label>
				</ConfirmDialog>
			)}
		</ManagementWorkspace>
	);
}
