# RankLens ⇄ LinkMap ⇄ Jev: direct API, no Claude in the middle (contract v1, 2026-10-06)

Both sessions build against THIS file: the RankLens session builds the server side, the LinkMap session builds the
worker. Change it here, by agreement, never only in code. The older plan (`PLAN-2026-09-25-linkmap-integration.md`)
and LinkMap's current MCP-child pull are superseded by this, for everything new.

## 1. Why and the shape

The user's call (2026-10-06): the apps talk to each other through their APIs. Claude stays only for planning and
approvals with the user, not for moving data.

| App | Runs | Reachable |
|---|---|---|
| RankLens | Hostinger (public HTTPS) | by anything holding a token |
| Jev (TypeSafe) | TypeSafe's cloud (public API) | by LinkMap, which holds `TYPESAFE_API_KEY` |
| LinkMap | the user's Mac, `127.0.0.1:8765` | by nothing outside the Mac; it is off when the Mac is |

Because RankLens cannot reach the Mac, **RankLens holds a job queue and LinkMap pulls jobs from it.**
- LinkMap reads what it needs from RankLens's read API, does the work (crawl, page model, InfraNodus method run
  locally, Jev judgments), and posts the result back.
- RankLens shows the results.
- When the Mac is off, jobs wait.

```
Jev (TypeSafe)  <-- judgments --  LinkMap (Mac)  -- poll jobs / read data / post results -->  RankLens (Hostinger)
```

- **Jev is called only from LinkMap.** Its prompts, thresholds and calibration live there; a second Jev setup in
  RankLens would drift.
- **The MCP stays** for Claude's conversations with the user. Nothing in this contract needs it.

## 2. Auth: integration tokens

- **Who creates them:** the user, in the app (Imports → API connections → "Integration tokens"). Creating or revoking
  is browser-only: require `sec-fetch-site: same-origin`, the same pattern as `server/apiKeys.mjs`. The MCP and
  tokens can never mint tokens.
- **The token:**
  - format `rl_` + 32 random bytes, base64url;
  - shown once at creation, stored **hashed** (sha256) in `STATE_DIR/secrets/integration-tokens.json` (0600),
    with `{id, name, scopes, createdAt, lastUsedAt, revokedAt}`.
- **Scopes:**
  - `read`: the §3 endpoints;
  - `jobs`: claim, heartbeat, complete and fail jobs (§4);
  - `results`: post results (§5).

  LinkMap's token gets all three. No scope writes the vault.
- **Sending it:** `Authorization: Bearer rl_…` on every `/api/v1/*` call.
- **Not accepted for `/api/v1/*`:** a session cookie. Browsers use the app's own routes.
- **Limits and errors:**
  - Rate limit per token: 120 requests a minute; 429 with `Retry-After`.
  - Unknown or revoked token: 401.
  - Missing scope: 403.
- **Never logged:** the token, or any client data in error messages.

## 3. Read API (`GET`, scope `read`)

**General rules**
- JSON throughout. Every response carries `{schemaVersion: 1, client: {id, name, domain}, asOf}`.
- Pages are canonical keys: the same `pageKey` / urlKey rules as `src/lib/rank/trackedPositions.ts` and the
  canonical page key in the 2026-09-25 plan §6.1. Redirected variants are folded in.
- Spam-quarantined referring domains are left out unless `includeSpam=1`.
- **Nothing here spends money.**

**Reuse, don't rewrite**
- The same functions sit behind the MCP tools in `mcp/tools/*.mjs`: `links_to_page`, `list_site_pages`,
  `list_tracked_keywords`, `placement_report`, `pr_syndication_report`, `competitor_positions`,
  `competitor_backlinks`, `what_it_takes`, `serp_snapshot`.
- The server reads the vault in-process (`createInProcessVault`, `server/placementMonitor.mjs`).
- The market store is `server/marketStore.mjs`.

| Endpoint | Returns |
|---|---|
| `/api/v1/clients` | every non-trashed client: id, name, domain, gscProperty?, schedules on/off |
| `/api/v1/clients/:id/pages` | site pages (url, urlKey, kind), service pages, which keywords target each page |
| `/api/v1/clients/:id/keywords` | tracked keywords: query, target page, location, device, tier, chosen competitors, latest organic and maps position |
| `/api/v1/clients/:id/links?page=` | inbound links to one page (or the site): source url/domain, anchor, rel, DR, first/last seen, tools, spam verdict |
| `/api/v1/clients/:id/placements?status=&since=` | Link Plan items and their kits: target page, anchor + type, vendor domain, price/costs, status, **article text** (the kit's copy, as stored), author, live URL, live version (the monitor's fetched copy: the link's surrounding block, rel, placement), verified/lost dates |
| `/api/v1/clients/:id/prs` | PR releases: version text (approved one marked), facts, syndication URLs + status |
| `/api/v1/clients/:id/serp?keyword=&kind=organic\|maps&from=&to=` | stored checks (good ones; suspect checks flagged), items with positions |
| `/api/v1/clients/:id/competitors` | organic / maps / both per keyword (what the Competitors page shows), with each competitor's link summary |
| `/api/v1/clients/:id/what-it-takes?keyword=` | the `what_it_takes` result. **RankLens is the one place that computes "links needed"** (the user's call, 2026-10-06; it answers LinkMap Q5/Q13). LinkMap reads it and does not compute its own. |

Sizes: lists are paged (`cursor`, `limit` ≤ 1000). Article and version text are capped at 200 KB each, with a
`truncated` flag.

## 4. The job queue (scope `jobs`)

**Storage:** server SQLite, a new table in `market.sqlite` (or its own file). Never the vault.

```
lm_job(
  id TEXT PRIMARY KEY,           -- ulid
  client TEXT NOT NULL,
  kind TEXT NOT NULL,            -- see kinds below
  subject TEXT NOT NULL,         -- JSON: what to score (ids, urls)
  dedupe_key TEXT UNIQUE,        -- e.g. "placement|<itemId>|draft|<sha of article>"
  status TEXT NOT NULL,          -- queued | claimed | done | failed | cancelled
  priority INTEGER DEFAULT 5,    -- 1 = first
  attempts INTEGER DEFAULT 0,
  created_at, claimed_at, lease_until, finished_at INTEGER,
  worker TEXT,                   -- the token's name
  error TEXT,
  result_id TEXT
)
```

**Kinds (v1)**

| kind | Enqueued when | LinkMap does |
|---|---|---|
| `score_placement` (`subject.stage = "draft"`) | a kit's article or anchor is saved or changed, or the user presses "Score with LinkMap" | value of the planned link to its target page, before buying (§5) |
| `score_placement` (`subject.stage = "live"`) | the monitor verifies the link live, or the live version changes | the same, from the published version |
| `score_page` | a keyword's target page is set or changed, the user presses it, or the page's competitors change | the page's entity gaps vs the top competitor pages and the linking articles, as a change list |
| `compare_options` | the user asks to compare 2–3 vendors / article types for one planned link | scores each option; ROI ranking |

**Endpoints**

| Endpoint | Does |
|---|---|
| `POST /api/v1/jobs/claim` `{kinds?, clients?, max ≤ 10}` | leases up to `max` queued jobs (priority, then oldest) for 10 minutes; returns them with their subject |
| `POST /api/v1/jobs/:id/heartbeat` | extends the lease 10 minutes |
| `POST /api/v1/jobs/:id/complete` `{result}` | stores the result (§5) and marks the job done, in one transaction |
| `POST /api/v1/jobs/:id/fail` `{error, retryable}` | retryable: back to queued with a backoff (5 min × attempts, max 3 attempts); otherwise failed |

**Queue rules**
- An expired lease returns the job to `queued`.
- A newer job with the same subject cancels an older queued one, so the latest article wins.
- **Enqueuing never spends.** Any paid step inside LinkMap (Jev, OpenAI, InfraNodus API) is LinkMap's to price and
  cap. It reports its cost in the result. A job that would spend over LinkMap's own ceiling fails with
  `retryable: false` and says why.

**The user's controls in RankLens**
- A per-client switch, "Send to LinkMap", OFF until the user turns it on. Nothing is queued for a client that's off.
- A queue panel showing queued, running, done and failed, with retry and cancel.
- MCP `request_linkmap_score` and `linkmap_results` for Claude, reading the same tables.

## 5. Results (scope `results`; posted via `complete`)

```
lm_result(id, job_id, client, kind, subject_key, scored_at, linkmap_version, payload JSON, cost_usd REAL)
```

**`payload` for `score_placement`** (all numbers 0–1 unless said otherwise)

```json
{
  "schemaVersion": 1,
  "value": 0.49,
  "factors": {
    "neighborhood": {"verdict": "on-topic|adjacent|off-topic", "score": 1.0, "by": "jev"},
    "anchorFit":    {"verdict": "yes|partial|no", "score": 0.7, "by": "jev"},
    "blockFit":     {"verdict": "relevant|weak|irrelevant", "score": 1.0, "by": "jev"},
    "placement":    {"where": "body|sidebar|footer", "score": 1.0},
    "follow":       {"rel": "dofollow|nofollow|ugc|sponsored", "score": 1.0},
    "entityOverlap":{"score": 0.62, "shared": ["ceramic coating", "Naples"], "missing": ["paint correction"]},
    "assertion":    {"statesWhatTheBusinessIs": true},
    "independence": {"network": "…", "countsAsNew": true}
  },
  "roi": {"valuePer100Usd": 0.31, "priceUsd": 160},
  "verdict": "buy|improve-first|skip",
  "reasons": ["plain-language lines"],
  "suggestions": [{"what": "anchor → partial: 'ceramic coating in Naples'", "why": "…"}],
  "estimate": true
}
```

**`payload` for `score_page`**

```json
{
  "schemaVersion": 1,
  "page": "https://…",
  "consensusType": "service|directory|blog|…",
  "entityGaps": [{"entity": "…", "inCompetitors": 3, "onPage": false}],
  "changes": [{"type": "section|mention|internal-link|title|h1|schema", "what": "…", "why": "…", "evidence": ["competitor url", "…"]}],
  "estimate": true
}
```

**Rules for results**
- Every number says where it came from. `"estimate": true` until "Did it work?" has calibrated the weights on real
  results (28/56/90 days).
- Results are **suggestions**. Nothing here edits a kit, a page or the Link Plan. The user applies a suggestion in
  the app.
- The factor values are LinkMap's method §6.5/§8.4. LinkMap owns the formula; RankLens only stores and shows it.

**Where RankLens shows results**
- The kit sheet: a "LinkMap score" section with the value, ROI, factors, reasons and suggestions, and a "Score again"
  button.
- The Link Plan: a value / ROI column.
- Rank Tracker → keyword → target page: "Page changes" from `score_page`.

## 6. Ground rules (both sides)

- **Privacy:** client data stays between these apps. No client data in git (LinkMap's privacy test). No page text
  leaves the Mac except to a provider on a priced, capped action.
- **Hard bans:** no disavow, anywhere; the agency name never in client-facing text. Results that suggest copy are
  checked by RankLens's existing guards (`server/vaultGuards.mjs`) before display.
- **Testing:**
  - RankLens tests the API and queue on a throwaway server: tokens, scopes, the lease expiry race, dedupe/cancel,
    complete-in-one-transaction, rate limits, 401/403.
  - LinkMap tests its worker against a fake RankLens. One end-to-end run on throwaway data before any live client.
- **Order:**
  1. RankLens ships tokens, reads and the queue (with the switch OFF).
  2. LinkMap ships the worker.
  3. An end-to-end test on throwaway data.
  4. The user switches SFSC on.
  5. Jev's SFSC re-test must have passed before LinkMap posts Jev-based verdicts for a live client. Until then, the
     worker posts only the non-Jev factors, marked "Jev not run".

## 7. Agreed shapes (v1.1, 2026-10-06; RankLens and LinkMap sessions)

The sections above left these open. Both sides build to them. Change them here.

**Lists and errors**
- Every list response: `{schemaVersion: 1, client: {id, name, domain}, asOf, items: [...], nextCursor: string | null}`, taking
  `?cursor=&limit=` (limit ≤ 1000). `GET /api/v1/clients` is the same without `client`. Single-object endpoints
  (`what-it-takes`) return the object with `schemaVersion`, `client`, `asOf` beside it.
- Errors: `{ok: false, code, message?}`. Codes in use: `unauthenticated` (401), `missing-scope` (403), `rate-limited` (429,
  with `Retry-After`), `not-found` (404), `bad-request` (400), `lease_lost` (409), `server-error` (500). A worker that gets
  401 or 403 backs off 15 minutes; a 429 follows `Retry-After`.
- `GET /api/v1/me` (any valid token): `{ok, schemaVersion, token: {name, scopes}}`. For a worker to prove its token.

**Queue**
- `POST /api/v1/jobs/claim` `{kinds?, clients?, max}` → `{jobs: [{id, client, kind, subject, attempts, leaseUntil}]}`
  (`leaseUntil` in ms since 1970).
- `POST /api/v1/jobs/:id/heartbeat` → `{leaseUntil}`.
- `POST /api/v1/jobs/:id/complete` `{result: <§5 payload>, costUsd: number, linkmapVersion: string, subjectKey?: string}` →
  `{ok: true, resultId}`. The payload stays pure §5; cost and version sit beside it.
- `POST /api/v1/jobs/:id/fail` `{error: string, retryable: boolean}` (plain text, no client data).
- A lost lease (expired and re-claimed by another worker, or cancelled) is 409 `lease_lost` on heartbeat, complete and fail; an
  unknown job is 404.
- Subjects: `score_placement` `{itemId, stage: "draft" | "live"}`; `score_page` `{pageUrl, keyword?}`; `compare_options`
  `{itemId, options: [{label, vendorDomain?, articleType?, anchor?, priceUsd?, articleText?}]}`.
- "The same subject" (for cancel-the-older) is kind + client + (`itemId` + `stage`) or (`pageUrl`).

**Read API additions**
- `/placements?itemId=<id>` returns that one item. Each placement item: `{itemId, status, month, targetPage, anchor,
  anchorType, vendorDomain, priceUsd, fees, rel, liveUrl, articleText, articleSha, truncated, liveVersion, verifiedAt, lostAt}`;
  `liveVersion` is `{capturedAt, href, anchor, rel, block, placement, copyText, truncated}` or null. `block` is the sentence or
  block around the link as the monitor read it. `placement` (body | sidebar | footer) is not recorded by the monitor today, so it
  is `null` until it is; LinkMap judges it from the page. `articleSha` is the sha256 of the kit's article text (the dedupe key).
- `/pages?url=<page>` returns one page (site-page record, service page, the keywords that target it); `/links?page=<canonical key>`
  is already in §3.

**Read API: as built (2026-10-06, `server/v1Read.mjs`)**
- `what-it-takes` returns `{ok, schemaVersion, client: {id, name, domain}, asOf, result: {...}}`. The `what_it_takes` result sits
  under `result` because it has its own `client` (the client's site measured against the competitors: `result.client.position`,
  `.mapsPosition`, `.pageDomains` ...). It is the same computation as the MCP tool (`computeWhatItTakes`). 404 `not-ready` with a
  plain reason when the keyword has no competitors chosen or no Google check yet; 400 without `keyword`.
- `pages?url=` returns `{..., item}` (one page) instead of `items`; 404 when the page is not in the inventory. A differently
  written address (www, trailing slash, case) folds to the same page.
- `links?page=` takes a canonical key (`host/path`) or a URL. Items: `{sourceUrl (null when only the domain is known),
  sourceDomain, targetPage (canonical key), anchor, rel: dofollow|nofollow|ugc|sponsored, dr, firstSeen, lastSeen, linkLive,
  tools: [gsc|ahrefs|semrush|mangools|dataforseo], spam: {quarantined, reason?}, sourceKind: "web2" | null}`; `includeSpam=1` shows quarantined ones, marked.
  `sourceKind` (v1.7, 2026-10-08) is `"web2"` when the linking page's host is a **user subdomain of a blog-hosting platform** (`acme.blogspot.com`, `x.wordpress.com`, `x.weebly.com`,
  `x.wixsite.com`, `x.tumblr.com`, `x.thezenweb.com`, `x.blogzet.com`, `x.ezblogz.com`, `x.blogminds.com`, and the other hosts RankLens lists in `src/lib/backlinks/web2Hosts.ts`), else `null`.
  The host is the linking page's own address when RankLens knows it (a domain-only row from Search Console is judged on its domain alone). **It is not a spam flag**: nothing is quarantined
  because of it, `spam` is unchanged and link counts do not change; LinkMap decides what a Web 2.0 link is worth. The platform's own site (`blogspot.com`, `www.wordpress.com`) is `null`.
- `clients` items: `{id, name, domain, gscProperty?, schedules: {rank, maps, competitorPulls, sendToLinkmap}}`.
- `serp?keyword=` lists every check of that keyword with set-aside (suspect) ones flagged (`suspect: true, suspectReason`);
  without a keyword, good checks only.
- `competitors` items per list (`both`, `organicOnly`, `mapsOnly`): `{name, domain, where, bestOrganic, bestMaps, keywords: [{keyword,
  organic, maps}], links: {referringDomains, links, dofollowShare, imports} | null}`; `you` is the client's own positions.
- `placements` `priceUsd` is null when the item's currency is not USD (then `price` and `currency` are given).
- The `read` scope only. Nothing here spends or writes; there is no write route.

**Queue: as built (2026-10-06, `server/lmQueue.mjs`, `server/lmApi.mjs`, `server/lmEnqueue.mjs`)**
- `claim` returns each job as `{id, client, kind, subject, attempts, leaseUntil, lease}`. Send `lease` back as `lease` in the body of
  heartbeat, complete and fail: it proves the lease, so a worker whose lease expired and was taken by another claim gets 409
  `lease_lost` even when both carry the same token name. Without `lease`, the token's name is matched (fallback).
- `complete` needs BOTH scopes, `jobs` and `results` (403 `missing-scope` naming `results` otherwise). A result that fails the shape
  check is 400 and changes nothing: the job stays leased, so the worker can fix it and complete again. Completing twice with the
  same lease returns the same `resultId` and stores nothing new.
- A job's lease is 10 minutes; an expired lease returns the job to queued on the next claim; a third expiry fails it. `fail` with
  `retryable` waits 5 minutes × attempts before the job can be claimed again, at most 3 attempts, then it is failed.
- `claim` never hands out a job of a client whose "Send to LinkMap" switch is off, even one queued before it was switched off.
- Subject keys (the same subject cancels the older queued job): `score_placement|client|itemId|stage`, `score_page|client|pageUrl|keyword`,
  `compare_options|client|itemId`. Dedupe keys are made from content (the article's hash, the live version's id and hash; for pages
  the page, keyword and chosen competitors), so scanning the same state twice queues nothing twice.
- What queues a job (only while the switch is on, and only for records changed after it was switched on): a kit's article or anchor
  saved (`score_placement` draft); a link verified live or its live version changed (`score_placement` live; "live" means Link Plan
  status `live` or `verified`); a keyword's target page set or its chosen competitors changed (`score_page`). The user's buttons queue
  one record on demand (priority 2). A scan runs every 5 minutes.
- Result validation (`complete`): `schemaVersion` 1, ≤ 256 KB; `score_placement`: `value` a number or null, `verdict` one of
  buy / improve-first / skip / null, `reasons` a list of text, `suggestions` a list of `{what, why}`; `score_page`: `changes` a list of
  `{type, what, why, evidence}`; `compare_options`: `options` and `ranking` lists. Extra fields are kept and ignored.

**Results: as shown (2026-10-06)**
- RankLens stores each result as posted and, before it displays any text from it (app or MCP), replaces whole any string that breaks a hard
  rule (the agency's name, or disavow), counting them as `withheld`. LinkMap need not do anything about this.
- The kit sheet shows the live-stage score once the item's status is `live` or `verified`, the draft-stage score before; the Link Plan column
  shows the newest of the item's stages. "estimate" is shown while `estimate` is true (always, until "Did it work?" has calibrated the weights),
  "Jev not run" when `jev.run` is false, "upper bound" (≤) when `upperBound` is true, and no verdict when `verdict` is null.
- `score_page` results show under Rank Tracker → the keyword → "Page changes": the `consensusType`, each change (`type`, `what`, `why`,
  `evidence` URLs), and the entity gaps with `onPage: false`.

**Review fixes (v1.2, 2026-10-06; REVIEW-2026-10-06-linkmap-api.md)**
- **Content hash, so a stale score can be told.** Each job carries `contentHash`: a short hash of what the score is about (draft: the
  article, the anchor and the target page; live: the live version's text, link and rel; page: the chosen competitors). `claim` returns it on
  each job; `complete` may echo it back as `contentHash` (send the job's value; if you omit it RankLens uses the job's). Every stored result
  carries it, and RankLens compares it with the record's CURRENT hash: a result whose hash differs is shown "out of date", and when an earlier
  result matches the current content again (an edit reverted) that one is shown. Responses of `/api/linkmap/result(s)` add `stale: true|false|null`
  (null: no hash on either side) and `currentContentHash`.
- **Edits and the queue.** A job for content the queue already holds (the dedupe key) is no longer a no-op: it still cancels the subject's OTHER
  queued jobs (so the latest content wins), and a cancelled job for the same content is queued again.
- **Result validation is stricter** (400, the job stays leased, post again): numbers must be numbers or null (`value`, `roi.valuePer100Usd`,
  `roi.priceUsd`, `factors.*.score`, `entityGaps[].inCompetitors`), `factors` an object of objects, `suggestions[]` `{what: string, why?: string}`,
  `changes[]` `{what: string, why?: string, type?: string, evidence?: string[]}`, `reasons` a list of strings, `jev.run` / `estimate` /
  `upperBound` booleans.
- **Guard.** Besides every string value, RankLens guards object KEYS (factor names), job `error` text and `linkmapVersion` before any display. Use
  the factor names exactly as in §5.
- **Worker identity.** A job is owned by the TOKEN (its id), not its name: two tokens with the same name cannot act on each other's jobs even
  without `lease`. Send `lease` anyway.
- A malformed percent-escape in a URL path is 400 `bad-request`. A rate-limit refusal below (429) is passed on as 429 with `Retry-After`, not a 500.
- `score_page` subjects are matched by the page's canonical key (www, trailing slash, case, fragment folded): variants replace each other.

**Jev gate (until Jev's SFSC re-test has passed)**
- LinkMap posts a normal `score_placement` payload with `"jev": {"run": false}`. Each Jev factor is
  `{"verdict": null, "score": null, "by": "jev", "notRun": true}`; the top-level `verdict` is `null`; `value` and `roi` carry
  `"upperBound": true`. RankLens shows "Jev not run" and labels the numbers "upper bound".

**`compare_options` payload**: `{schemaVersion: 1, options: [{label, rank, payload: <score_placement payload>}], ranking: [labels in ROI order], estimate: true}`.

**Where checks are run from (Local phase L0, 2026-10-06; `docs/LOCAL-AND-AI-PLAN.md`).** Read-only additions, all optional (absent on
data from before 2026-10-06):
- `clients` items gain `homePoint` when the client has a shop pin: `{lat, lng, title?, address?, cid?, placeId?, source: "gbp" | "manual",
  confirmed: boolean, confirmedAt?: iso}`. Checks run from it only when `confirmed` is true (the USER confirms it in the app); an
  unconfirmed pin is a suggestion.
- `keywords` items gain `checkFrom` (what was set on the keyword, or null: the automatic rule) and `checkedFrom` (where the newest good
  organic check really ran from: `{kind: "home" | "point" | "city" | "city-center", label, lat?, lng?}`). `city-center` is the middle of
  the city, not an exact spot.
- `serp` items gain the proof of how each check was run: `checkUrl` (DataForSEO's Google link for the same search), `checkedFrom` (as
  above), `askedLocation` (what we sent: `{locationCoordinate? | locationCode? | locationName?, searchPlaces?}`), `usedLocation` (where
  DataForSEO says it ran: `{locationCode?, languageCode?, seDomain?}`), `resultsCount` (results Google reported), `seDomain`. A check that
  ran from another place than the one asked is `suspect: true` with that reason, never shown as the latest. Map items (`kind=maps`)
  carry `lat` and `lng` per business.
- A change of where a keyword is checked from is one change-log event of kind `origin-change`; no moves are read across it.

**Business profiles (Local phase L1, 2026-10-06; `docs/LOCAL-AND-AI-PLAN.md`).** Read-only, scope `read`, spends nothing.
`GET /api/v1/clients/:id/gbp` returns `{schemaVersion, client, asOf, tracking: {on, reviews, posts, backfill}, checkedAt, hasPaid, rows, fixes}`:
- `rows`: the client (`isYou: true`) and its main competitors (the businesses in BOTH the organic and map top 10, then the map pack's top
  few), at most 10. Each: `{cid, name, domain, address, primaryCategory, categories[], rating, reviews, photos, claimed, hoursPerWeek,
  openDays, mapKeywords, bestMaps, source: "maps" | "profile", asOf?}` from the stored map checks (free); with GBP tracking on and read,
  also `reviews30, reviews90, replyRate, medianReplyHours, unanswered, posts30, lastPostAt, topics: [{topic, count}]`. A number the data
  doesn't have is absent, never zero.
- `fixes`: plain, ordered "what to fix" items `{id, severity: "high" | "normal", text, evidence[], source: "maps check" | "tracking"}`.
- Review topics (`topics`, Google's own `place_topics`) and each competitor's categories are content ideas for LinkMap.
- Changes (a category added, hours, rating drop, new post, a review burst) are change-log events of kind `gbp_*` under `/serp`-adjacent
  `GET /api/v1/clients/:id/gbp/changes?from=&to=` → `{items: [{id, at, day, kind, severity, who, summary}], nextCursor}`.

**The local map grid (Local phase L2, 2026-10-07; `docs/LOCAL-AND-AI-PLAN.md`).** Read-only, scope `read`, spends nothing.
`GET /api/v1/clients/:id/grid[?keyword=]` returns `{schemaVersion, client, asOf, home: {lat, lng, confirmed}, config: {size, spacingMiles, zoom, weekly: [keyword]},
items: [scan], nextCursor}`. A scan: `{id, keyword, startedAt, finishedAt, status: "running" | "done" | "partial" | "failed", size, spacingMiles, zoom, costUsd,
metrics: {points, avgRank, avgTotalRank, shareTop3, foundAt}, change?: {shareTop3, avgTotalRank}}`: the client's four numbers (average rank over the points where it was found;
average total rank with "not found" counting as 21; the percentage of points where it is 1–3; the percentage of points where it is found), and the change since the scan before.
A scan that is `running` also carries `progress: {pointsAnswered, pointsFailed, pointsInGrid, elapsedSeconds}` (each point is saved the moment its answer arrives, so progress moves while it runs; a scan survives a server restart). With `?keyword=` the newest scan also carries `points: [{row, col, lat, lng, rank | null}]` (row 0 is the northern edge) and `leaders: [{name, domain, cid, shareTop3, avgTotalRank, foundAt}]`:
who owns the map. A point whose check failed is left out of every number.

**Every shop in the area (Local phase L3, 2026-10-07; `docs/LOCAL-AND-AI-PLAN.md`).** Read-only, scope `read`, spends nothing.
`GET /api/v1/clients/:id/area[?newOnly=1]` returns `{schemaVersion, client, asOf, tracking: {on, radiusKm}, lastPullAt, firstPullAt, items: [shop], nextCursor}`; a shop: `{cid, title, category,
categories[], rating, reviews, claimed, domain, address, km (from the shop), mapKeywords (keywords on which it is in the map top 10), bestMaps, isNew (first seen after the first pull,
within 60 days), watched (on the client's competitor list), firstSeen, lastSeen}`. Empty until the client's "All shops nearby" switch has been on for one monthly pull.

**Search volume per city (Local phase D, 2026-10-07; `docs/LOCAL-AND-AI-PLAN.md`).** Read-only, scope `read`, spends nothing.
`GET /api/v1/clients/:id/volumes` returns `{schemaVersion, client, asOf, tracking: {on}, lastAt, items: [{keyword, place (the keyword's own city, "Naples,Florida,United States": the same keyword in two cities is two items; null on numbers read before 2026-10-08), searchesPerMonth, cpc, area, areaLevel: "city" | "county" | "state", worthPerMonthAtRank1, fetchedAt}]}`.
`area` is the place the number is for ("Naples"): when a small city has no number, the county and then the state are used and `areaLevel` says so; a keyword with no number at all has
`searchesPerMonth: null`. `worthPerMonthAtRank1` is an ESTIMATE in dollars: searches × 28% (the typical share of clicks at #1) × the Google Ads CPC; it orders keywords by value and is not a
revenue forecast. Empty until the client's "Keyword volumes" switch has been on and its first task has been answered (1-3 hours).

**GSC-derived reads (Keyword Map snapshot).** Not in v1. A passthrough that runs the MCP tools inside the server would load the
whole vault into the production server's memory (the reason the vault was shrunk), so it is not built. Real endpoints for those
reads, from the server's own stores, are a follow-up (v1.2). Until then LinkMap keeps its MCP-child pull for them.

## 8. Decisions (v1.3, 2026-10-06): turning results into work the operator approves

RankLens turns each suggestion (`score_placement`) and page change (`score_page`) into a **decision**. Nothing changes without the
operator's click (or a dryRun-first MCP call): "Apply" changes the kit and the Link Plan item, "Add to Work Plan" creates a
work item, "Dismiss" hides it for good. One set of rules (`src/lib/linkmap/decisions.ts`) serves the app and the MCP.

**One additive field LinkMap may send** on a suggestion, so RankLens need not read prose (optional; absent is fine):

```json
{"what": "anchor → partial: 'ceramic coating in Naples'", "why": "…", "apply": [{"field": "anchorType", "value": "partial"}, {"field": "anchorText", "value": "ceramic coating in Naples"}]}
```

`field` is `anchorText`, `anchorType` (branded | partial | exact | naked | generic) or `targetPage` (an address). Anything else is
ignored. Without `apply`, RankLens reads these exact forms of `what`: `anchor → partial: 'text'`, `anchor → 'text'`,
`anchor type → exact`, `target page → https://…`. A suggestion that maps to no field only gets "Add to Work Plan".

**Rules**
- Only the newest result of each record counts. A result that is **out of date** (`stale: true`, §7) is listed but cannot be applied or added.
- **Key** (stable, so adding twice adds nothing): suggestion `lmd:s:<itemId>:<hash of what>`, page change
  `lmd:p:<canonical page key>:<keyword>:<hash of type + what>`. The hash is of the lowercased words only, so reflowed text is the same decision.
- **Add to Work Plan** creates ONE work item with id `wi|lmd|<client>|<key>` and `dedupeKey = <key>`, marked `source: "linkmap"`,
  carrying `reason`, `evidenceUrls`, `keyword`, the page (`subjectValue`) and a title starting "LinkMap:". Page changes become
  `internal-links`, `title-meta`, `headings`, `schema` or `copy` by their `type`; link suggestions become `link-purchase`.
- **Dismiss** stores `lmDecision` (`lmd|<client>|<key>`, state `dismissed`); it stays hidden and is remembered. **Apply** stores `applied`.
- Applying changes the Link Plan item's `anchorText` / `anchorType` / `targetPage` and the same fields on its kit (`targetUrl`), and runs the
  kit's checks first: a hard block refuses the whole apply, and a link whose kit is already **sent** (or whose status is ordered or later) is not applied at all: what was sent is a record. "Add to Work Plan" still works.
- Text has already passed the hard-rule guard (`server/lmGuard.mjs`) before anything shows or is added.

**Tightened (2026-10-06, after the review `docs/REVIEW-2026-10-06-decisions.md`)**
- Apply needs the result to be KNOWN current (`stale: false`). Unknown (`null`: no stored hash, a draft with no kit, a page scored for an untracked keyword) can be added to the Work Plan, never applied.
- A value is applied only if it passes the hard rules (never a "[withheld…]" notice, the agency's name or "disavow"), and a `targetPage` only if it is on the client's own site (a bare `/path` is resolved to it).
- Once applied or dismissed, neither the app nor the MCP applies or adds it again.
- The scan re-finding an unchanged record never cancels a manual "Score again": a dedupe hit cancels only queued jobs for OTHER content.

## 9. AI visibility (v1.4, 2026-10-07): `GET /api/v1/clients/:id/ai` (scope `read`)

What the AIs say about the client, from RankLens's AI visibility tracker (`docs/LOCAL-AND-AI-PLAN.md`, Phase AI). Reading it spends nothing. It
answers 200 for every client; a client whose AI tracking is off, or that has no answers yet, gets `tracking.on: false` or empty lists, never 404.
`cycleAt`, `runs` and the numbers come from the newest cycle that is **fully read** (nothing still queued or waiting); while a newer cycle is half read the previous settled one is shown, so numbers never jump mid-cycle. (Only the very first cycle is shown half read.)

Envelope as everywhere (`schemaVersion`, `client`, `asOf`), then:

```json
{
  "tracking": {"on": true, "cadence": "weekly", "platforms": ["chatgpt","gemini","ai_overview","ai_mode","copilot"]},
  "cycleAt": "2026-10-05T00:00:00.000Z",
  "runs": 27,
  "platforms": [{"platform": "chatgpt", "label": "ChatGPT", "apiAnswer": false, "named": {"hits": 7, "of": 9}, "cited": {"hits": 3, "of": 9}, "avgRank": 3.0}],
  "prompts": [{"id": "ai|best", "text": "…", "kind": "commercial", "cells": {"chatgpt": {"named": {"hits": 2, "of": 3}, "cited": {"hits": 1, "of": 3}, "avgRank": 3.0}}}],
  "citedPages": [{"url": "https://client.example/ceramic-coating/", "citations": 3, "prompts": 2}],
  "sources": [{"domain": "yelp.com", "citations": 12, "promptsCiting": 5, "clientCited": false, "example": "https://yelp.com/…"}],
  "fanOut": [{"query": "ceramic coating cost naples", "count": 4, "prompts": 2}],
  "competitors": [{"name": "Rival One", "mentions": 18, "share": 0.4}]
}
```

- **Counts, never bare rates:** `{hits, of}` is "named in 2 of 3 runs" for the newest cycle. A platform with no runs is absent.
- `apiAnswer: true` (Claude, Perplexity): an API answer, not the consumer app; it may differ from what a person sees.
- `citedPages`: the client's own pages the AIs cited, with how many runs cited them. `sources`: the domains the AIs cite across the cycles
  RankLens keeps (most cited first, at most 50), `clientCited` when the client's own site is among the cited pages of that domain.
- `fanOut`: the searches the AIs ran to build their answers (ChatGPT's `fan_out_queries`), most frequent first, at most 100: content gaps for LinkMap.
- `competitors`: tracked competitors in the newest cycle, by mentions; `share` is of all tracked-brand mentions (the client included).
- Texts have passed the hard-rule guard (`server/lmGuard.mjs`) like every LinkMap-visible text; one that breaks a rule is replaced by the withheld notice.

**AI-3 additions to §9 (v1.5, 2026-10-07; additive, all optional)**
- `platforms[].sentiment`: `{"positive": 3, "neutral": 5, "negative": 1}`, present only when the client's sentiment switch is ON and some answers were read. It counts the sentences of the newest cycle that name the client.
- `discovery`: `{"pulledAt": "2026-10-01T…Z", "domain": {"google": {"total": 12}, "chatgpt": {"total": 3}}, "questions": [{"platform": "google", "question": "…", "cited": true}], "topSources": [{"domain": "yelp.com", "mentions": 41}]}`, present only when the client's monthly discovery switch is ON and a pull has run. It comes from DataForSEO's LLM Mentions database (Google AI Overviews and ChatGPT, US/English, every question, not RankLens's own prompts): which answers already name or cite the client's domain, and which domains the AIs cite most for its topics. `questions` has at most 30 rows, `topSources` at most 30.
- `fanOut` (already in §9) is the list of content ideas LinkMap may use as gaps.

**Brand checks (v1.8, 2026-10-07; additive)**
- A prompt that names the client (its name, an alias or its website), or of kind `brand`, is a brand check: the AIs name a business when
  asked about it by name. Its answers are **never counted**: `platforms`, `citedPages`, `sources`, `fanOut` and `competitors` leave them out.
- `prompts[].countsInVisibility`: `false` for a brand check (its `cells` are still there, for how the AIs describe the client), `true` otherwise.

## 10. Site plan: prune, merge, 301 (v1.5, 2026-10-07; agreed by both PMs)

**Purpose**
- LinkMap decides, for a set of pages (e.g. every `/area-we-serve/<city>/<service>/` page), whether each page stays,
  is improved, is merged, or is deleted with a 301.
- **The owner approves each page once, in RankLens Decisions, never again in LinkMap.** LinkMap reads the approved
  state back.

### 10.1 Read: Search Console per page (scope `read`)

`GET /api/v1/clients/:id/gsc/pages`
- Every page with Search Console data: `{url, urlKey, windows: {d28, d90, m12, lifetime}}`.
- Each window is `{clicks, impressions, ctr, position}`.
- Variants are folded (case, query string, `/index.html`).
- **Only synced, settled history** (the `src/lib/gsc/coverage.ts` rules). The response carries
  `coverage: {from, through, complete}`, and a window that history doesn't fully cover says so (`partial: true`).

`GET /api/v1/clients/:id/gsc/page?url=`
- That page's windows, as above.
- `queries`: the top 50 per window, each `{query, clicks, impressions, position}`.
- `backlinks: {referringDomains, dofollowDomains, bestDr, links}` (spam left out), plus `redirectsIn` (URLs known to
  redirect to it).
- `inSitemap`, and `kind` (the page kind from site pages).

### 10.2 Job kind `site_plan`

- **Subject:** `{pages: [url, …]}` or `{pattern: "/area-we-serve/*/*/"}` (the glob is matched against client page
  keys), plus `reason?`.
- **Queued by:** the owner in RankLens ("Plan these pages"), or Claude via MCP `request_linkmap_score` with
  `kind: "site_plan"`, only while the client's "Send to LinkMap" is on.
- **Dedupe:** one queued `site_plan` per client and subject at a time.

### 10.3 Result payload (`complete`, scope `results`)

```json
{
  "schemaVersion": 1,
  "pages": [
    {
      "url": "https://www.example.com/area-we-serve/estero-fl/ceramic-coatings/",
      "action": "keep | improve | merge | delete_301",
      "target": "https://www.example.com/area-we-serve/estero-fl/",
      "reason": "plain words",
      "evidence": {
        "clicks": {"d90": 0, "lifetime": 3}, "impressions": {"d90": 10, "lifetime": 210},
        "bestPosition": 24.3, "topQueries": ["estero ceramic coating"],
        "backlinks": {"referringDomains": 0}, "cannibalisesWith": ["https://www.example.com/area-we-serve/estero-fl/"],
        "similarityTo": {"url": "https://www.example.com/ceramic-coating/", "score": 0.91}
      },
      "inlinksToFix": [
        {"from": "https://www.example.com/ceramic-coating/", "anchor": "ceramic coating in Estero", "newTarget": "https://www.example.com/area-we-serve/estero-fl/"}
      ],
      "targetStatus": 200
    }
  ],
  "estimate": true
}
```

**Validation (RankLens refuses a payload that breaks any of these, `422` with the reason):**
1. Every `url` and `target` is on the client's own domain.
2. `target` is required for `merge` and `delete_301`.
3. **No redirect chains:** a `target` must be a page whose action in the same payload is `keep` or `improve` (or one
   not in the payload at all), never one being merged or deleted. `targetStatus` must be `200` (LinkMap checks it
   before sending).
4. `inlinksToFix` is required (may be empty) for `merge` / `delete_301`. Each entry's `newTarget` passes rule 3 too. Each entry's `newTarget` is never its own `from` page (no page links to itself).
5. All text passes the hard-rule guard (agency name, disavow), like every LinkMap text.

### 10.4 Decisions for a site plan (§8 rules apply)

**Visual cards, not tables:** one card per page.
- It shows the action, the target, the reason and the key evidence: impressions and clicks (90 days and lifetime),
  best position, referring domains, and the inlinks to fix.
- **Green = approve, red = reject; click to flip.** Nothing is applied until the owner clicks.
- A page with **real clicks (≥ 10 lifetime) or any backlinks**, marked `delete_301`, shows a red warning band and
  needs a second click.

**Approved `merge` / `delete_301` becomes one Work Plan item per page** (stable dedupe key `siteplan|<urlKey>`, from
LinkMap). It says "301 `<url>` → `<target>`, and change these links:", then lists each `inlinksToFix` entry (from
page, anchor, new target). The work item is about changing links, not only adding a 301.

**After approval**
- "Copy redirect list" gives one line per approved 301 (`from → to`). It's offered as a copy button for the person
  doing the redirects. The owner never has to work from a table.
- "Verify redirects" checks each approved 301 once it's live: the source answers 301 to the target, the target answers
  200, and there's no chain. It reuses the existing redirect check. A failure shows on the card.

**`improve` decisions** become Work Plan items linking to the page's `score_page` changes when they exist.

**State back to LinkMap:**
- `GET /api/v1/clients/:id/site-plan` returns the newest plan with each page's state (`pending | approved | rejected
  | done | verified`) and its work item id.
- LinkMap shows that state and never asks for approval itself.

**MCP:**
- `linkmap_site_plan(project)` reads the plan and its states.
- Approve and reject go through `apply_linkmap_decision` (dryRun first; the owner's yes).

### 10.5 As built in RankLens (2026-10-08): what is added or read a particular way

Built to §10; these are the places the text left a choice. Tell RankLens if any should change.
- **Not ready is 409, not zeros.** `gsc/pages` and `gsc/page` answer **409 `not-ready`** with the plain reason when the client isn't connected, isn't
  synced, or its history is still downloading (the `coverage.ts` rules). When they answer, `coverage.complete` is always true; a shorter-than-named
  window says `partial: true` with a `note`. A page with no rows in a covered window has zeros, never null; `position` is null only with no impressions.
- **`gsc/pages` extras:** each item also has `inInventory` and `variants` (the other addresses folded into it); the answer has `total` and pages with `cursor`/`limit`.
  `gsc/page` also has `windows.<w>.totals` and `backlinks.hasData` / `dofollowLinks` / `spamLeftOut: {domains, links}`. `hasData: false` means the client
  has no backlink data at all: the counts are unknown, not zero. Lifetime = everything RankLens has stored (Search Console keeps about 16 months).
- **422 `invalid-plan`** is used for every §10.3 rule and for a malformed plan; the job stays leased, so the worker can fix it and post again. Also refused: the
  same page twice, more than 500 pages, a `newTarget` that is the removed page itself, and a `newTarget` equal to its own `from` page (v1.5.1).
- **Red = RankLens's own numbers.** The red warning band and second click use RankLens's Search Console clicks (≥ 10 in the stored history) and non-spam
  referring domains (≥ 1) for the page, **not LinkMap's `evidence`** (which is shown, labelled as LinkMap's). It applies to `merge` as well as `delete_301`
  (a merge also removes the page), and when RankLens can't tell (no synced history, no backlink data) the page is red.
- **A changed plan asks again.** The key stays `siteplan|<urlKey>`; the stored answer also keeps a signature of the action and target. A later plan that
  changes either makes the card pending again ("the plan changed after you approved/rejected this"); approving it updates the same Work Plan item.
- **Several plans.** Each page set's newest result counts; a page in two sets takes the newest. `GET /site-plan` returns `plan` (the newest), `plans`, and
  `pages: [{url, urlKey, action, target?, state, workItemId?, verification?: {verdict, checkedAt}}]` with `state` = `pending | approved | rejected | done | verified`
  (`done`: the Work Plan item is done; `verified`: a live check found one 301 to the target answering 200). `keep` pages are listed with `state: "pending"` and never need an answer.
- **A chain across plans** (a target that another plan removes) is shown as a warning on the card and blocks approval until the plan is fixed.
- **Verify** also fails a redirect that takes two hops even when it ends at the target (a chain), a 302/307, a target that isn't 2xx, a loop, and an unredirected page.

### 10.6 Exact response shapes (as built, 2026-10-08; requested by the LinkMap PM)

All three use the v1 envelope: `{ok: true, schemaVersion: 1, client: {id, name, domain}, asOf}`.

**Errors** are `{ok: false, error: {code, message}}`:
- 401 / 403: token or scope;
- 404: no such client, or the page has no data;
- 409 `not-ready`: Search Console not connected, synced or settled; the message gives the reason;
- 503 `site-plan-off`: the site plan isn't set up on this server.

A **window** is one of `d28 | d90 | m12 | lifetime`. **Metrics** are `{clicks, impressions, ctr, position}`:
- `ctr` is 0–1;
- `position` is `null` only when impressions are 0;
- numbers are never null otherwise.

**`GET /api/v1/clients/:id/gsc/pages?limit=&cursor=`**
- A paged **list envelope**: `limit` defaults to 200 (max 1000), and `cursor` is the opaque `nextCursor` from the
  previous page.
- Sorted by lifetime impressions, then lifetime clicks.
```json
{
  "ok": true, "schemaVersion": 1, "client": {"id": "…", "name": "…", "domain": "example.com"}, "asOf": "2026-10-08T15:00:00.000Z",
  "coverage": {"from": "2025-05-25", "to": "2026-10-05", "through": "2026-10-05", "complete": true,
               "windows": {"d28": {"start": "2026-09-08", "end": "2026-10-05", "days": 28, "partial": false},
                           "d90": {"start": "…", "end": "…", "days": 90, "partial": false},
                           "m12": {"start": "…", "end": "…", "days": 365, "partial": false},
                           "lifetime": {"start": "2025-05-25", "end": "2026-10-05", "days": 499, "partial": false, "note": "Everything stored, …"}}},
  "total": 136,
  "truncated": true,
  "items": [
    {"url": "https://www.example.com/area-we-serve/estero-fl/ceramic-coatings/", "urlKey": "example.com/area-we-serve/estero-fl/ceramic-coatings",
     "inInventory": true, "variants": ["https://example.com/area-we-serve/estero-fl/ceramic-coatings"],
     "windows": {"d28": {"clicks": 0, "impressions": 4, "ctr": 0, "position": 22.5},
                 "d90": {"clicks": 0, "impressions": 10, "ctr": 0, "position": 24.3},
                 "m12": {"clicks": 1, "impressions": 140, "ctr": 0.0071, "position": 27.1},
                 "lifetime": {"clicks": 3, "impressions": 210, "ctr": 0.0143, "position": 28.0}}}
  ],
  "nextCursor": "MjAw"
}
```
- `truncated` is present only when Search Console had more pages than RankLens reads per window.
- `nextCursor` is `null` on the last page.

**`GET /api/v1/clients/:id/gsc/page?url=`**
```json
{
  "ok": true, "schemaVersion": 1, "client": {"id": "…", "name": "…", "domain": "example.com"}, "asOf": "…",
  "coverage": { "…": "same as gsc/pages" },
  "page": {"url": "https://www.example.com/area-we-serve/estero-fl/ceramic-coatings/", "urlKey": "example.com/area-we-serve/estero-fl/ceramic-coatings",
           "variants": ["https://example.com/area-we-serve/estero-fl/ceramic-coatings"]},
  "windows": {
    "d28":      {"totals": {"clicks": 0, "impressions": 4, "ctr": 0, "position": 22.5}, "queries": [{"query": "estero ceramic coating", "clicks": 0, "impressions": 3, "position": 24.0}]},
    "d90":      {"totals": { "…": "metrics" }, "queries": [ "…top 50 by clicks, then impressions" ]},
    "m12":      {"totals": { "…": "metrics" }, "queries": [ "…" ]},
    "lifetime": {"totals": { "…": "metrics" }, "queries": [ "…" ]}
  },
  "backlinks": {"hasData": true, "referringDomains": 0, "dofollowDomains": 0, "links": 0, "dofollowLinks": 0, "bestDr": null,
                "spamLeftOut": {"domains": 2, "links": 14}},
  "redirectsIn": ["https://www.example.com/old-estero-page/"],
  "inSitemap": true,
  "kind": "location"
}
```
- `backlinks.hasData: false` means the counts are **unknown**, not zero.
- `kind` is `null` when the page isn't in the inventory.
- `queries` rows have no `ctr`.

**`GET /api/v1/clients/:id/site-plan`**
- **Correction to LinkMap's reading:** the page list is at the **top level** (`pages`), not inside `plan`. `plan` is
  only the newest plan's date and estimate flag, and is `null` when no plan exists yet.
```json
{
  "ok": true, "schemaVersion": 1, "client": {"id": "…", "name": "…", "domain": "example.com"}, "asOf": "…",
  "plan":  {"scoredAt": "2026-10-08T14:10:00.000Z", "estimate": true},
  "plans": [{"scoredAt": "2026-10-08T14:10:00.000Z", "pages": 24, "estimate": true}],
  "pages": [
    {"url": "https://www.example.com/area-we-serve/estero-fl/ceramic-coatings/", "urlKey": "example.com/area-we-serve/estero-fl/ceramic-coatings",
     "action": "delete_301", "target": "https://www.example.com/area-we-serve/estero-fl/",
     "state": "approved", "workItemId": "wi_…",
     "verification": {"verdict": "ok", "checkedAt": "2026-10-09T09:00:00.000Z"}},
    {"url": "https://www.example.com/area-we-serve/estero-fl/", "urlKey": "example.com/area-we-serve/estero-fl", "action": "keep", "state": "pending"}
  ]
}
```

**Field rules for `pages[]`**
- `action`: `keep | improve | merge | delete_301`.
- `target`: only for `merge` / `delete_301`.
- `state`: `pending | approved | rejected | done | verified`.
  - `keep` pages stay `pending` and never need an answer.
  - `done`: the Work Plan item is done.
  - `verified`: the live redirect check passed.
- `workItemId`: present once approved.
- `verification`: present once checked. `verdict` is one of
  `ok | temporary | wrong-target | not-redirected | chain | target-not-200 | loop | error`.
- `plans[].pages` is a **count** (how many pages that plan covered), not a list.

## 11. Observations: what LinkMap's crawl saw for approved work (v1.6, 2026-10-07; agreed by both PMs)

**Purpose:** approved work (Decisions, site plan) is marked done in RankLens by evidence from LinkMap's crawl, so
client reports fill themselves (`docs/REPORTS-PLAN.md`). **Redirects are not part of this.** They stay with
RankLens's own "Verify redirects" check (§10.4): one source of truth.

### 11.1 Watch list (RankLens → LinkMap)

`GET /api/v1/clients/:id/watch` (scope `read`)
- **Returns** the approved, not-yet-verified work items, each with the exact checks LinkMap can test against a crawl:
  - `{"check": "link_present", "from": url, "to": url, "anchor"?: text}`
  - `{"check": "link_absent", "from": url, "to": url}`. For `inlinksToFix`, an item carries both: the old link
    absent and the new link present.
  - `{"check": "field", "url": url, "field": "title" | "h1" | "meta_description" | "heading", "expect": "equals" |
    "contains", "value": text}`
- Each item is `{workItemId, kind, checks: [...], approvedAt, lastState?}`.
- **Items with no checks are not listed.** LinkMap can't call them done.
- On-page sections and entities come later, once LinkMap step 2 defines the change format; they'll be added here
  then.

### 11.2 Observations (LinkMap → RankLens): one batch per crawl

`POST /api/v1/clients/:id/observations` (scope `results`)
```json
{
  "crawl": {"snapshotId": "…", "crawledAt": "2026-10-08T14:02:00Z", "engine": "quick | full"},
  "items": [
    {"workItemId": "…", "state": "live | partial | not_yet | reverted | cannot_check",
     "checks": [{"check": "link_present", "result": "pass | fail | cannot_check", "observed": "ceramic coating in Estero"}]}
  ]
}
```
- **Idempotent per (`workItemId`, `crawl.snapshotId`):** a re-post replays and never duplicates.
- `observed` holds only the checked field or anchor, capped at 300 characters, **never the page body**.
- Unknown `workItemId`s, or items not on the watch list, are ignored and listed in the reply.

### 11.3 A bad scan never undoes work

**LinkMap's side**
- It posts only from a **usable crawl**: never a held or blocked scan (`pendingScan`), and never a 1-page crawl.
- A page missing from the crawl, or one that didn't answer 200, gives `cannot_check`, never `reverted`.
- `reverted` means the item was `live` in an earlier observation and now fails on a usable crawl where the page
  answered 200.

**RankLens's side**
- `live` marks the work item **done** (with `crawledAt` as the done date).
- `reverted` shows a **warning** for the owner. **RankLens never reopens an item on its own.**
- `partial`, `not_yet` and `cannot_check` are kept and shown, with no state change.

### 11.4 Evidence and data boundary
- **Evidence stored in RankLens:** `{pageUrl, crawl.snapshotId, crawledAt}` plus the capped `observed` values.
- **Screenshots and page text stay on LinkMap's machine.** This is a small, deliberate change to LinkMap's data
  boundary; both projects' docs say so.

### 11.5 Who posts, and when
- LinkMap posts through its worker (the same token and scopes), only while the client's **"Send to LinkMap" is on**,
  and never during or blocking a crawl.
- A failed post is retried by the worker.
- RankLens answers 409 for a client that is off.

### 11.6 As built in RankLens (2026-10-08)

- **What is on the watch list today:** approved site plan pages with `inlinksToFix` (for each: `link_absent` from → the removed page, `link_present` from → `newTarget` with the anchor). An item
  with no checks (a plain 301, an `improve`) is not listed. Page changes and anchor edits from Decisions have no structured change format yet, so nothing from them is listed (§11.1).
- **Items stay on the list after `live`** (with `lastState`), as long as they are approved and not dropped: `reverted` can only be told for work that was seen live, so LinkMap must keep seeing it. `approvedAt` is ISO text.
  Each check is as in §11.1 (RankLens adds nothing to it); answer the checks **in the order listed**.
- **`live` is accepted only if every listed check is answered, in order, and passes** (anything else is ignored with the reason, in the reply's `ignored`): a sloppy post can't mark work done. Then the work item is
  marked done with the crawl's date (UTC `yyyy-mm-dd`) and its evidence line says "Confirmed by LinkMap's crawl on <date> (snapshot <id>)". A work item the owner already marked done keeps its own date.
- **Reply:** `{ok, schemaVersion, crawl: {snapshotId}, accepted: [{workItemId, state, status: "recorded" | "replayed", workItem?: "done" | "already"}], ignored: [{workItemId, reason}]}`. The same item and `snapshotId` again is
  `replayed` (nothing added; a `live` whose vault write failed the first time is tried again).
- **Errors:** 400 for a malformed body (no `snapshotId`, a `crawledAt` that isn't a time or is in the future, more than 200 items); 403 without the `results` scope; **409 `switch-off`** for a client whose Send to LinkMap is off.
- **Warnings:** `reverted` after an earlier `live` shows an amber warning on the item's site plan card and in `linkmap_site_plan`; `reverted` with no earlier live is kept without a warning. `partial`, `not_yet` and
  `cannot_check` are kept and shown on the card. **Nothing is ever reopened by RankLens.** Observations are kept in the server's database (not the vault); only the done mark touches the vault.

### 11.7 Review fixes (2026-10-08; REVIEW-2026-10-08-siteplan-reports.md)

- **A `live` from a crawl made before the owner approved the work is ignored** (reply: `ignored`, with the reason): it saw the page as it was. Other states from earlier crawls are kept.
- **Checks are only `link_present`, `link_absent` or `field`** (at most 200 per item); anything else ignores the item. An `observed` text that breaks a hard rule (the agency's name, disavow) is dropped; the check's result is kept.
- **Done marks are written once.** A replay of a `live` post marks the item done only if the first write never landed; an owner who reopened the item is not overruled. An item done by a crawl carries `doneBy: "evidence"` and `proof: {source: "crawl", at, url, note}`.
- **Chains across plans** (§10.5): a removed page that is the target of an approved 301, a target another plan removes, and a link re-pointed at a removed page each block approval, and such a card is left off the copy list and the verification. A live check counts only for the card's **current target** and only if made **after** the owner's answer.
- `gsc/page` says `variantsMayBeIncomplete: true` when more addresses matched than the 5,000 rows read.

## 12. Findings: LinkMap's crawl issues into RankLens Issues (v1.9, 2026-10-09; proposed by the RankLens PM, agreed by the LinkMap PM with the changes marked **[LinkMap, 2026-10-09]**)

**Purpose:**
- LinkMap's issue engine (`compute_issues` in `app.py`: about 42 rules, the same list as LinkMap's Issues tab) already finds what is
  wrong on a client's site at every crawl.
- RankLens's Issues register is where the owner keeps problems for a year and more, puts them in the monthly report and checks
  what Google did after a fix (`docs/ISSUES-HISTORY-PLAN.md`).
- With this section, the findings flow over by themselves, and a finding that a later good crawl no longer sees is marked fixed
  with the crawl's date.

### 12.1 Post (LinkMap → RankLens), one batch per usable crawl

`POST /api/v1/clients/:id/findings` (scope `results`)
```json
{
  "crawl": {"snapshotId": "…", "crawledAt": "2026-10-09T14:02:00Z", "engine": "quick | full", "pages": 412, "complete": true},
  "groups": [
    {"rule": "missing-meta", "category": "on-page", "severity": "medium", "label": "Missing meta description",
     "fix": "Add a compelling ~150-character meta description.", "count": 27, "dismissed": 2,
     "items": [{"url": "https://client.com/services/", "detail": "", "target": null}]}
  ]
}
```
- **One group per rule**, exactly as `compute_issues` returns it (the rule ids are listed in 12.4):
  - `rule` = its `id`;
  - `category` = `technical` | `indexability` | `links` | `on-page`;
  - `severity` = `critical` | `high` | `medium` | `low` | `notice`;
  - `items` = at most 200 per group; each is `{url, detail, target}` (`target` is the second URL of a redirect or link finding,
    else `null`; `detail` is `""` when there is nothing to add).
- **Every rule the crawl could check is sent, including the ones with no findings** (`count: 0`, `items: []`). That is how
  RankLens tells "fixed" from "not checked".
  - **[LinkMap, 2026-10-09] A rule the crawl could not judge is left out, never sent as 0:** an old crawl without the field the
    rule reads (re-scan), no XML sitemap to compare with (the sitemap rules), no robots.txt (the "no Sitemap line" rule).
    **A rule that is missing from a post means "not checked": RankLens leaves its issue as it is.**
  - **[LinkMap] `count` is every finding of the rule on the crawl, the dismissed ones included.** `dismissed` (always sent, `0`
    when none) says how many of them the owner dismissed in LinkMap, and `items` holds only the rest, so the open number is
    `count - dismissed` and a rule whose findings are all dismissed is still found, never "fixed". RankLens marks fixed only at
    `count: 0`.
  - **[LinkMap] `items` may hold fewer than `count - dismissed`:** at most 200 a group, and when a whole body would pass 900,000
    bytes LinkMap halves every group's `items` until it fits (`count` is never trimmed). RankLens treats `items` as examples
    and `count` as the number.
- `detail` and `label` are capped at 300 characters (**[LinkMap]** `fix` at 600, `url` and `target` at 2,000). **Never page
  text.** A finding's `text` (anchor or snippet), `suggestedUrl`, the archive flag and the owner's ack (ClickUp id, note) are left
  out. **[LinkMap] One exception to know about:** for the two anchor rules (`anchor-generic`, `anchor-empty`) and
  `own-domain-no-slash`, `detail` is the link's anchor text in quotes (and the bad href), capped at 300; that is the finding.
- **Items the owner dismissed in LinkMap** (`ack` dismissed) are left out of `items` and counted in `dismissed`. Items marked filed
  are sent.
- **Idempotent per `crawl.snapshotId`:** a re-post replays and never duplicates (**[LinkMap]** reply gains `replayed: true`).
  LinkMap keeps an unsent body and retries it with the same bytes, and an older crawl's unsent body goes out before the newer
  one, so RankLens may see two snapshots in a row, oldest first.
- **Only a usable crawl** posts (the §11.3 rules):
  - never a held or blocked scan, and never a 1-page crawl;
  - `complete: false` (a crawl capped or cut short) may post, but then RankLens adds and updates only, and never marks anything
    fixed. **[LinkMap]** LinkMap sets it false when the crawl hit its page limit (the crawl's own "Page limit reached ... PARTIAL"
    warning); `crawl.pages` is the number of pages the crawl holds, `crawl.engine` and `crawl.crawledAt` are as in §11.2.
- **Only while the client's "Send to LinkMap" is on:** RankLens answers 409 for a client that is off (LinkMap logs it once and
  does not retry). Posted by the worker after the crawl, never during it, in the same run as the observations (the same token
  and scopes: `results` to post, `read` to read back); a failed post is retried (401/403 after 15 minutes, 429 after
  `Retry-After`, network 60 s doubling to 10 minutes); a 400, 404 or 413 is not retried.
- **Errors:** 400 for a malformed body (no `snapshotId`, a `crawledAt` that isn't a time or is in the future, a duplicate `rule`
  in one body, a bad `category` or `severity`, `dismissed` above `count`, more than 200 `items` in a group); 403 without the
  `results` scope; 409 `switch-off`. **[LinkMap]** An unknown `rule` id is not an error: it is ignored and listed in `ignored`
  (the list grows with LinkMap's issue engine).

### 12.2 What RankLens does with it
- **One RankLens issue per rule per client:**
  - id `lm|<client>|<rule>`;
  - source LinkMap;
  - recorded by "linkmap";
  - title = the label with the count ("Missing meta description: 27 pages");
  - the affected pages, the fix and the crawl as evidence.

  One issue per rule, not per page, so a site with 300 short titles is one issue that shrinks as pages are fixed. Every change of
  count is a dated event in the issue's history.
- **Severity:** `notice` → low. **Category:** `on-page` → on-page, `links` → links, `technical` and `indexability` → technical.
  An existing issue's severity the owner changed in RankLens is kept.
- **A rule with findings:**
  - creates the issue, or updates its count, pages and "last seen";
  - an issue that was fixed and is found again is **reopened**, with a "found again" event, never silently;
  - an issue the owner set to "won't fix" stays won't fix, and only its count and "last seen" update.
- **A rule with `count: 0` on a complete crawl, for an open issue:** marked **fixed by evidence**:
  - `fixedOn` = the crawl day;
  - proof = the crawl's `snapshotId`.

  RankLens never marks fixed from an incomplete crawl, or from a crawl with under half the pages of the previous complete one
  (the same "a bad scan never undoes work" rule as §11.3).
- **Notices:** they are low and come in folded: the Issues list shows them under "Low" and they are left out of the client
  report.
- **Reply:** `{ok, created, updated, fixed, reopened, ignored: [{rule, reason}]}`.

### 12.3 Read back (RankLens → LinkMap)
`GET /api/v1/clients/:id/findings` (scope `read`): each LinkMap-sourced issue's `rule`, RankLens status, `fixedOn`, and whether the
owner set it to won't fix.
- **[LinkMap] Shape (what LinkMap reads):** the list envelope of the other reads,
  `{ok, schemaVersion, items: [{rule, status, fixedOn, wontFix}], nextCursor}`:
  - `rule` = the rule id of 12.1;
  - `status` = RankLens' issue status (`open` | `verified` | `in-progress` | `fixed` | `wontfix`);
  - `fixedOn` = `yyyy-mm-dd` or `null`;
  - `wontFix` = true when the owner set it aside (LinkMap also treats `status: "wontfix"` as set aside).

  Extra keys are ignored. LinkMap reads it after each findings post, one call.
- LinkMap shows "set aside in RankLens" on the rule's card in its Issues view. It is display only.
- It never changes LinkMap's own acks.

### 12.4 The rules (LinkMap's issue engine today, 46)
**[LinkMap]** `rule` is stable; labels and advice may be reworded, and rules may be added (RankLens ignores an id it does not know,
12.1). `severity` here is what `compute_issues` gives the rule; the owner's change in RankLens is kept (12.2).

| rule | category | severity | label |
|---|---|---|---|
| `broken-linked` | links | critical | Broken page with internal links |
| `broken` | links | high | Broken page (4xx/5xx) |
| `waf-blocked` | technical | medium | Blocked by the site's security layer |
| `orphan` | links | high | Orphan page — no internal links |
| `nav-only` | links | medium | Linked only from nav/footer |
| `deep` | links | low | Deep page — 4+ clicks from home |
| `noindex-linked` | indexability | high | Noindex on a linked page |
| `canonical-redirect` | indexability | medium | Canonical points to a redirect |
| `canonical-other` | indexability | medium | Canonical points to another URL |
| `missing-title` | on-page | high | Missing title tag |
| `dup-title` | on-page | high | Duplicate title tag |
| `title-long` | on-page | low | Title too long (>60 chars) |
| `title-short` | on-page | notice | Title very short (<30 chars) |
| `missing-meta` | on-page | medium | Missing meta description |
| `dup-meta` | on-page | medium | Duplicate meta description |
| `meta-long` | on-page | low | Meta description too long (>160) |
| `missing-h1` | on-page | high | Missing H1 |
| `multi-h1` | on-page | medium | Multiple H1 tags |
| `thin` | on-page | medium | Thin content (<200 words) |
| `img-alt` | on-page | low | Images missing alt text |
| `no-viewport` | technical | low | No mobile viewport tag |
| `heading-skip` | on-page | medium | Skipped heading level |
| `h1-not-first` | on-page | low | H1 is not the first heading |
| `near-dup` | on-page | medium | Near-duplicate content |
| `no-schema` | technical | low | No structured data (schema.org) |
| `mixed-content` | technical | high | Mixed content (http:// resources) |
| `http-internal-link` | technical | medium | Internal link hardcoded to the wrong scheme |
| `xrobots-noindex` | indexability | high | X-Robots-Tag blocks indexing |
| `meta-refresh` | technical | medium | Meta-refresh redirect |
| `no-og-image` | on-page | notice | No Open Graph image |
| `slow` | technical | low | Slow response (>1.5s) |
| `heavy` | technical | low | Large HTML page (>500 KB) |
| `robots-blocked` | indexability | high | Blocked by robots.txt |
| `sitemap-noindex` | indexability | medium | In XML sitemap but noindex |
| `sitemap-broken` | technical | high | In XML sitemap but returns an error |
| `missing-from-sitemap` | indexability | low | Indexable page missing from XML sitemap |
| `redir-loop` | technical | critical | Redirect loop |
| `redir-broken` | technical | high | Redirect lands on a broken page |
| `link-to-redirect` | links | medium | Internal links point to a redirect |
| `redir-chain` | technical | medium | Redirect chain (2+ hops) |
| `sitemap-redirect` | technical | medium | Sitemap URL redirects or errors |
| `anchor-generic` | links | low | Generic anchor text |
| `anchor-empty` | links | medium | Empty anchor text |
| `own-domain-no-slash` | links | high | Link to your own site is missing a "/" after the domain |
| `no-robots` | technical | notice | No robots.txt |
| `robots-no-sitemap` | technical | notice | robots.txt doesn't declare a sitemap |

**[LinkMap] Two things RankLens should know about the rules:**
- When LinkMap's 404 control test failed on a site (a catch-all answers 200 or a redirect for any address), every redirect and 404
  finding is void there. LinkMap then **leaves those rules out of the post** (so they read as "not checked", never as findings and
  never as fixes): `broken`, `broken-linked`, `sitemap-broken`, `redir-loop`, `redir-broken`, `link-to-redirect`, `redir-chain`,
  `sitemap-redirect`, `canonical-redirect`. RankLens' own "Verify redirects" check (§10.4) stays the source of truth for redirects,
  as in §11.
- `waf-blocked` is "a firewall refused the crawler", not "the page is broken"; it is a finding about LinkMap's access. Treat it
  as you like, but it should not read as a client fault in a report.

### 12.5 As built in LinkMap (2026-10-09)
- Code: `seo/findings.py` (the body: pure), `seo/obsrun.py` (the post, in the observation runner's run), `seo/rlapi.py`
  (`post_findings`, `findings`), `app.py` (`issue_rule_catalog`, `_findings_source`). Ledger: `_seo/findings.json` (what RankLens
  accepted per snapshot, unsent bodies, the read-back). Local status: `GET /api/seo/findings/status?project=`.
- **Data boundary:** this widens what leaves LinkMap's machine: page URLs and short `detail` strings of a client's findings now
  reach RankLens, for a client whose "Send to LinkMap" is on. Page text, screenshots and ack notes still do not.

### 12.6 As built in RankLens (2026-10-09; against the agreed version above; nothing here changes what LinkMap sends)
- Routes: `server/lmApi.mjs` beside observations. Rules: `src/lib/issues/findings.ts` (the 46 ids are `KNOWN_RULES`, each rule of 12.2 has its own
  test). Writing: `server/findings.mjs`, through the server's own patch path, so every change is an event in the issue's history (actor `linkmap`).
- The reply is `{ok, schemaVersion, crawl: {snapshotId}, created, updated, fixed, reopened, ignored: [{rule, reason}]}`, and `replayed: true`
  for a crawl already taken. `ignored` also names, per rule, why a rule with `count: 0` was **not** marked fixed (an incomplete crawl, or one
  under half the previous complete crawl's pages), and an unknown rule id. A crawl older than the newest one taken changes nothing: one
  entry, rule `"*"`.
- The issue's count is the open number, `count - dismissed`. Findings that are all dismissed make no new issue, leave an existing one open
  (title "none open (N dismissed in LinkMap)"), and never reopen a fixed one. A rule missing from a post is not touched.
- The issue keeps the first 20 pages in its evidence; up to 200 are kept beside the vault, in `history.sqlite`, for the Issues screen.
- Reopened issues get a "found again" entry. `notice` is stored as low; `notice` and `waf-blocked` are left out of the client report and its counts.


## 13. More reads for LinkMap (v1.10, 2026-10-12; asked by the LinkMap PM, proposed by the RankLens PM, agreed by the LinkMap PM with the changes marked **[LinkMap, 2026-10-12]**)

Seven asks from LinkMap. Every read is `GET`, scope `read`, the usual envelope (`schemaVersion`, `client`, `asOf`), paged where it is a
list (`cursor`, `limit` ≤ 1000), costs nothing, and its text passes the hard-rule guard (`server/lmGuard.mjs`) like every
LinkMap-visible text. Reuse the functions the MCP tools already use; never a second copy of the rules.

### 13.1 `GET /api/v1/clients/:id/work-results` ("Did it work?")
- The `work_results` MCP tool as a read route (`mcp/tools/workResults.mjs`), with the same shape and words: per finished work item,
  the subject, `doneOn`, windows (28 / 56 / 90 days: before / after / ready), the verdict (`improved | declined | flat | mixed |
  too-little-data | too-soon`), the rest-of-site change, overlaps (Google updates, annotations, other work) and
  `label: "indicative-not-proof"`.
- Plus the outcomes RankLens measures on daily ranks, the map grid and AI Visibility (`change_outcome` / `/api/learn`): one row per
  event that has one.
- `?since=yyyy-mm-dd` and `?workItemId=`.
- **[LinkMap]** Each result's `id` is the same work item id that `/watch` and the site plan read give as `workItemId`: LinkMap
  joins on it, so finished work is not also listed as waiting.
- **[LinkMap]** The verdicts keep `incomplete-data` (the tool returns it today), and the body keeps `doneItems` and `byKind` as the
  tool has them.
- A client with no Search Console connection answers 200 with `searchConsole: {connected: false}` and the rank-based outcomes only.

### 13.2 `GET /api/v1/clients/:id/gbp/reviews`
- The client's stored Google reviews (the market store, as `/api/market/gbp/reviews` reads it): `reviewId`, `rating`, `text`,
  `postedAt`, owner reply text and date. `?since=` and `?competitor=<domain>` for a tracked competitor's reviews.
- Empty when GBP tracking is off (`gbpTracking: false` in the body).
- Review text is a customer's words: passed through the hard-rule guard, capped at 5,000 characters, never edited.
- **[LinkMap]** No reviewer name or photo in the answer: only the words, the rating and the dates.

### 13.3 `GET /api/v1/clients/:id/competitors/links?domain=<competitor>`
- The competitor's stored backlinks (the market store's competitor pulls and imports): source URL and domain, target, anchor, rel,
  DR, first / last seen, lost, and whether the CLIENT already has a link from that source domain.
- `?gap=1` returns only the source domains the client has no link from, ranked as `link_gap` ranks them (the "next 10 sites").
- Spam-quarantined source domains are left out unless `includeSpam=1`.
- `pulledAt` and the source (`dataforseo | ahrefs | semrush | import`) say how fresh the data is. RankLens never pulls here: no
  spend.
- **Added 2026-10-12 (agreed with the LinkMap PM, for the competitor link weight):** each link also has `pageRank` (how strong the
  linking page is: DataForSEO's page rank, scale named in the body as `pageRankScale: "dataforseo-0-1000"`) and `placement` (where
  the link sits on that page: `article | sidebar | footer | menu | other`). Both are `null` when not known ("not judged"): file
  imports, Ahrefs and Semrush pulls, and DataForSEO pulls made before 2026-10-12. Mapping from DataForSEO's `semantic_location`:
  article / main → article, aside → sidebar, footer → footer, nav / header → menu, any other element → other, none → null.

### 13.4 `/api/v1/clients/:id/ai?answers=1`: the answer text
- With `answers=1`, `answers` lists the newest cycle's runs: `promptId`, `prompt`, `platform`, `sample`, `brandCheck`, `named`
  (the businesses in order, each with `who`: client / competitor domain / null), `clientNamed`, and `text` (the stored answer
  markdown, capped at 20,000 characters, `truncated` flag).
- `?promptId=` and `?platform=` narrow it. Without `answers=1` the body is exactly as today.
- "What AI says about competitors but not us" is then the runs where a competitor is named and `clientNamed` is false, outside
  brand checks.

### 13.5 Decisions: three more change types, and a read of decisions
- **Types:** `score_page` changes may carry `type`:
  - `backlink-redirect` (a link points to a redirect: fix the link or the redirect);
  - `technical` (a technical fix on the page);
  - `page-role` (home vs service page: which page should rank).

  They become decisions like the other types and, on "Add to Work Plan", the work kinds `redirect`, `indexing` and `copy`.
- **Read:** `GET /api/v1/clients/:id/decisions` lists every decision RankLens holds for LinkMap's suggestions and page changes:
  - `key` (§8);
  - `kind` (suggestion | page-change);
  - `type`, `page`, `keyword`;
  - `state` (`open | applied | added | dismissed | stale`), `decidedAt`;
  - `workItemId` and that work item's status when it was added.

  LinkMap shows each card's RankLens state from it.
- **[LinkMap] A stable id for these cards.** Their wording carries live counts ("152 backlinks reach this page through…"), so a
  key hashed from `what` would make a new decision at every scan and repeat cards the owner dismissed.
  - A change may carry an optional `subject`:
    - `backlink-redirect`: the old URL;
    - `technical`: the gate item and the page (e.g. `T4:/ceramic-coating/`);
    - `page-role`: the keyword.
  - With `subject`, the key is `lmd:p:<page key>:<keyword>:<hash of type + subject>`.
  - `GET /decisions` returns `key`, `type`, `subject` and `page` on every row.
- **[LinkMap] `page-role`** is the owner's choice between two pages.
  - It carries `options: [{page, label}]` with no default, so it is never "Apply".
  - On "Add to Work Plan" the decision records the page the owner chose (`choice`), and the work item names that page.
- **[LinkMap] `backlink-redirect`** carries `from` (the old URL), `hops`, `finalStatus`, `referringDomains` and the proposed
  one-hop https target.
  - When a §10 site plan decision already covers the same old URL, RankLens shows the two together and does not create a second
    `redirect` work item.

### 13.6 AI fix drafts on page changes
- A `score_page` change may carry an optional `draft`: `{"text": "…", "format": "html | markdown | plain", "for":
  "title | meta | h1 | section | faq | schema | heading | first_line | mention | alt | image_filename"}`, capped at 20,000
  characters.
  - **[LinkMap]** The added `for` values are the kinds LinkMap writes. `image_filename` is for a new upload only.
  - **[LinkMap]** Optional fields, shown on the card: `before` (the current text), `factsUsed: [{label, value, from}]`, and
    `gate: "PASS" | "WARN"`. LinkMap never sends a draft that is waiting for a fact.
- RankLens stores it with the decision, shows it on the card, and copies it into the work item's notes on "Add to Work Plan".
- It is never applied to the client's site by RankLens.
- No new result kind is needed; an unknown `for` is kept as text.

### 13.7 Google's indexed pages
- Google offers no full list of a site's indexed pages through its API.
- What RankLens can do, for clients the owner has connected to Search Console: Google's URL Inspection for each known page (the
  site page inventory, the target pages, the sitemap). It is free, at most 2,000 inspections a day per property, paced, and runs
  weekly.
- `GET /api/v1/clients/:id/indexing` returns per page:
  - `url`;
  - `verdict` (`indexed | not-indexed | unknown`);
  - Google's `coverageState` (e.g. "Crawled - currently not indexed");
  - `lastCrawled`, `googleCanonical`, `checkedAt`.
- Pages not checked yet are `unknown`. Never inferred from impressions alone.
- **[LinkMap]** The body says whether Search Console is connected. `connected: false` gives an empty list, never "every page is
  unknown". It also gives `checked` / `total` known pages. LinkMap's T2 check reads `verdict` and `coverageState`.
- Until it is built, the owner imports the list by hand, as now. It replaces the import for a connected client.

### 13.8 As built in RankLens (2026-10-12; the places marked **[RankLens build]** differ from 13.1–13.7 above, tell RankLens if one should change)
- **Where:** `server/v1MoreReads.mjs` (work-results, gbp/reviews, competitors/links, indexing), `server/aiApi.mjs` (`?answers=1`), `server/lmApi.mjs`
  (`GET /decisions`), rules in `src/lib/linkmap/decisions.ts`, `src/lib/market/linkGap.ts`, `src/lib/gsc/indexing.ts`; URL Inspection in
  `server/urlInspection.mjs`, stored in the GSC store's `url_inspection` table. Test: `test/linkmap_reads_check.mjs`.
- **13.1 work-results:** the body is `work_results`' own (`searchConsole`, `doneItems`, `notMeasurable`, `read`, `skippedByLimit`, `results[]`
  with `id` = the work item id, `note`), plus `outcomes[]`: one row per finished item with a reading, `{id, title, kind, day, scope, readFor,
  untouchedKeywords, results: [{measure: rank | coverage | ai, source, verdict, note, basisDays, windows, control, label}], alsoNearThisDay}`
  (change_outcome's words).
  - **[RankLens build]** No `byKind`: the tool dropped it (audit fix #67) because it measured differently from What Worked. Which kinds of
    work tend to move things is What Worked (MCP `what_works`).
  - **[RankLens build]** Not cursor-paged (each item reads the store): `limit` (default 40, at most 100, newest first), `nextCursor: null`,
    `skippedByLimit` says how many were left out. `?workItemId=` of an item that isn't finished is 404.
- **13.2 gbp/reviews:** items `{reviewId, rating, text, truncated, postedAt, ownerReply, ownerReplyAt}`; the body adds `gbpTracking` and
  `business: {cid, name, domain, isYou}`. **[RankLens build]** `?competitor=` must be one of the businesses GBP tracking reads for the client
  (the Business profiles table), else 404.
- **13.3 competitors/links:** body `{competitor, pulledAt, sources, imports: [{source, tool, report, rows, asOf, at}], gap, includeSpam, total,
  items, nextCursor}` (plus `pageRankScale` without `gap`). Link items `{sourceUrl, sourceDomain, targetUrl, anchor, rel: dofollow | nofollow | null, linkType, dr, firstSeen,
  lastSeen, lost, pageRank, placement, clientHasLink, spam?}` (a referring-domains export gives domain-only rows: `sourceUrl: null`). `?gap=1` items `{rank, domain,
  dr, dataforseoRank?, firstSeen, linksTo: [{domain, links, dofollow, anchors, targets}], spam?}`. Spam is the Compare tab's competitor spam
  rule (with `includeSpam=1` shown, marked `spam: <reason>`).
- **13.4 ai?answers=1:** each answer also has `runId` and `answeredAt`; the body adds `answersCycleAt` and `answersTotal`. **[RankLens build]**
  The answers are paged like every list (`cursor`, `limit`, `nextCursor`): a cycle's answers can run to megabytes.
- **13.5 decisions:** items `{key, kind, type, subject, page, keyword, itemId?, stage?, what, state, decidedAt, workItemId, workItemStatus,
  coveredBy?, options?, choice?, redirect?, hasDraft, scoredAt}`; `state` is `open | stale | added | applied | dismissed` (`stale`: nothing
  decided and the record changed since it was scored). The body has `sendToLinkmap`.
  - `page-role`'s `choice` is the page the work item names (the owner picks one of `options`, own-site pages only; no new stored field).
  - **[RankLens build]** A `backlink-redirect` whose `from` a site plan card covers (approved, or its work item exists) reads `state: "added"`,
    `coveredBy: "site-plan"` and the site plan's `workItemId`; "Add to Work Plan" adds nothing for it.
- **13.6 drafts:** **[RankLens build]** a draft's `text` or `before` over 20,000 characters is refused (400, the job stays leased: post again),
  never cut on arrival; a `score_page` result may be up to **1 MB** (others stay 256 KB). `factsUsed` items are `{label, value, from}`, `gate`
  PASS or WARN. The card shows the draft as plain text, never rendered as HTML.
- **13.7 indexing:** body `{connected, property, checked, total, items, nextCursor}`; items `{url, verdict, coverageState, lastCrawled,
  googleCanonical, checkedAt, error?}`. `connected` = the owner set the client's property and the GSC store keeps it in sync.
  - Pages: the page inventory (read from the sitemap), the service pages and the active keywords' target pages, once each, on the property only.
  - Google's verdict PASS / PARTIAL is `indexed`, FAIL / NEUTRAL `not-indexed`, anything else `unknown`.
  - Pacing: every hour at most 120 inspections across all clients, one every 1.5 s, at most 2,000 a day per property, each page again after
    7 days. A 429 / 403 / 5xx stops that property until the next hour.
  - **[RankLens build]** A page Google refuses (a 400) is kept with `error` and stays `unknown`; it is asked again after the week.

## 14. Competitor gap (v1.11, 2026-10-12; proposed by the LinkMap PM, written down by the RankLens PM with the notes marked **[RankLens PM]**; **agreed by the LinkMap PM as written, 2026-10-12**)

The owner's split: **LinkMap computes internal links** (the client's and the chosen competitors'); **RankLens computes
backlinks** (the client's and the competitors') **and business profiles** (5 map competitors per main keyword). Each reads the
other's numbers. The owner chooses the competitors in RankLens (organic: `keywords[].competitors`; map: `keywords[].mapCompetitors`,
new). Plan: RankLens `docs/COMP-GAP-PLAN.md`.

### 14.1 RankLens → LinkMap: the backlink comparison
`GET /api/v1/clients/:id/competitors/compare?keyword=<query>` (scope `read`). For the keyword, the client's target page and each
chosen competitor's ranking page (from the newest good Google check):
- `linkingDomains`: referring domains to the whole site; `pageLinkingDomains`: to that page.
- `anchorMix`: exact / partial / branded / generic / other / empty shares, one anchor per linking domain (its first link by
  first seen), lost and spam left out; plus `mix`, the four classes of method 8.6 (naked folded into branded).
- `pagesWithBacklinks`: `{count, home, service, city, blog, other}` (a competitor's page kind is guessed from its URL; the client's
  comes from its page inventory) and `topPages` (the 10 most-linked pages with their linking domains).
- `weight`: External Authority v0 (method 6.6), for the page and the site, with `weightVersion: "ea-v0"`.
- `dofollowShare`, `strongDomains` (DR 40+ or DataForSEO rank 400+), `asOf` (the pull or import date per side), `source`.
- The gap: the median of the competitors against the client, and `gapSites` (domains linking to the competitors' pages and not to
  the client, ranked by their weight, spam left out).
- **[RankLens PM]** EA v0's "confirmation" (GSC-reported 1.0, crawler-only 0.7) would rate the client's GSC-confirmed links above
  every competitor link, which GSC can never confirm. In a comparison both sides use 0.7 (like with like); the client's own EA
  outside a comparison keeps the method's rule. Redirect decay is "not judged" (1.0) for competitor links: RankLens has no hops for them.
- **[RankLens PM]** `pageRank` and `placement` (13.3) are shown beside the weight, not in it, until the method folds them in.
- Anchor classes: the one rule in 14.4.

### 14.2 LinkMap → RankLens: the internal-link summary (agreed 2026-10-12)
`POST /api/v1/clients/:id/competitors/internal`, scope `results`. LinkMap pushes because RankLens can't reach LinkMap.
- **When:** after each competitor crawl, like findings (§12), only while the client's Send to LinkMap is on (403 `sync-off`
  otherwise). A retry sends the same bytes.
- **Body:** `{schemaVersion: 1, crawledAt, keywords: [{keyword, pages: [{domain, url, isClient, crawledAt, pagesCrawled, inContent,
  inMenuFooter, linkingPages, anchorMix: {exact, partial, branded, generic}, clickDepth}], topPages: {<domain>: [{url, inContent}]}}]}`.
- **What it holds:** numbers and anchor-class shares only, never page text or anchor text. At most 300 pages a site and 1 MB a body.
- **What RankLens does with it:**
  - A newer post replaces the older one as the client's current summary.
  - **[RankLens PM]** RankLens still keeps every post, dated, for the history (`docs/DATA-PLAN.md`: all data kept a year or more).
  - 14.1 adds the current one as `internal` for each side, so one read gives LinkMap and Jev both halves.

### 14.3 GBP decisions by Jev: job kind `gbp_decide`
- **When.** RankLens queues one per client and main keyword when its business-profile gap (`GET /api/v1/clients/:id/gbp/gap?keyword=`)
  changes. That covers new competitors, a newly read profile and a change on the client's profile. Like every job, only while
  Send to LinkMap is on.
- **Payload.**
  - The client's main and extra categories, its services and attributes.
  - The 5 competitors' main and extra categories, services, attributes, review count, rating and pace, photos, posts in the last
    30 days, and hours.
  - Which of the client's pages exist for each service.
  - The read day of each.
- **The worker.** LinkMap's worker asks Jev one typed choice per gap item (agreed 2026-10-12):
  - a category, service or attribute: `add | maybe | skip`;
  - a service with no page: `needs-page | gbp-entry-only | nothing`.

  Each answer comes with a reason from a fixed list, a `confidence` (0–1), and `given` (the names and sizes of the data Jev saw).
  Jev runs inside the worker's Jev gate and spend limits, and stays callable from LinkMap only.
- **The result.** It comes back on the job (`complete`, `result.schemaVersion: 1`, `decisions: [{type: category | service | attribute | service-page, subject, answer, reason, confidence, given}]`).
  RankLens turns each into a Decisions card marked **owner only**.
- **Jev off for a client (agreed 2026-10-12):** the job completes with `decisions: []` and `jev: "not_run"`, never retried. RankLens
  shows the keyword's gap as "Jev hasn't decided" and queues it again when the gap changes, or when the owner presses "Ask Jev
  again" (Jev's switch lives in LinkMap, so RankLens can't see it turn on). "Add to Work Plan" makes a `gmb-*` work item. Nothing changes
  on the profile without the owner's click; RankLens never writes to a profile.

- **[RankLens build] (2026-10-12, branch `claude/comp-gap-gbp`; the places that differ from the text above are marked):**
  - **Map competitors.** `keywords[].mapCompetitors` on `GET /api/v1/clients/:id/keywords` is `[{cid, name, domain|null}]`: the businesses the
    owner chose for the keyword (at most 10; `[]` when none). Only the owner chooses them: RankLens suggests (the app's "Use the top 5 in the
    map pack", the MCP's `topMaps5`).
  - **The gap read** `GET /api/v1/clients/:id/gbp/gap?keyword=<query>` (scope `read`; `server/v1MoreReads.mjs`, next to §13.2). Body: the envelope, then
    `{keyword, main, hasMaps, gbpTracking, mapCompetitors: [{cid, name, domain, chosenBy, since}], label: "evidence-not-a-decision", fingerprint, gap}`.
    `gap` holds `asOf`, `you`, `competitors` (each `{cid, name, domain, readOn, source: "profile" | "maps"}`), `notRead` (chosen, no numbers yet),
    `mainCategory` (counted), `extraCategories`, `services` (`known: false` when no profile snapshot listed any), `attributes` (`clientKnown`), `topics`,
    `metrics` (reviews, rating, reviews in the last 30 days, reply rate, photos, posts in the last 30 days, hours a week; each with `you`, the competitors'
    `median`, `behind`, and every business's value with its read day) and `lines`: plain evidence lines, each `{id, area, text, evidence, clientHas}`
    with the businesses and the day each was read. 400 without `keyword`, 404 for a keyword that isn't an active tracked one. Any tracked keyword answers;
    `main` says whether it is a money keyword (the jobs are queued for money keywords only). Business names, categories and services are Google's
    words and pass the hard-rule guard. Nothing is read from Google and nothing spends. `fingerprint` changes only when the gap's content did.
  - **The job** `gbp_decide`. Subject `{keyword, gap}`: `gap` is `{schemaVersion: 1, keyword, asOf, client, competitors, servicePages, label}`, where `client`
    and each competitor are `{name, cid, readOn, mainCategory, extraCategories, services|null, attributes|null, reviews, rating, reviewsLast30,
    postsLast30, photos, hoursPerWeek}` (a number the data lacks is `null`), and `servicePages` is the client's service pages `[{name, url}]`. The scan
    (every 5 minutes, and "Check for changes now") queues one per main keyword that has map competitors chosen and whose client listing is in the map
    checks, only while Send to LinkMap is on. The dedupe key holds the gap's fingerprint, so the same gap is never queued twice, and a changed one (a
    competitor chosen or dropped, a category added, a rating moved, the client's own profile changed; a re-read with nothing new, or a review more or
    less, is not a change) is a new job that replaces an older queued one. Priority 6; the owner's "Ask Jev again" is priority 2.
  - **The result** is checked on `complete` (400 with the reason, the job stays leased): `schemaVersion: 1`; `decisions` a list of at most 60, each
    `{type, subject, answer}` as text of 1–400 characters, `reason` / `why` text (≤ 2,000), `confidence` a number 0–1, `given` text or a list of text lines;
    at most 256 KB. **Jev off:** `decisions: []` with `jev: "not_run"` is accepted (any other word for `jev` is refused); it is never retried.
  - **Cards.** Each decision becomes a Decisions card marked owner only (`ownerOnly: true` on `GET /decisions`, `kind: "gbp"`, `type`, `subject`, `keyword`).
    The key is `lmd:g:<keyword>:<hash of type + subject>`, so a changed answer or wording is the same card. A `skip`, `nothing` or `no` answer is no card.
    "Add to Work Plan" makes a work item of kind `gmb-categories` (a category), `gmb-services` (a service, an entry only), `service-page` (a service
    with `needs-page`) or `gmb-hours` (an attribute or anything else about the profile), with the answer, confidence and `given` in its notes. The newest
    result of a keyword is the one read, so a later `not_run` result replaces the cards of an earlier answer. Claude's MCP lists these cards and never
    acts on them (`apply_linkmap_decision` refuses an owner-only decision). RankLens never changes a profile.
  - **Shows "Jev hasn't decided".** The app's Gap view shows it for a `not_run` result and offers **Ask Jev again**
    (`POST /api/linkmap/jobs`, `{kind: "gbp_decide", subject: {keyword}}`: 404 when the keyword has no gap to send, 409 with Send to LinkMap off). The job's
    `subject.gap` is left out of the queue panel's list.
  - **Services.** DataForSEO's business info lists `services[]` (`category`, `title`, `snippet`, `price`) in its field list, so a profile snapshot keeps
    the titles as `services`. **No real business has been read yet, so whether Google fills it for a car-detailing profile is unconfirmed:** a profile with
    none leaves the field out, the gap says `services.known: false`, and LinkMap's read of the shop's website covers services until then.
  - **What the switch reads.** At most 25 businesses (was 10): the client, then the map competitors chosen on the main keywords (each business once),
    the main competitors, the map pack's busiest. A switch that is on keeps the number the owner agreed at its second click (`gbpTracking.businesses`;
    10 for a switch made before this), so choosing more map competitors never raises the spend; the app shows the new count and monthly cost and the owner
    agrees it with a second click.

### 14.4 One anchor rule (agreed 2026-10-12)
RankLens and LinkMap classify every anchor the same way, internal links and backlinks alike. Precedence, first match wins:
empty → naked → branded → generic → exact → partial → other.

| Class | Rule |
|---|---|
| empty | no text (an image link without alt text) |
| naked | a URL or a domain |
| branded | contains the brand (the brand terms, the name, or the domain label), with or without service words |
| generic | names nothing: RankLens's list (`src/lib/backlinks/anchors.ts` `GENERIC_EXACT`), plus an anchor of 6 words or fewer holding "click here", "visit website", "visit site", "read more", "learn more", "view site", "go to this website" or "view publisher site" |
| exact | the same words as one of the keywords, punctuation and case ignored |
| partial | every word of a keyword's SERVICE phrase appears, with plurals folded, in any order, and the anchor isn't exact. The service phrase is the keyword without its place (the client's cities, a state, a ZIP), "near me", and modifiers such as best, top, cheap, cost, price or reviews. A phrase under 4 letters is left out |
| other | everything else |

- **Examples.** The shared list is `docs/anchor-examples.json` in RankLens: 41 anchor → class pairs for one client. Both sides test
  against it: RankLens with `test/anchor_rule_check.ts`, LinkMap with its copy. A change to the rule changes the list first.
- **[RankLens build]** Live on RankLens 2026-10-12. Partial was whole-phrase before, so some anchors that read "other" now read
  "partial", on every screen and in every MCP read that shows an anchor mix.

### 14.5 As built in RankLens: 14.1 and 14.2 (2026-10-12; the places marked **[RankLens build]** are what the code does, tell RankLens if one should change)
- **Where:** `server/v1MoreReads.mjs` (both routes), `mcp/tools/competitorBacklinks.mjs` (`computeBacklinkGap`, behind the MCP's `backlink_gap` and the
  route, one function), `src/lib/market/linkWeight.ts` (EA v0), `src/lib/market/backlinkGap.ts` (the measures and the gap),
  `src/lib/market/internalLinks.ts` (the §14.2 check), the `comp_internal` table in `server/marketStore.mjs`. Tests: `test/backlink_gap_check.mjs`,
  `test/competitors_compare_check.mjs`, `test/backlink_gap_mcp_check.mjs`. Reads only what is stored: nothing is pulled, nothing is spent.
- **14.1 `GET /api/v1/clients/:id/competitors/compare?keyword=<query>[&maxGapSites=25]`.** Errors: 400 without `keyword`; 404 for an unknown client, an untracked
  keyword, or a keyword with no chosen competitors. The envelope's `client` stays `{id, name, domain}`, so the comparison is under `result`
  (`weightVersion`, `client`, `competitors[]`, `median`, `behind`, `gapSites`, `notes`, `internalCrawledAt`, `check`); the body also has `pageRankScale`.
  - **A side** (`result.client`, each `result.competitors[]`):
    - identity: `domain`, `position` (organic, newest good check), `page` (the client's target page; a competitor's ranking page, `null` when it isn't in the check),
      `hasLinkData`, `linkLevel` (`links | domains | none`: `domains` = a referring-domains export, which has domains and nothing else), `asOf` (the pull or import day; the client's: its newest backlink import), `source` (`dataforseo | ahrefs | semrush | import`, the client's `vault`);
    - counts: `linkingDomains` (site), `links`, `pageLinkingDomains` (to `page`), `strongDomains` (DR 40+ or DataForSEO rank 400+);
    - rel: `dofollowShare`, `pageDofollowShare` (of the linking domains that say it, the share with a followed link);
    - `anchorMix` (page) and `siteAnchorMix` (site): shares 0–1 of linking domains in RankLens's classes (`branded naked exact partial generic other empty`), one anchor per
      linking domain (its first link by first seen); `mix` and `siteMix`: method 8.6's four (`branded` incl. naked, `partial`, `generic`, `exact`; other and empty are the rest);
    - `pagesWithBacklinks`: `{count, home, service, city, blog, other}` (pages with at least one link; a competitor's kind guessed from its URLs, the client's from its page inventory) and `topPages`: up to 10 `{url, kind, linkingDomains, share, weight, isRankingPage, isHome}`;
    - `weight`: `{weightVersion: "ea-v0", page, site, confirmation: 0.7}`; `weightInputs`: `{page: [...], site: [...], excluded}`, each domain `{domain, links, best, multiplicity, weight, inputs: {confirmation, rel, relFactor, redirectDecay, redirect: "not judged"}}`, the 10 heaviest;
    - beside the weight, not in it: `alongside.page` `{links, withPageRank, withPlacement, placements}` and `topLinks` `{sourceDomain, dr, rank, pageRank, placement}`; `null` = not judged;
    - `excluded`: `{spam, lost}` links, counted apart (they count 0);
    - `internal`: §14.2's newest post for this keyword, for this side, or `null`.
  - **[RankLens build]** A page-level number is `null`, never 0, when it can't be known: no ranking page, or a referring-domains export (`linkLevel: "domains"`).
  - **`median`:** over the competitors that have a ranking page and their links: `basis` (their domains), `linkingDomains`, `pageLinkingDomains`, `strongDomains`, `dofollowShare`, `pageDofollowShare`, `weightPage`, `weightSite`, `mix`.
    **`behind`:** the median minus the client (positive = the client is behind): `pageLinkingDomains`, `weightPage`, `weightSite`, `weightPct` (the client's page weight as % of the median), `dofollowPoints`, `mixPoints`; `null` when no competitor can be compared.
  - **`gapSites`:** `{scope: "page" | "site", total, missingWeight, items}`. Domains linking to the competitors' ranking pages (`scope: "site"`: to their sites, when none has a ranking page) and not to the client
    (the client's own domains, spam-quarantined ones included, are never suggested: the `link_gap` rule), ranked by weight: `{domain, dr, dataforseoRank, firstSeen, weight, share, cumulativeShare, linksTo: [{competitor, links, weight}]}`.
  - **Weight (EA v0), as built:** per linking domain its best link × (1 + log10 of its live, non-spam links); a link = confirmation × rel (dofollow 1, nofollow 0.15, unknown 1) × redirect decay (not judged: 1).
    The page's weight counts the links to that page, the site's all links. Both sides use confirmation 0.7 (§14.1 note). DR, `pageRank` and `placement` are not in it.
  - **[RankLens build]** `anchorMix` and `mix` are the page's, `siteAnchorMix` and `siteMix` the site's (the contract didn't say which). Anchor classes: RankLens's rule, which is the 14.4 rule.
  - **[RankLens build]** The text in the answer passes `server/lmGuard.mjs`.
- **14.2 `POST /api/v1/clients/:id/competitors/internal`.** Scope `results` (the scope LinkMap's token already has for findings and observations). Errors: 401, 403 (no scope, or `sync-off`),
  404 unknown client, 400 for a bad body (the reason in `message`), larger than 1 MB refused. Answer `{ok, schemaVersion: 1, id, duplicate, crawledAt, keywords, pages}`.
  - Checked: `schemaVersion` 1; `crawledAt` a date; 1–60 keywords, each once; every page row has a domain and a URL (at most 2,000 characters); at most 300 pages a site per keyword;
    numbers must be numbers, 0 or more; `anchorMix` may hold only `exact partial branded generic` (class shares; any other key would be anchor text and is refused); at most one client site per keyword.
  - **[RankLens build]** Every post is kept as received, dated (`comp_internal`), never overwritten. The newest crawl is the current summary, per keyword: the newest post that has the keyword.
    A post with the same bytes (a retry) is kept once and answers `duplicate: true` with the first id.
  - 14.1 shows the current one as `internal` per side: `{crawledAt, pagesCrawled, pages (that site's rows), rankingPage (the row whose URL is the side's page, or null), topPages}`.
  - **[RankLens build]** Without a Send-to-LinkMap switch the post is 403 `sync-off`, like findings (§12); nothing else is read or written.

## 15. The Planning workspace (v1.12, 2026-10-13; asked by the LinkMap PM, written down by the RankLens PM with route names; **agreed by the LinkMap PM 2026-10-13** with the three additions marked **[LinkMap, 2026-10-13]**)

Background: LinkMap's `docs/WORKSPACE-PLAN.md`. Page work happens in LinkMap's Planning workspace, a full copy of the site that
Claude edits through LinkMap's MCP. Each page is rewritten from data and handed to the web team as a patch.

Same rules as §13 and §14: the envelope, paging, the hard-rule guard (`server/lmGuard.mjs`), 404 = "not offered yet", and LinkMap
reads tolerantly. **Nothing paid runs without the owner's click.**

### 15.1 A Google check for any search
- **Running it (owner only).** The owner runs it in RankLens: SERP Tracker's "Check a search", or the MCP's `run_serp_check` with
  any keyword and `confirm: true`, after the estimate (about $0.002–0.006 a search). LinkMap can't start a paid check.
- **LinkMap asking for one.** `POST /api/v1/clients/:id/serp/requests` (scope `results`) with
  `{searches: [{query, location?, device?, why, page?}]}`, at most 50 per post and only open ones kept. **[LinkMap, 2026-10-13]**
  `page` is the URL the search is for; RankLens shows it next to the request.
  - RankLens lists them as "LinkMap asks for these checks", with the total price and one "Run" for the owner.
  - `GET /api/v1/clients/:id/serp/requests` gives each request's state: `asked | run | declined`.
- **Reading it.** `GET /api/v1/clients/:id/serp/search?q=&location=&device=` (scope `read`) returns the newest stored check for that
  search, tracked or not, with `checkedAt` and `location` on the answer:
  - `organic`: the top 10 `{position, url, domain, title}`;
  - `peopleAlsoAsk`: the questions, as Google showed them;
  - `featuredSnippet`: `{url, title, text}` or null;
  - `mapPack`: `[{position, name, cid, domain}]` or null.

  The answer is 404 `not-checked` when that search was never checked. `/serp?keyword=` keeps working as today.
- **What changes in storage.** RankLens keeps the People Also Ask questions and the featured snippet text from the check; it
  dropped them until now.

### 15.2 The backlink article read
`GET /api/v1/clients/:id/placements?itemId=` (§13, extended). Each Link Plan item already carries:
- `kit.title` and `articleText` (capped, with `truncated`) and `articleSha`;
- `targetPage`, `anchor` and `anchorType`.

New:
- `plannedPlacement`: `article | sidebar | footer | author-bio | other | null`, set by the owner or Claude on the Link Plan item.
- The cap stays at 200 KB, which is far above any article.

The owner uploads articles through the MCP as today (`upload_file`, `create_placement_kit` / `update_placement_kit`).

### 15.3 An edited article written back (optional)
`POST /api/v1/clients/:id/placements/:itemId/revisions` (scope `results`) with `{schemaVersion: 1, title, text, anchor, note,
scores?: {before, after}}`.
- RankLens stores it as a new revision marked "from LinkMap". It **never overwrites** the owner's article.
- The kit shows "LinkMap's edit, use it?" for the owner to accept. When accepted, the revision becomes the kit's text and the old
  text stays in its history.
- At most 100 KB.

### 15.4 Page patches
`POST /api/v1/clients/:id/page-patches` (scope `results`) with `{schemaVersion: 1, patchId, page, handedOverAt, summary (plain words),
changes: [{type, what}], scores: {content: {before, after}, links: {before, after}}, keyword?, version?, layer?}`.
- **[LinkMap, 2026-10-13]** The optional fields: `keyword`; `version` (the Planning version name it came from); `layer`
  (`core | inner | outer`). Reports group patches by service and by the version the owner marked "working". `patchId` stays
  the idempotency key.
- Kept for good, never overwritten. The same `patchId` posted twice is stored once.
- Each patch becomes a dated event on the client's change timeline, beside the page's Google positions. RankLens's "Did it work?"
  reads it like a finished work item.
- `GET /api/v1/clients/:id/page-patches?page=` reads them back, with the outcome once there is one.

### 15.5 The job queue and the schedules
- `GET /api/v1/jobs?status=&kind=&client=` (scope `read`, all clients): `{id, kind, client, subject (summary, not the payload),
  priority, status, createdAt, claimedAt, finishedAt, attempts, leaseUntil, lastError}`, paged. **[LinkMap, 2026-10-13]** `leaseUntil`
  and `lastError` let the Jobs page show a stuck job.
- `GET /api/v1/schedules` (scope `read`): RankLens's own scheduled work, `{client, what (rank-checks | map-pack | gbp | ai | competitor-pulls
  | page-watch | url-inspection | reports), on, cadence, lastRunAt, nextRunAt, lastError}`. Read only.

### 15.6 As built in RankLens (2026-10-13; the places marked **[RankLens build]** are what the code does, tell RankLens if one should change)
- **Where:** `server/lmWorkspace.mjs` (the routes, 15.1, 15.3, 15.4), `server/lmWorkspaceStore.mjs` (the tables `serp_request`, `page_patch`, `kit_revision` in
  `market.sqlite`, so the daily off-server backup carries them and a client's archive includes them), `server/lmSchedules.mjs` and `server/lmApi.mjs` (15.5),
  `server/v1Read.mjs` and `src/lib/linkplan/model.ts` (15.2). Tests: `test/lm_ws_serp_check.mjs`, `lm_ws_placement_check.mjs`, `lm_ws_revisions_check.mjs`,
  `lm_ws_patches_check.mjs`, `lm_ws_jobs_check.mjs`, `lm_ws_mcp_check.mjs`. Nothing here spends and nothing is ever deleted.
- **[RankLens build] The sync switch.** Every POST in §15 (requests, revisions, patches) is 409 `switch-off` while the client's "Send to LinkMap" switch is off, like
  observations and findings (§11, §12); nothing is stored. Every GET works whatever the switch says. Other refusals: 401, 403 (the token lacks `results`), 404 (unknown
  client, or an item that isn't that client's), 400 (the reason in `message`), 413 (a patch over 256 KB, an edited article over 100 KB).
- **15.1 the check of any search.**
  - `GET serp/search?q=&location=&device=`: `q` is required (at most 200 characters). `location` is read the way the tracker reads it ("Naples, FL" → "Naples,Florida,United States");
    without `location` or `device` the newest check of any place or device answers. Only good checks answer: a set-aside (suspect) check never does. The words match the way
    the tracker matches them (case and spaces folded).
  - Answer: the envelope plus `{query, keyword, location (as stored), device, checkedAt, depth, organic[{position, url, domain, title}] (positions 1–10), peopleAlsoAsk[], featuredSnippet{url, title, text}|null, mapPack[{position, name, cid, domain}]|null}`.
    `mapPack` is null when the check showed no local pack. 404 `not-checked` when there is no such check.
  - **[RankLens build]** `peopleAlsoAsk` is `null` (not `[]`) for a check stored before RankLens kept the questions that still lists the box in its item types: unknown, not "none". The
    answer then carries a `note`. A check that showed no box says `[]`.
  - **What is stored now:** the provider's trim (`companion/providers/dataforseo.mjs`) keeps the People Also Ask questions (up to 12) and the snippet's title (its own heading when the
    page's is missing), url and text; the market store (`serp_item`) keeps them as rows of type `people_also_ask` / `featured_snippet`, and the local pack's cid, rating and phone.
    Old checks stay as they are.
  - **[RankLens build]** A check the owner ran in the app lives in the vault until the scheduler's hourly copy; a read of `serp/search` or `serp/requests` copies the client's own
    checks into the market store first (at most every 15 seconds per client, or 2 seconds when the search was not found), so a check is readable within seconds of the app syncing.
  - `POST serp/requests` `{searches: [{query, location?, device?, why, page?}]}`: 1–50 per post (`why` is required, at most 500 characters). Answer `{kept[], skipped[{query, reason, id?}], open}`.
    **[RankLens build]** "Only open ones kept" is read as: a search that already has an `asked` request is not added again (`reason: "already-asked"`), and a search with a good check
    from the last 12 hours is not asked for (`reason: "checked-recently"`: read that check with `serp/search`). `device` defaults to `desktop`.
  - `GET serp/requests[?state=asked|run|declined]` (paged, oldest first): `{id, query, location, device, why, page, state, askedAt, decidedAt, checkId}`.
    **[RankLens build]** A request becomes `run` when a good check of that search (that place and device, any place when it named none) exists from after it was asked, whoever made it
    (the owner in SERP Tracker, a schedule, Claude's `run_serp_check`); the owner can set it `declined`. Nothing LinkMap sends can start a paid check.
  - **The owner's side:** SERP Tracker's "LinkMap asks for these checks" lists the open requests with the total price and one "Estimate & run" → confirm → run, through the same
    companion job and spend guard as "Check a search". **[RankLens build]** Each search is read to the top 10 (all LinkMap uses): $0.0006 a search on the standard queue. A request with
    no place uses the client's own place; with none saved it is left out and said so. MCP `linkmap_workspace` (`what: requests`) lists them with the price.
- **15.2 the article read.** `GET placements?itemId=` adds `plannedPlacement` (`article | sidebar | footer | author-bio | other | null`). Set in the Link Plan (the add form, and the kit sheet's "Where on
  the page"), or by Claude: `create_link_plan_item` and `update_link_plan_item` take `plannedPlacement` (`null` clears it). Everything else was already in the route (`kit.title`, `articleText`, `truncated`, `articleSha`, `targetPage`, `anchor`, `anchorType`).
- **15.3 `pointsTo` (FIX 16, added field).** Each item in `GET placements` also carries `pointsTo`: `website | listing | both`; items made before it was added read `website`. For `listing`, `targetPage` is the client's own Google listing address (a `maps?cid=` link), not a page of its site: do not score it as a page. `both` means the link was planned for the website page in `targetPage` and for the client's listing. No other field changed.
- **15.3 an edited article.** `POST placements/:itemId/revisions` `{schemaVersion: 1, title, text, anchor?, note?, scores?: {before, after}}` → `{id, duplicate, itemId, state: "open"}`.
  **[RankLens build]** The same title and text for the item again is kept once (`duplicate: true`). `anchor` is the text the link sits on in the edited article. The kit sheet shows the newest open
  edit as "LinkMap's edit, use it?" with LinkMap's note, its score before → after and the text; "Use LinkMap's edit" makes it the kit's text (as any save, with the kit's checks) and "Not now"
  dismisses it. The text is plain, so the kit's HTML is made from it the way the kit does it, with the planned link on the first mention of `anchor`; an edit whose text has no `anchor` can't be used
  as it is, and says so. A sent kit can't take an edit. The owner's article is never touched by the post, and a used revision keeps the title and text it replaced (`replaced`). MCP `linkmap_workspace` (`what: revisions`) reads them.
- **15.4 page patches.** `POST page-patches` → `{patchId, id, duplicate}`; the same `patchId` is stored once and the first stands (never overwritten). `handedOverAt` is a date or a full time;
  `scores` and its parts are optional; `layer` is `core | inner | outer` (400 otherwise). `GET page-patches[?page=]` (newest hand-over first, paged; `page` in any spelling) gives each patch as posted with
  `outcome`: **[RankLens build]** the "Did it work?" reading for a finished change on that page that day (`change_outcome`'s computation and words, plus `label: "indicative-not-proof"`), or `null`
  until there is one; computed for the newest 40 of a read.
  - **The timeline:** each patch is an event (`source: "patch"`, `kind: "page-patch"`, id `pp|<patchId>`) on its day, on its page, with the keyword when given and the content / links scores as before → after, beside the
    page's Google positions. The playbook counts it ("Page patches handed to the web team"). MCP `client_timeline` (`source: patch`) and `linkmap_workspace` (`what: patches`) read them.
- **15.5 jobs and schedules.**
  - `GET jobs[?status=&kind=&client=]`: the fields in 15.5 with times as ISO strings; the body adds `counts` (by status, for the same kind and client) and `total`. **[RankLens build]** `status=running` means
    `claimed`; `leaseUntil` is null unless the job is running; `subject` is a summary (text and number fields as they are, a list as `<name>Count`, never a payload such as a gap or a page set); `lastError`
    is the job's error text, guarded like every LinkMap-visible text.
  - `GET schedules[?client=&what=]`: one row per client per kind, `{client, clientName, what, on, cadence, lastRunAt, nextRunAt, lastError, lastErrorAt?, timerOff?}`. `on` is the client's switch
    (`rank-checks`, `map-pack` with the Google checks on, `gbp`, `ai`, `competitor-pulls`, `url-inspection`: Search Console connected; `page-watch` and `reports`: every client with a site / every client).
    `lastRunAt` and `lastError` come from each scheduler's own store; `nextRunAt` is by its own rule (a time in the past means "due at the next tick"), and null when it is off or its timer is
    switched off on this server (`timerOff: true`). `competitor-pulls` has no error record, so its `lastError` is always null.

## 16. Core services (v1.13, 2026-10-14; asked by the LinkMap PM for the owner, built by the RankLens PM)
The owner picks each client's **core services** in ONE place: RankLens's Services screen (a "Core service" tick and a "Main keyword"
picker on each service), or the MCP (`upsert_service` with `core` and `mainKeyword`). LinkMap only reads them.

- **The read:** `GET /api/v1/clients/:id/pages` (scope `read`, as today). Its `services` items are now
  `{id, name, url, keywords, brands, core, mainKeyword}`:
  - `core`: `true | false` (false when never ticked; existing services are false);
  - `mainKeyword`: the service's money keyword, exactly as the tracked keyword's query is written, or `null`. Only a tracked keyword
    of the client can be picked.
- No separate `/services` route: the services already sit on `/pages`, next to the pages they sell.
- **The MCP:**
  - `list_services` returns `core` and `mainKeyword`;
  - `upsert_service` takes `core` (true or false) and `mainKeyword` (a tracked keyword's query, or null to clear). An untracked
    keyword is refused with the list of tracked ones.
- **Rules:** the usual envelope, a tolerant read, and 404 means "not offered yet".

## 17. Spend report (v1.14, 2026-10-14; **CLOSED, NOT NEEDED, 2026-10-15**; proposed by the RankLens PM for the owner)
> **Answered by the LinkMap PM, 2026-10-15:** LinkMap has no DataForSEO login and never calls DataForSEO. All its search data comes
> through RankLens's reads. So there is nothing for LinkMap to report: RankLens tags any spend LinkMap causes as `linkmap-request`
> itself. `POST /api/v1/spend` stays off. What follows is kept for the record only.
**Why.** RankLens keeps a ledger of every paid DataForSEO call (what DataForSEO charged, who asked, and the account balance before and after each run; Costs →
DataForSEO spend). If LinkMap uses the **same DataForSEO login**, its own calls take money out of the account that RankLens never saw: they show up as
"Unexplained". The owner wants to know when LinkMap spends, so LinkMap reports each paid DataForSEO call it makes. RankLens shows them as
"LinkMap's own call" (`linkmap-reported`) and subtracts them from Unexplained.

**Nothing here is live.** The route exists in RankLens **behind a switch that is OFF** (Costs → DataForSEO spend → "Accept LinkMap's spend reports"). While it is
off, `POST /api/v1/spend` answers `403 {"code": "spend-report-off"}`. It is turned on only after the LinkMap PM agrees. Until then LinkMap's calls are
"Unexplained, by the hour".

- **The call:** `POST /api/v1/spend` (scope `results`), JSON `{ "jobId"?: string, "items": [ ... ] }`, at most 500 items, batched, any time after the calls.
- **An item:** `{ taskId, at, client, feature, endpoint, charged, jobId?, what?, depth? }`
  - `taskId`: DataForSEO's task id for the call (the idempotency key);
  - `at`: when the call was made, an ISO time or milliseconds (within the last year, not in the future);
  - `client`: the RankLens client id it was for (omit or any other text: "agency");
  - `feature`: one of `google-check`, `map-pack`, `local-finder`, `map-grid`, `ai-questions`, `ai-keyword`, `ai-overview`, `volumes`, `screenshots`, `gbp-read`,
    `backlinks-pull`, `shops-nearby`, `index-check`, `other`; anything else is read from `endpoint`;
  - `endpoint`: the DataForSEO path called (`/v3/serp/google/organic/task_post`);
  - `charged`: the `cost` DataForSEO put on the answer, in dollars (0 to 1000);
  - `jobId`: LinkMap's own job id for it (an item's own `jobId` wins over the body's);
  - `what`, `depth`: the keyword or what was asked, and the results asked for (optional).
- **Answer:** `{ ok: true, accepted, duplicates, rejected: [{ index, taskId?, reason }] }`.
  - **Idempotent by `taskId`:** a task reported twice is stored once, and the first report stands (the second counts in `duplicates`).
  - A bad item is listed in `rejected` and the rest are kept.
- **What RankLens does with it:** stores each item as a ledger row with source `linkmap-reported` and the job id; the Costs page and the MCP `dataforseo_spend` filter and
  total by source; the hours these fall in stop counting as Unexplained.
- **Rules:** the usual envelope, token auth, and the same 120-requests-a-minute limit. LinkMap should report from the moment the call is answered; a call it never
  reports stays Unexplained. RankLens never asks LinkMap what it spent: this is LinkMap's to send.
- **Open for the LinkMap PM:** whether LinkMap shares the RankLens DataForSEO login at all (if it has its own, nothing needs reporting), and whether it can batch these
  with a result's `costUsd` in `complete`.

## 18. The MCP read tools LinkMap's pull uses: frozen shapes (v1.15, 2026-10-15; asked by the LinkMap PM after `game_plan` broke the pull)
LinkMap's RankLens pull (`seo/snapshot.py`) reads these MCP tools as well as the /api/v1 routes. Their answers are part of this contract:
`list_tracked_keywords`, `summary`, `top_opportunities`, `keywords_for_page`, `top_pages`, `list_site_pages`, `local_grid`,
`keywords_by_city`, `search_keywords`, `cannibalisation_report`, `serp_snapshot`, `game_plan`, `list_backlinks`, `links_to_page`.
- **Allowed without asking:** adding fields.
- **Never without telling the LinkMap PM first:**
  - renaming or removing a field;
  - changing a field's type;
  - wrapping a list in an object, or the reverse;
  - changing a default that filters rows out.
- **What happened:** MCP round 8 (`7d719a7`) changed `game_plan` from a bare list to `{project, archivedHidden, items}`. LinkMap now
  reads both shapes (LinkMap main `accf817`).
- **Archived items:** `game_plan` hides archived items by default (`includeArchived: false`), for LinkMap too. LinkMap ignores
  archived items anyway.

## 19. The client's own facts, and Business Profile services (v1.16, 2026-10-22; asked by the LinkMap PM for the owner, built by the RankLens PM)

LinkMap filled its client facts (address, city, categories, website, competitors) only through the MCP `get_project`, which needs the
password sign-in (5 per 15 minutes, shared with Claude). Both reads below are token-API reads, scope `read`, the usual envelope; both are
additive, so an older RankLens answers 404 with no `message` (not offered) and LinkMap keeps its fallbacks.

### 19.1 GET /api/v1/clients/:id/record

```
{ ok, schemaVersion: 1, client: {id, name, domain}, asOf,
  business: { streetAddress, addressLocality, addressRegion, postalCode, addressCountry, website, gbpName,
              gbpPrimaryCategory, gbpAdditionalCategories[] },        // each null (or []) when not set; no owner, phone or hours
  cities: string[],                                                     // the saved served cities, as typed in Client → Business
  localPlaces: [{ name, region|null, source|null }],                    // the Local place list (the target cities)
  competitors: [{ domain, name|null, chosen: true }],                   // the chosen competitors, domains bare (no scheme, no www)
  competitorNames: string[],                                            // as stored (a separate list, not lined up with the domains)
  competitorDomains: string[],                                          // as stored, made bare
  updatedAt }                                                           // the client record's last change (ISO)
```

- **Names are RankLens's own, never invented.** A competitor's `name` comes from the map competitors chosen on the client's keywords,
  then from the Business profiles comparison (the businesses next to the client on the map). Neither has it → `null`.
- The record is the vault's: it changes when the owner (or Claude, through the MCP) edits Client → Business, Local or the competitors.
- Errors as §13: 404 `not-found` with a message (no such client, or trashed), 503 `no-vault`.

### 19.2 GET /api/v1/clients/:id/gbp: `services`, `attributes`, `unavailableAttributes` on each row

Each row adds, when the business's profile was read (the daily profile snapshot, as `gbp/gap` uses):
`services: string[]`, `attributes: string[]`, `unavailableAttributes: string[]` (attributes the profile says it lacks). Absent when
the profile was never read: absent means "not read", never "none". Every other field is unchanged.
