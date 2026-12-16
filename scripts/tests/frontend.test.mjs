// Front-end contracts that a browser review found broken: focus ring shape, type floor, citation
// contrast, and the starfield rebuilding on a mobile address-bar resize.
// Run: node --test scripts/tests/*.test.mjs   (no dependencies; the starfield runs in a vm with fakes)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
  let builds = 0;
  const canvas = {
    getContext: () => stub,
    set width(_v) { builds += 1; },
    get width() { return 0; },
    height: 0,
  };
  const listeners = {};
  const win = {
    innerWidth: width,
    innerHeight: height,
    devicePixelRatio: 1,
    matchMedia: (q) => ({ matches: q.includes("pointer: coarse") ? coarse : false }),
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout: (id) => { timers[id - 1] = null; },
    performance: { now: () => 0 },
    location: { search: "" },
    document: {
      hidden: false,
      getElementById: () => canvas,
      createElement: () => ({ getContext: () => stub, width: 0, height: 0 }),
      addEventListener: () => {},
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
  return { resize, builds: () => builds };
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
