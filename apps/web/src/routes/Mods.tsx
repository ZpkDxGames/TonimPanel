import { VirtualList } from "../ui";
import { DraftGuard } from "../components/DraftGuard";
import { CopyValue } from "../components/CopyValue";
import { useQuery } from "@tanstack/react-query";
import {
	FileText as Document,
	FileCode2,
	FilePlus2,
	FolderOpen,
	Package,
	Save,
	Search,
	Trash2,
} from "lucide-react";
import { useState, useRef } from "react";
import { request } from "../api/request";
import { Drawer } from "../components/primitives/Modal";
import { FileDropzone } from "../components/primitives/FileDropzone";
import { ManageSearch } from "../components/ManagementControls";
import {
	ManagementPanel,
	ManagementWorkspace,
} from "../components/ManagementWorkspace";
import { FileListing, FileMods, FileText } from "../contracts";
import { Modal, send, size, useJob } from "./FileTools";
export default function Mods({
	base,
	locked,
}: {
	base: string;
	locked: boolean;
}) {
	const q = useQuery({
		queryKey: [base, "mods"],
		queryFn: async () => FileMods.parse(await request(`${base}/mods`)),
		retry: false,
	});
	const transfer = useRef<XMLHttpRequest | null>(null);
	const [cancel, askCancel] = useState(false);
	const [filter, find] = useState(""),
		[detail, select] = useState(""),
		[percent, progress] = useState<number | null>(null),
		[uploading, setUploading] = useState(false),
		[folder, cd] = useState(""),
		[file, open] = useState(""),
		[content, edit] = useState(""),
		[deleting, ask] = useState(false);
	const [saved, remember] = useState<string>();
	const dirty = !!file && content !== saved;
	const entries = useQuery({
		queryKey: [base, "files", folder],
		queryFn: async () =>
			FileListing.parse(
				await request(`${base}/files?path=${encodeURIComponent(folder)}`),
			),
		retry: false,
	});
	const { busy, status, run } = useJob(
		`Mods & files · ${base.split("/").at(-1)}`,
		locked,
	);
	const selected = q.data?.items.find((i) => i.name === detail);
	const path = (name: string) => (folder ? `${folder}/${name}` : name);
	const refresh = () => Promise.all([entries.refetch(), q.refetch()]);
	async function upload(f: File) {
		progress(null);
		setUploading(true);
		try {
			return await run(async () => {
				if (f.size > 256 * 1024 * 1024) throw Error();
				await new Promise<void>((ok, fail) => {
					const xhr = new XMLHttpRequest();
					transfer.current = xhr;
					xhr.open("POST", `${base}/upload?path=${encodeURIComponent(f.name)}`);
					xhr.upload.onprogress = (e) =>
						progress(
							e.lengthComputable
								? Math.min(100, Math.round((e.loaded * 100) / f.size))
								: null,
						);
					xhr.onload = () => (xhr.status === 204 ? ok() : fail());
					xhr.onerror = fail;
					xhr.onabort = fail;
					xhr.send(f);
				});
				await refresh();
			}, "JAR uploaded");
		} finally {
			transfer.current = null;
			askCancel(false);
			setUploading(false);
		}
	}
	return (
		<ManagementWorkspace
			title="Mods & files"
			description="Manage trusted JARs and confined instance files."
			Icon={Package}
			summary={
				<>
					<span>
						<strong>{q.data?.items.length ?? "—"}</strong> JARs
					</span>
					{q.data?.restart_required && (
						<output className="manage-warning">Restart required</output>
					)}
				</>
			}
		>
			{!selected && status}
			<div className="manage-grid tp-mods-layout" data-layout="equal">
				<ManagementPanel
					title="JAR library"
					description="Review version and enablement before changing files."
					Icon={Package}
				>
					{q.isError ? (
						<button type="button" onClick={() => q.refetch()}>
							Retry loading JARs
						</button>
					) : q.data ? (
						<>
							<p>
								Upload trusted JARs only · 256 MiB maximum. server.jar replaces
								the launcher
								{q.data.folder
									? ` · other JARs go to /${q.data.folder}`
									: " only"}
								.
							</p>
							<div className="tp-jar-tools">
								<FileDropzone
									busy={busy || locked}
									uploading={uploading}
									progress={percent}
									onUpload={upload}
								/>
								{uploading && (
									<button
										type="button"
										onClick={() =>
											cancel ? transfer.current?.abort() : askCancel(true)
										}
									>
										{cancel ? "Confirm cancellation" : "Cancel upload"}
									</button>
								)}
								<div className="manage-search-label">
									<span>
										<Search size={14} aria-hidden="true" /> Search JARs
									</span>
									<ManageSearch
										value={filter}
										onValue={find}
										label="Search JARs"
										placeholder="Filter by filename"
									/>
								</div>
							</div>
							{!q.data.items.length && <p>No JARs staged.</p>}
							<ul className="manage-file-list tp-jar-list">
								{q.data.items
									.filter((i) =>
										i.name.toLowerCase().includes(filter.toLowerCase()),
									)
									.map((i) => (
										<li key={i.name}>
											<button type="button" onClick={() => select(i.name)}>
												<span className="manage-file-name">
													<Package size={16} aria-hidden="true" />
													{i.name}
												</span>
												<small
													className="manage-file-meta tp-jar-state"
													data-enabled={i.enabled}
												>
													{i.enabled ? "Active" : "Disabled"} ·{" "}
													{i.version || "Version unknown"}
												</small>
											</button>
										</li>
									))}
							</ul>
							{selected && (
								<Drawer
									title="JAR details"
									busy={busy}
									close={() => select("")}
									description="Review the selected file before changing enablement."
									action={
										selected.name !== "server.jar" && (
											<button
												type="button"
												disabled={busy || locked}
												onClick={async () => {
													if (
														await run(async () => {
															await send(`${base}/toggle`, {
																name: selected.name,
															});
															await refresh();
														}, "JAR enablement updated")
													)
														select("");
												}}
											>
												{busy
													? "Applying…"
													: selected.enabled
														? "Disable"
														: "Enable"}
											</button>
										)
									}
								>
									<div className="mg-target-card">
										<Package size={24} aria-hidden="true" />
										<div>
											<small>Selected JAR</small>
											<CopyValue label="JAR filename" value={selected.name} />
										</div>
									</div>
									<dl className="mg-detail-grid">
										<div>
											<dt>Version</dt>
											<dd>{selected.version || "—"}</dd>
										</div>
										<div>
											<dt>File size</dt>
											<dd>{size(selected.size)}</dd>
										</div>
										<div>
											<dt>State</dt>
											<dd>{selected.enabled ? "Enabled" : "Disabled"}</dd>
										</div>
									</dl>
								</Drawer>
							)}
						</>
					) : (
						<p>Reading JARs…</p>
					)}
				</ManagementPanel>
				<ManagementPanel
					title={`Files · /${folder}`}
					description="Browse editable files inside the instance directory."
					Icon={FolderOpen}
				>
					<nav className="file-crumb" aria-label="File path">
						{["Root", ...folder.split("/").filter(Boolean)].map((part, i) => (
							<button
								type="button"
								key={folder.split("/").slice(0, i).join("/")}
								disabled={busy || dirty}
								onClick={() => {
									open("");
									cd(folder.split("/").slice(0, i).join("/"));
								}}
							>
								{part} /
							</button>
						))}
					</nav>
					{entries.isError ? (
						<button type="button" onClick={() => entries.refetch()}>
							Retry reading directory
						</button>
					) : entries.data ? (
						<div className="file-browser">
							<nav aria-label="Folders">
								{entries.data.entries
									.filter((i) => i.directory)
									.map((i) => (
										<button
											type="button"
											key={i.name}
											disabled={dirty || busy}
											onClick={() => {
												open("");
												cd(path(i.name));
											}}
										>
											<FolderOpen size={15} />
											{i.name}
										</button>
									))}
							</nav>
							<div className="manage-file-list">
								{!entries.data.entries.length && <p>Empty directory</p>}
								<VirtualList
									key={folder}
									label="Files"
									items={entries.data.entries}
									identify={(i) => i.name}
									render={(i) => (
										<div className="file-entry">
											{i.directory || i.editable ? (
												<button
													type="button"
													disabled={busy || dirty}
													onClick={() => {
														if (dirty) return;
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
																remember(b.content);
															}, "Opened");
													}}
												>
													<span className="manage-file-name">
														{i.directory ? (
															<FolderOpen size={16} aria-hidden="true" />
														) : (
															<Document size={16} aria-hidden="true" />
														)}
														{i.name}
														{i.directory ? "/" : ""}
													</span>{" "}
													<small className="manage-file-meta">
														{i.directory ? "Folder" : size(i.size)}
													</small>
												</button>
											) : (
												<span>
													<span className="manage-file-name">
														<Document size={16} aria-hidden="true" />
														{i.name}
													</span>{" "}
													<small className="manage-file-meta">
														{size(i.size)}
													</small>
												</span>
											)}
										</div>
									)}
								/>
							</div>
						</div>
					) : (
						<p>Reading files…</p>
					)}
					<form
						className="tools"
						onSubmit={(e) => {
							e.preventDefault();
							const n = String(new FormData(e.currentTarget).get("filename"));
							if (dirty || busy) return;
							if (!entries.data?.entries.some((i) => i.name === n)) {
								open(path(n));
								remember(undefined);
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
						<button type="submit" disabled={busy || dirty}>
							<FilePlus2 size={16} aria-hidden="true" /> New file
						</button>
					</form>
				</ManagementPanel>
			</div>
			<DraftGuard dirty={dirty} label={file} busy={busy} />
			{file && (
				<ManagementPanel
					title="Text editor"
					description={
						dirty
							? "Unsaved changes · Save or discard before switching files."
							: "Review the file before saving."
					}
					Icon={FileCode2}
				>
					<label>
						{file}
						<textarea
							rows={10}
							value={content}
							readOnly={busy}
							spellCheck={false}
							onChange={(e) => edit(e.target.value)}
						/>
					</label>
					<div className="tools">
						<button
							type="button"
							disabled={busy || locked || !dirty}
							className="manage-primary"
							onClick={() =>
								run(async () => {
									await send(`${base}/text`, { path: file, content }, "PUT");
									remember(content);
									await refresh();
								})
							}
						>
							<Save size={16} aria-hidden="true" /> Save file
						</button>
						{dirty && (
							<button
								type="button"
								disabled={busy}
								onClick={() => (saved === undefined ? open("") : edit(saved))}
							>
								Discard edits
							</button>
						)}
						<button
							className="manage-danger"
							type="button"
							disabled={busy || dirty}
							onClick={() => ask(true)}
						>
							<Trash2 size={16} aria-hidden="true" /> Delete file
						</button>
					</div>
				</ManagementPanel>
			)}
			{deleting && (
				<Modal
					danger
					title="Delete this text file?"
					description="This permanently removes the selected file."
					close={() => ask(false)}
					action={
						<button
							type="button"
							disabled={busy || locked}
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
							<Trash2 size={16} aria-hidden="true" /> Confirm deletion
						</button>
					}
				>
					<div className="mg-target-card">
						<Document size={24} aria-hidden="true" />
						<div>
							<small>Selected file</small>
							<code>{file}</code>
						</div>
					</div>
				</Modal>
			)}
		</ManagementWorkspace>
	);
}
