// colter.dev — pre-paint boot: mark JS as available and apply the saved theme before first paint
// (loaded synchronously in <head>; kept as a file so the CSP can forbid inline scripts).
document.documentElement.classList.add("js");
try {
  const t = (JSON.parse(localStorage.getItem("colterdev.settings.v2") || "{}") || {}).theme;
  if (t) document.documentElement.dataset.theme = t;
} catch { /* storage blocked or corrupt: fall back to the default theme */ }
// Reveal the page here, not in main.js: styles.css hides .hub children until .is-in is set,
// so a failed main.js request must not leave the page invisible.
window.addEventListener("DOMContentLoaded", () => {
  requestAnimationFrame(() => document.querySelector(".hub")?.classList.add("is-in"));
});
