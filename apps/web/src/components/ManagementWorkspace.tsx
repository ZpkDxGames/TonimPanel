import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import "./management-workspace.css";

export function ManagementWorkspace({
	title,
	description,
	Icon,
	summary,
	children,
}: {
	title: string;
	description: string;
	Icon: LucideIcon;
	summary?: ReactNode;
	children: ReactNode;
}) {
	return (
		<section className="server manage-workspace">
			<header className="manage-heading">
				<div className="manage-heading-title">
					<span className="manage-heading-icon">
						<Icon size={22} aria-hidden="true" />
					</span>
					<div>
						<h2>{title}</h2>
						<p>{description}</p>
					</div>
				</div>
				{summary && <div className="manage-summary">{summary}</div>}
			</header>
			{children}
		</section>
	);
}

export function ManagementPanel({
	title,
	description,
	Icon,
	children,
	className = "",
}: {
	title: string;
	description?: string;
	Icon: LucideIcon;
	children: ReactNode;
	className?: string;
}) {
	return (
		<section className={`manage-panel ${className}`}>
			<div className="manage-panel-title">
				<Icon size={17} aria-hidden="true" />
				<div>
					<h3>{title}</h3>
					{description && <p>{description}</p>}
				</div>
			</div>
			{children}
		</section>
	);
}
