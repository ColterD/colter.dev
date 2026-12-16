// colter.dev — shared UI helper: a polite, auto-dismissing toast (used by command.js and eastereggs.js).
window.colterToast = (msg, ms = 1800) => {
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg;
  t.setAttribute("role", "status"); t.setAttribute("aria-live", "polite");
  document.body.appendChild(t);
  requestAnimationFrame(() => t.classList.add("show"));
  setTimeout(() => { t.classList.remove("show"); setTimeout(() => t.remove(), 220); }, ms);
};
