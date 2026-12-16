// colter.dev — settings / accessibility panel (v2: theme + accent + card opacity)
(() => {
  const LS = "colterdev.settings.v2";
  const root = document.documentElement;
  // each theme's default accent-star color (switching theme resets stars to this; user can re-tweak)
  const THEME_STAR = { regal: "#9D7BE0", dracula: "#BD93F9", nord: "#88C0D0", catppuccin: "#C6A0F6", tokyonight: "#BB9AF7" };
  const THEME_NAME = { regal: "Regal", dracula: "Dracula", nord: "Nord", catppuccin: "Catppuccin", tokyonight: "Tokyo Night" };
  // Animations start off for visitors whose OS asks for reduced motion. The choice is saved only once the
  // visitor toggles it (animOverride), so changing another setting does not freeze today's OS preference.
  const osAnim = () => (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "off" : "on");
  const defaults = { theme: "regal", star: "#9D7BE0", cardAlpha: 0.7, scaleTitle: 1, scaleTagline: 1, scaleBody: 1 };

  const stored = (() => { try { return JSON.parse(localStorage.getItem(LS) || "{}") || {}; } catch { return {}; } })();
  let animOverride = stored.anim === "on" || stored.anim === "off";
  const write = (s) => {
    const out = { ...s };
    if (!animOverride) delete out.anim;
    try { localStorage.setItem(LS, JSON.stringify(out)); } catch { /* storage blocked: the setting still applies for this session */ }
  };
  // Saved values come from localStorage, so treat them as untrusted: anything off-type or out of the
  // control's range falls back to (or is clamped to) a usable value instead of breaking init.
  const num = (v, lo, hi, dflt) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt);
  const sanitize = (s) => ({
    theme: Object.hasOwn(THEME_NAME, s.theme) ? s.theme : defaults.theme,
    star: typeof s.star === "string" && /^#[0-9a-f]{6}$/i.test(s.star) ? s.star : defaults.star,
    cardAlpha: num(s.cardAlpha, 0.2, 1, defaults.cardAlpha),
    scaleTitle: num(s.scaleTitle, 0.8, 1.6, defaults.scaleTitle),
    scaleTagline: num(s.scaleTagline, 0.8, 1.6, defaults.scaleTagline),
    scaleBody: num(s.scaleBody, 0.8, 1.6, defaults.scaleBody),
  });
  let state = { ...sanitize(stored), anim: animOverride ? stored.anim : osAnim() };

  const hexToRgb = (h) => {
    const m = /^#?([0-9a-f]{6})$/i.exec((h || "").trim());
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
  };
  const pct = (v) => Math.round(v * 100) + "%";

  function apply() {
    root.dataset.theme = state.theme;
    const animOn = state.anim === "on";
    root.classList.toggle("anim-off", !animOn);
    root.classList.toggle("anim-on", animOn);   // an explicit On beats the OS reduced-motion CSS
    if (window.starfield) window.starfield.setEnabled(animOn);
    const starRgb = hexToRgb(state.star) || "157, 123, 224";
    root.style.setProperty("--star-rgb", starRgb);
    if (window.starfield) window.starfield.setColor(starRgb);
    for (const [name, value] of [["--card-alpha", state.cardAlpha], ["--scale-title", state.scaleTitle], ["--scale-tagline", state.scaleTagline], ["--scale-body", state.scaleBody]]) {
      root.style.setProperty(name, String(value));
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    const btn = document.getElementById("settings-btn");
    const panel = document.getElementById("settings-panel");
    if (!btn || !panel) return;

    const open = () => {
      panel.inert = false; panel.classList.add("open"); btn.setAttribute("aria-expanded", "true");
      // start on the selected theme swatch (the radiogroup's tab stop), not the first one
      setTimeout(() => (panel.querySelector('.swatch[aria-checked="true"]') || panel.querySelector("button, input, select"))?.focus(), 30);
    };
    const close = () => { panel.classList.remove("open"); btn.setAttribute("aria-expanded", "false"); panel.inert = true; btn.focus(); };
    btn.addEventListener("click", () => panel.classList.contains("open") ? close() : open());
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && panel.classList.contains("open")) close(); });
    // focus trap (design-spec §4): Tab and Shift+Tab wrap inside the open panel
    panel.addEventListener("keydown", (e) => {
      if (e.key !== "Tab") return;
      const stops = [...panel.querySelectorAll("button, input, select")].filter((el) => el.tabIndex >= 0 && !el.disabled);
      const first = stops[0], last = stops[stops.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });

    const set = (patch) => { state = { ...state, ...patch }; write(state); apply(); syncSwatches(); };

    const animEl = document.getElementById("set-anim");
    const starEl = document.getElementById("set-star");
    const cardEl = document.getElementById("set-card");
    const SCALES = [["scaleTitle", "set-scale-title"], ["scaleTagline", "set-scale-tagline"], ["scaleBody", "set-scale-body"]].map(([key, id]) => ({
      key, el: document.getElementById(id), val: document.getElementById(id + "-val"),
    }));

    function updateLabels() {
      document.getElementById("set-card-val").textContent = pct(state.cardAlpha);
      for (const s of SCALES) s.val.textContent = pct(state[s.key]);
    }
    // push the current state into every control (used on load and on reset)
    function syncControls() {
      animEl.checked = state.anim === "on";
      starEl.value = state.star;
      cardEl.value = state.cardAlpha;
      for (const s of SCALES) s.el.value = state[s.key];
      updateLabels();
    }
    syncControls();

    animEl.addEventListener("change", () => { animOverride = true; set({ anim: animEl.checked ? "on" : "off" }); });
    starEl.addEventListener("input", () => set({ star: starEl.value }));
    cardEl.addEventListener("input", () => { set({ cardAlpha: parseFloat(cardEl.value) }); updateLabels(); });
    for (const s of SCALES) s.el.addEventListener("input", () => { set({ [s.key]: parseFloat(s.el.value) }); updateLabels(); });

    // theme swatches — switching theme also adopts its accent-star color
    const swatches = [...panel.querySelectorAll(".swatch")];
    const themeNameEl = document.getElementById("theme-name");
    // Label previews the hovered swatch's name, else the focused swatch's (keyboard), else the
    // active theme. hover and focus are tracked independently so ending one (e.g. the mouse
    // leaving a keyboard-focused swatch) doesn't clobber the other's preview.
    let hoverTheme = null, focusTheme = null;
    function syncThemeLabel() {
      const text = hoverTheme || focusTheme || THEME_NAME[state.theme] || state.theme;
      if (themeNameEl) themeNameEl.textContent = text;
    }
    swatches.forEach((sw) => {
      sw.addEventListener("click", () => {
        const theme = sw.dataset.theme;
        const star = THEME_STAR[theme] || state.star;
        starEl.value = star;
        set({ theme, star });
      });
      // radiogroup keyboard model: arrows move and select; only the checked swatch is a tab stop
      sw.addEventListener("keydown", (e) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const next = swatches[(swatches.indexOf(sw) + step + swatches.length) % swatches.length];
        next.focus();
        next.click();
      });
      sw.addEventListener("mouseenter", () => { hoverTheme = THEME_NAME[sw.dataset.theme] || null; syncThemeLabel(); });
      sw.addEventListener("mouseleave", () => { hoverTheme = null; syncThemeLabel(); });
      sw.addEventListener("focus", () => { focusTheme = THEME_NAME[sw.dataset.theme] || null; syncThemeLabel(); });
      sw.addEventListener("blur", () => { focusTheme = null; syncThemeLabel(); });
    });
    function syncSwatches() {
      const tabStop = swatches.find((sw) => sw.dataset.theme === state.theme) || swatches[0];
      swatches.forEach((sw) => {
        sw.setAttribute("aria-checked", sw.dataset.theme === state.theme ? "true" : "false");
        sw.tabIndex = sw === tabStop ? 0 : -1;
      });
      syncThemeLabel();
    }

    document.getElementById("set-reset").addEventListener("click", () => {
      animOverride = false;
      state = { ...defaults, anim: osAnim() }; write(state);
      syncControls(); apply(); syncSwatches();
    });

    apply();
    syncSwatches();
  });
})();
