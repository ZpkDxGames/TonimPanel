import { navigateSafely, pushPage } from "./DraftGuard";
export function go(path: string) {
	navigateSafely(() => {
		pushPage(path);
		window.scrollTo(0, 0);
		window.dispatchEvent(new PopStateEvent("popstate"));
	});
}
export function Link(
	props: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string },
) {
	return (
		<a
			{...props}
			aria-current={
				location.pathname.replace(/^(\/instances\/[^/]+)\/dashboard$/, "$1") ===
				props.href
					? "page"
					: undefined
			}
			href={props.href}
			onClick={(e) => {
				if (
					e.button === 0 &&
					!e.metaKey &&
					!e.ctrlKey &&
					!e.shiftKey &&
					!e.altKey
				) {
					e.preventDefault();
					go(props.href);
				}
			}}
		/>
	);
}
