/// <reference types="vite/client" />
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { App } from "./routes/App";
import "./style.css";
import "./styles/tokens.css";
import "./styles/studio.css";
import "./styles/motion.css";
import { DisplayProvider } from "./styles/Display";
const queryClient = new QueryClient({
	defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
const root = document.getElementById("root");
if (root)
	createRoot(root).render(
		<QueryClientProvider client={queryClient}>
			<DisplayProvider>
				<App />
			</DisplayProvider>
		</QueryClientProvider>,
	);

if (import.meta.env.PROD && "serviceWorker" in navigator)
	void navigator.serviceWorker
		.register("/sw.js")
		.catch(() => console.warn("Static shell cache unavailable"));
function viewport() {
	const v = window.visualViewport;
	document.documentElement.toggleAttribute(
		"data-keyboard",
		innerHeight - (v?.height ?? innerHeight) > 120,
	);
	document.documentElement.style.setProperty(
		"--keyboard",
		`${Math.max(
			0,
			innerHeight - (v?.height ?? innerHeight) - (v?.offsetTop ?? 0),
		)}px`,
	);
}
viewport();
window.visualViewport?.addEventListener("resize", viewport);
window.visualViewport?.addEventListener("scroll", viewport);
