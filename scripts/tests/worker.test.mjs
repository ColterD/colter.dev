// Worker behaviour: HTML injection contract, health semantics, build-state lookup.
// Run: node --test scripts/tests/*.test.mjs   (no dependencies; fakes ASSETS, KV and GitHub)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../../worker.js";

// No test may reach the network: CI runs this suite on every PR. Any request that no fake claimed is
// recorded and refused, and the run fails at the end (the Worker swallows fetch errors on its own).
const outbound = [];
globalThis.fetch = async (url) => { outbound.push(String(url)); throw new Error("no network in tests"); };
test.after(() => assert.deepEqual(outbound, [], "a test tried to reach the network"));

const PAGE = [
  '<main><!--BEGIN_RECENT--><p class="recent-empty">none</p><!--END_RECENT-->',
  '<p class="card__updated" id="featured-emily-updated">updated —</p>',
  '<p class="card__updated" id="featured-coco-updated">updated —</p>',
  '<span class="row__status" id="omniroute-status" title="x"><i class="dot"></i>checking…</span>',
  '<span class="row__status" id="colterplus-status" title="x"><i class="dot"></i>checking…</span>',
  '<span id="edge-colo">the edge</span><span id="edge-ms">—</span>',
  '<a id="deploy-sha" href="#">—</a></main><tail>',
].join("");
const UP = { ok: true, ms: 12, ts: Date.now() };

// repos: a raw string; health: an object. Both seed the canonical (cron-owned) keys.
// Writes land in `kv` (key -> value) and `kv.ttl` (key -> expirationTtl). seed: extra raw keys to read.
function env({ repos, health, kv = {}, seed = {}, getFails = false, assets } = {}) {
  const store = { ...seed };
  if (repos !== undefined) store.repos = repos;
  if (health !== undefined) store.health = JSON.stringify(health);
  kv.ttl = kv.ttl || {};
  return {
    COMMIT_SHA: "abc1234",
    ASSETS: { fetch: assets || (async () => new Response(PAGE, { headers: { "content-type": "text/html" } })) },
    REPOS: {
      get: async (key) => { if (getFails) throw new Error("kv down"); return key in store ? store[key] : kv[key] ?? null; },
      put: async (key, value, opts) => { kv[key] = value; kv.ttl[key] = opts?.expirationTtl; },
    },
  };
}
const ctx = () => { const jobs = []; return { jobs, waitUntil: (p) => jobs.push(p) }; };
async function withFetch(fake, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = fake;
  try { return await fn(); } finally { globalThis.fetch = real; }
}
async function render(e) {
  const res = await worker.fetch(new Request("https://colter.dev/"), e, ctx());
  return res.text();
}

test("repo text with $-replacement patterns is inserted literally", async () => {
  const description = "costs $' and $` and $$ more";
  const repos = JSON.stringify({ recent: [{ name: "a", private: true, description, pushed: new Date().toISOString(), sha: "abc", state: "success" }], featured: {} });
  const html = await render(env({ repos, health: { llm: UP, cp: UP } }));
  assert.ok(html.includes(`<p class="card__desc">${description}</p>`));
  assert.equal(html.split("<tail>").length - 1, 1);
});

test("SSR fills every slot the page exposes", async () => {
  const pushed = new Date(Date.now() - 3 * 3600e3).toISOString();
  const repos = JSON.stringify({ recent: [], featured: { emily: pushed, coco: pushed } });
  const html = await render(env({ repos, health: { llm: UP, cp: { ok: false, ms: 0, ts: Date.now() } } }));
  assert.match(html, /id="featured-emily-updated">updated 3h ago</);
  assert.match(html, /id="featured-coco-updated">updated 3h ago</);
  assert.match(html, /id="omniroute-status"[^>]*>.*up<\/span>/);
  assert.match(html, /id="colterplus-status"[^>]*>.*down<\/span>/);
  assert.match(html, /id="deploy-sha"[^>]*>abc1234</);
  assert.match(html, /id="edge-ms">\d+</);
});

test("page responses carry the header eggs, CSP and permissions policy", async () => {
  const res = await worker.fetch(new Request("https://colter.dev/"), env({ health: { llm: UP, cp: UP } }), ctx());
  for (const h of ["x-built-with", "x-hire-me", "content-security-policy", "permissions-policy"]) assert.ok(res.headers.get(h), h);
  assert.equal(res.headers.get("content-security-policy-report-only"), null, "CSP is enforced, not report-only");
  assert.match(res.headers.get("content-security-policy"), /script-src 'self' https:\/\/static\.cloudflareinsights\.com/);
  assert.equal((await worker.fetch(new Request("https://colter.dev/emily"), env(), ctx())).status, 200);
});

// health: any answer below 500 is "up"; 5xx and network errors are "down"
for (const [name, fake, ok] of [
  ["401 (service wants a key)", async () => new Response("{}", { status: 401 }), true],
  ["200", async () => new Response("ok"), true],
  ["503", async () => new Response("", { status: 503 }), false],
  ["network error", async () => { throw new TypeError("fetch failed"); }, false],
]) {
  test(`health check treats ${name} as ${ok ? "up" : "down"}`, async () => {
    const kv = {};
    const c = ctx();
    await withFetch(fake, async () => { await worker.scheduled({}, env({ kv }), c); await Promise.all(c.jobs); });
    const health = JSON.parse(kv.health);
    assert.equal(health.llm.ok, ok);
    assert.equal(health.cp.ok, ok);
  });
}

// build state: legacy statuses win; otherwise check runs decide; no data means no dot
const REPO = { name: "app", full_name: "o/app", default_branch: "main", html_url: "u", pushed_at: new Date().toISOString(), description: "d" };
function github({ status, runs }) {
  return async (url) => {
    const path = new URL(url).pathname;
    if (path === "/user/repos") return Response.json([REPO]);
    if (path.endsWith("/commits/main")) return Response.json({ sha: "1234567890" });
    if (path.endsWith("/status")) return Response.json(status);
    if (path.endsWith("/check-runs")) {
      if (runs === "forbidden") return Response.json({ message: "Resource not accessible by personal access token" }, { status: 403 });
      if (runs === "limited-secondary") return Response.json({ message: "You have exceeded a secondary rate limit." }, { status: 403, headers: { "x-ratelimit-remaining": "42" } });
      if (runs === "limited-429") return new Response("{}", { status: 429 });
      if (runs === "limited-403") return new Response("{}", { status: 403, headers: { "x-ratelimit-remaining": "0" } });
      if (runs === "server-error") return new Response("{}", { status: 502 });
      const pages = Array.isArray(runs[0]) ? runs : [runs];            // a list of pages, or one page
      const page = Number(new URL(url).searchParams.get("page") || 1);
      return Response.json({ total_count: pages.flat().length, check_runs: pages[page - 1] || [] });
    }
    return new Response("{}", { status: 404 });
  };
}
for (const [name, gh, expected] of [
  ["legacy status present", { status: { total_count: 1, state: "failure" }, runs: [] }, "failure"],
  ["Actions-only, all green", { status: { total_count: 0, state: "pending" }, runs: [{ status: "completed", conclusion: "success" }] }, "success"],
  ["Actions-only, one running", { status: { total_count: 0, state: "pending" }, runs: [{ status: "in_progress", conclusion: null }] }, "pending"],
  ["Actions-only, one failed", { status: { total_count: 0, state: "pending" }, runs: [{ status: "completed", conclusion: "failure" }] }, "failure"],
  ["no statuses and no runs", { status: { total_count: 0, state: "pending" }, runs: [] }, null],
  ["check-runs not permitted", { status: { total_count: 0, state: "pending" }, runs: "forbidden" }, null],
  ["more runs than the page cap can read, failure on the last page", { status: { total_count: 0, state: "pending" }, runs: Array.from({ length: 6 }, (_, i) => Array.from({ length: 100 }, () => ({ status: "completed", conclusion: i === 5 ? "failure" : "success" }))) }, null],
  ["a failure on page 2 of the check runs", { status: { total_count: 0, state: "pending" }, runs: [Array.from({ length: 100 }, () => ({ status: "completed", conclusion: "success" })), [{ status: "completed", conclusion: "failure" }]] }, "failure"],
]) {
  test(`build state: ${name}`, async () => {
    const kv = {};
    const c = ctx();
    const e = { ...env({ kv }), GITHUB_TOKEN: "t" };
    await withFetch(github(gh), async () => { await worker.scheduled({}, e, c); await Promise.all(c.jobs); });
    assert.equal(JSON.parse(kv.repos).recent[0].state, expected);
  });
}

// a throttled or failing GitHub must fail the whole batch so the previous cache survives
for (const runs of ["limited-429", "limited-403", "limited-secondary", "server-error"]) {
  test(`check-runs ${runs} keeps the previous cache`, async () => {
    const kv = {};
    const c = ctx();
    const e = { ...env({ kv, seed: { repos: '{"recent":[],"featured":{}}' } }), GITHUB_TOKEN: "t" };
    const gh = github({ status: { total_count: 0, state: "pending" }, runs });
    const seen = [];
    await withFetch(async (url) => { seen.push(new URL(url).pathname); return gh(url); }, async () => { await worker.scheduled({}, e, c); await Promise.all(c.jobs); });
    assert.ok(seen.some((p) => p.endsWith("/check-runs")), "the failing endpoint was reached");
    assert.equal(kv.repos, undefined, "the previous snapshot is not overwritten");
    assert.ok(kv.health, "the health check still runs");
  });
}

// ---- cache ownership, KV failure, asset handling, malformed data ----
const NOW = () => new Date().toISOString();
const reposJson = (recent = [], featured = {}) => JSON.stringify({ recent, featured });
const card = (name) => ({ name, private: true, description: "d", pushed: NOW(), sha: "abc", state: "success" });
// GitHub for the repo fixtures plus UP for the two health probes
const everything = (calls = []) => async (url) => {
  calls.push(url);
  return new URL(url).hostname === "api.github.com" ? github({ status: { total_count: 1, state: "success" }, runs: [] })(url) : new Response("ok");
};
const requestWith = (path, init) => new Request("https://colter.dev" + path, init);

test("a cold request fills only the :cold keys, never the cron-owned ones", async () => {
  const kv = {};
  const c = ctx();
  const e = { ...env({ kv }), GITHUB_TOKEN: "t" };
  await withFetch(everything(), async () => { await worker.fetch(requestWith("/"), e, c); await Promise.all(c.jobs); });
  assert.equal(kv.repos, undefined);
  assert.equal(kv.health, undefined);
  assert.ok(kv["repos:cold"] && kv["health:cold"]);
  assert.equal(kv.ttl["repos:cold"], 600);
  assert.equal(kv.ttl["health:cold"], 600);
});

test("the cron writes the canonical keys with the long TTL", async () => {
  const kv = {};
  const c = ctx();
  const e = { ...env({ kv }), GITHUB_TOKEN: "t" };
  await withFetch(everything(), async () => { await worker.scheduled({}, e, c); await Promise.all(c.jobs); });
  assert.equal(kv.ttl.repos, 7200);
  assert.equal(kv.ttl.health, 7200);
});

test("a warm :cold snapshot is rendered without calling GitHub", async () => {
  const calls = [];
  const e = { ...env({ seed: { "repos:cold": reposJson([card("fromcold")]), "health:cold": JSON.stringify({ llm: UP, cp: UP }) } }), GITHUB_TOKEN: "t" };
  const html = await withFetch(everything(calls), () => render(e));
  assert.match(html, /fromcold/);
  assert.equal(calls.length, 0);
});

test("a KV outage serves the page without any GitHub or probe traffic", async () => {
  const calls = [];
  const c = ctx();
  const e = { ...env({ getFails: true }), GITHUB_TOKEN: "t" };
  const res = await withFetch(everything(calls), () => worker.fetch(requestWith("/"), e, c));
  assert.equal(res.status, 200);
  assert.match(await res.text(), /id="deploy-sha"[^>]*>abc1234</);
  await Promise.all(c.jobs);
  assert.equal(calls.length, 0);
  assert.equal(c.jobs.length, 0);
});

test("rendered HTML drops the template's validators and never forwards the client's", async () => {
  let forwarded;
  const assets = async (req) => {
    forwarded = req.headers.get("if-none-match");
    return new Response(PAGE, { headers: { "content-type": "text/html", etag: '"tpl"', "last-modified": "Mon, 01 Jan 2024 00:00:00 GMT", "content-length": "5" } });
  };
  const res = await worker.fetch(requestWith("/", { headers: { "if-none-match": '"tpl"' } }), env({ assets, repos: reposJson([card("x")]), health: { llm: UP, cp: UP } }), ctx());
  assert.equal(forwarded, null);
  for (const h of ["etag", "last-modified", "content-length"]) assert.equal(res.headers.get(h), null, h);
  assert.equal(res.headers.get("cache-control"), "public, max-age=60");
});

test("a rejected ASSETS call returns an uncached 503", async () => {
  const assets = async () => { throw new Error("assets down"); };
  const res = await worker.fetch(requestWith("/"), env({ assets }), ctx());
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("cache-control"), "no-store");
});

test("a non-200 HTML answer from ASSETS passes through untouched", async () => {
  const kv = {};
  const c = ctx();
  const assets = async () => new Response("<html>bad</html>", { status: 503, headers: { "content-type": "text/html", "cache-control": "no-store" } });
  const res = await worker.fetch(requestWith("/"), env({ assets, kv }), c);
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(await res.text(), "<html>bad</html>");
  assert.equal(c.jobs.length, 0);
});

test("static assets and unknown paths pass through with their own status", async () => {
  const assets = async (req) => new URL(req.url).pathname === "/styles.css" ? new Response("a{}", { headers: { "content-type": "text/css", "cache-control": "max-age=999" } }) : new Response("nope", { status: 404 });
  const css = await worker.fetch(requestWith("/styles.css"), env({ assets }), ctx());
  assert.equal(css.headers.get("cache-control"), "max-age=999");
  assert.equal((await worker.fetch(requestWith("/missing"), env({ assets }), ctx())).status, 404);
});

test("an empty repository keeps its card and does not fail the batch", async () => {
  const kv = {};
  const c = ctx();
  const other = { ...REPO, name: "ok", full_name: "o/ok" };
  const empty = { ...REPO, name: "empty", full_name: "o/empty", pushed_at: new Date(Date.now() + 1000).toISOString() };
  const fake = async (url) => {
    const path = new URL(url).pathname;
    if (path === "/user/repos") return Response.json([empty, other]);
    if (path === "/repos/o/empty/commits/main") return Response.json({ message: "Git Repository is empty." }, { status: 409 });
    return github({ status: { total_count: 1, state: "success" }, runs: [] })(url);
  };
  await withFetch(fake, async () => { await worker.scheduled({}, { ...env({ kv }), GITHUB_TOKEN: "t" }, c); await Promise.all(c.jobs); });
  const recent = JSON.parse(kv.repos).recent;
  assert.deepEqual(recent.map((r) => [r.name, r.sha, r.state]), [["empty", "", null], ["ok", "1234567", "success"]]);
});

test("a malformed repo cache only costs the tracker, not the other slots", async () => {
  for (const repos of ["{", '{"recent":[null]}', '{"recent":"x"}']) {
    const html = await render(env({ repos, health: { llm: UP, cp: UP } }));
    assert.match(html, /id="deploy-sha"[^>]*>abc1234</, repos);
    assert.match(html, /id="omniroute-status"[^>]*>.*up<\/span>/, repos);
  }
});

test("the old bare-array cache format still renders", async () => {
  const html = await render(env({ repos: JSON.stringify([card("legacy")]), health: { llm: UP, cp: UP } }));
  assert.match(html, /legacy/);
});

test("lore pages are served by the Worker without touching ASSETS", async () => {
  let touched = 0;
  const assets = async () => { touched++; return new Response("x", { status: 404 }); };
  for (const [kind, title] of [["emily", "emily · colter.dev"], ["coco", "coco · colter.dev"]]) {
    const res = await worker.fetch(requestWith("/" + kind), env({ assets }), ctx());
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes(`<title>${title}</title>`));
    assert.ok(html.includes('href="/"'));
  }
  assert.equal(touched, 0);
});

test("the edge location comes from the request", async () => {
  const req = requestWith("/");
  Object.defineProperty(req, "cf", { value: { colo: "DFW" } });
  const html = await (await worker.fetch(req, env({ health: { llm: UP, cp: UP } }), ctx())).text();
  assert.match(html, /<span id="edge-colo">DFW<\/span>/);
});

test("the real index.html exposes every slot the Worker fills", async () => {
  const page = readFileSync(new URL("../../public/index.html", import.meta.url), "utf8");
  const assets = async () => new Response(page, { headers: { "content-type": "text/html" } });
  const pushed = new Date(Date.now() - 2 * 3600e3).toISOString();
  const html = await (await worker.fetch(requestWith("/"), env({ assets, repos: reposJson([card("tracked")], { emily: pushed, coco: pushed }), health: { llm: UP, cp: UP } }), ctx())).text();
  assert.match(html, /tracked/);
  assert.match(html, /id="featured-emily-updated">updated 2h ago</);
  assert.match(html, /id="featured-coco-updated">updated 2h ago</);
  assert.match(html, /id="omniroute-status"[^>]*>.*up<\/span>/);
  assert.match(html, /id="colterplus-status"[^>]*>.*up<\/span>/);
  assert.match(html, /id="deploy-sha"[^>]*>abc1234</);
  assert.match(html, /id="edge-ms">\d+</);
});

test("fonts get a week-long cache; other assets keep their own headers", async () => {
  const assets = async (req) => new Response("bytes", {
    headers: { "cache-control": "public, max-age=0, must-revalidate", etag: "\"x\"" },
  });
  const font = await worker.fetch(requestWith("/fonts/lexend-var.woff2"), env({ assets }), ctx());
  assert.equal(font.status, 200);
  assert.equal(font.headers.get("cache-control"), "public, max-age=604800");
  assert.equal(font.headers.get("etag"), "\"x\"");
  const css = await worker.fetch(requestWith("/styles.css"), env({ assets }), ctx());
  assert.equal(css.headers.get("cache-control"), "public, max-age=0, must-revalidate");
  const missing = await worker.fetch(requestWith("/fonts/nope.woff2"), env({ assets: async () => new Response("no", { status: 404 }) }), ctx());
  assert.equal(missing.status, 404);
  assert.notEqual(missing.headers.get("cache-control"), "public, max-age=604800");
});

test("an empty recent list keeps the template placeholder", async () => {
  const html = await render(env({ repos: JSON.stringify({ recent: [], featured: {} }), health: { llm: UP, cp: UP } }));
  assert.match(html, /<p class="recent-empty">none<\/p>/);
});

test("a repo with no pushed date reads as an em dash, not 1970", async () => {
  const html = await render(env({ repos: JSON.stringify({ recent: [{ ...card("undated"), pushed: null }, { ...card("junk"), pushed: "not a date" }], featured: {} }), health: { llm: UP, cp: UP } }));
  assert.equal((html.match(/<p class="card__updated">updated —/g) || []).length, 2);
  assert.doesNotMatch(html, /\d+w ago/);
});

test("featured dates survive 30 newer repos pushing them off the first page", async () => {
  const kv = {};
  const c = ctx();
  const page = [{ ...REPO, owner: { login: "o" } }];   // emily and coco are not on it
  const fake = async (url) => {
    const path = new URL(url).pathname;
    if (path === "/user/repos") return Response.json(page);
    if (path === "/repos/o/emily") return Response.json({ pushed_at: "2026-01-02T03:04:05Z" });
    if (path === "/repos/o/coco") return Response.json({ message: "Not Found" }, { status: 404 });
    return github({ status: { total_count: 1, state: "success" }, runs: [] })(url);
  };
  await withFetch(fake, async () => { await worker.scheduled({}, { ...env({ kv }), GITHUB_TOKEN: "t" }, c); await Promise.all(c.jobs); });
  assert.deepEqual(JSON.parse(kv.repos).featured, { emily: "2026-01-02T03:04:05Z" });
});

test("a failing featured lookup keeps the previous cache", async () => {
  const kv = {};
  const c = ctx();
  const fake = async (url) => {
    const path = new URL(url).pathname;
    if (path === "/user/repos") return Response.json([{ ...REPO, owner: { login: "o" } }]);
    if (path === "/repos/o/emily") return new Response("{}", { status: 502 });
    return github({ status: { total_count: 1, state: "success" }, runs: [] })(url);
  };
  await withFetch(fake, async () => { await worker.scheduled({}, { ...env({ kv }), GITHUB_TOKEN: "t" }, c); await Promise.all(c.jobs); });
  assert.equal(kv.repos, undefined);
});

// --- stale health snapshot ---------------------------------------------------------------------
const emptyRepos = JSON.stringify({ recent: [], featured: {} });
const minutesAgo = (m) => Date.now() - m * 60e3;

test("a fresh health snapshot shows up/down with its latency", async () => {
  const html = await render(env({ repos: emptyRepos, health: { llm: { ok: true, ms: 12, ts: minutesAgo(5) }, cp: UP } }));
  assert.match(html, /id="omniroute-status"[^>]*>.*up<\/span>/);
  assert.match(html, /id="omniroute-status" title="[^"]*· 12ms"/);
});

test("a snapshot older than three cron runs reads stale, with its age and last state in the tooltip", async () => {
  const html = await render(env({ repos: emptyRepos, health: { llm: { ok: true, ms: 12, ts: minutesAgo(125) }, cp: UP } }));
  assert.match(html, /id="omniroute-status"[^>]*>.*stale<\/span>/);
  assert.match(html, /id="omniroute-status" title="[^"]*last checked 2h ago \(up\)/);
  assert.match(html, /id="colterplus-status"[^>]*>.*up<\/span>/, "the other service stays fresh");
});

test("a stale snapshot never claims up or down", async () => {
  const html = await render(env({ repos: emptyRepos, health: { llm: { ok: false, ms: 0, ts: minutesAgo(90) }, cp: UP } }));
  const row = html.match(/<span class="row__status" id="omniroute-status"[\s\S]*?<\/span>/)[0];
  assert.doesNotMatch(row.replace(/title="[^"]*"/, ""), /\b(up|down)\b/);
});

test("a snapshot with no check time is stale, not trusted", async () => {
  const html = await render(env({ repos: emptyRepos, health: { llm: { ok: true, ms: 12 }, cp: UP } }));
  assert.match(html, /id="omniroute-status"[^>]*>.*stale<\/span>/);
});

// --- hardening batch: 404 page, CSP without inline styles, parallel reads -------------------------
const notFoundAssets = async () => new Response(null, { status: 404 });

test("a mistyped page address gets an HTML 404 with a way home", async () => {
  const res = await worker.fetch(new Request("https://colter.dev/nope"), env({ assets: notFoundAssets }), ctx());
  assert.equal(res.status, 404);
  assert.match(res.headers.get("content-type"), /text\/html/);
  const html = await res.text();
  assert.match(html, /href="\/">← back to colter\.dev/);
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.ok(res.headers.get("content-security-policy"));
});

test("guard: a missing file (path with an extension) keeps the bare asset 404", async () => {
  const res = await worker.fetch(new Request("https://colter.dev/missing.js"), env({ assets: notFoundAssets }), ctx());
  assert.equal(res.status, 404);
  assert.equal(await res.text(), "");
});

test("guard: a POST to an unknown path is not answered with the page", async () => {
  const res = await worker.fetch(new Request("https://colter.dev/nope", { method: "POST" }), env({ assets: notFoundAssets }), ctx());
  assert.equal(res.status, 404);
  assert.equal(await res.text(), "");
});

test("lore and 404 pages use the shared stylesheet, never an inline <style>", async () => {
  for (const path of ["/emily", "/coco", "/nope"]) {
    const html = await (await worker.fetch(new Request("https://colter.dev" + path), env({ assets: notFoundAssets }), ctx())).text();
    assert.match(html, /<link rel="stylesheet" href="\/lore\.css">/, path);
    assert.doesNotMatch(html, /<style|style="/, path);
  }
});

test("the CSP refuses inline styles", async () => {
  const res = await worker.fetch(new Request("https://colter.dev/"), env({ health: { llm: UP, cp: UP } }), ctx());
  const csp = res.headers.get("content-security-policy");
  assert.match(csp, /style-src 'self';/);
  assert.doesNotMatch(csp, /unsafe-inline/);
});

test("rendered pages carry no inline style attributes, whatever the build or health state", async () => {
  const states = ["success", "failure", "error", "pending", null];
  const recent = states.map((state, i) => ({ name: "r" + i, private: false, description: "d", pushed: new Date().toISOString(), sha: "abc", state }));
  const repos = JSON.stringify({ recent, featured: {} });
  for (const health of [{ llm: UP, cp: { ok: false, ms: 0, ts: Date.now() } }, { llm: { ok: true, ms: 1, ts: 1 }, cp: UP }, undefined]) {
    const c = ctx();
    const html = await withFetch(async () => new Response(""), async () => {
      const res = await worker.fetch(new Request("https://colter.dev/"), env({ repos, health }), c);
      await Promise.all(c.jobs);
      return res.text();
    });
    assert.doesNotMatch(html, /style="/);
  }
  const real = readFileSync(new URL("../../public/index.html", import.meta.url), "utf8");
  assert.doesNotMatch(real, /style="|<style/, "the real template has no inline styles");
});

test("each build state gets its own dot class on its repository card", async () => {
  const cases = { success: "dot--ok", failure: "dot--bad", error: "dot--bad", pending: "dot--warn", none: "dot--idle" };
  const recent = Object.keys(cases).map((state) => ({ name: state, private: false, description: "", pushed: new Date().toISOString(), sha: "abc", state: state === "none" ? null : state }));
  const html = await render(env({ repos: JSON.stringify({ recent, featured: {} }), health: { llm: UP, cp: UP } }));
  for (const [state, cls] of Object.entries(cases)) {
    assert.ok(html.includes(`<span class="card__meta" title="build: ${state}"><i class="dot ${cls}"></i>`), `${state} -> ${cls}`);
  }
});

test("the homepage starts its KV reads before the template fetch finishes", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const reads = [];
  const e = env({ health: { llm: UP, cp: UP }, repos: JSON.stringify({ recent: [], featured: {} }), assets: async () => { await gate; return new Response(PAGE, { headers: { "content-type": "text/html" } }); } });
  const get = e.REPOS.get;
  e.REPOS.get = async (key) => { reads.push(key); return get(key); };
  const pending = worker.fetch(new Request("https://colter.dev/"), e, ctx());
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(reads.sort(), ["health", "repos"], "both reads began while the template fetch was still pending");
  release();
  assert.equal((await pending).status, 200);
});

test("HEAD gets the page's status and headers without a body", async () => {
  for (const [path, status] of [["/nope", 404], ["/emily", 200]]) {
    const res = await worker.fetch(new Request("https://colter.dev" + path, { method: "HEAD" }), env({ assets: notFoundAssets }), ctx());
    assert.equal(res.status, status, path);
    assert.match(res.headers.get("content-type"), /text\/html/, path);
    assert.equal(res.body, null, path);
  }
});

test("an encoded dot counts as a file extension", async () => {
  const res = await worker.fetch(new Request("https://colter.dev/missing%2Ejs"), env({ assets: notFoundAssets }), ctx());
  assert.equal(res.status, 404);
  assert.equal(await res.text(), "");
});

test("unsupported methods and /index.html redirects spend no KV reads", async () => {
  const redirect = async () => new Response(null, { status: 307, headers: { location: "/" } });
  for (const [path, method, assets] of [["/", "POST", undefined], ["/", "OPTIONS", undefined], ["/index.html", "GET", redirect]]) {
    const reads = [];
    const e = env({ assets });
    e.REPOS.get = async (key) => { reads.push(key); return null; };
    await worker.fetch(new Request("https://colter.dev" + path, { method }), e, ctx());
    assert.deepEqual(reads, [], `${method} ${path}`);
  }
});

test("GET /index.html is still rendered when ASSETS serves it directly", async () => {
  const res = await worker.fetch(new Request("https://colter.dev/index.html"), env({ repos: JSON.stringify({ recent: [], featured: {} }), health: { llm: UP, cp: UP } }), ctx());
  assert.equal(res.status, 200);
  assert.match(await res.text(), /id="omniroute-status"[^>]*>.*up<\/span>/);
});
