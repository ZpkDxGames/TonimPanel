export const duration = { micro: 120, standard: 200, emphasis: 320, page: 500 };
export const easing = {
	easeOut: [0.16, 1, 0.3, 1],
	easeIn: [0.7, 0, 0.84, 0],
	easeInOut: [0.65, 0, 0.35, 1],
} as const;
export const layoutSpring = {
	type: "spring",
	stiffness: 420,
	damping: 34,
	mass: 0.9,
} as const;
export const overlaySpring = {
	type: "spring",
	stiffness: 360,
	damping: 30,
	mass: 1,
} as const;
export const reduced = () =>
	matchMedia("(prefers-reduced-motion: reduce)").matches;
