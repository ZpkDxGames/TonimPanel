import {
	Compass,
	Eye,
	Heart,
	Search,
	Shield,
	Swords,
	WandSparkles,
	X,
} from "lucide-react";
import { Children, isValidElement, type ComponentProps, useRef } from "react";

import { Select } from "./primitives/Select";

export function ManageSelect({
	status,
	children,
	value,
	defaultValue,
	onValue,
	id,
	name,
	disabled,
	"aria-label": label,
	"aria-describedby": description,
}: Omit<ComponentProps<"select">, "onChange" | "value" | "defaultValue"> & {
	value?: string;
	defaultValue?: string;
	onValue?: (value: string) => void;
	status?: "enabled" | "disabled";
}) {
	const options = Children.toArray(children).flatMap((child) => {
		if (
			!isValidElement<ComponentProps<"option">>(child) ||
			child.type !== "option"
		)
			return [];
		const label = String(child.props.children ?? "");
		const value = String(child.props.value ?? label);
		const icons: Record<string, typeof Compass> = {
			survival: Swords,
			creative: WandSparkles,
			adventure: Compass,
			spectator: Eye,
			peaceful: Heart,
			easy: Shield,
			normal: Shield,
			hard: Swords,
		};
		const Icon = icons[value];
		return [
			{
				label,
				value,
				icon: Icon ? <Icon size={15} aria-hidden="true" /> : undefined,
				disabled: child.props.disabled,
			},
		];
	});
	return (
		<Select
			options={options}
			status={status}
			value={value}
			defaultValue={defaultValue}
			onValue={onValue}
			id={id}
			name={name}
			disabled={disabled}
			label={label}
			describedBy={description}
		/>
	);
}

export { NumberStepper as ManageNumber } from "./primitives/NumberStepper";

export function ManageSearch({
	value,
	onValue,
	label,
	placeholder,
}: {
	value: string;
	onValue: (value: string) => void;
	label: string;
	placeholder?: string;
}) {
	const input = useRef<HTMLInputElement>(null);
	return (
		<div className="mg-search">
			<Search size={18} aria-hidden="true" />
			<input
				ref={input}
				type="search"
				value={value}
				aria-label={label}
				placeholder={placeholder}
				onChange={(e) => onValue(e.target.value)}
			/>
			{value && (
				<button
					type="button"
					aria-label={`Clear ${label.toLowerCase()}`}
					onClick={() => {
						onValue("");
						input.current?.focus();
					}}
				>
					<X size={16} aria-hidden="true" />
				</button>
			)}
		</div>
	);
}

export { Modal as ManagementDialog } from "./primitives/Modal";
