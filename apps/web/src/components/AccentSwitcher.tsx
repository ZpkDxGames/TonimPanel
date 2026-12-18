import { Check, Sparkles, Moon, Sun, X } from "lucide-react";
import { useRef, useState } from "react";
import { accentPresets, setAccent, useAccent } from "../stores/accent";
import { trapTab } from "./primitives/focus";
export function AccentSwitcher({
	light,
	setLight,
}: {
	light: boolean;
	setLight: (light: boolean) => void;
}) {
	const active = useAccent(),
		dialog = useRef<HTMLDialogElement>(null),
		trigger = useRef<HTMLButtonElement>(null);
	const [open, setOpen] = useState(false);
	return (
		<>
			<button
				type="button"
				className="tp-accent-trigger"
				ref={trigger}
				aria-label="Accent theme"
				title="Accent theme"
				aria-haspopup="dialog"
				aria-expanded={open}
				aria-controls="accent-dialog"
				onClick={() => {
					setOpen(true);
					dialog.current?.showModal();
					dialog.current
						?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
						?.focus();
				}}
			>
				<Sparkles size={19} aria-hidden="true" />
			</button>
			<dialog
				ref={dialog}
				id="accent-dialog"
				className="tp-accent-dialog"
				aria-label="Accent theme"
				aria-modal="true"
				onKeyDown={trapTab}
				onClose={() => {
					setOpen(false);
					trigger.current?.focus({ preventScroll: true });
				}}
			>
				<div className="tp-shell-dialog-head">
					<div>
						<small>APPEARANCE</small>
						<h2>Accent theme</h2>
					</div>
					<button
						type="button"
						aria-label="Close accent theme"
						onClick={() => dialog.current?.close()}
					>
						<X size={18} />
					</button>
				</div>
				<div className="tp-accent-options">
					{accentPresets.map((preset, i) => (
						<button
							type="button"
							key={preset}
							aria-pressed={active === preset}
							onClick={() => setAccent(preset)}
						>
							<span className="tp-accent-swatch" data-accent={preset} />
							<span>
								<strong>
									{["Sapphire Core", "Cyber Mint", "Deep Indigo"][i]}
								</strong>
								<small>
									{["Electric blue", "Cyan to mint", "Nocturnal violet"][i]}
								</small>
							</span>
							{active === preset && <Check size={18} aria-hidden="true" />}
						</button>
					))}
				</div>
				<div className="tp-accent-mode">
					<span>Color mode</span>
					<button
						type="button"
						aria-pressed={!light}
						onClick={() => setLight(false)}
					>
						<Moon size={16} /> Dark
					</button>
					<button
						type="button"
						aria-pressed={light}
						onClick={() => setLight(true)}
					>
						<Sun size={16} /> Light
					</button>
				</div>
			</dialog>
		</>
	);
}
