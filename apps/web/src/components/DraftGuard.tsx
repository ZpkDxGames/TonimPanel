import { useLayoutEffect, useState } from "react";
import { ConfirmDialog } from "./primitives/Modal";

type Leave = () => void;
// The shell mounts one editor. Neither file contents nor property values leave it.
let guard: ((leave: Leave) => void) | undefined;
let intercept: ((event: PopStateEvent) => boolean) | undefined;
export function handleTraversal(event: PopStateEvent) {
	return intercept?.(event) ?? false;
}
export function pushPage(path: string) {
	history.pushState({ entry: (history.state?.entry ?? 0) + 1 }, "", path);
}
export function navigateSafely(leave: Leave) {
	if (guard) guard(leave);
	else leave();
}
export function DraftGuard({
	dirty,
	label,
	busy,
}: {
	dirty: boolean;
	label: string;
	busy: boolean;
}) {
	const [pending, set] = useState<Leave>();
	useLayoutEffect(() => {
		if (!dirty) {
			set(undefined);
			return;
		}
		const source = location.href,
			entry = history.state?.entry ?? 0;
		const warn = (e: BeforeUnloadEvent) => {
			e.preventDefault();
			e.returnValue = true;
		};
		guard = (leave) => set(() => leave);
		intercept = (event) => {
			if (!event.isTrusted || location.href === source) return false;
			const delta = entry - (history.state?.entry ?? 0);
			const destination = location.pathname;
			if (delta) history.go(delta);
			else history.replaceState({ entry }, "", source);
			set(() => () => {
				intercept = undefined;
				if (delta) history.go(-delta);
				else {
					pushPage(destination);
					window.dispatchEvent(new PopStateEvent("popstate"));
				}
			});
			return true;
		};
		window.addEventListener("beforeunload", warn);

		return () => {
			guard = undefined;
			window.removeEventListener("beforeunload", warn);
			intercept = undefined;
		};
	}, [dirty]);
	if (!pending || !dirty) return null;
	return (
		<ConfirmDialog
			danger
			title="Discard unsaved edits?"
			close={() => set(undefined)}
			footerHint="Cancel to keep editing."
			action={
				<button
					type="button"
					disabled={busy}
					onClick={() => {
						set(undefined);
						pending();
					}}
				>
					Discard and leave
				</button>
			}
		>
			<p>
				Leaving will discard your changes to <strong>{label}</strong>.
			</p>
		</ConfirmDialog>
	);
}
