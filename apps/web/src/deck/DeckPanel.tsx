import type { LucideIcon } from "lucide-react";
import type { HTMLAttributes, ReactNode } from "react";

export function DeckPanel({
	tier = 1,
	tone,
	eyebrow,
	Icon,
	title,
	as: Tag = "section",
	className = "",
	children,
	...rest
}: {
	tier?: 1 | 2 | 3;
	tone?: "hero";
	eyebrow?: string;
	Icon?: LucideIcon;
	title?: ReactNode;
	as?: "section" | "article" | "div";
	className?: string;
	children: ReactNode;
} & Omit<HTMLAttributes<HTMLElement>, "title">) {
	const classes = [
		"dk-panel",
		tier === 2 ? "dk-panel--tier-2" : tier === 3 ? "dk-panel--tier-3" : "",
		tone === "hero" ? "dk-panel--hero" : "",
		className,
	]
		.filter(Boolean)
		.join(" ");

	return (
		<Tag className={classes} {...rest}>
			{eyebrow && (
				<p className="dk-eyebrow">
					{Icon && <Icon size={16} aria-hidden="true" />}
					{eyebrow}
				</p>
			)}
			{title && <h2>{title}</h2>}
			{children}
		</Tag>
	);
}
