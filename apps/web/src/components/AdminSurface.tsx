import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import "./management-workspace.css";
import "../routes/admin.css";

export function AdminIntro({
	Icon,
	eyebrow,
	title,
	description,
	action,
}: {
	Icon: LucideIcon;
	eyebrow: string;
	title: string;
	description: string;
	action?: ReactNode;
}) {
	return (
		<div className="admin-intro">
			<span className="admin-icon admin-icon-large">
				<Icon size={26} aria-hidden="true" />
			</span>
			<div className="admin-intro-copy">
				<span className="admin-kicker">{eyebrow}</span>
				<h2>{title}</h2>
				<p>{description}</p>
			</div>
			{action && <div className="admin-intro-action">{action}</div>}
		</div>
	);
}
export function AdminPanel({
	Icon,
	title,
	description,
	children,
	className = "",
}: {
	Icon: LucideIcon;
	title: string;
	description?: string;
	children: ReactNode;
	className?: string;
}) {
	return (
		<section className={`admin-panel ${className}`}>
			<div className="admin-panel-header">
				<span className="admin-icon">
					<Icon size={19} aria-hidden="true" />
				</span>
				<div>
					<h3>{title}</h3>
					{description && <p>{description}</p>}
				</div>
			</div>
			{children}
		</section>
	);
}
export function UtcTime({ value }: { value: string }) {
	return (
		<time dateTime={value}>{value.slice(0, 19).replace("T", " ")} UTC</time>
	);
}
