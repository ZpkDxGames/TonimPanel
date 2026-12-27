import {
	createContext,
	useContext,
	useEffect,
	useState,
	useSyncExternalStore,
	type ReactNode,
} from "react";
import type { StudioDraft, StudioText } from "./file-studio-model";
export type StudioTab = StudioDraft & {
	state: "ready" | "conflict" | "uncertain";
	latest?: StudioText;
	normalized?: boolean;
	notice?: string;
};
export type StudioView = {
	folder: string;
	active: string | null;
	tabs: StudioTab[];
	busy: string | null;
};
const empty: StudioView = { folder: "", active: null, tabs: [], busy: null };
export const tabDirty = (t: StudioTab) =>
	!t.base || t.content !== t.base.content || t.state !== "ready";
class FileStore {
	private views = new Map<string, StudioView>();
	private listeners = new Set<() => void>();
	read = (id: string) => this.views.get(id) ?? empty;
	subscribe = (f: () => void) => {
		this.listeners.add(f);
		return () => {
			this.listeners.delete(f);
		};
	};
	change = (id: string, f: (view: StudioView) => StudioView) => {
		const next = f(this.read(id));
		this.views.set(id, next);
		for (const listener of this.listeners) listener();
	};
	tabCount = () =>
		[...this.views.values()].reduce((sum, v) => sum + v.tabs.length, 0);
	hasDrafts = () =>
		[...this.views.values()].some((v) => v.tabs.some(tabDirty) || !!v.busy);
	clear = () => {
		this.views.clear();
		this.listeners.clear();
	};
}
const Store = createContext<FileStore | null>(null);
export function FileStudioSession({ children }: { children: ReactNode }) {
	const [store] = useState(() => new FileStore());
	useEffect(() => {
		const prevent = (e: BeforeUnloadEvent) => {
			if (store.hasDrafts()) {
				e.preventDefault();
				e.returnValue = "";
			}
		};
		window.addEventListener("beforeunload", prevent);
		return () => {
			window.removeEventListener("beforeunload", prevent);
			store.clear();
		};
	}, [store]);
	return <Store.Provider value={store}>{children}</Store.Provider>;
}
export function useFileStudioSession(id: string) {
	const storage = useContext(Store);
	if (!storage) throw Error("File Studio requires an active workspace session");
	const view = useSyncExternalStore(storage.subscribe, () => storage.read(id));
	return {
		view,
		change: (f: (view: StudioView) => StudioView) => storage.change(id, f),
		count: storage.tabCount,
	};
}
