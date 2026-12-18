import { Check, Copy } from "lucide-react";
import { useState } from "react";
export function CopyValue({ label, value }: { label: string; value: string }) {
	const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
	return (
		<div className="tp-copy-value">
			<code title={value}>{value}</code>
			<button
				type="button"
				aria-label={`Copy ${label}`}
				title={`Copy ${label}`}
				onClick={async () => {
					try {
						await navigator.clipboard.writeText(value);
						setStatus("copied");
					} catch {
						setStatus("failed");
					}
				}}
			>
				{status === "copied" ? (
					<Check size={15} aria-hidden="true" />
				) : (
					<Copy size={15} aria-hidden="true" />
				)}
			</button>
			{status !== "idle" && (
				<output className="tp-copy-status">
					{status === "copied"
						? "Copied"
						: "Clipboard unavailable. Select the value to copy."}
				</output>
			)}
		</div>
	);
}
