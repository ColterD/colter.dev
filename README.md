# colter.dev

> Colter Dahlberg's personal hub — **Systems Engineering · AI · Open Source**. Live at [colter.dev](https://colter.dev).

A starfield-styled personal homepage built as a **Cloudflare Worker + Static Assets**: pinned featured projects, a live "Most Recently Updated" GitHub tracker rendered server-side at the edge, a command palette, five color themes, and a full accessibility/settings panel. Vanilla JS, no framework, no build step.

## Features

- ✨ **Starfield background** — white-star majority with rare royal-purple stars, slow drift, occasional comets (starts paused when the OS asks for reduced motion; user-toggleable)
- 📌 **Featured Projects** — `emily` + `coco` pinned with their taglines and last-push age (emily cites Morris 2023 + Feng 2025 in the footer)
- 🔄 **Most Recently Updated** — the owner's top-3 recently-*pushed* GitHub repos (private included), SSR'd by the Worker with build-status dot, commit SHA, and relative time; refreshed by cron every 10 min, graceful static fallback if GitHub is unreachable
- 🟢 **Service status** — OmniRoute and Colter+ are checked from the edge by the same cron; a row says "stale" once its check is over 30 minutes old
- ⌨️ **Command palette** — `⌘K` / `Ctrl+K` or the search button (bottom-left, for touch); searches services, projects, socials, actions, and live repo cards by name or group
- 🎨 **Five themes** — Regal (default, royal purple), Dracula, Nord, Catppuccin Macchiato, Tokyo Night — canonical palettes, WCAG-AA-checked
- ♿ **Display & accessibility panel** — animations switch, accent-star color, card opacity, per-type text size (Title/Tagline/Body), all persisted
- 🖼️ **OG/social card** — every share gets the starfield+comet card ([og.png](public/og.png), regenerated from [og.html](og.html))
- 🤖 **AI-discoverable** — [`llms.txt`](public/llms.txt) + markdown-friendly content
- 📱 **Installable** — web app manifest and home-screen icons
- 🔒 **No cookies or visitor profiles** (only Cloudflare's cookieless Web Analytics) — see [privacy.txt](public/privacy.txt); `security.txt` at `/.well-known/security.txt`
- 🥚 **Easter eggs** — `window.colter` in the console, hidden `/emily` + `/coco` pages (and a matching 404 page), HTTP header eggs, Konami code, tab-title play

## How it works

```text
request ──► Worker (run_worker_first)
              ├─ /emily, /coco ──► page built in the Worker
              ├─ ASSETS.fetch() serves static files from public/
              │      ├─ /fonts/* cached by the browser for a week
              │      └─ missing page ──► the Worker's 404 page
              └─ homepage only:
                   ├─ KV "repos"  ──► SSR cards (on a miss, ask GitHub and cache for 600s)
                   ├─ KV "health" ──► status rows (on a miss, show "checking…" and check in the background)
                   └─ stamps the edge location, render time and commit into the footer
cron */10 ──► repo list + service checks ──► KV (7200s TTL)
```

The cron owns the `repos` and `health` keys. A request that finds one missing writes only its short-lived `:cold` twin, so a slow request can't overwrite a newer cron snapshot.

Ranking uses GitHub's `pushed_at` (`sort=pushed`, re-ranked client-side) — `updated_at` does **not** track pushes reliably. `colter.dev`, `emily`, and `coco` are excluded (the site itself + the pinned Featured cards).

## Repo layout

```text
worker.js               Worker: SSR tracker + colo stamp + cron
wrangler.toml           Worker config (assets, KV binding, cron, custom domain)
public/                 Static assets (served as-is)
  index.html  styles.css  boot.js  main.js  ui.js  starfield.js  settings.js  command.js  eastereggs.js
  lore.css              Styles for the pages the Worker builds (/emily, /coco, 404); no inline styles anywhere
  og.png                Social card (generated from og.html)
  fonts/                Self-hosted Lexend
  favicon.ico  favicon.svg  apple-touch-icon.png  icon-192.png  icon-512.png  icon-maskable-*.png  manifest.webmanifest
  sitemap.xml  llms.txt  privacy.txt  robots.txt  humans.txt  .well-known/security.txt
og.html                 Source for regenerating public/og.png (1200×630)
scripts/tests/          worker.test.mjs (Worker) and frontend.test.mjs (browser scripts in node:vm, CSS and static-asset checks)
.github/workflows/      test.yml (runs the suite on every PR), semgrep.yml
deploy.sh               Test, then deploy with the commit SHA
docs/                   design-spec.md (original design), feature-ideas.md (researched backlog)
```

## Local development

```bash
cp .dev.vars.example .dev.vars    # add a GitHub token (see the file for least-privilege guidance)
npx wrangler dev
```

The tracker only needs a **fine-grained PAT, read-only** (Metadata + Contents + Commit statuses), scoped to the repos you want listed — never a classic full-`repo` token. Build dots for Actions-only repos come from check runs, which fine-grained PATs cannot read on private repos (GitHub App tokens only); public repos work without extra permissions.

## Tests

```bash
node --test scripts/tests/*.test.mjs
```

Covers the HTML injection contract, cache ownership and KV-failure behaviour, asset handling, health-check semantics and the stale-snapshot cue, build-state lookup, the 404 page and CSP, and the browser scripts (settings, command palette, starfield) and CSS contracts. `deploy.sh` runs the same suite first and refuses to deploy if it fails.

## Deploy

```bash
npx wrangler login      # interactive, from your own machine
./deploy.sh             # needs a clean tree; runs the tests, then deploys with the commit SHA (shown in the footer)
```

For CI/non-interactive deploys, prefer a **scoped `CLOUDFLARE_API_TOKEN`** (My Profile → API Tokens → "Edit Cloudflare Workers" template). `CLOUDFLARE_API_KEY` + `CLOUDFLARE_EMAIL` (the Global API Key) is a legacy option — avoid it where a scoped token will do.

CI on PRs: the test suite (`test.yml`), CodeQL (GitHub default setup) + Semgrep; CodeRabbit reviews on request only: comment `@coderabbitai review` on a PR (automatic review is off to save the free quota; see [.coderabbit.yaml](.coderabbit.yaml)). All review conversations must be resolved before squash-merge (branch-enforced).

## Fonts

Self-hosted [Lexend](https://www.lexend.com/) variable woff2 (OFL licensed).

## More ideas

The researched feature backlog lives in [docs/feature-ideas.md](docs/feature-ideas.md).

## Security headers

The Worker sends an enforced `Content-Security-Policy` header (no inline scripts are used) plus a `Permissions-Policy`. Styles come only from stylesheets (`style-src 'self'`), so don't add `style=""` attributes. The policy allows Cloudflare Web Analytics (`static.cloudflareinsights.com`, `cloudflareinsights.com`), which the edge injects. After changing it, check the browser console on the live page for violations.
