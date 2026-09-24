# RankLens companion

A tiny, **optional** local helper that lets RankLens verify your backlinks:

- **live-check** — fetches each linking page and confirms your link is still there (with its `rel` and anchor text), reading the page's HTTP status, `<meta robots>`, `X-Robots-Tag` and `<link rel=canonical>` along the way.
- **index-check** — asks a SERP provider (DataForSEO or Serper) whether a linking page is actually indexed by Google.

RankLens runs entirely in your browser, which can't fetch arbitrary third‑party pages (CORS) or hold your SERP API keys safely. The companion is a small localhost process that does that work for you and streams results back. **The app works without it** — verification simply stays unavailable until the companion is running and connected.

## Run it

Requires **Node 18+** (uses the built-in `fetch`). No install step — zero dependencies.

```bash
node companion/server.mjs
# or, if published / linked:
npx ranklens-companion
```

On startup it prints one line with a **session token**:

```
RankLens companion running on http://127.0.0.1:7878 — paste this token into RankLens: 3f9c…
```

In RankLens, open the Backlinks verification panel, make sure the companion URL is `http://127.0.0.1:7878` (the default), and **paste that token**. A fresh token is generated every time you start the companion.

### Flags

| Flag | Default | Purpose |
|---|---|---|
| `--port <n>` | `7878` | Port to listen on (loopback only). |
| `--origin <url>` | — | Add an allowed browser Origin (repeatable). The Vite dev server (`http://localhost:5173` and `http://127.0.0.1:5173`) is always allowed. Use this if you serve RankLens from a different origin. |

```bash
node companion/server.mjs --port 8000 --origin https://app.example.com
```

## Providers (index-check)

You supply provider credentials per job from RankLens; the companion never stores them.

- **DataForSEO** — `login` + `password`. Modes: `standard` (cheaper, task is queued then polled — a few seconds) or `live` (instant, pricier). Uses the Google Organic SERP endpoint with a `site:<url>` query.
- **Serper** — `apiKey`. One `site:<url>` search per page.

A page counts as *indexed* when an organic result URL normalizes to the page URL (same normalization the app uses: scheme dropped, `www.` stripped, tracking params removed).

Rough costs (for the estimate the companion returns before a run): DataForSEO standard ~$0.0006/query, live ~$0.002/query; Serper ~$0.001/query. live-check is free (direct fetches).

## Privacy & security

- **Loopback only.** The server binds `127.0.0.1`; it is never reachable from another machine.
- **Token required.** Every request needs `Authorization: Bearer <token>` — except `GET /v1/health`. The token is random per run and only printed to your terminal.
- **Host pinning.** The `Host` header must be `localhost`/`127.0.0.1`, which blocks DNS‑rebinding attacks.
- **Origin allowlist + Private Network Access.** Only allowlisted browser origins get CORS access; preflight answers `Access-Control-Allow-Private-Network`.
- **No secret logging.** Request URLs and bodies (which may carry SERP API keys) are never written to the log. The only secret printed is your own session token, on the startup line.
- **Politeness.** live-check honors `robots.txt` (for `*`/`Googlebot`) by default, spaces requests per host, and caps concurrency. If a page is blocked or errors, the result carries an `error` and never a false "link gone".
- **Untrusted pages stay untrusted.** Every page, robots.txt and sitemap fetch goes through `net.mjs`: no connection is made to a private, loopback, link‑local or otherwise reserved address (checked on the address actually connected to, after every redirect), one deadline covers the body as well as the headers, and bodies stop at a byte cap after decompression. HTML, robots rules and sitemaps are scanned in linear time, so a hostile page cannot stall the process. Set `RANKLENS_ALLOW_PRIVATE_FETCH=1` only to check a site on your own network on purpose.
- **Cancel means stop.** `DELETE /v1/jobs/:id` aborts a running job: no further paid calls are made. Results already returned stand.

## Why no dependencies?

HTML is scanned with plain regex/string operations instead of a DOM/HTML library. Backlink pages are ordinary server‑rendered HTML where `<a href>`, `<meta>` and `<link>` tags are literal in the markup, so a tolerant scan is enough and there's **no `npm install` step**. (If you ever needed full DOM fidelity, `linkedom` would be the drop‑in — but it isn't required and isn't bundled.)

## HTTP API

Base URL: `http://127.0.0.1:7878`.

### `GET /v1/health` (unauthenticated)

```json
{ "app": "ranklens-companion", "version": "0.1.0",
  "capabilities": ["live-check", "serp:dataforseo", "serp:serper"] }
```

### `POST /v1/jobs` (Bearer)

```jsonc
{
  "kind": "index-check",              // or "live-check"
  "items": [{ "id": "le_1", "pageUrl": "https://example.com/post", "targetUrls": ["https://you.com/"] }],
  "provider": { "name": "serper", "apiKey": "…" },   // index-check only
  "settings": { "location": "United States", "language": "en",
                "concurrency": 4, "perHostDelayMs": 1000, "timeoutMs": 15000, "respectRobots": true }
}
```

Returns immediately; the job runs in the background:

```json
{ "jobId": "…", "estimated": { "requests": 1, "usd": 0.001 } }
```

### `GET /v1/jobs/:id` (Bearer)

```json
{ "status": "running", "done": 3, "total": 10, "results": [ /* … */ ] }
```

`status` is `running` | `done` | `error` | `cancelled`. Poll until it is no longer `running`. Pass `?since=N` to receive only `results[N..]` (the response then carries `"since": N`) — a poller that already holds the first N results need not be sent them again. Result shapes:

- **IndexCheckResult** `{ id, pageUrl, checkedAt, status: "indexed"|"not_found"|"error", matchedUrl?, queriesUsed, error? }`
- **LiveCheckResult** `{ id, pageUrl, fetchedAt, httpStatus, redirectedTo?, metaRobots?, xRobotsTag?, robotsTxtBlocked?, canonical?, error?, links: [{ targetUrl, found, rel[], anchorText? }] }`

### `DELETE /v1/jobs/:id` (Bearer)

Stops the job — a running one is aborted before its next upstream call, so nothing further is spent — and forgets it. `{ "deleted": true, "aborted": true|false }`.
