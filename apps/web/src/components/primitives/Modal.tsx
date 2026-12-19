import { trapTab } from "./focus";
import { AlertTriangle, Check, Search, X } from "lucide-react";
import {
	type ComponentProps,
	type ReactNode,
	useId,
	useLayoutEffect,
	useRef,
} from "react";
export function Modal({
	title,
	description,
	close,
	children,
	action,
	footerHint,
	drawer = false,
	danger = false,
	busy = false,
}: {
	title: string;
	description?: string;
	close: () => void;
	children: ReactNode;
	action?: ReactNode;
	footerHint?: ReactNode;
	drawer?: boolean;
	danger?: boolean;
	busy?: boolean;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const cancel = useRef<HTMLButtonElement>(null);
	const titleId = useId(),
		descriptionId = useId();
	useLayoutEffect(() => {
		const el = dialog.current;
		const prior =
			document.activeElement instanceof HTMLElement
				? document.activeElement
				: null;
		el?.showModal();
		cancel.current?.focus({ preventScroll: true });
		// Mobile keyboards shrink the body after focus, leaving the field behind the footer.
		const body = el?.querySelector<HTMLElement>(".mg-dialog-body");
		const observer = new ResizeObserver(() => {
			const field = document.activeElement;
			if (!body || !(field instanceof HTMLElement) || !body.contains(field))
				return;
			const visible = body.getBoundingClientRect(),
				rect = field.getBoundingClientRect();
			if (rect.bottom > visible.bottom)
				body.scrollTop += rect.bottom - visible.bottom + 12;
			else if (rect.top < visible.top)
				body.scrollTop -= visible.top - rect.top + 12;
		});
		if (body) observer.observe(body);
		return () => {
			observer.disconnect();
			if (el?.open) el.close();
			if (prior?.isConnected) prior.focus({ preventScroll: true });
		};
	}, []);
	function dismiss() {
		if (busy) return;
		dialog.current?.close();
		close();
	}
	return (
		<dialog
			ref={dialog}
			className={`manage-dialog mg-dialog ${drawer ? "fileDrawer" : ""}`}
			data-danger={danger}
			data-presentation={drawer ? "drawer" : "modal"}
			aria-modal="true"
			onKeyDown={trapTab}
			aria-labelledby={titleId}
			aria-describedby={description ? descriptionId : undefined}
			onCancel={(e) => {
				e.preventDefault();
				dismiss();
			}}
		>
			<span className="tp-sheet-handle" aria-hidden="true" />
			<div className="mg-dialog-header">
				<div className="mg-dialog-mark">
					{danger ? (
						<AlertTriangle size={25} aria-hidden="true" />
					) : drawer ? (
						<Search size={25} aria-hidden="true" />
					) : (
						<Check size={25} aria-hidden="true" />
					)}
				</div>
				<div className="mg-dialog-title">
					<span className="mg-dialog-eyebrow">
						{danger
							? "CONFIRM ACTION"
							: drawer
								? "FILE INSPECTOR"
								: "REVIEW ACTION"}
					</span>
					<h2 id={titleId}>{title}</h2>
					{description && <p id={descriptionId}>{description}</p>}
				</div>
				<button type="button" ref={cancel} onClick={dismiss} disabled={busy}>
					<X size={16} aria-hidden="true" /> Cancel
				</button>
			</div>
			<div className="mg-dialog-body">{children}</div>
			{action && (
				<div className="mg-dialog-footer">
					<span>
						{footerHint ??
							(danger
								? "Review the target before confirming."
								: "Changes apply to the selected server.")}
					</span>
					{action}
				</div>
			)}
		</dialog>
	);
}

export function ConfirmDialog(
	props: Omit<ComponentProps<typeof Modal>, "drawer">,
) {
	return <Modal {...props} />;
}
export function Drawer(props: Omit<ComponentProps<typeof Modal>, "drawer">) {
	return <Modal {...props} drawer />;
}
