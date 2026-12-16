// colter.dev — page bootstrap: year, entrance animation, owner-local clock, console greeting.
window.addEventListener("DOMContentLoaded", () => {
  document.getElementById("year").textContent = new Date().getFullYear();
  requestAnimationFrame(() => document.querySelector(".hub").classList.add("is-in"));
  // owner-local time (US Central), ticking every 30s
  const timeEl = document.getElementById("owner-time");
  if (timeEl) {
    const fmt = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "America/Chicago" });
    const tick = () => { timeEl.textContent = fmt.format(new Date()).toLowerCase() + " CT"; };
    tick(); setInterval(tick, 30000);
  }
});
console.log("%c✦ colter.dev", "color:#9D7BE0;font:600 16px Lexend,system-ui,sans-serif");
console.log("%cSystems Engineering · AI · Open Source", "color:#8A7DA3;font:400 12px Lexend,system-ui,sans-serif");
console.log("Curious? View source, or say hi — hello@colter.dev");
