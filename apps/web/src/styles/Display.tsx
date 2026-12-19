import {
	createContext,
	useContext,
	useLayoutEffect,
	useState,
	type ReactNode,
} from "react";
type Mode = "system" | "dark" | "light";
type Display = {
	mode: Mode;
	light: boolean;
	compact: boolean;
	setMode: (mode: Mode) => void;
	setCompact: (compact: boolean) => void;
};
const Context = createContext<Display | null>(null);
export function useDisplay() {
	const value = useContext(Context);
	if (!value) throw Error("Missing display provider");
	return value;
}
function preference(key: string) {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}
export function DisplayProvider({ children }: { children: ReactNode }) {
	const [mode, setMode] = useState<Mode>(() => {
		const saved = preference("theme");
		return saved === "dark" || saved === "light" ? saved : "system";
	});
	const [compact, setCompact] = useState(
		() => preference("density") === "compact",
	);
	const [system, setSystem] = useState(
		() => matchMedia("(prefers-color-scheme: light)").matches,
	);
	const light = mode === "system" ? system : mode === "light";
	useLayoutEffect(() => {
		const mq = matchMedia("(prefers-color-scheme: light)");
		const update = () => setSystem(mq.matches);
		mq.addEventListener("change", update);
		return () => mq.removeEventListener("change", update);
	}, []);
	useLayoutEffect(() => {
		const el = document.documentElement;
		el.dataset.colorMode = light ? "light" : "dark";
		el.dataset.density = compact ? "compact" : "comfortable";
		const root = document.getElementById("root");
		if (root) root.dataset.theme = el.dataset.colorMode;
		try {
			localStorage.setItem("theme", mode);
			localStorage.setItem("density", el.dataset.density);
		} catch {
			console.warn("Display preferences are temporary");
		}
	}, [mode, light, compact]);
	return (
		<Context.Provider value={{ mode, light, compact, setMode, setCompact }}>
			{children}
		</Context.Provider>
	);
}
