// colter.dev — pre-paint boot: mark JS as available and apply the saved theme before first paint
// (loaded synchronously in <head>; kept as a file so the CSP can forbid inline scripts).
document.documentElement.classList.add("js");
try {
  const t = (JSON.parse(localStorage.getItem("colterdev.settings.v2") || "{}") || {}).theme;
  if (t) document.documentElement.dataset.theme = t;
} catch { /* storage blocked or corrupt: fall back to the default theme */ }
