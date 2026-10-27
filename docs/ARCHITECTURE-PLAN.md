# RankLens architecture plan v3: modular, measured, on the current stack (2026-10-27)

v3 after Kalraj's direction, in his words: **"plan in a way so we can keep our current stack as it is."** The constraints: Hostinger
Cloud Startup (the Node app, about 4 GB shared with two WordPress sites), the current R2 bucket and the current backups (the server's own
plus the daily offsite set), SQLite stores, React + Vite + Dexie, the MCP and the LinkMap worker on the Mac. No new services, no VPS, no
Litestream, no Redis, **no new monthly cost.**

v2's agreements stand except where this changes them (the VPS, Litestream, the process split). Section 12 keeps the settled
disagreements and records this choice. A plan, not code. Nothing live changed, nothing spent.

Rules this plan keeps: nothing deleted, ever (retire, archive); every store backed up; the 14 LinkMap-frozen MCP read shapes
unchanged (fields only, contract §18); only Kalraj connects Google; builders on Sonnet, the PM tests, merges and deploys.

---

## For Kalraj: one page

**What broke.** The vault was one file that every browser uploaded whole and every reader downloaded whole. Backlink imports grew it to
828 MB; every save and every read put the 4 GB server out of memory, and it restarted in a loop for an hour on 27 Oct. The backlink
rows are already split out. This plan keeps your stack exactly as it is and makes sure nothing like it can happen again as clients,
data and backlinks grow.

| Phase | What you will see | What you must do | New cost |
|---|---|---|---|
| **0** (deploying now) | Backlinks screens read from the server; saves are fast again; the MCP backlink tools work | nothing; no backlink imports until it is live | $0 |
| **1** (days) | The vault stays small for good; a memory line on the health check; **an alert on Today's Focus and in the MCP before memory or a store runs hot**, instead of a 503 | nothing | $0 |
| **2** (a week) | Hostinger hardening: the heavy work (imports, checks, reconcile, reports, backups) runs apart from the screens with its own memory limit, one heavy job at a time, so an import can never take the app down; your backups stay as they are, plus each import archived once to R2 | nothing | $0 |
| **3** (2 weeks) | No visible change. Inside: one job queue (every check, import, sync and report on one list with retries), module walls, and a scale test that fails a deploy before you would ever feel it | nothing | $0 |
| **4** (1–2 weeks) | Saves of a few KB instead of the whole vault; a new device loads in seconds; the MCP and LinkMap keep their shapes | reload open tabs once after the deploy | $0 |
| **5** (2 weeks) | Portfolio, Market and LinkMap's reads answer at once; competitor links refresh monthly without piling up; the Imports grid says when a tool capped its export | nothing | $0 |
| **6** (later, when needed) | Only the open client loads in the browser | nothing | $0 |
| **7** (later, when needed) | Old data moves to yearly files and cold storage, still readable, never deleted | nothing | $0 |

**Monthly cost delta: $0.** Hostinger, R2 (inside its free 10 GB), the Mac, everything as today. A bigger server appears in this plan
only as a fallback with a trigger (section 3.3), never as a step.

---

## 0. The measurements and what happened on 27 Oct

| Measured 10:00 AM PDT (one snapshot download, scanned per table) | |
|---|---|
| Vault | **828 MB raw**: `backlinkRow` 414 MB (338,218 rows), `linkEntity` 304 MB (261,949), `domainEntity` 86 MB (164,147), `linkVendor` 10.6 MB (25,691), `serpCheck` 7.9 MB (766 at 10 KB), `domainMetricsResult` 2.2 MB, GSC file-import rows 1.7 MB, everything the vault is for **about 2 MB** (~30,000 rows) |
| Server stores (SQLite, fine) | Search Console 228 MB (5.5 M rows), market 86 MB, GA4 26 MB, AI 13 MB, places 4 MB, costs 3 MB, reports 1 MB |
| Host | Hostinger Cloud Startup, 4 GB shared with two WordPress sites, 20 MB/s disk; memory hit the 4.1 GB limit three times in the morning |

**The outage, 9:20–10:32 PDT.** Every whole-file read or upload of the 828 MB vault put the box out of memory and the process
restarted in a loop. **Live fixes by the PM:** upload cap back to 64 MB; `/__vault/tables` refuses a table over 64 MB;
`server/vaultSplit.mjs` ran once at boot and moved `backlinkRow`, `linkEntity` and `domainEntity` byte for byte to `vault-split/`
with a full copy and a manifest. The vault is small again. **Phase 0** (the backlinks store, branch `claude/backlinks-store-4e678f`)
is merged, in the full test run, and deploys next; it computes the entities on the server instead of storing them.

The growth that matters next (60 clients, every switch on): rank and Maps check items 5–8 GB a year as rows; competitor links 2 M
rows a cycle, 24 M a year if stored per import; Search Console 0.6 GB; GA4 1 GB; own backlinks 1 GB. About 10 GB a year with the
models in section 4, three times that without them. Medium data: the shape, not the size, is what broke. A 100 GB disk holds it for
years; the 4 GB of shared memory is the constraint every section below is written against.

---

## 1. The shape: a modular monolith with enforced walls

One codebase, one deployable, one Node app on Hostinger with a worker beside it (section 7), and domain modules that own their data
and talk through service APIs. Not microservices. Any module can later move to its own process without a rewrite, because nothing
reaches into it.

### 1.1 The rules
1. **A module owns its store, its routes, its jobs, its MCP tools, its pure rules and its client library.** Nobody else opens its
   SQLite file or reads its tables.
2. **Modules talk through service APIs** (`server/modules/<name>/service.mjs`): typed functions, paged results, a `rev` per client.
   No module imports another's internals. A test (`test/module_walls_check.mjs`) fails the build on a cross-module import that is
   not the other module's `service.mjs` or `rules/`.
3. **Three kinds of module.** *Domain* modules own data. *Composite* modules own no data: they join domain modules' service APIs
   (Overview, Reports, Integrations, MCP). *Infrastructure* modules own no business data: providers, jobs, backups, auth.
4. **Pure rules in one place, used three times.** Each domain's rules that the browser, the server and the MCP all need (url keys,
   spam, reconcile, channels, prices, cannibalisation, switch costs) live in `rules/` with no store access, imported by all three.
   Today `src/lib` and `server/` each hold copies of some; that duplication, not the server's file layout, is the real leak.
5. **Core is the hub.** Client records, keywords, work, issues and plans are read by everyone; only Core writes them; everyone calls
   Core's service.
6. **Every store has a `rev` per client.** Every read can ask "since rev"; every cache, ETag and summary is keyed by it.

### 1.2 The module map

| Module | Kind | Store (SQLite file) | Routes | Jobs (kinds) | MCP tools (today's names stay) | Rules (pure) | Service API to others |
|---|---|---|---|---|---|---|---|
| **Core** | domain | `core.sqlite` (phase 4; today the vault JSON): clients, business, owner, services, tracked-keyword roster, work items, issues, game plan, link plan + kits, PR releases, profiles, intake, annotations, decisions, settings, per-link decisions (verdicts, flags, spam reviews, actions), source library | `/__vault/*` (shim), `/api/core/*`, `/api/clients/*`, `/api/work/*`, `/api/issues/*`, `/api/linkplan/*`, `/api/pr/*` | `core.baseline`, `core.evidence-pass` | `list_projects`, `get_project`, `update_project`, `*_work_item`, `*_issue`, `*_game_plan_item`, `*_link_plan_item`, `*_placement_kit`, `*_pr_release`, `add_annotation`, `*_tracked_keyword(s)`, `upsert_service`, `profile_entries`, `intake_*`, `change_log` | guards (agency name, disavow), keyword placement (service page = home city), work kinds | `clients()`, `client(id)`, `keywords(client)`, `services(client)`, `workItems(client, filter)`, `issues(client, filter)`, `linkPlan(client, month)`, `decisions`, `rev(client)`, `patch(ops)`; events: `core.changed(client, tables, rev)` |
| **Rankings** | domain | `market.sqlite`: SERP checks and items, Maps and Local Finder checks, grid scans, competitor positions, SERP events and notes, volumes, difficulty, screenshots index, schedule state | `/api/market/*` | `rank.check`, `maps.check`, `finder.check`, `grid.scan`, `kw.volumes`, `shots.set`, `serp.diff` | `run_serp_check`, `rank_history`, `rank_movers`, `serp_snapshot`, `list_serp_checks`, `serp_changes`, `review_serp_change`, `competitor_positions`, `set_rank_schedule`, `set_maps_schedule`, `set_local_finder`, `grid_*`, `set_grid_schedule`, `keyword_volumes`, `set_keyword_volumes`, `serp_screenshots`, `positions_table`, `qualify_keywords` | depth and price catalog, suspect-check rules, page-type consensus, competitor recommendation | `latest(client, kind)`, `history(client, keyword, range, summary)`, `grid(client, keyword)`, `competitors(client)`, `due(client)`, `rev(client)` |
| **Search Console** | domain | `gsc.sqlite` (+ file imports as source `file`, phase 1) | `/api/gsc/*` | `gsc.sync`, `gsc.alerts` | `summary`, `search_keywords`, `top_pages`, `keywords_for_page`, `pages_for_keyword`, `gsc_history`, `gsc_devices`, `gsc_countries`, `opportunities`, `top_opportunities`, `local_grid`, `keywords_by_city`, `cannibalisation_report`, `site_integrity`, `gsc_status`, `gsc_sync_now`, `gsc_track`, `connect_gsc_property` (owner's yes) | opportunity engine, cannibalisation, integrity word lists, exclusions | `totals(client, range)`, `queries(client, range, page)`, `pages(client, range, page)`, `history(client, subject, range)`, `alerts()`, `firstDay(client)`, `rev(client)` |
| **GA4** | domain | `ga4.sqlite` | `/api/ga4/*` | `ga4.sync`, `ga4.alerts` | `ga4_*`, `search_funnel`, `pages_without_leads`, `change_leads`, `profile_visits`, `ai_visits`, `link_visitors`, `tracking_health` | channels, page join key, leads, numbers | `summary(client, range)`, `pages`, `channels`, `leads`, `cities`, `health`, `rev(client)` |
| **AI visibility** | domain | `ai.sqlite` | `/api/ai/*` | `ai.cycle`, `ai.keyword-run`, `ai.discovery`, `ai.sentiment`, `ai.tick` | `ai_*`, `run_ai_*`, `set_ai_tracking`, `set_ai_prompts`, `suggest_ai_prompts`, `build_ai_prompts` | identity matching, prompt kinds, platform prices | `visibility(client, cycles)`, `answers(client, prompt)`, `sources(client)`, `competitors(client)`, `rev(client)` |
| **Backlinks** | domain | `backlinks.sqlite` (phase 0): own imports and rows, `project_rev`; competitor imports and links (owned here, physically in `market.sqlite` `bl_*` until phase 5); the reconciled link and domain views (computed, cached by rev) | `/api/backlinks/*` (own), `/api/market/backlinks/*` (competitor, until moved) | `bl.import-chunk`, `bl.import-complete`, `bl.archive`, `bl.reconcile`, `bl.pull`, `bl.comp-pull`, `bl.monthly-pulls`, `bl.index-check`, `bl.redirect-trace` | `backlink_overview`, `list_backlinks`, `refdomain_summary`, `links_to_page`, `backlink_gaps`, `anchor_report`, `verification_results`, `import_competitor_backlinks`, `pull_competitor_backlinks`, `set_competitor_pulls`, `competitor_backlinks`, `link_gap`, `anchor_compare`, `backlink_gap`, `what_it_takes`, `competitor_spam`, `broken_backlinks`, `trace_redirects`, `redirect_results`, `check_domain_dr`, `injected_domains` | url keys, canonical, spam engine, reconcile, anchors, injected, link types, web2 hosts | `overview(client)`, `links(client, filter, page)`, `domains(client, filter, page)`, `toPage(client, url)`, `competitor(client, domain, page)`, `gap(client, keyword)`, `whatItTakes(client, keyword)`, `rev(client)` |
| **GMB (Business Profiles)** | domain | `gbp` tables (owned here, in `market.sqlite` today), `places.sqlite` | `/api/market/gbp/*`, `/area/*`, `/api/gbp-extras/*` | `gbp.read`, `gbp.reviews`, `gbp.posts`, `area.pull`, `gbp.extras` | `gbp_*`, `set_gbp_tracking`, `gbp_read_now`, `category_by_search`, `listing_vs_saved`, `fill_from_listing`, `set_area_shops`, `area_*`, `save_review_reply_draft`, `set_listing_not_spam` | category fit, profile checklist, review race | `compare(client)`, `profile(client, cid)`, `reviews(client, filter)`, `changes(client, range)`, `area(client)`, `rev(client)` |
| **Reports** | composite + own store | `reports.sqlite`: drafts, approved reports, baselines, frozen monthly summaries, share tokens; `history.sqlite` (issue history) | `/api/reports/*`, `/r/<token>` | `reports.build-all` (the 4th), `reports.summaries`, `reports.baseline` | `client_report(s)`, `build_*`, `set_report_headline`, `client_baseline`, `client_monthly_summaries`, `client_since_report`, `client_year_review`, `portfolio_report`, `issues_month`, `market_share`, `set_report_brand` | report wording guards, readability caps | reads every domain's service; writes only its own store |
| **Overview** | composite | summary tables in `summaries.sqlite` (phase 5, refreshed by jobs) | `/api/overview/*`: portfolio, fleet, alerts, market overview, market fleet, what worked, activity-now | `summary.refresh(client, kind)` on `*.changed` events | `fleet_overview`, `alerts`, `market_overview`, `market`, `market_fleet`, `what_works`, `change_outcome`, `work_results`, `client_timeline`, `tracking_health`, `tracking_cost_summary`, `onboarding_*` | drop diagnosis (bucket test), verdict rules | `portfolio()`, `alerts()`, `market(client)`; never writes a domain store |
| **Costs** | domain | `costs.sqlite`: ledger, spend ledger (DataForSEO calls, runs, balance), platform grid, comparison, **the spend ceilings** (so web and worker share one) | `/api/costs/*`, `/api/spend` | `costs.balance-read`, `costs.monthly` | `cost_report`, `list_costs`, `add_cost`, `update_cost`, `dataforseo_spend`, `dataforseo_runs`, `spend_status`, `link_spend`, `platform_costs`, `set_platform_costs`, `cost_comparison`, `api_usage` | price catalog, cost split | `record(call)`, `ceilings()`, `spendToday()`, `reserve(usd)` |
| **Jobs** | infrastructure | `jobs.sqlite` (phase 3): the queue, leases, **the heavy-job limiter and rate buckets** | `/api/jobs/*` (read; cancel, retry) | the queue itself | `list_activity` (runs), a `jobs` read | backoff policy | `enqueue`, `claim`, `complete`, `fail`, `due()`; the worker runs it |
| **Providers** | infrastructure | none (keys in `STATE_DIR/secrets`, owner-typed only) | `/api/providers`, `/api/settings/*` | — | none | request shapes, location codes | `dataforseo(req)` (one wrapper, cost to Costs), `ahrefs`, `semrush`, `google(oauth)`, `r2`, `serper`, `linkdetective` |
| **Backups** | infrastructure | state file + R2 (today's system) | `/api/backup/*` | `backup.daily-set`, `backup.archive-import`, `backup.restore-test`, `backup.size-check` | `backup_status`, `offsite_backup_status`, `storage_usage` | retention | `archive(importId)`, `status()` |
| **Auth** | infrastructure | sign-ins, integration tokens (hashed), session epoch | `/login`, `/auth/*`, `/api/settings/integration-tokens` | — | none | — | `requireSession`, `tokenScopes(req)`, `sameSiteWrite` |
| **Integrations (LinkMap v1)** | composite | the `lm_*` ledgers (owned by Jobs/Core) | `/api/v1/*` (bearer only) | `lm.scan`, `lm.observe` | `request_linkmap_score`, `linkmap_*`, `apply_linkmap_decision` | the guard on LinkMap text | reads domain services; LinkMap's shapes (contract §1–§19) are its contract |
| **MCP** | composite | none | stdio, on the Mac | — | composes each module's tool registrations; the 14 frozen tools carry a snapshot test | — | — |
| **Web (browser)** | client | Dexie: Core's working records (all clients, small); per-screen server reads cached by rev | — | the parse worker (files never leave the laptop unparsed) | — | imports the same `rules/` | — |

**Where the walls are broken today (phase 3, ownership first, file moves second):** `server/v1Read.mjs` imports MCP tool functions and
`src/lib` TypeScript to build a whole project export per request; `server/marketOverview.mjs` reads vault, GSC, market and AI tables
directly; competitor links (`bl_*`) and GBP tables sit in `market.sqlite`; `mcp/tools/*` owns tool definitions that belong to the modules;
`src/lib` duplicates reconcile, spam, cannibalisation, url keys and channels.

---

## 2. Where each kind of data lives and loads

| Place | Holds | Rule |
|---|---|---|
| **Browser (Dexie)** | Core's working records for every client: a few MB | hand-written, irreplaceable, needed instantly and offline |
| **Server stores** | everything measured, imported or derived | re-fetchable or append-only; read paged, per client, by rev |
| **R2** | backups, per-import archives, files | immutable |

**Loading only the client that is open** applies to every server read (per client, per screen, on open, cached by rev); the Core
set stays whole in the browser while it is small (2 MB today, perhaps 10 MB at 200 clients). Per-client Core loading is phase 6, at
about 20 MB.

**What moves out of the vault next (phase 1):** `linkVendor` to a `vendors` table; `serpCheck` (the market store holds every check;
readers point there, the vault copy stops); `domainMetricsResult` (with vendors); the Search Console file-import rows into the GSC
store as source `file`. Target: **Core under 5 MB, no table over 1 MB**, enforced.

### 2.1 Caps and signals
- Core refuses a save (and the browser refuses to write) a table over **1 MB or 20,000 rows**, naming the table.
- `/__vault/tables` refuses a table over 64 MB (live) and, after phase 4, over 20 MB.
- Every JSON route: body at most 20 MB, pages of at most 5,000 rows with a cursor.
- `storage_usage` and the Backups card list each store's biggest tables with bytes, rows and growth since last month.
- **Alerting, not only a gauge (phase 1):** `/healthz` memory and per-store sizes, and a line on Today's Focus, Portfolio and in
  `alerts` when memory crosses 70% of the budget for 5 minutes or a store or table crosses its budget, naming the store, the table and
  the growth. The first sign of trouble on 27 Oct was a 503; it must never be again.

### 2.2 Incident rules (from 27 Oct, binding for every builder)
1. **Never raise a size cap to let data through. Move the data out instead.** A refused save or read names the table; the fix is a
   store, a page or an archive, not a bigger number.
2. **Every new store or table gets a size budget and a growth line in the scale test** (section 9) before it ships, and a line on the
   Backups card once it does.
3. **Every heavy route is refused or queued, never computed inline.** A read over the body cap answers with the paged route to use; a
   write or computation that takes more than a few seconds becomes a job (section 7) and the route answers at once with its id.

---

## 3. Sync: a SQLite Core with row-level revs and delta sync (no per-table JSON step)

- **`core.sqlite`:** `row(table, key, json, rev, client, deleted_at, updated_by, updated_at)`, one global `rev` sequence, a `rev` per
  client, the tombstones the browser already carries (90 days).
- **Reads:** `GET /api/core/changes?since=<rev>[&client=]`, paged; `GET /api/core/meta` the current rev (the 4 s poll).
- **Writes:** `POST /api/core/patch` with ops `{table, key, row | delete, baseRev}`; a row whose `rev` moved is a per-row conflict
  answered with the live row; the browser's change log merges and retries that row alone. No whole-document PUT.
- **The browser:** the change-log middleware (`vaultLog`) stays; `push` sends pending rows as ops; `pull` applies changes since the
  last rev; boot pulls from rev 0 (a 2 MB download). The "new version, reload" and tombstone rules are unchanged.
- **The shim:** `/__vault/meta`, `/snapshot`, `/tables`, `/patch` keep today's shapes for one release (built from `core.sqlite`) so
  the MCP, LinkMap's reads and an open tab keep working; the MCP moves to `/api/core/*` in the same phase.
- **Migration:** one boot-time pass reads the small vault JSON into `core.sqlite`, keeps the JSON as a backup, switches the routes;
  the daily set carries both for a month.

### 3.3 The fallback, with its trigger (not a step)
A bigger server is **not in the plan**. It becomes a decision for Kalraj only if, after phase 1 is live, one of these happens:
memory alerts three times in one week; the 2× scale test failing a budget on the Hostinger numbers; a store's weekly backup no
longer finishing inside its window. If that day comes, the options and costs are known (Hetzner CX32 at about €7 a month, or a
larger Hostinger plan), the move is a copy of `STATE_DIR` plus env plus DNS, and nothing in this plan changes shape for it.

---

## 4. The database structure

### 4.1 One SQLite file per domain, not one database
Kept. One writer per file means an import into `backlinks` never blocks a rank check into `market`; each file has its own backup
cadence, WAL checkpoint and size line; a corrupt or oversized file is isolated.

### 4.2 Settings and shapes
- `journal_mode=WAL; synchronous=NORMAL; busy_timeout=5000`; `cache_size` per store kept small (memory is shared); reads and writes
  of big stores in worker threads (the GSC store's pattern).
- Every client-scoped row carries `client` first in its indexes: `(client, time)`, `(client, key)`, `(client, rev)`.
- A `rev` table per store: `(client, rev)` bumped by every write. The backlinks store's `project_rev` is the template.
- JSON blobs only where a row is read whole; every filtered or sorted field is a column.
- **`serp_item` compaction (decided):** the top 20 of each list as rows; the rest as one compressed `items_json` on the check; the
  client's and chosen competitors' Maps positions on the check row. Cuts 5–8 GB a year to about 1 GB, nothing lost.
- **Competitor links, one row per link:** `(competitor, source_url_key, target_url_key)` with per-tool presence, `first_seen` and
  `last_seen` per tool and the import ids that saw it; a refresh updates, it does not append (24 M rows a year → about 3 M). A
  `truncated` flag on every import; totals read "at least" when any import is truncated. Raw imports stay in the R2 archive.

### 4.3 Retention: keep a year and more, never delete, archive instead
- No `DELETE` of measured or imported data except the existing client purge, which archives first.
- Replaced imports and stopped tracking are `retired_at`, read-skipped.
- **Hot / warm / cold (phase 7):** hot tables hold the newest 120 days; monthly, older rows move into year files
  (`market-2026.sqlite`), attached read-only; "all stored history" reads both; raw imports and old checks go cold to R2 once. On a
  20 MB/s disk this is also what keeps backups and hot queries fast.

---

## 5. Caching: no Redis

- **Why not:** one app, one operator, Claude and LinkMap's worker; slow reads recompute over whole tables; Redis is a second
  service Hostinger cannot host and the stack does not need.
- **Summary tables written by the writer** (`summaries.sqlite`, Overview module): fleet, market overview, backlink overview, the
  reconciled views, "What it takes" per keyword, the anchor profile; refreshed in a job when the inputs' `rev` moves (debounced).
- **An in-process LRU** keyed by `(store, client, rev, query)` with a byte budget sized for the shared box (128 MB web, 128 MB
  worker, 10 MB per entry).
- **ETags by `rev`** on every per-client read; a 304 keeps the browser's copy; the MCP's per-project copy works by rev already.
- **LinkMap** reads the summaries and the paged routes; `expFor` goes.

---

## 6. Memory on a shared 4 GB box

**Budget: web + worker under about 2.5 GB RSS in total** (web 1 GB, worker 1.5 GB peak), leaving room for the two WordPress sites,
LiteSpeed and the OS.

**Where it spiked:** every whole-file vault path (PUT `readFile` for counts, patch `Buffer.concat`, the hashing worker, the tables
route), restore (`gunzip` to 1 GB in memory), and the browser's per-table `JSON.stringify` (V8's ~512 MB string limit).

**How it stays flat**
- After phases 0, 1 and 4 there is no whole-file read anywhere; until phase 4, `countsOf` streams (`vaultScan`) and patches stream
  the untouched tables through.
- Stream every big body: imports in 2,000-row chunks, reads in 5,000-row pages, `ndjson` beyond that.
- Caps (2.1) so no request can ask for more than 20 MB.
- **Backpressure:** heavy work only in the worker (section 7), **one heavy job at a time** (this box cannot afford two), the web
  process never computes inline (2.2 rule 3).
- **Worker threads with `resourceLimits`** (`maxOldGenerationSizeMb`) for parse, reconcile, gzip, hashing and the big-store reads,
  so an overrun kills a thread, not the app.
- **The heap pinned where the runner allows it**: `NODE_OPTIONS=--max-old-space-size=1024` for the web side (Hostinger's env
  variables; to be confirmed in Deployments → Logs that the runner honours it); the worker's limit set in its own options.
- Restore streams `gunzip` to a temp file and publishes by rename.
- `cache_size` and the LRU sized small; no in-memory copies of tables anywhere (the MCP's per-project copy lives on the Mac).

**How to measure it:** `/healthz` gains `memory {rss, heapUsed, heapTotal, external, arrayBuffers, budgetMb, pct}` for the app and
the worker, and `heavy {running, queued}`; a sampled line a minute with the heaviest route; the alerts in 2.1. The scale test
(section 9) holds the budgets.

---

## 7. Hostinger hardening: the worker beside the app, one durable queue

### 7.1 The worker on this runner (what to check first, what to build either way)
- **How the app starts:** `npm start` → `node server/index.mjs`; LiteSpeed's Node runner owns `listen()` and restarts the process
  itself (the app folder is replaced on every deploy; state lives in `STATE_DIR` outside it). A loopback request to the app's own
  port fails here, so a worker must never call the app over HTTP: it opens the SQLite files directly, as the schedulers do today.
- **The check (phase 2, first day, read-only on the live box):** log `process.ppid`, the environment the runner sets, whether a
  `child_process.fork()`ed child survives an idle period and a runner restart, and whether its memory is counted with the app's.
  Everything points to: a forked child lives and dies with its parent (killed on a runner restart, never supervised on its own) and
  counts in the same 4 GB. So the fork buys memory isolation but not an independent lifecycle.
- **The design does not depend on the fork.** The worker is `server/worker.mjs`: a loop that claims jobs from `jobs.sqlite`. It
  runs **as a forked child of the app if the check says the runner keeps it alive and counts it inside the plan**, restarted by the
  parent when it exits; **otherwise it runs inside the app process as a dedicated worker thread with `resourceLimits`**, with the
  queue's one-heavy-job rule as the memory guard. Either way the app's request path never does heavy work, and a job that overruns
  dies alone (the child, or the thread) and is retried by the queue.
- **Shared state in SQLite, never in memory:** the spend ceilings (Costs), the heavy-job limiter and rate buckets (Jobs), the vault
  write lock (SQLite's own), the hash cache (gone with rev). Both the app and the worker open the same files; WAL and `busy_timeout`
  handle it.

### 7.2 `jobs.sqlite`
`job(id, kind, client, subject, payload, priority, state, attempts, max_attempts, next_at, lease_until, leased_by, started_at,
finished_at, error, cost_usd, who, dedupe_key)`. Claim by kind with a lease and heartbeat (the `lmQueue` model); an expired lease
re-queues; retries back off 1 min → 5 → 30 → 2 h with jitter, then `dead` with the error kept; **concurrency: one heavy job at a
time, four light checks**; owner clicks first; restart-safe. Every scheduler becomes a producer behind a flag, one at a time. The
Jobs read, the change log and the spend ledger key by `job.id`.

- **Imports:** the browser parses in its worker; posts chunks `(importId, index, rows)` idempotently; `complete` when the declared
  count arrives; resumable; the archive job runs after `complete`.
- **Syncs (GSC, GA4):** per-client jobs; a failing property stops after the limit and raises an alert instead of looping.
- **The browser's refused save:** it already backs off 5 s → 5 min; add: a 413 stops retries and names the table and size; three
  per-row conflicts show "someone else saved first, merged"; the status line says the reason and the minutes waiting.

---

## 8. Backups: today's system, kept

- **Unchanged:** the server's own vault backups, the daily offsite set to R2 (every store, verified, 7 daily / 5 weekly / 13 monthly,
  the January and start-day sets for good), the monthly restore drill, the size check, the archive before a client purge.
- **Added only where it fits Hostinger and costs nothing:** each completed import archived once to R2 as
  `imports/<client>/<import-id>.ndjson.gz` (cheap: a few KB to a few MB each; the R2 bucket stays inside the free 10 GB); the
  server-disk vault backups capped at 7 recent + 14 daily (a 1 GB folder) once the vault is small; the per-store tiering (big stores
  weekly, small daily) **only if** the daily set's run time or the R2 cap make it necessary, decided by the size check's numbers, not
  up front.
- **No Litestream** (a sidecar the runner cannot host). Restore readiness comes from the drill, which stays monthly.

---

## 9. The scale test, on the Mac and in GitHub Actions

- **Generator** in the repo (seeded, no client data): N clients with services, keywords, work, issues; Search Console days; checks
  with items; grid scans; imports with rows; competitor links; AI cycles; GA4 days. 2× = 80 clients; 10× = 400 clients, about 5 M
  links and 20 M check items.
- **Where:** the 2× set in GitHub Actions on every push (minutes, fixtures); the 10× set **on the Mac** (a throwaway `STATE_DIR`,
  the server started locally) nightly by launchd or before a big deploy, as the PM's checklist step. Never on the live box.
- **Budgets (fail on any), set for the Hostinger box:** app RSS < 1 GB and worker peak < 1.5 GB (2.5 GB together); p95 per-client
  read < 300 ms, Portfolio < 1 s, fleet overview < 2 s, any MCP tool < 3 s, LinkMap v1 links and what-it-takes < 2 s; a 100k-row
  import < 60 s; a Core save < 2 s; the daily set inside its window; the 14 frozen shapes byte-identical; no route answering more
  than 20 MB. The Mac is faster than the box, so a failure on the Mac is a certain failure on Hostinger; a pass is checked against
  the box's `/healthz` numbers after deploy.
- The generator exists before phase 4 so the sync rewrite and the queue are tested against it.

---

## 10. Speed

| Slow today | After |
|---|---|
| LinkMap off-page report, 77 s cold (whole project export per request) | per-client paged reads + the reconciled view by rev (phase 0) + "What it takes" precomputed (phase 5): under 2 s |
| MCP backlink tools (broke on the 512 MB string limit) | paged from the store (phase 0); frozen shapes unchanged |
| First load on a new device (828 MB, 820,000 `bulkPut`s) | a 2 MB Core; the big screens fetch per client on open |
| Backlinks screens (all rows in Dexie, reconciled in the tab) | server-paged like the Competitors group; the spam engine runs on the server |
| Portfolio and Market (computed on read from several stores) | summary rows refreshed by the worker |
| Any screen after a save (the whole-document PUT and its 412 storm) | row patches of a few KB |

---

## 11. The agreed phase order

| Phase | What | Risk | Effort | Depends on |
|---|---|---|---|---|
| **0 (merged, deploying)** | Backlinks store: streaming migration, browser stops uploading the rows, entities computed on the server cached by rev, MCP and v1 per client | low | done | — |
| **1** | `linkVendor`, `serpCheck`, `domainMetricsResult`, GSC file rows out of the vault; the table caps; streaming `countsOf`; `/healthz` memory and per-store sizes; **the alerts** (Today's Focus, Portfolio, MCP `alerts`) at 70% memory or a store over its budget; the status-line reason; the incident rules (2.2) in `docs/memory` | medium (readers of `serpCheck` move to the market store) | 2 builders, 3–5 days | 0 |
| **2** | **Hostinger hardening:** the runner check (7.1), `server/worker.mjs` as a forked child or a worker thread with `resourceLimits`, shared state (ceilings, limiter, rate buckets) into SQLite, the one-heavy-job rule, the heap option where honoured, restore streamed; backups as today plus per-import archives and the server-disk backup cap | medium (a worker on a runner nobody has tested a child on; the thread path is the safe fallback) | 1 builder, 4–6 days | 1 |
| **3** | **Module walls**: the module map, ownership moves, `service.mjs` per module, the shared `rules/`, the cross-import test; **`jobs.sqlite`** with every scheduler as a producer, the import chunk protocol, backoff and dead letters; **the scale generator and budgets** (2× in CI, 10× on the Mac) | medium (touches every scheduler; one at a time behind a flag) | 2 builders, 2 weeks | 2 |
| **4** | **`core.sqlite`** with row revs, `changes?since`, row patches, the browser on the change log + rev, the one-release shim for `/__vault/*`, the MCP on `/api/core/*`; tested against the 10× set | medium-high (sync correctness; the vault sync tests extend to per-row conflicts) | 1 builder, 1–2 weeks | 3 |
| **5** | Summaries written by the worker, the LRU, ETags by rev; LinkMap's v1 on the summaries; the competitor link model with `truncated`; `serp_item` compaction; competitor links and GBP tables moved to their owners' files | medium (numbers must match today's screens: snapshot tests) | 2 builders, 2 weeks | 3, 4 |
| **6** | Per-client Core loading in the browser | low | 1 builder, 1 week, when the Core passes ~20 MB | 4 |
| **7** | Hot / warm / cold: year files attached read-only, cold archives | low | 1 builder, 1 week, when a hot table passes ~10 GB | 5 |
| **8** | Postgres, store by store, only on a trigger (two writers on one store, a store past 50 GB, row permissions) | — | — | never by default |

Until phase 0 is live: no backlink imports, no competitor import wave, few MCP writes.

---

## 12. Where Fable and the PM disagreed, and how it was settled (for Kalraj)

| Point | PM | Fable | Settled |
|---|---|---|---|
| When a VPS move happens | phase 2, right after phase 1 | agreed, with conditions (phase 1 first, Hostinger as fallback) | **Overtaken by Kalraj's choice: no VPS.** The stack stays as it is; a bigger server is a fallback with a trigger (3.3), not a step. Phase 2 is Hostinger hardening instead |
| Web and worker as separate processes | a process boundary: a blown job restarts the worker, never the screens | agreed; precondition: no shared memory | **Kept as far as the runner allows:** a forked child if the runner keeps it alive, otherwise a worker thread with `resourceLimits`; the queue's one-heavy-job rule is the guard either way; shared state in SQLite (7.1) |
| Modular monolith with walls | each domain owns store, routes, jobs, MCP tools, client lib; a test fails cross-module imports | agreed; three additions: composite modules may call services; Core is the hub; the server↔browser duplication is the real leak, fixed by a shared `rules/` package; ownership first, file moves second | **As the PM proposed, plus the three additions** (section 1) |
| Per-table JSON files as a step before a SQLite Core | skip it: build sync once | conceded; hold one thing: per-client browser loading is not bundled into the same phase | **Straight to `core.sqlite`** (phase 4); **per-client loading at phase 6** (~20 MB) |
| A 10× scale test before every deploy | yes; where and with what budgets? | 2× in CI per push, 10× nightly and pre-deploy, budgets in section 9, the generator before phase 4 | **As in section 9**, built in phase 3; **on the Mac, not a VPS**, with budgets tightened to the shared box |
| Order of backups | phase 6 | too late after 27 Oct | **PM agreed backups move up.** Under the no-new-services constraint that means: today's system kept, per-import archives added in phase 2, tiering only if the numbers demand it (section 8) |
| Three additions from the PM | incident rules; alerting in phase 1; a one-page section for Kalraj with costs | agreed, all three | **Added**: section 2.2, phase 1, the page at the top |
| **Kalraj, 27 Oct:** keep the current stack | | | **Decided.** No VPS, no Litestream, no Redis, no new services, no new monthly cost. This v3 is written inside that |

---

## 13. Kalraj's decisions (decided 2026-10-27)

| Decision | Decided |
|---|---|
| Reconciled entities: compute on the server, do not store | **Yes** (phase 0 does it) |
| Keep the current stack: Hostinger, R2 as today, SQLite, React + Vite + Dexie, the MCP and LinkMap worker on the Mac; no VPS, no new services, no new monthly cost | **Yes** (supersedes the earlier "VPS yes, CX32") |
| R2 | **Stays as today** (the app's cap, inside the free 10 GB; the earlier "allow 20 GB" is not needed while the daily set fits) |
| The MCP on a scoped integration token instead of the master password | **Yes** |
| `serp_item` compaction (top 20 as rows, the rest as a blob) | **Yes** |

---

## 14. Security pass (guidance mode: vault upload and sync, `/__vault/*`, `/api/v1/*` auth, backups)

Read: `server/auth.mjs`, `server/index.mjs` (the gates), `server/vaultCore.mjs` (PUT, patch, tables, backups, restore),
`server/vaultPatch.mjs` (`validateOps`), `server/v1Api.mjs`, `server/integrationTokens.mjs`, `server/offsiteBackup.mjs`,
`server/reportStore.mjs` (the private link), `server/clientIp.mjs`. No live probing, no execution.

**Sound (no finding):** one scrypt-hashed password compared with `timingSafeEqual`, async; a signed `HttpOnly; Secure; SameSite=Lax`
session cookie with an epoch for "sign out every device"; a login throttle with a device cookie so a stranger cannot lock the owner
out; `sameSiteWrite` (Sec-Fetch-Site, Origin against `PUBLIC_BASE_URL`) on every non-GET `/api/*` and `/__vault/*`; the restore route
validates the backup name and refuses `/` and `..`; `validateOps` allows only patchable tables, the right primary key, string keys under
512 chars, a `projectId` on client rows, at most 5,000 ops; integration tokens are 32 random bytes stored as sha256 with scopes, 120 a
minute per token, created and revoked only in the app; the v1 router accepts no cookie; private report links are 24 random bytes,
unique, revocable; R2 credentials come from the environment; backups and secrets live in `STATE_DIR` outside the deploy tree.

**Findings (none a confirmed boundary violation; the first two are actions):**
1. **Rate limits and the login throttle keyed by the address the app sees, with `RANKLENS_TRUSTED_PROXIES=0` behind Hostinger's
   proxy.** If the proxy's address reaches Node, every visitor shares one bucket, and the laptop's browser and the MCP share the
   `/__vault` buckets (matches the 429s seen). *Needs validation* (one log line of `clientIp()` on the live box, read-only). If
   confirmed: set `RANKLENS_TRUSTED_PROXIES=1` and verify the first hop is only ever Hostinger's. Low.
2. **The MCP signs in with the master password from `~/.claude.json`.** Decided: a `vault` scope on integration tokens (read and
   patch of Core, never settings, keys, OAuth or restore) and the MCP on a token; revocable without a password change, its own rate
   bucket. Informational.
3. An authenticated session can drive the process out of memory with its own saves and restores (same principal): the caps follow the
   data design (inflated cap 64 MB, restore streamed). Informational.
4. `/healthz` is unauthenticated (uptime, subsystem flags, crash counts); keep it, add only the memory field. Informational.
5. `sameSiteWrite`'s Origin fallback needs `PUBLIC_BASE_URL` set to the exact public origin; *needs validation* on the host. Low if
   unset (older browsers only).

No full audit was run.
