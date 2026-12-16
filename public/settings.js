// colter.dev — settings / accessibility panel (v2: theme + accent + card opacity)
(() => {
  const LS = "colterdev.settings.v2";
  const root = document.documentElement;
  // each theme's default accent-star color (switching theme resets stars to this; user can re-tweak)
  const THEME_STAR = { regal: "#9D7BE0", dracula: "#BD93F9", nord: "#88C0D0", catppuccin: "#C6A0F6", tokyonight: "#BB9AF7" };
  const THEME_NAME = { regal: "Regal", dracula: "Dracula", nord: "Nord", catppuccin: "Catppuccin", tokyonight: "Tokyo Night" };
  // animations start off for visitors whose OS asks for reduced motion
  const defaults = { theme: "regal", anim: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "off" : "on", star: "#9D7BE0", cardAlpha: 0.7, scaleTitle: 1, scaleTagline: 1, scaleBody: 1 };

  const read = () => { try { return Object.assign({}, defaults, JSON.parse(localStorage.getItem(LS) || "{}")); } catch { return { ...defaults }; } };
  const write = (s) => { try { localStorage.setItem(LS, JSON.stringify(s)); } catch { /* storage blocked: the setting still applies for this session */ } };
  let state = read();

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

    const open = () => { panel.inert = false; panel.classList.add("open"); btn.setAttribute("aria-expanded", "true"); setTimeout(() => panel.querySelector("button, input, select")?.focus(), 30); };
    const close = () => { panel.classList.remove("open"); btn.setAttribute("aria-expanded", "false"); panel.inert = true; btn.focus(); };
    btn.addEventListener("click", () => panel.classList.contains("open") ? close() : open());
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && panel.classList.contains("open")) close(); });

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

    animEl.addEventListener("change", () => set({ anim: animEl.checked ? "on" : "off" }));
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
      state = { ...defaults }; write(state);
      syncControls(); apply(); syncSwatches();
    });

    apply();
    syncSwatches();
  });
})();
