# colter.dev

> Colter Dahlberg's personal hub — **Systems Engineering · AI · Open Source**. Live at [colter.dev](https://colter.dev).

A starfield-styled personal homepage built as a **Cloudflare Worker + Static Assets**: pinned featured projects, a live "Most Recently Updated" GitHub tracker rendered server-side at the edge, a command palette, five color themes, and a full accessibility/settings panel. Vanilla JS, no framework, no build step.

## Features

- ✨ **Starfield background** — white-star majority with rare royal-purple stars, slow drift, occasional comets (starts paused when the OS asks for reduced motion; user-toggleable)
- 📌 **Featured Projects** — `emily` + `coco` pinned with their taglines (emily cites Morris 2023 + Feng 2025 in the footer)
- 🔄 **Most Recently Updated** — the owner's top-3 recently-*pushed* GitHub repos (private included), SSR'd by the Worker with build-status dot, commit SHA, and relative time; refreshed by cron every 10 min, graceful static fallback if GitHub is unreachable
- ⌨️ **Command palette** — `⌘K` / `Ctrl+K` or the search button (bottom-left, for touch); fuzzy-searches services, projects, socials, actions, and live repo cards
- 🎨 **Five themes** — Regal (default, royal purple), Dracula, Nord, Catppuccin Macchiato, Tokyo Night — canonical palettes, WCAG-AA-checked
- ♿ **Display & accessibility panel** — animations toggle, accent-star color, card opacity, per-type text size (Title/Tagline/Body), all persisted
- 🖼️ **OG/social card** — every share gets the starfield+comet card ([og.png](public/og.png), regenerated from [og.html](og.html))
- 🤖 **AI-discoverable** — [`llms.txt`](public/llms.txt) + markdown-friendly content
- 🔒 **No cookies, no third-party tracking** — see [privacy.txt](public/privacy.txt); `security.txt` at `/.well-known/security.txt`
- 🥚 **Easter eggs** — `window.colter` in the console, hidden `/emily` + `/coco` pages, HTTP header eggs, Konami code, tab-title play

## How it works

```text
request ──► Worker (run_worker_first)
              ├─ ASSETS.fetch() serves static files from public/
              ├─ KV "repos" ──hit──► SSR cards into <!--BEGIN_RECENT-->…<!--END_RECENT-->
              │      └──miss──► fetch GitHub API (PAT) → render + cache (600s)
              └─ stamps request.cf.colo into the footer
cron */10 ──► rebuild repo list → KV (7200s TTL)
```

Ranking uses GitHub's `pushed_at` (`sort=pushed`, re-ranked client-side) — `updated_at` does **not** track pushes reliably. `colter.dev`, `emily`, and `coco` are excluded (the site itself + the pinned Featured cards).

## Repo layout

```text
worker.js               Worker: SSR tracker + colo stamp + cron
wrangler.toml           Worker config (assets, KV binding, cron, custom domain)
public/                 Static assets (served as-is)
  index.html  styles.css  boot.js  main.js  ui.js  starfield.js  settings.js  command.js  eastereggs.js
  lore.css              Styles for the pages the Worker builds (/emily, /coco, 404); no inline styles anywhere
  og.png                Social card (generated from og.html)
  favicon.ico  favicon.svg  apple-touch-icon.png  icon-192.png  icon-512.png  icon-maskable-*.png  manifest.webmanifest
  sitemap.xml  llms.txt  privacy.txt  robots.txt  humans.txt  .well-known/security.txt
og.html                 Source for regenerating public/og.png (1200×630)
scripts/tests/          worker.test.mjs (Worker) and frontend.test.mjs (browser scripts in node:vm, CSS and static-asset checks)
.github/workflows/      test.yml (runs the suite on every PR), semgrep.yml
docs/                   feature-ideas.md (researched backlog)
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
./deploy.sh             # deploys + injects the current commit SHA (shown in the site footer)
```

For CI/non-interactive deploys, prefer a **scoped `CLOUDFLARE_API_TOKEN`** (My Profile → API Tokens → "Edit Cloudflare Workers" template). `CLOUDFLARE_API_KEY` + `CLOUDFLARE_EMAIL` (the Global API Key) is a legacy option — avoid it where a scoped token will do.

CI on PRs: the test suite (`test.yml`), CodeQL (GitHub default setup) + Semgrep; CodeRabbit reviews on request only: comment `@coderabbitai review` on a PR (automatic review is off to save the free quota; see [.coderabbit.yaml](.coderabbit.yaml)). All review conversations must be resolved before squash-merge (branch-enforced).

## Fonts

Self-hosted [Lexend](https://www.lexend.com/) variable woff2 (OFL licensed).

## More ideas

The researched feature backlog lives in [docs/feature-ideas.md](docs/feature-ideas.md).

## Security headers

The Worker sends an enforced `Content-Security-Policy` header (no inline scripts are used) plus a `Permissions-Policy`. The policy allows Cloudflare Web Analytics (`static.cloudflareinsights.com`, `cloudflareinsights.com`), which the edge injects. After changing it, check the browser console on the live page for violations.
