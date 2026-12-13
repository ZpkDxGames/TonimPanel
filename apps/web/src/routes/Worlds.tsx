import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { request } from "../api/request";
import { FileBackups } from "../contracts";
import { Modal, send, size, useJob } from "./FileTools";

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
}: {
	base: string;
	name: string;
	offline: boolean;
}) {
	const q = useQuery({
		queryKey: [base, "backups"],
		queryFn: async () => FileBackups.parse(await request(`${base}/backups`)),
		retry: false,
	});
	const [confirm, set] = useState<{
			op: string;
			file: string;
			match: string;
		}>(),
		[typed, type] = useState("");
	const { run, busy, status } = useJob();
	function act(operation: string, file: string) {
		set(undefined);
		void run(async () => {
			await send(`${base}/backups`, {
				operation,
				name: file,
				confirm_name: typed,
			});
			await q.refetch();
		}, "Backup operation complete");
	}
	return (
		<section className="server">
			<h2>Worlds &amp; backups</h2>
			<p>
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
					{q.data.worlds.map((w) => (
						<button
							key={w}
							type="button"
							disabled={busy}
							onClick={() => act("create", w)}
						>
							Back up {w}
						</button>
					))}
					{busy && <progress aria-label="Backup operation" />}
					{status}
					{!q.data.items.length && <p>No snapshots yet.</p>}
					{q.data.items.map((b) => (
						<article className="server" key={b.name}>
							<h3>
								{b.world} · {size(b.size)}
							</h3>
							<code>{b.name}</code>
							<span>
								Created {new Date(b.timestamp).toLocaleString()} · Verified{" "}
								{new Date(b.verified_at).toLocaleString()}
							</span>
							<code>SHA-256 {b.sha256}</code>
							<div className="tools">
								<button
									type="button"
									disabled={busy}
									onClick={() => act("verify", b.name)}
								>
									Verify
								</button>
								<button
									type="button"
									disabled={busy}
									onClick={() =>
										run(
											() => download(base, b.name, b.size),
											"Download prepared",
										)
									}
								>
									Download
								</button>
								{["restore", "delete"].map((op) => (
									<button
										key={op}
										type="button"
										disabled={busy || (op === "restore" && !offline)}
										onClick={() => {
											type("");
											set({
												op,
												file: b.name,
												match: op === "restore" ? name : b.name,
											});
										}}
									>
										{op === "restore" ? "Restore" : "Delete"}
									</button>
								))}
							</div>
						</article>
					))}
				</>
			)}
			{confirm && (
				<Modal
					title={
						confirm.op === "restore"
							? "Replace the current world?"
							: "Permanently delete this backup?"
					}
					close={() => set(undefined)}
				>
					<label>
						Type {confirm.match}
						<input value={typed} onChange={(e) => type(e.target.value)} />
					</label>
					<button
						type="button"
						disabled={
							busy ||
							typed !== confirm.match ||
							(confirm.op === "restore" && !offline)
						}
						onClick={() => act(confirm.op, confirm.file)}
					>
						{confirm.op === "restore" ? "Restore world" : "Delete backup"}
					</button>
				</Modal>
			)}
		</section>
	);
}
