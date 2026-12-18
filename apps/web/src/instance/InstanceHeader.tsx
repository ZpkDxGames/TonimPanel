import "../deck/deck.css";
import "./instance-deck.css";
import "./workspace-v2.css";
import { Globe, Power, Server as Rack, SquareTerminal } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { DeckPanel } from "../deck/DeckPanel";
import type { NavLinkComponent } from "../deck/HeroAction";
import { StateChip } from "../deck/StateChip";
import {
	describeInstanceSection,
	type InstanceSummary,
	selectInstanceHeaderActions,
} from "./instanceModel";

export function InstanceHeader({
	server: s,
	section,
	errorMessage,
	addressSlot,
	desktopPowerSlot,
	inlineConfirmSlot,
	mobileQuickSlot,
	sectionsSheetSlot,
	confirmDialogSlot,
	tabsSlot,
	crashSlot,
	identityRef,
	NavLink,
}: {
	server: InstanceSummary;
	section: string;
	errorMessage: string;
	addressSlot: ReactNode;
	desktopPowerSlot: ReactNode;
	inlineConfirmSlot: ReactNode;
	mobileQuickSlot: ReactNode;
	sectionsSheetSlot: ReactNode;
	confirmDialogSlot: ReactNode;
	tabsSlot: ReactNode;
	crashSlot?: ReactNode;
	identityRef?: RefObject<HTMLElement | null>;
	NavLink: NavLinkComponent;
}) {
	const alive = s.pid !== null;
	const port = s.address.split(":").pop() ?? "—";
	const sectionLabel = describeInstanceSection(section);
	const actionPlan = selectInstanceHeaderActions(s, section);

	return (
		<div className="dk dk-inst-shell" data-section={section || "dashboard"}>
			<div className="dk-inst-top tp-instance-hero">
				<section
					ref={identityRef}
					className="dk-panel dk-panel--hero server identity dk-inst-identity"
					data-state={s.status}
				>
					<div className="dk-inst-id-head">
						<p className="dk-eyebrow">
							<span className="tp-instance-identity-icon">
								<Rack size={17} aria-hidden="true" />
							</span>
							{`Instance · ${sectionLabel}`}
						</p>
					</div>

					<div className="dk-inst-title-row">
						<div className="dk-inst-name">
							<h1>{s.name}</h1>
							<StateChip status={s.status} reason={s.status_reason} />
						</div>
						<div className="dk-inst-addr-slot">{addressSlot}</div>
					</div>

					<div className="dk-inst-meta-row">
						<span className="dk-inst-pill">{`${s.software} · ${s.version}`}</span>
						<span className="dk-inst-pill">{s.exposure}</span>
						<span className="dk-inst-pill dk-num">{`TCP ${port}`}</span>
						<span className="dk-inst-pill dk-num">
							{alive ? `PID ${s.pid}` : "No active process"}
						</span>
						{s.status_reason && (
							<span className="dk-inst-pill">{s.status_reason}</span>
						)}
					</div>

					{errorMessage && (
						<p role="alert" className="dk-inst-alert">
							{errorMessage}
						</p>
					)}
					{s.headroom_warning && (
						<p role="alert" className="dk-inst-alert">
							Allocated heaps exceed 21 GiB.
						</p>
					)}
					{!alive && (
						<p className="dk-inst-note">
							Stage a trusted server.jar in {s.id}/ before first start.{" "}
							{s.software === "velocity"
								? ""
								: "Review the Minecraft EULA separately."}
						</p>
					)}
					{crashSlot && <div className="dk-inst-crash">{crashSlot}</div>}

					{mobileQuickSlot}
					{sectionsSheetSlot}
				</section>

				<DeckPanel
					eyebrow="State-aware controls"
					Icon={Power}
					className="dk-inst-action-card"
				>
					<div className="dk-inst-hero-row">
						{actionPlan.mode === "console" && (
							<NavLink href={actionPlan.ctaHref} className="dk-cta">
								<SquareTerminal size={16} aria-hidden="true" />
								{actionPlan.ctaLabel}
							</NavLink>
						)}
						{actionPlan.mode === "active-console" && (
							<>
								<span className="dk-chip" data-tone={actionPlan.badgeTone}>
									<SquareTerminal size={14} aria-hidden="true" />
									<span>{actionPlan.badgeLabel}</span>
								</span>
								<NavLink href={actionPlan.secondaryHref} className="dk-btn">
									<Globe size={15} aria-hidden="true" />
									{actionPlan.secondaryLabel}
								</NavLink>
							</>
						)}
						{actionPlan.mode === "subview-online" && (
							<NavLink href={actionPlan.secondaryHref} className="dk-btn">
								<SquareTerminal size={15} aria-hidden="true" />
								{actionPlan.secondaryLabel}
							</NavLink>
						)}
						{actionPlan.mode === "transition" && (
							<>
								<span
									className="dk-chip"
									data-tone="warn"
									data-transitional="true"
								>
									{actionPlan.progressLabel}
								</span>
								<NavLink href={actionPlan.secondaryHref} className="dk-btn">
									{actionPlan.secondaryLabel}
								</NavLink>
							</>
						)}
						{actionPlan.mode === "console-transition" && (
							<span
								className="dk-chip"
								data-tone="warn"
								data-transitional="true"
							>
								{actionPlan.progressLabel}
							</span>
						)}
					</div>

					<div className="dk-inst-power-slot">{desktopPowerSlot}</div>

					{actionPlan.mode === "start" && (
						<div className="dk-inst-hero-row">
							<NavLink href={actionPlan.secondaryHref} className="dk-btn">
								<SquareTerminal size={15} aria-hidden="true" />
								{actionPlan.secondaryLabel}
							</NavLink>
						</div>
					)}
					{actionPlan.mode === "console-start" && (
						<div className="dk-inst-hero-row">
							<NavLink href={actionPlan.secondaryHref} className="dk-btn">
								<Globe size={15} aria-hidden="true" />
								{actionPlan.secondaryLabel}
							</NavLink>
						</div>
					)}

					<div className="dk-inst-inline-confirm">{inlineConfirmSlot}</div>

					{(actionPlan.mode === "start" ||
						actionPlan.mode === "console-start" ||
						actionPlan.mode === "subview-online") && (
						<p className="dk-inst-action-hint">{actionPlan.statusHint}</p>
					)}
				</DeckPanel>
			</div>

			{confirmDialogSlot}

			{tabsSlot}
		</div>
	);
}
