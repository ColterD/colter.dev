// colter.dev Worker — static Featured cards + a live "Most Recently Updated" tracker.
// Cron (~10 min) fetches the owner's 3 most-recently-pushed repos (excl. featured) via GitHub
// PAT, caches build-status/commit/updated in KV; the fetch handler SSRs them into index.html
// (under BEGIN_RECENT/END_RECENT) and stamps the Cloudflare edge colo. Static fallback if cold.
const FEATURED = ["emily", "coco"];                              // pinned cards; their pushed_at feeds "updated X ago"
const EXCLUDE = new Set(["colter.dev", ...FEATURED]);            // this site + the pinned (Featured) repos

const REPO_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4v16a1 1 0 0 0 1 1h15a1 1 0 0 0 1-1V7l-3-3H5a1 1 0 0 0-1 1Z"/><path d="M8 8h8 M8 12h8 M8 16h5"/></svg>';

const esc = (s) => (s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// Replace with a function so `$&`, `$'` and `$$` in third-party text are never expanded.
const swap = (html, re, text) => html.replace(re, () => text);
function relTime(iso) {
  // null or unparseable dates must not read as 1970 ("1,500 weeks ago")
  if (!iso || !Number.isFinite(Date.parse(iso))) return "—";
  const s = (Date.now() - new Date(iso)) / 1000;
  for (const [sec, u] of [[604800, "w"], [86400, "d"], [3600, "h"], [60, "m"]]) if (s >= sec) return Math.floor(s / sec) + u + " ago";
  return "just now";
}
// Dot colors are CSS classes (styles.css), so the CSP can refuse inline styles.
function stateClass(state) {
  return { success: "dot--ok", failure: "dot--bad", error: "dot--bad", pending: "dot--warn" }[state] || "dot--idle";
}

function renderCards(repos) {
  return repos.map((r) => {
    const desc = r.description || "—";
    const stateLabel = r.state || "none";
    const badge = r.private
      ? '<span class="badge" aria-label="private repository">private</span>'
      : `<a class="badge badge-link" href="${esc(r.url)}" target="_blank" rel="noopener">repo ↗</a>`;
    return `<article class="card${r.private ? " is-private" : ""}">
      <div class="card__head">
        <span class="card__icon" aria-hidden="true">${REPO_ICON}</span>
        <span class="card__title">${esc(r.name)}</span>
        <span class="card__meta" title="build: ${esc(stateLabel)}"><i class="dot ${stateClass(r.state)}"></i><code>${esc(r.sha || "—")}</code></span>
        ${badge}
      </div>
      <p class="card__desc">${esc(desc)}</p>
      <p class="card__updated">updated ${relTime(r.pushed)}</p>
    </article>`;
  }).join("");
}

async function gh(path, token, deadline) {
  // each call is capped at 8s; `deadline` (optional) caps a whole batch so a slow GitHub cannot stack timeouts
  const signal = deadline ? AbortSignal.any([AbortSignal.timeout(8000), deadline]) : AbortSignal.timeout(8000);
  const r = await fetch("https://api.github.com" + path, {
    headers: { Authorization: "Bearer " + token, "User-Agent": "colter.dev", Accept: "application/vnd.github+json" },
    signal,
  });
  if (!r.ok) {
    const err = new Error("GH " + r.status + " " + path);
    err.status = r.status;
    err.apiMessage = (await r.json().catch(() => null))?.message || "";
    // A 403 is "no access" only when GitHub says so. Rate limits (primary and secondary) also answer
    // 403, sometimes with no rate-limit headers, so every other 403 stays an error.
    err.noAccess = r.status === 403 && /not accessible|permission/i.test(err.apiMessage);
    throw err;
  }
  return r.json();
}
// Every check run for a commit (GitHub pages them 30 at a time by default; read 100 per page, at
// most 5 pages). Returns null when the cap leaves runs unread: a partial list could hide a failure.
async function checkRuns(fullName, sha, token, deadline) {
  const runs = [];
  let total = 0;
  for (let page = 1; page <= 5; page++) {
    const r = await gh(`/repos/${fullName}/commits/${sha}/check-runs?per_page=100&page=${page}`, token, deadline);
    const got = r.check_runs || [];
    runs.push(...got);
    total = r.total_count || 0;
    if (!got.length || runs.length >= total) break;
  }
  return runs.length >= total ? runs : null;
}
// Build state for one commit. The combined /status endpoint only knows legacy commit statuses
// and answers "pending" when there are none (Actions-only repos), so fall back to check runs.
async function buildState(fullName, sha, token, deadline) {
  const st = await gh(`/repos/${fullName}/commits/${sha}/status`, token, deadline);
  if (st && st.total_count) return st.state || null;
  let runs;
  try {
    runs = await checkRuns(fullName, sha, token, deadline);
  } catch (err) {
    // No access to check runs on this repo: show no dot. Anything else (rate limit, 5xx, timeout)
    // must fail the whole batch so the cron keeps the previous cache instead of overwriting it.
    if (err.status === 404 || err.noAccess) return null;
    throw err;
  }
  if (!runs?.length) return null;
  if (runs.some((c) => c.status !== "completed")) return "pending";
  return runs.every((c) => ["success", "neutral", "skipped"].includes(c.conclusion)) ? "success" : "failure";
}
async function buildRepos(env, deadline) {
  const token = env.GITHUB_TOKEN;
  if (!token) return null;
  // sort=pushed ranks by pushed_at (actual code changes). sort=updated ranks by updated_at,
  // which GitHub does NOT keep in sync with pushes (e.g. screenarr: pushed recently, updated_at
  // stuck weeks earlier) — that produced a stale-looking "Most Recently Updated" list.
  const all = await gh("/user/repos?sort=pushed&per_page=30&affiliation=owner", token, deadline);
  if (!Array.isArray(all)) return null;
  const top = all
    .filter((r) => !EXCLUDE.has(r.name))
    .sort((a, b) => new Date(b.pushed_at) - new Date(a.pushed_at)) // re-rank: don't trust list order
    .slice(0, 3);
  // featured (pinned) pushed dates come from the same page when they are on it...
  const featured = {};
  for (const r of all) if (FEATURED.includes(r.name)) featured[r.name] = r.pushed_at;
  // ...and from one direct lookup each when 30 newer repos push them off it (cron only, never per request)
  const owner = all.find((r) => r.owner && r.owner.login)?.owner.login;
  for (const name of FEATURED) {
    if (featured[name] || !owner) continue;
    const repo = await gh(`/repos/${owner}/${name}`, token, deadline).catch((err) => {
      if (err.status === 404) return null;   // renamed or deleted: the card just shows no date
      throw err;
    });
    if (repo && repo.pushed_at) featured[name] = repo.pushed_at;
  }
  const out = await Promise.all(top.map(async (r) => {
    const branch = r.default_branch || "main";
    // an empty repository answers 409 "Git Repository is empty.": show its card with no sha or build state
    const commit = await gh(`/repos/${r.full_name}/commits/${encodeURIComponent(branch)}`, token, deadline).catch((err) => {
      if (err.status === 409 && /empty/i.test(err.apiMessage)) return null;
      throw err;
    });
    const sha = commit && commit.sha ? commit.sha : "";
    const state = sha ? await buildState(r.full_name, sha, token, deadline) : null;
    return { name: r.name, full: r.full_name, private: !!r.private, url: r.html_url, description: r.description, pushed: r.pushed_at, sha: sha.slice(0, 7), state };
  }));
  return JSON.stringify({ recent: out, featured });
}

// --- service uptime (self-checks from the edge; llm /v1 is Access-bypassed) ---
const CHECKS = {
  llm: "https://llm.colter.dev/v1",
  cp: "https://colter.plus/",
};
const CHECK_TIMEOUT_MS = 8000;

async function checkUrl(url) {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), CHECK_TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { "User-Agent": "colter.dev status" } });
    r.body?.cancel(); // only the status matters; release the connection
    // any answer below 500 means the service is reachable (llm /v1 answers 401 without a key)
    return { ok: r.status < 500, ms: Date.now() - t0, ts: Date.now() };
  } catch {
    return { ok: false, ms: 0, ts: Date.now() };
  } finally {
    clearTimeout(timer);
  }
}
async function runHealth(env, ttl = 600, key = "health") {
  const [llm, cp] = await Promise.all([checkUrl(CHECKS.llm), checkUrl(CHECKS.cp)]);
  const health = { llm, cp };
  await env.REPOS.put(key, JSON.stringify(health), { expirationTtl: ttl });
  return health;
}

// --- KV cache ---
// The cron owns the canonical "repos" and "health" keys. A request that finds them missing fills the
// "<key>:cold" fallback instead, so a slow request can never overwrite a newer cron snapshot.
function parseRepos(raw) {
  try {
    const d = JSON.parse(raw);
    const data = Array.isArray(d) ? { recent: d } : d; // the old cache format was a bare array
    if (!data || !Array.isArray(data.recent) || !data.recent.every((r) => r && typeof r.name === "string")) return null;
    return { recent: data.recent, featured: data.featured && typeof data.featured === "object" ? data.featured : {} };
  } catch {
    return null;
  }
}
function parseHealth(raw) {
  try {
    const h = JSON.parse(raw);
    return h && typeof h === "object" ? h : null;
  } catch {
    return null;
  }
}
// ok:false means KV itself failed (not an empty or unusable key): callers must not start a rebuild.
async function readCache(env, key, parse) {
  try {
    for (const k of [key, key + ":cold"]) {
      const raw = await env.REPOS.get(k);
      const value = raw == null ? null : parse(raw);
      if (value) return { value, ok: true };
    }
    return { value: null, ok: true };
  } catch {
    return { value: null, ok: false };
  }
}
// The cron refreshes health every 10 minutes and the snapshot lives 2 hours, so a stopped cron would
// otherwise keep showing an old "up" or "down". Past three missed runs the row says "stale" instead.
const STALE_MS = 30 * 60e3;
const isStale = (s) => !s || !Number.isFinite(s.ts) || Date.now() - s.ts > STALE_MS;
function statusBadge(s) {
  if (!s) return '<i class="dot dot--idle"></i>checking…';
  if (isStale(s)) return '<i class="dot dot--warn"></i>stale';
  const dot = `<i class="dot ${s.ok ? "dot--ok" : "dot--bad"}"></i>`;
  return `${dot}${s.ok ? "up" : "down"}`;
}
function serviceStatus(id, name, s) {
  let note = "";
  if (s && isStale(s)) {
    const age = Number.isFinite(s.ts) ? relTime(new Date(s.ts).toISOString()) : "at an unknown time";
    note = ` · last checked ${age} (${s.ok ? "up" : "down"}); the refresh may have stopped`;
  } else if (s) note = " · " + s.ms + "ms";
  return `<span class="row__status" id="${id}" title="${name} health, checked from the edge${note}">${statusBadge(s)}</span>`;
}

// --- response headers ---
// Enforced CSP. The two cloudflareinsights hosts are Cloudflare Web Analytics, which the edge
// injects into pages; without them the browser blocks its beacon.
const CSP = "default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://llm.colter.dev https://cloudflareinsights.com; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'none'";
// HTTP header eggs — for exactly the people who read headers
function pageHeaders(headers) {
  headers.set("X-Built-With", "a coding agent that ships itself"); // X-Powered-By is stripped by the zone's remove_x-powered-by managed transform
  headers.set("X-Hire-Me", "hello@colter.dev");
  headers.set("Content-Security-Policy", CSP);
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=()");
  return headers;
}

function withoutValidators(req) {
  const headers = new Headers(req.headers);
  headers.delete("If-None-Match");
  headers.delete("If-Modified-Since");
  return new Request(req, { headers });
}

// --- hidden lore pages (easter eggs) ---
function infoPage({ title, line, body, refs = "", status = 200, cache = "public, max-age=3600" }, method) {
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title} · colter.dev</title><link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="stylesheet" href="/lore.css"></head><body><main><h1>${title}</h1><p class="line">${line}</p><p class="body">${body}</p>${refs}<a class="back" href="/">← back to colter.dev</a></main></body></html>`;
  return new Response(
    method === "HEAD" ? null : page,
    { status, headers: pageHeaders(new Headers({ "content-type": "text/html;charset=utf-8", "cache-control": cache })) },
  );
}
function lorePage(kind, method) {
  const lore = {
    emily: {
      title: "emily",
      line: "We're stuck at 'agentic.' Emily is what comes after.",
      body: "A research project pushing past Level-2.5 'agentic' AI toward autonomous, general, innovative systems — grounded in the levels-of-AI literature, not marketing.",
      refs: '<p class="refs">Morris et al. 2023, <a href="https://arxiv.org/abs/2311.02462" rel="noopener">Levels of AGI</a> · Feng et al. 2025, <a href="https://arxiv.org/abs/2506.12469" rel="noopener">Levels of Autonomy for AI Agents</a></p>',
    },
    coco: {
      title: "coco",
      line: "A coding agent that ships itself.",
      body: "A Rust coding-agent platform that self-hosts its own releases — its ops pipeline is its own first user.",
      refs: "",
    },
  }[kind];
  return infoPage(lore, method);
}
// A mistyped page address gets a real 404 with a way home. The rule: a GET or HEAD whose last path
// segment has no dot (encoded dots count) is a page; anything else (a missing script or image) keeps
// the bare asset 404.
const isRead = (req) => req.method === "GET" || req.method === "HEAD";
const notFoundPage = (method) => infoPage({ title: "404", line: "Nothing lives at this address.", body: "The page you asked for does not exist. The homepage does.", status: 404, cache: "public, max-age=60" }, method);
const wantsPage = (req, pathname) => isRead(req) && !/\.[^/]+$/.test(pathname.replace(/%2e/gi, "."));

export default {
  async fetch(req, env, ctx) {
    const t0 = Date.now();
    const url = new URL(req.url);
    if (url.pathname === "/emily" || url.pathname === "/coco") return lorePage(url.pathname.slice(1), req.method);
    // only a read of the homepage is rendered; other methods pass straight through ASSETS
    const isHome = (url.pathname === "/" || url.pathname === "/index.html") && isRead(req);
    // KV does not depend on the template: start both reads now so they overlap the ASSETS fetch.
    // readCache never rejects, so an early 503 below cannot leave an unhandled rejection behind.
    // Only "/" reads early: /index.html is normally redirected by ASSETS and would waste them.
    const early = isHome && url.pathname === "/";
    const repoRead = early ? readCache(env, "repos", parseRepos) : null;
    const healthRead = early ? readCache(env, "health", parseHealth) : null;
    let res;
    try {
      // The homepage is rewritten below, so ask for the full page: a client's If-None-Match would
      // otherwise get a 304 for the template while the rendered content has changed.
      res = await env.ASSETS.fetch(isHome ? withoutValidators(req) : req);
    } catch {
      return new Response("Service temporarily unavailable", { status: 503, headers: { "content-type": "text/plain;charset=utf-8", "cache-control": "no-store" } });
    }
    // Font files never change under the same name, but are not content-hashed: cache for a week
    // instead of the asset default (max-age=0, revalidate on every visit).
    if (url.pathname.startsWith("/fonts/") && (res.status === 200 || res.status === 304)) {
      res = new Response(res.body, res);
      res.headers.set("cache-control", "public, max-age=604800");
      return res;
    }
    if (res.status === 404 && wantsPage(req, url.pathname)) return notFoundPage(req.method);
    const ct = res.headers.get("content-type") || "";
    if (!isHome || res.status !== 200 || !ct.includes("text/html")) return res;

    // a KV read error must never 500 the page, and must never trigger a synchronous GitHub rebuild
    const cache = await (repoRead || readCache(env, "repos", parseRepos));
    let repos = cache.value;
    if (!repos && cache.ok) {
      let raw = null;
      try { raw = await buildRepos(env, AbortSignal.timeout(10000)); } catch { raw = null; } // one shared deadline for the whole build
      repos = raw ? parseRepos(raw) : null;
      // waitUntil: a floating put() can be cancelled once the response returns,
      // leaving the cache unfilled → every request re-fetches the GitHub API.
      if (repos) ctx.waitUntil(env.REPOS.put("repos:cold", raw, { expirationTtl: 600 }).catch(() => {}));
    }
    // Health checks NEVER block the render: on a KV miss the badges stay neutral
    // ("checking…") for this request while both checks fill KV in the background.
    const hc = await (healthRead || readCache(env, "health", parseHealth));
    const health = hc.value;
    if (!health && hc.ok) ctx.waitUntil(runHealth(env, 600, "health:cold").catch(() => {}));
    // clone before consuming: the fallback path needs an unread body
    const fallback = res.clone();
    try {
      let html = await res.text();
      if (repos) {
        // keep the markers in the SERVED html too, so the injection contract survives;
        // an empty list keeps the template's "No recent activity." line
        if (repos.recent.length) html = swap(html, /<!--BEGIN_RECENT-->[\s\S]*?<!--END_RECENT-->/, `<!--BEGIN_RECENT-->${renderCards(repos.recent)}<!--END_RECENT-->`);
        for (const name of FEATURED) {
          if (repos.featured[name]) html = swap(html, new RegExp(`<p class="card__updated" id="featured-${name}-updated">[^<]*<\\/p>`), `<p class="card__updated" id="featured-${name}-updated">updated ${relTime(repos.featured[name])}</p>`);
        }
      }
      const colo = (req.cf && req.cf.colo) ? req.cf.colo : null;
      if (colo) html = swap(html, /<span id="edge-colo">[^<]*<\/span>/, `<span id="edge-colo">${esc(colo)}</span>`);
      html = swap(html, /<span id="edge-ms">[^<]*<\/span>/, `<span id="edge-ms">${Date.now() - t0}</span>`);
      const sha = env.COMMIT_SHA ? String(env.COMMIT_SHA) : "";
      if (sha) {
        html = swap(html, /<a id="deploy-sha"[^>]*>[^<]*<\/a>/,
          `<a id="deploy-sha" class="edge-link" href="https://github.com/ColterD/colter.dev/commit/${esc(sha)}" target="_blank" rel="noopener">${esc(sha)}</a>`);
      }
      html = swap(html, /<span class="row__status" id="omniroute-status"[^>]*>[\s\S]*?<\/span>/, serviceStatus("omniroute-status", "OmniRoute", health && health.llm));
      html = swap(html, /<span class="row__status" id="colterplus-status"[^>]*>[\s\S]*?<\/span>/, serviceStatus("colterplus-status", "Colter+", health && health.cp));
      const headers = new Headers(res.headers);
      // these described the static template, not the rendered page
      for (const h of ["ETag", "Last-Modified", "Content-Length"]) headers.delete(h);
      headers.set("Cache-Control", "public, max-age=60");
      return new Response(html, { status: res.status, statusText: res.statusText, headers: pageHeaders(headers) });
    } catch {
      // degrade to the unmodified page — still carry the header eggs; keep the
      // original status so a 404/500 from assets isn't masked as 200
      return new Response(fallback.body, { status: fallback.status, statusText: fallback.statusText, headers: pageHeaders(new Headers(fallback.headers)) });
    }
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil((async () => {
      try {
        const data = await buildRepos(env);
        if (data) await env.REPOS.put("repos", data, { expirationTtl: 7200 });
      } catch (err) {
        // A failed cron (e.g. GitHub non-OK) must not reject silently inside waitUntil:
        // log it and keep the previous KV value; the next 10-min run retries.
        console.error("cron buildRepos failed:", err && err.message);
      }
      try {
        await runHealth(env, 7200);
      } catch (err) {
        console.error("cron health checks failed:", err && err.message);
      }
    })());
  },
};
