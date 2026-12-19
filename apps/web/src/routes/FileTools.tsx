import { AlertTriangle, CheckCircle2, LoaderCircle } from "lucide-react";
import { useRef, useState } from "react";
import { RequestError, request } from "../api/request";
import { useNotify } from "../components/Notifications";
export function send(path: string, body: unknown, method = "POST") {
	return request(path, {
		method,
		body: JSON.stringify(body),
		headers: { "Content-Type": "application/json" },
	});
}
export function useJob(scope: string, locked = false) {
	const notify = useNotify();
	const lock = useRef(false);
	const [busy, set] = useState(false),
		[status, tell] = useState(""),
		[tone, setTone] = useState<"working" | "success" | "error">("working");
	async function run(fn: () => Promise<unknown>, msg = "Saved") {
		if (lock.current || locked) return false;
		lock.current = true;
		set(true);
		setTone("working");
		tell("Working…");
		try {
			await fn();
			setTone("success");
			tell(msg);
			notify({ title: scope, detail: msg, tone: "success" });
			return true;
		} catch (e) {
			setTone("error");
			const message =
				e instanceof RequestError && e.status === 403
					? "Protected path or invalid confirmation."
					: e instanceof RequestError && e.status === 409
						? "Busy, changed or unavailable. Refresh before retrying."
						: "Operation failed. Check the file, session and available space.";
			tell(message);
			notify({ title: scope, detail: message, tone: "error" });
			return false;
		} finally {
			set(false);
			lock.current = false;
		}
	}
	return {
		run,
		busy,
		status: status ? (
			<output className="manage-job-status" data-tone={tone}>
				{tone === "working" ? (
					<LoaderCircle size={18} aria-hidden="true" />
				) : tone === "success" ? (
					<CheckCircle2 size={18} aria-hidden="true" />
				) : (
					<AlertTriangle size={18} aria-hidden="true" />
				)}
				<span>{status}</span>
			</output>
		) : null,
	};
}
export { ManagementDialog as Modal } from "../components/ManagementControls";
export function size(n: number) {
	return n < 1024
		? `${n} B`
		: `${(n / 1024 / 1024).toLocaleString(undefined, {
				maximumFractionDigits: 3,
			})} MiB`;
}
