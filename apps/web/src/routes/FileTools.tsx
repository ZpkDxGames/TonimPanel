import { type ReactNode, useEffect, useRef, useState } from "react";
import { RequestError, request } from "../api/request";
export function send(path: string, body: unknown, method = "POST") {
	return request(path, {
		method,
		body: JSON.stringify(body),
		headers: { "Content-Type": "application/json" },
	});
}
export function useJob() {
	const lock = useRef(false);
	const [busy, set] = useState(false),
		[status, tell] = useState("");
	async function run(fn: () => Promise<unknown>, msg = "Saved") {
		if (lock.current) return;
		lock.current = true;
		set(true);
		tell("Working…");
		try {
			await fn();
			tell(msg);
		} catch (e) {
			tell(
				e instanceof RequestError && e.status === 403
					? "Protected path or invalid confirmation."
					: e instanceof RequestError && e.status === 409
						? "Busy, changed or unavailable. Refresh before retrying."
						: "Operation failed. Check the file, session and available space.",
			);
		} finally {
			set(false);
			lock.current = false;
		}
	}
	return { run, busy, status: <output>{status}</output> };
}
export function Modal({
	title,
	close,
	children,
	drawer = false,
}: {
	title: string;
	close: () => void;
	children: ReactNode;
	drawer?: boolean;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const el = dialog.current;
		el?.showModal();
		el?.querySelector("button")?.focus();
		return () => el?.close();
	}, []);
	return (
		<dialog
			ref={dialog}
			className={drawer ? "fileDrawer" : ""}
			aria-label={title}
			onCancel={close}
		>
			<h3>{title}</h3>
			<button type="button" onClick={close}>
				Cancel
			</button>
			{children}
		</dialog>
	);
}
export function size(n: number) {
	return n < 1024
		? `${n} B`
		: `${(n / 1024 / 1024).toLocaleString(undefined, {
				maximumFractionDigits: 3,
			})} MiB`;
}
