// Synchronous, external CSP-safe bootstrap: preferences are independent.
(() => {
  const html = document.documentElement;
  let mode = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  let accent = "sapphire";
  try {
    const storedMode = localStorage.getItem("theme");
    if (storedMode === "light" || storedMode === "dark") mode = storedMode;
    const storedAccent = localStorage.getItem("tonimpanel.accent");
    if (["sapphire", "cyber-mint", "indigo"].includes(storedAccent)) accent = storedAccent;
  } catch {
    // Storage can be blocked; the safe defaults still paint correctly.
  }
  html.dataset.colorMode = mode;
  html.dataset.theme = accent;
  const transparency = matchMedia("(prefers-reduced-transparency: reduce)");
  const updateTransparency = () => html.toggleAttribute("data-reduced-transparency", transparency.matches);
  updateTransparency();
  transparency.addEventListener("change", updateTransparency);
})();
