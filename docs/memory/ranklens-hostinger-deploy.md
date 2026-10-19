---
name: ranklens-hostinger-deploy
description: How RankLens is hosted on Hostinger and how a deploy actually reaches the live site
metadata:
  node_type: memory
  type: project
  originSessionId: c75251fa-6a4b-4eeb-a69f-82a253b7d118
  modified: 2026-10-15T23:19:56.211Z
---

RankLens is live at `https://saddlebrown-horse-415982.hostingersite.com`, served by
`server/index.mjs` (plain ESM, no build step — the only build artefact is `dist/`).

**The thing that is easy to get wrong:** Hostinger detects an app's framework from the repo
at creation time and originally detected this one as **"Vite" — its FRONTEND type, which
builds `dist/` and serves static files with no Node process at all**. `server/index.mjs` was
deployed to the box but never ran, and the dashboard showed 0 MB memory. Fixed in commit
`d449e01` by adding `"main": "server/index.mjs"` to package.json, the conventional
"this package IS a server" signal, which pairs with the existing `start` script. So the app
type was changed from Vite/static to **Node**.

**Hostinger deploys from the branch `claude/github-repo-push-84767e`, NOT `main`.** Confirmed
in the Deployments → Settings screen 2026-09-15. Every push must go to BOTH (the established
workflow already does: merge --ff-only into main, then push main AND the branch), or the live
site silently stays behind while main looks correct.

Build settings, as configured: Framework preset **Other**, Node **22.x**, root `./`, build
command `npm run build`, package manager npm, entry file `server/index.mjs`, and **Output
directory deliberately EMPTY**. Do not fill Output directory in with `dist` — that is what tells
Hostinger to serve static files instead of running the Node entry, which is the original
"detected as Vite, server never runs" failure.

**A push to `claude/github-repo-push-84767e` DOES auto-deploy (observed 2026-09-25):** after
pushing commit `11d9e5b`, `/healthz` `startedAt` reset within ~2 minutes and the new routes
(`/__vault/tables`, `/api/gsc/fleet`) answered on the live site. To confirm a deploy, poll
`GET /healthz` (unauthenticated) and watch `startedAt` change.

**But a `startedAt` change is NOT proof the new build is live (2026-10-15):** after pushing the change-log merge, `startedAt`
changed within a minute, yet the new routes (`/api/settings/owner`, `/api/learn/changelog`) still served the SPA's index.html;
the real new build restarted again ~6 minutes later. Always confirm with something only the new commit has: a new route
answering JSON, a new field, or a new string in the live bundle (via the authed GET helper), not the restart alone.

The hPanel sidebar for this site is Dashboard /
**Deployments** / Environment variables / Runtime logs / … / Advanced → SSH Access. Use the
**Deployments** page to check or re-run a deploy. Hostinger **replaces the app directory on every deploy** — which is why
`RANKLENS_STATE_DIR` (default `~/ranklens-data`) must stay OUTSIDE the deploy tree, or the
vault is wiped each time. Runtime logs is where `[ranklens] vault dir <path>` prints.

SSH exists under Advanced → SSH Access but was still showing an **Enable** button as of
2026-09-15, so the SSH route is unavailable until it is turned on.

Required env vars (hPanel → Environment variables): `RANKLENS_PASSWORD_HASH`,
`RANKLENS_SESSION_SECRET`, `PUBLIC_BASE_URL`. The server refuses to boot without the first two.

Related: [[ranklens-project]]
