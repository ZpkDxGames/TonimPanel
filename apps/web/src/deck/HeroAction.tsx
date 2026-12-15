import { ArrowUpRight, Play, RotateCw, SquareTerminal } from "lucide-react";
import type { AnchorHTMLAttributes, ComponentType } from "react";
import type { HeroActionPlan } from "../fleet/fleetModel";

export type NavLinkComponent = ComponentType<
	AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }
>;

export function HeroAction({
	plan,
	busy,
	onStart,
	onRetry,
	onOpenNew,
	NavLink,
}: {
	plan: HeroActionPlan;
	busy?: boolean;
	onStart: (instanceId: string) => void;
	onRetry: () => void;
	onOpenNew: () => void;
	NavLink: NavLinkComponent;
}) {
	if (plan.kind === "none") return null;

	if (plan.kind === "retry") {
		return (
			<button type="button" className="dk-cta" onClick={onRetry}>
				<RotateCw size={16} aria-hidden="true" />
				{plan.label}
			</button>
		);
	}

	if (plan.kind === "new") {
		return (
			<button type="button" className="dk-cta" onClick={onOpenNew}>
				{plan.label}
			</button>
		);
	}

	if (plan.kind === "start") {
		return (
			<>
				<button
					type="button"
					className="dk-cta"
					disabled={busy}
					onClick={() => onStart(plan.instanceId)}
				>
					<Play size={16} aria-hidden="true" />
					{plan.label}
				</button>
				<NavLink href={plan.logHref} className="dk-btn">
					View log
				</NavLink>
			</>
		);
	}

	if (plan.kind === "console") {
		return (
			<NavLink href={plan.href} className="dk-cta">
				<SquareTerminal size={16} aria-hidden="true" />
				{plan.label}
			</NavLink>
		);
	}

	return (
		<NavLink href={plan.href} className="dk-cta">
			{plan.label}
			<ArrowUpRight size={16} aria-hidden="true" />
		</NavLink>
	);
}
