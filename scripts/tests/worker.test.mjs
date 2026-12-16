// Worker behaviour: HTML injection contract, health semantics, build-state lookup.
// Run: node --test scripts/tests/*.test.mjs   (no dependencies; fakes ASSETS, KV and GitHub)
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../../worker.js";

const PAGE = [
  '<main><!--BEGIN_RECENT--><p class="recent-empty">none</p><!--END_RECENT-->',
  '<p class="card__updated" id="featured-emily-updated">updated —</p>',
  '<p class="card__updated" id="featured-coco-updated">updated —</p>',
  '<span class="row__status" id="omniroute-status" title="x"><i class="dot"></i>checking…</span>',
  '<span class="row__status" id="colterplus-status" title="x"><i class="dot"></i>checking…</span>',
  '<span id="edge-colo">the edge</span><span id="edge-ms">—</span>',
  '<a id="deploy-sha" href="#">—</a></main><tail>',
].join("");
const UP = { ok: true, ms: 12, ts: 1 };

function env({ repos, health, kv = {} } = {}) {
  return {
    COMMIT_SHA: "abc1234",
    ASSETS: { fetch: async () => new Response(PAGE, { headers: { "content-type": "text/html" } }) },
    REPOS: {
      get: async (key) => (key === "repos" ? repos ?? null : health ?? null),
      put: async (key, value) => { kv[key] = value; },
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
  const html = await render(env({ repos, health: { llm: UP, cp: { ok: false, ms: 0, ts: 1 } } }));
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
    const e = { ...env({ kv }), GITHUB_TOKEN: "t" };
    await withFetch(github({ status: { total_count: 0, state: "pending" }, runs }), async () => { await worker.scheduled({}, e, c); await Promise.all(c.jobs); });
    assert.equal(kv.repos, undefined);
    assert.ok(kv.health, "the health check still runs");
  });
}
