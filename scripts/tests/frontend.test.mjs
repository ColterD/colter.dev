// Front-end contracts that a browser review found broken: focus ring shape, type floor, citation
// contrast, and the starfield rebuilding on a mobile address-bar resize.
// Run: node --test scripts/tests/*.test.mjs   (no dependencies; the starfield runs in a vm with fakes)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";

const read = (p) => readFileSync(new URL(`../../public/${p}`, import.meta.url), "utf8");
const CSS = read("styles.css");

test("keyboard focus does not reshape round buttons, rows or the switch", () => {
  const rule = CSS.match(/a:focus-visible,[^{]*\{([^}]*)\}/);
  assert.ok(rule, "the shared :focus-visible rule exists");
  assert.match(rule[1], /outline:/);
  assert.doesNotMatch(rule[1], /border-radius/);
});

test("no text is declared smaller than 12px", () => {
  assert.match(CSS, /--fs-xs:\s*max\(12px,/);
  const bad = [];
  for (const m of CSS.matchAll(/font-size:\s*([^;}]+)/g)) {
    const value = m[1].trim();
    if (/\bmax\(\s*12px|var\(--fs-xs\)/.test(value)) continue;
    const rems = [...value.matchAll(/(\d*\.?\d+)rem/g)].map((r) => Number(r[1]));
    // below 0.8rem is under 12px once the mobile root shrinks to 94% (0.8 * 15.04 = 12.03)
    if (rems.some((r) => r < 0.8)) bad.push(value);
  }
  assert.deepEqual(bad, []);
});

test("citation links use the accent shade that passes AA on a card in every theme", () => {
  assert.match(CSS, /\.cite a \{[^}]*color:\s*var\(--accent-hover\)/);
});

test("the tagline balances its lines", () => {
  assert.match(CSS, /\.tagline \{[^}]*text-wrap:\s*balance/);
});

// --- starfield ---------------------------------------------------------------------------------
// Any property read or call on the stub yields another stub, so the sky features can draw freely.
const stub = new Proxy(function () {}, {
  get: (_t, key) => (key === Symbol.toPrimitive ? () => 0 : stub),
  apply: () => stub,
  set: () => true,
});

function loadStarfield({ coarse, width = 390, height = 700 }) {
  const timers = [];
  let builds = 0, frames = 0, nebulaDraws = 0;
  const canvas = {
    getContext: () => stub,
    set width(_v) { builds += 1; },
    get width() { return 0; },
    height: 0,
  };
  const listeners = {};
  const rootListeners = {};
  const win = {
    innerWidth: width,
    innerHeight: height,
    devicePixelRatio: 1,
    matchMedia: (q) => ({ matches: q.includes("pointer: coarse") ? coarse : false }),
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
    requestAnimationFrame: () => { frames += 1; return 0; },
    cancelAnimationFrame: () => {},
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout: (id) => { timers[id - 1] = null; },
    performance: { now: () => 0 },
    location: { search: "" },
    document: {
      hidden: false,
      getElementById: () => canvas,
      createElement: () => ({ getContext: () => { nebulaDraws += 1; return stub; }, width: 0, height: 0 }),
      addEventListener: () => {},
      documentElement: { addEventListener: (type, fn) => { (rootListeners[type] ||= []).push(fn); } },
    },
  };
  win.window = win;
  Object.assign(win, { document: win.document, URLSearchParams, Math });
  vm.runInNewContext(read("starfield.js"), win);
  const resize = (w, h) => {
    win.innerWidth = w; win.innerHeight = h;
    listeners.resize.forEach((fn) => fn());
    timers.splice(0).forEach((fn) => fn && fn());   // let the 150 ms debounce fire
  };
  return { resize, builds: () => builds, frames: () => frames, nebulaDraws: () => nebulaDraws, api: win.starfield, listeners, rootListeners };
}

test("starfield: a touch address-bar resize (same width, small height change) keeps the sky", () => {
  const sky = loadStarfield({ coarse: true });
  const first = sky.builds();
  sky.resize(390, 780);
  assert.equal(sky.builds(), first);
});

test("starfield: rotating a touch device rebuilds the sky", () => {
  const sky = loadStarfield({ coarse: true });
  const first = sky.builds();
  sky.resize(700, 390);
  assert.equal(sky.builds(), first + 1);
});

test("starfield: a large height change on a touch device rebuilds the sky", () => {
  const sky = loadStarfield({ coarse: true });
  const first = sky.builds();
  sky.resize(390, 1000);
  assert.equal(sky.builds(), first + 1);
});

test("starfield: a desktop window resize always rebuilds the sky", () => {
  const sky = loadStarfield({ coarse: false });
  const first = sky.builds();
  sky.resize(390, 780);
  assert.equal(sky.builds(), first + 1);
});

// --- settings: saved values are untrusted -------------------------------------------------------
const fakeEl = () => ({
  value: "", checked: false, dataset: {}, textContent: "", tabIndex: 0, inert: false,
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  setAttribute() {}, addEventListener() {}, focus() {},
  querySelector: () => null, querySelectorAll: () => [],
});

function initSettings(saved, { reduced = false } = {}) {
  const props = {};
  const classes = {};
  const root = { dataset: {}, classList: { toggle: (name, on) => { classes[name] = on; } }, style: { setProperty: (k, v) => { props[k] = v; } } };
  const els = {};
  const listeners = {};
  const doc = {
    documentElement: root,
    getElementById: (id) => (els[id] ||= fakeEl()),
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
  };
  const win = {
    matchMedia: () => ({ matches: reduced }),
    document: doc,
    localStorage: { getItem: () => saved, setItem() {} },
  };
  win.window = win;
  vm.runInNewContext(read("settings.js"), win);
  listeners.DOMContentLoaded.forEach((fn) => fn());
  return { props, root, classes };
}

test("settings: a non-string accent colour does not break init", () => {
  const { props } = initSettings('{"star":123}');
  assert.equal(props["--star-rgb"], "157, 123, 224");
});

test("settings: unknown theme and out-of-range numbers are replaced or clamped", () => {
  const { props, root } = initSettings('{"scaleBody":0,"theme":"old","cardAlpha":99,"scaleTitle":"big","scaleTagline":null}');
  assert.equal(root.dataset.theme, "regal");
  assert.equal(props["--scale-body"], "0.8");
  assert.equal(props["--card-alpha"], "1");
  assert.equal(props["--scale-title"], "1");
  assert.equal(props["--scale-tagline"], "1");
});

test("settings: valid saved preferences are kept", () => {
  const { props, root } = initSettings('{"theme":"nord","star":"#88c0d0","cardAlpha":0.5,"scaleBody":1.2}');
  assert.equal(root.dataset.theme, "nord");
  assert.equal(props["--star-rgb"], "136, 192, 208");
  assert.equal(props["--card-alpha"], "0.5");
  assert.equal(props["--scale-body"], "1.2");
});

test("settings: storage holding a non-object does not break init", () => {
  for (const saved of ["[]", '"x"', "5", "null", "{"]) {
    const { root } = initSettings(saved);
    assert.equal(root.dataset.theme, "regal", saved);
  }
});

// --- command palette search ---------------------------------------------------------------------
function paletteRun(query, recent = [], { focused = true } = {}) {
  let made = [];
  const attrs = {};
  let open = false;
  const mk = () => ({
    children: [], className: "", textContent: "", dataset: {}, id: "",
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, addEventListener() {}, removeAttribute() {}, focus() {}, blur() {}, select() {},
    contains: () => false,
    append(...kids) { this.children.push(...kids); },
  });
  const input = Object.assign(mk(), { value: "" });
  const list = Object.assign(mk(), { classList: { add() {}, remove() {}, contains: () => false, toggle: (name, on) => { if (name === "open") open = on; } }, replaceChildren(...items) { made = items; }, querySelectorAll: () => [], querySelector: () => null });
  const listeners = {};
  input.addEventListener = (type, fn) => { listeners[type] = fn; };
  input.setAttribute = (k, v) => { attrs[k] = v; };
  input.removeAttribute = (k) => { delete attrs[k]; };
  input.closest = () => mk();
  const doc = {
    activeElement: null,
    getElementById: (id) => (id === "command-input" ? input : id === "command-list" ? list : null),
    createElement: () => mk(),
    querySelectorAll: (sel) => (sel === "#repo-cards .card__title" ? recent.map((name) => ({ textContent: name, closest: () => ({}) })) : []),
    addEventListener() {},
  };
  const win = { document: doc, matchMedia: () => ({ matches: false }), open() {}, colterToast() {}, navigator: {}, location: {} };
  win.window = win;
  vm.runInNewContext(read("command.js"), win);
  if (focused) doc.activeElement = input;
  input.value = query;
  listeners.input();
  return { made, attrs, open: () => open };
}
const paletteResults = (query, recent) => paletteRun(query, recent).made.map((li) => li.children[0].textContent);

test("palette: a command is found by its group hint", () => {
  assert.deepEqual(paletteResults("settings"), ["Display & accessibility"]);
});

test("palette: a substring of a very long repo name still matches", () => {
  const name = "a".repeat(61) + "unicorn";
  assert.deepEqual(paletteResults("unicorn", [name]), [name]);
});

test("palette: label prefixes still lead", () => {
  assert.equal(paletteResults("emi")[0], "emily");
  assert.equal(paletteResults("git")[0], "GitHub profile");
});

// --- console help -------------------------------------------------------------------------------
test("console help shows projects as a call", () => {
  const src = read("eastereggs.js");
  assert.match(src, /colter\.projects\(\)/);
  assert.doesNotMatch(src, /colter\.projects(?!\()/);
});

// --- tap targets (WCAG 2.2 target size, 24px minimum; 44px for the round buttons) ----------------
const rule = (selector) => {
  const m = CSS.match(new RegExp(`${selector.replace(/[.[\]()*+?^$|\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`));
  assert.ok(m, `rule ${selector} exists`);
  return m[1];
};

test("round social buttons are 44px", () => {
  assert.match(rule(".social"), /width:\s*44px;\s*height:\s*44px/);
});

test("card title links grow their hit area with an ::after box", () => {
  assert.match(rule(".card__title a"), /position:\s*relative/);
  assert.match(rule(".card__title a::after"), /inset:\s*-7px -4px/);
});

test("citation links sit far enough apart that their hit areas do not overlap", () => {
  const gap = Number(rule(".cite a").match(/margin-left:\s*([\d.]+)em/)[1]);
  const [, side] = rule(".cite a::after").match(/inset:\s*-?\d+px -(\d+)px/);
  // 12px citation text: the gap between two link boxes must exceed both overhangs
  assert.ok(gap * 12 > 2 * Number(side), `gap ${gap}em vs overhang ${side}px`);
});

test("the settings switch and sliders are at least 24px tall", () => {
  assert.match(rule(".switch"), /height:\s*24px/);
  assert.match(rule('.settings-slider input[type="range"]'), /height:\s*24px/);
});

// --- Antigravity review findings ------------------------------------------------------------------
test("panel: the settings panel sits above its button instead of overlapping it", () => {
  const bottom = (sel) => rule(sel).match(/bottom:\s*calc\(([^;]*)\);/)?.[1] ?? "";
  // the button's own offset must be part of the panel's offset, plus the 44px button and a gap
  assert.match(bottom(".settings-panel"), /clamp\(0\.9rem, 3vw, 1\.4rem\)\s*\+\s*44px/);
});

test("safe area: fixed controls, toast and page bottom clear the device inset", () => {
  for (const sel of [".settings-btn, .cmd-btn", ".settings-panel", ".toast", ".hub"]) {
    assert.match(rule(sel), /env\(safe-area-inset-bottom/, sel);
  }
});

test("motion: an explicit Animations On is not overridden by the OS reduced-motion CSS", () => {
  const block = CSS.match(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/)[1];
  assert.match(block, /:root:not\(\.anim-on\)/);
  assert.doesNotMatch(block.replace(/:root:not\(\.anim-on\)[^{]*/g, ""), /\*\s*\{\s*transition/);
});

test("motion: Animations Off stops every transition and keyframe", () => {
  assert.match(rule(".anim-off *, .anim-off *::before, .anim-off *::after"), /transition:\s*none !important[^}]*animation:\s*none !important/);
});

test("settings: the Animations choice is mirrored as anim-on/anim-off classes", () => {
  assert.deepEqual(
    (({ classes }) => [classes["anim-on"], classes["anim-off"]])(initSettings('{"anim":"on"}', { reduced: true })),
    [true, false],
    "saved On beats an OS reduced-motion preference",
  );
  assert.deepEqual(
    (({ classes }) => [classes["anim-on"], classes["anim-off"]])(initSettings("{}", { reduced: true })),
    [false, true],
    "with nothing saved, the OS preference starts animations off",
  );
});

test("markup: the Animations switch is announced as a switch", () => {
  assert.match(read("index.html"), /<input[^>]*id="set-anim"[^>]*role="switch"/);
});

test("palette: every match is listed, not only the first six", () => {
  const recent = ["r1", "r2", "r3", "r4", "r5", "r6", "r7"];
  const labels = paletteResults("", recent);
  assert.ok(labels.length > 6);
  assert.ok(labels.includes("r7"));
  assert.ok(paletteResults("r", recent).filter((l) => /^r\d$/.test(l)).length === 7);
});

test("palette: a search with no matches says so and drops aria-activedescendant", () => {
  const { made, attrs, open } = paletteRun("zzzzqq");
  assert.equal(made.length, 1);
  assert.equal(made[0].className, "command__empty");
  assert.equal(made[0].textContent, "No matching commands");
  assert.equal(open(), true);
  assert.ok(!("aria-activedescendant" in attrs));
});

test("palette: aria-activedescendant is absent when the list is closed, never an empty string", () => {
  assert.ok(!("aria-activedescendant" in paletteRun("git", [], { focused: false }).attrs));
  assert.equal(paletteRun("git").attrs["aria-activedescendant"], "cmd-opt-0");
});

test("starfield: re-applying the same enabled state does not restart the animation loop", () => {
  const sky = loadStarfield({ coarse: false });
  const before = sky.frames();
  sky.api.setEnabled(true);
  assert.equal(sky.frames(), before);
  sky.api.setEnabled(false);
  sky.api.setEnabled(true);
  assert.ok(sky.frames() > before, "a real change still restarts it");
});

test("starfield: setting the current accent color does not redraw the nebula", () => {
  const sky = loadStarfield({ coarse: false });
  const before = sky.nebulaDraws();
  sky.api.setColor("157, 123, 224");
  assert.equal(sky.nebulaDraws(), before);
  sky.api.setColor("136, 192, 208");
  assert.equal(sky.nebulaDraws(), before + 1);
});

test("starfield: the pointer lets go when it leaves the page, the window loses focus, or it is a touch", () => {
  const sky = loadStarfield({ coarse: false });
  assert.ok(sky.rootListeners.pointerleave?.length, "pointerleave on the page");
  assert.ok(sky.listeners.blur?.length, "blur on the window");
  assert.doesNotThrow(() => sky.listeners.pointermove.forEach((fn) => fn({ pointerType: "touch", clientX: 5, clientY: 5 })));
});

// --- static assets the page advertises --------------------------------------------------------------
const publicPath = (p) => new URL(`../../public/${p}`, import.meta.url);

test("favicon, app icons, manifest and sitemap exist and are linked", () => {
  const html = read("index.html");
  for (const f of ["favicon.ico", "favicon.svg", "apple-touch-icon.png", "icon-192.png", "icon-512.png", "manifest.webmanifest", "sitemap.xml", "lore.css"]) {
    assert.ok(existsSync(publicPath(f)), f);
  }
  assert.match(html, /<link rel="icon" href="\/favicon\.ico"/);
  assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="\/favicon\.svg"/);
  assert.match(html, /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png"/);
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest"/);
});

test("the web manifest is valid and every icon it names exists with the size it claims", () => {
  const m = JSON.parse(read("manifest.webmanifest"));
  assert.equal(m.start_url, "/");
  assert.ok(m.icons.length >= 2);
  // a maskable icon is cropped to its central circle, so it needs its own padded file
  for (const icon of m.icons) assert.ok(["any", "maskable"].includes(icon.purpose), `${icon.src}: ${icon.purpose}`);
  const srcs = m.icons.map((i) => i.src);
  assert.equal(new Set(srcs).size, srcs.length, "one purpose per file");
  for (const icon of m.icons) {
    const png = readFileSync(publicPath(icon.src.slice(1)));
    const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)];
    assert.equal(`${w}x${h}`, icon.sizes, icon.src);
  }
});

test("the sitemap lists the homepage and robots.txt points at it", () => {
  assert.match(read("sitemap.xml"), /<loc>https:\/\/colter\.dev\/<\/loc>/);
  assert.match(read("robots.txt"), /^Sitemap: https:\/\/colter\.dev\/sitemap\.xml$/m);
});

test("status dot and swatch colors live in CSS classes and rules", () => {
  for (const c of ["dot--ok", "dot--bad", "dot--warn", "dot--idle"]) assert.match(CSS, new RegExp(`\\.${c}\\s*\\{`));
  for (const t of ["regal", "dracula", "nord", "catppuccin", "tokyonight"]) assert.match(CSS, new RegExp(`\\.swatch\\[data-theme="${t}"\\]\\s*\\{[^}]*--s1[^}]*--s2`));
});
