import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { request } from "../api/request";
import { FileListing, FileMods, FileText } from "../contracts";
import { Modal, send, size, useJob } from "./FileTools";
export default function Mods({ base }: { base: string }) {
	const q = useQuery({
		queryKey: [base, "mods"],
		queryFn: async () => FileMods.parse(await request(`${base}/mods`)),
		retry: false,
	});
	const [filter, find] = useState(""),
		[detail, select] = useState(""),
		[percent, progress] = useState(0),
		[folder, cd] = useState(""),
		[file, open] = useState(""),
		[content, edit] = useState(""),
		[deleting, ask] = useState(false);
	const entries = useQuery({
		queryKey: [base, "files", folder],
		queryFn: async () =>
			FileListing.parse(
				await request(`${base}/files?path=${encodeURIComponent(folder)}`),
			),
		retry: false,
	});
	const { busy, status, run } = useJob();
	const selected = q.data?.items.find((i) => i.name === detail);
	const path = (name: string) => (folder ? `${folder}/${name}` : name);
	const refresh = () => Promise.all([entries.refetch(), q.refetch()]);
	function upload(f: File) {
		progress(0);
		void run(async () => {
			if (f.size > 256 * 1024 * 1024) throw Error();
			await new Promise<void>((ok, fail) => {
				const xhr = new XMLHttpRequest();
				xhr.open("POST", `${base}/upload?path=${encodeURIComponent(f.name)}`);
				xhr.upload.onprogress = (e) =>
					progress(Math.round((e.loaded * 100) / f.size));
				xhr.onload = () => (xhr.status === 204 ? ok() : fail());
				xhr.onerror = fail;
				xhr.onabort = fail;
				xhr.send(f);
			});
			await refresh();
		}, "JAR uploaded");
	}
	return (
		<section className="server">
			<h2>Mods &amp; files</h2>
			{status}
			{q.data?.restart_required && <strong>Restart required</strong>}
			{q.isError ? (
				<button type="button" onClick={() => q.refetch()}>
					Retry loading JARs
				</button>
			) : q.data ? (
				<>
					<p>
						Upload trusted JARs only · 256 MiB maximum. server.jar replaces the
						launcher
						{q.data.folder ? ` · other JARs go to /${q.data.folder}` : " only"}.
					</p>
					<div className="tools">
						<label>
							Upload JAR
							<input
								type="file"
								accept=".jar"
								disabled={busy}
								onChange={(e) => {
									const f = e.target.files?.[0];
									if (f) upload(f);
									e.target.value = "";
								}}
							/>
						</label>
						<label>
							Search JARs
							<input
								type="search"
								value={filter}
								onChange={(e) => find(e.target.value)}
							/>
						</label>
					</div>
					{busy && (
						<progress
							aria-label="Transfer"
							value={percent || undefined}
							max={100}
						/>
					)}
					{!q.data.items.length && <p>No JARs staged.</p>}
					{q.data.items
						.filter((i) => i.name.toLowerCase().includes(filter.toLowerCase()))
						.map((i) => (
							<button type="button" key={i.name} onClick={() => select(i.name)}>
								{i.name} · {i.enabled ? "Enabled" : "Disabled"}
							</button>
						))}
					{selected && (
						<Modal title="JAR details" drawer close={() => select("")}>
							<p>{selected.name}</p>
							<p>
								Version {selected.version || "—"} · {size(selected.size)}
							</p>
							{selected.name !== "server.jar" && (
								<button
									type="button"
									disabled={busy}
									onClick={() => {
										select("");
										void run(async () => {
											await send(`${base}/toggle`, { name: selected.name });
											await refresh();
										});
									}}
								>
									{selected.enabled ? "Disable" : "Enable"}
								</button>
							)}
						</Modal>
					)}
				</>
			) : (
				<p>Reading JARs…</p>
			)}
			<h3>Files · /{folder}</h3>
			{folder && (
				<button
					type="button"
					onClick={() => {
						cd(folder.split("/").slice(0, -1).join("/"));
						open("");
					}}
				>
					Parent directory
				</button>
			)}
			{entries.isError ? (
				<button type="button" onClick={() => entries.refetch()}>
					Retry reading directory
				</button>
			) : entries.data ? (
				<div className="tools">
					{entries.data.entries.map((i) =>
						i.directory || i.editable ? (
							<button
								type="button"
								key={i.name}
								disabled={busy}
								onClick={() => {
									open("");
									if (i.directory) cd(path(i.name));
									else
										void run(async () => {
											const b = FileText.parse(
												await request(
													base +
														"/text?path=" +
														encodeURIComponent(path(i.name)),
												),
											);
											open(b.path);
											edit(b.content);
										}, "Opened");
								}}
							>
								{i.name}
								{i.directory ? "/" : ""}
							</button>
						) : (
							<span key={i.name}>
								{i.name} · {size(i.size)}
							</span>
						),
					)}
				</div>
			) : (
				<p>Reading files…</p>
			)}
			<form
				className="tools"
				onSubmit={(e) => {
					e.preventDefault();
					const n = String(new FormData(e.currentTarget).get("filename"));
					if (!entries.data?.entries.some((i) => i.name === n)) {
						open(path(n));
						edit("");
					}
				}}
			>
				<label>
					New text file
					<input
						name="filename"
						required
						pattern="[a-zA-Z0-9_]+[.](txt|json|yml|yaml|cfg|toml|md)"
						placeholder="notes.txt"
					/>
				</label>
				<button type="submit" disabled={busy}>
					New file
				</button>
			</form>
			{file && (
				<>
					<label>
						{file}
						<textarea
							rows={10}
							value={content}
							onChange={(e) => edit(e.target.value)}
						/>
					</label>
					<div className="tools">
						<button
							type="button"
							disabled={busy}
							onClick={() =>
								run(async () => {
									await send(`${base}/text`, { path: file, content }, "PUT");
									await refresh();
								})
							}
						>
							Save file
						</button>
						<button type="button" disabled={busy} onClick={() => ask(true)}>
							Delete file
						</button>
					</div>
				</>
			)}
			{deleting && (
				<Modal title={`Delete ${file}?`} close={() => ask(false)}>
					<button
						type="button"
						disabled={busy}
						onClick={() => {
							ask(false);
							void run(async () => {
								await send(
									`${base}/text`,
									{ path: file, confirm: true },
									"DELETE",
								);
								open("");
								await refresh();
							}, "File deleted");
						}}
					>
						Confirm deletion
					</button>
				</Modal>
			)}
		</section>
	);
}
