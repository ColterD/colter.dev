#!/usr/bin/env bash
# Deploy colter.dev with the current commit SHA injected as COMMIT_SHA
# (the Worker stamps it into the footer as the deploy link).
# Auth: scoped CLOUDFLARE_API_TOKEN preferred; legacy Global Key (CLOUDFLARE_API_KEY
# + CLOUDFLARE_EMAIL) also works. Or run `npx wrangler login` once and unset both.
set -euo pipefail
cd "$(dirname "$0")"

# Refuse dirty trees: the footer SHA must match the deployed content exactly.
# --porcelain catches uncommitted changes, --untracked-files=all catches untracked files even if
# git is configured to hide them. The assignment sits on its own line so a failing `git status`
# stops the script under `set -e` instead of looking like a clean tree.
changes="$(git status --porcelain=v1 --untracked-files=all)"
if [ -n "$changes" ]; then
  echo "ERROR: working tree has uncommitted/untracked changes — commit or stash first." >&2
  printf '%s\n' "$changes" >&2
  exit 1
fi

node --test scripts/tests/*.test.mjs >&2 || { echo "ERROR: Worker tests failed — not deploying." >&2; exit 1; }

SHA="$(git rev-parse --short HEAD)"
echo "deploying commit ${SHA}"
exec npx wrangler deploy --var "COMMIT_SHA:${SHA}"
