import { Package, UploadCloud, X } from "lucide-react";
import { useRef, useState } from "react";

export function validateJar(file: Pick<File, "name" | "size">) {
	if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}\.jar$/.test(file.name))
		return "Choose a .jar with a safe filename.";
	if (file.size <= 0 || file.size > 256 * 1024 * 1024)
		return "JAR must be non-empty and at most 256 MiB.";
	return "";
}
export function FileDropzone({
	busy,
	uploading,
	progress,
	onUpload,
}: {
	busy: boolean;
	uploading: boolean;
	progress: number | null;
	onUpload: (file: File) => Promise<boolean>;
}) {
	const [selected, setSelected] = useState<File | null>(null),
		[error, setError] = useState(""),
		[drag, setDrag] = useState(false);
	const input = useRef<HTMLInputElement>(null);
	function choose(file: File | undefined) {
		if (busy || !file) return;
		const issue = validateJar(file);
		setError(issue);
		setSelected(issue ? null : file);
	}
	return (
		<div className="tp-file-dropzone">
			<div className="tp-drop-target" data-drag={drag}>
				<button
					type="button"
					disabled={busy}
					onClick={() => input.current?.click()}
					onDragOver={(e) => {
						e.preventDefault();
						if (!busy) {
							e.dataTransfer.dropEffect = "copy";
							setDrag(true);
						}
					}}
					onDragLeave={() => setDrag(false)}
					onDrop={(e) => {
						e.preventDefault();
						setDrag(false);
						if (e.dataTransfer.files.length !== 1) {
							setError("Select one JAR at a time.");
							return;
						}
						choose(e.dataTransfer.files[0]);
					}}
				>
					<span className="tp-drop-icon">
						<UploadCloud size={24} aria-hidden="true" />
					</span>
					<strong>Drop .jar file or browse</strong>
					<small>Trusted JARs only · Max 256 MiB</small>
				</button>
				<input
					ref={input}
					type="file"
					accept=".jar"
					hidden
					disabled={busy}
					onChange={(e) => {
						choose(e.currentTarget.files?.[0]);
						e.currentTarget.value = "";
					}}
				/>
			</div>
			{error && (
				<p role="alert" className="tp-field-error">
					{error}
				</p>
			)}
			{selected && (
				<div className="tp-upload-selected">
					<Package size={18} aria-hidden="true" />
					<div>
						<strong>{selected.name}</strong>
						<small>{(selected.size / 1048576).toFixed(2)} MiB</small>
					</div>
					<button
						type="button"
						aria-label="Clear selected JAR"
						disabled={busy}
						onClick={() => setSelected(null)}
					>
						<X size={16} />
					</button>
					<button
						type="button"
						className="tp-primary"
						disabled={busy}
						onClick={async () => {
							setError("");
							if (await onUpload(selected)) setSelected(null);
							else
								setError(
									"Upload did not complete. Review the operation status and retry.",
								);
						}}
					>
						Upload JAR
					</button>
				</div>
			)}
			{uploading && (
				<div>
					<output>Uploading {progress === null ? "…" : `${progress}%`}</output>
					<progress
						aria-label="JAR upload progress"
						max={100}
						value={progress ?? undefined}
					/>
				</div>
			)}
		</div>
	);
}
