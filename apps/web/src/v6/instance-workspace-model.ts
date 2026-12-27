const instanceId = /^[a-z0-9][a-z0-9_-]{0,62}$/;
const maxDrafts = 128;
const maxLength = 160;

/** Authenticated, in-memory presentation state only. A command draft can
 * contain secrets: it must never enter storage, URLs, telemetry or requests. */
export class ConsoleDraftStore {
	private readonly drafts = new Map<string, string>();
	private readonly listeners = new Set<() => void>();
	read = (id: string) =>
		instanceId.test(id) ? (this.drafts.get(id) ?? "") : "";
	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};
	write = (id: string, value: string) => {
		if (!instanceId.test(id)) return;
		const next = value.slice(0, maxLength);
		if (this.read(id) === next) return;
		if (!next) this.drafts.delete(id);
		else {
			this.drafts.delete(id);
			this.drafts.set(id, next);
			// Bound the session cache without involving server state. Small fleets
			// normally retain every draft; oldest inactive draft is evicted at 128.
			if (this.drafts.size > maxDrafts) {
				const oldest = this.drafts.keys().next().value;
				if (oldest !== undefined) this.drafts.delete(oldest);
			}
		}
		for (const listener of this.listeners) listener();
	};
	clear = () => {
		this.drafts.clear();
		this.listeners.clear();
	};
}
