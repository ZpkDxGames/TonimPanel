import {
	createContext,
	useContext,
	useState,
	useLayoutEffect,
	useSyncExternalStore,
	type ReactNode,
} from "react";
import { ConsoleDraftStore } from "./instance-workspace-model";

const WorkspaceStore = createContext<ConsoleDraftStore | null>(null);
export function InstanceWorkspaceSession({
	children,
}: {
	children: ReactNode;
}) {
	const [drafts] = useState(() => new ConsoleDraftStore());
	useLayoutEffect(() => () => drafts.clear(), [drafts]);
	return (
		<WorkspaceStore.Provider value={drafts}>{children}</WorkspaceStore.Provider>
	);
}
/** Shared between the mini and full console for the same exact managed ID.
 * Provider scope is the authenticated workspace, not browser persistence. */
export function useConsoleDraft(id: string) {
	const drafts = useContext(WorkspaceStore);
	if (!drafts)
		throw Error("Console drafts require an active workspace session");
	const value = useSyncExternalStore(
		drafts.subscribe,
		() => drafts.read(id),
		() => "",
	);
	return [value, (next: string) => drafts.write(id, next)] as const;
}
