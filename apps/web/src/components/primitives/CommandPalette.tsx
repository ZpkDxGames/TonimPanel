import { trapTab } from "./focus";
import { Command, Search, X } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
export type CommandChoice = {
	id: string;
	title: string;
	group: string;
	run: () => void;
};
export type PowerIntent = {
	id: string;
	action: "restart" | "stop" | "kill";
	issuedAt: number;
};
export function powerAllowed(
	pid: number | null,
	status: string,
	action: PowerIntent["action"],
) {
	return (
		pid !== null &&
		(action === "kill" ||
			(!["stopping", "restarting"].includes(status) &&
				(action !== "restart" || status !== "starting")))
	);
}
export function CommandPalette({
	dialog,
	choices,
	loading,
	error,
	retry,
}: {
	dialog: RefObject<HTMLDialogElement | null>;
	choices: CommandChoice[];
	loading: boolean;
	error: boolean;
	retry: () => void;
}) {
	const [filter, setFilter] = useState("");
	const input = useRef<HTMLInputElement>(null);
	const matches = choices.filter((v) =>
		filter
			.toLowerCase()
			.split(/\s+/)
			.every((word) => v.title.toLowerCase().includes(word)),
	);
	useEffect(() => {
		const el = dialog.current;
		const reset = () => setFilter("");
		el?.addEventListener("close", reset);
		return () => el?.removeEventListener("close", reset);
	}, [dialog]);
	return (
		<dialog
			className="palette tp-command-palette"
			aria-label="Navigate"
			aria-modal="true"
			ref={dialog}
			onKeyDown={(e) => {
				trapTab(e);
				const buttons = Array.from(
					e.currentTarget.querySelectorAll<HTMLButtonElement>(
						"button[data-result]",
					),
				);
				if (!buttons.length) return;
				if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
					e.preventDefault();
					buttons[0]?.click();
				}
				if (e.key === "ArrowDown" || e.key === "ArrowUp") {
					e.preventDefault();
					const i =
						e.target instanceof HTMLButtonElement
							? buttons.indexOf(e.target)
							: -1;
					buttons[
						i < 0
							? e.key === "ArrowDown"
								? 0
								: buttons.length - 1
							: (i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) %
								buttons.length
					]?.focus();
				}
			}}
		>
			<div className="tp-command-head">
				<span className="eyebrow">
					<Command size={18} /> Command palette
				</span>
				<button
					type="button"
					aria-label="Close command palette"
					onClick={() => dialog.current?.close()}
				>
					<X size={18} />
				</button>
			</div>
			<label className="tp-command-input">
				<Search size={20} aria-hidden="true" />
				<input
					aria-label="Find a page"
					ref={input}
					value={filter}
					placeholder="Find views, instances, actions or display preferences"
					onChange={(e) => setFilter(e.target.value)}
				/>
			</label>
			<div className="tp-command-results">
				{!matches.length && (
					<output>{loading ? "Searching…" : "No matching command"}</output>
				)}
				{matches.map((c) => (
					<button
						type="button"
						data-result=""
						key={c.id}
						onClick={() => {
							dialog.current?.close();
							c.run();
						}}
					>
						<span>{c.title}</span>
						<small>{c.group}</small>
					</button>
				))}
				{error && (
					<button type="button" onClick={retry}>
						Retry instance navigation
					</button>
				)}
			</div>
			<footer>
				<kbd>↑ ↓</kbd> Navigate <kbd>↵</kbd> Select <kbd>Esc</kbd> Close
			</footer>
		</dialog>
	);
}
