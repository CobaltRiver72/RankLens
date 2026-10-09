# MCP parity plan (round 8, 2026-10-09)

**Status:** §0 DONE (commit 7d719a7, checked live on SFSC by Claude Desktop). §1–§13: being built by **MCP session A** (§1, §2,
§3, §4, §5, §10, §11, §13) and **MCP session B** (§6, §7, §8, §9, §12). Mark each section BUILT here when it is live.

**Decisions (Kalraj, 2026-10-09):**
- Build all of it. Domain spam/clean marks (§6) ARE allowed through the MCP: preview first, `confirm: true` to apply, the result
  lists every client the mark touches, and an undo tool. Never anything disavow.
- Creating a client is allowed (dry run first). Trash, restore and delete stay in the app.
- Every paid "run now" is a preview (runs, cost, today's spend left) until `confirm: true`, and goes through the server's spend guard.
- The data-plan sessions build their own MCP tools (backups, timeline, baselines, monthly summaries, reports). Don't duplicate them.

Origin: the Claude Desktop review below. Every screen and server route was reviewed against the 145 MCP tools, and every tool was called live on SFSC (reads for real, writes as dryRun). Result: all 145 respond, guardrails work, dry runs write nothing. Below is what the app can do that Claude still can't. Same write rules as before: dryRun, createdBy, evidence, dedupeKey, 412 retry, no hard deletes, paid actions only with confirm.

## 0. Bugs and safety (DONE 2026-10-09, commit 7d719a7)
1. **`create_link_plan_item` refuses any vendor not in the Marketplace** (`mcp/tools/marketplace.mjs:62-66`, `findVendor` throws). The app stores any free-text vendor domain (`src/lib/linkplan/store.ts:58-69`), and `link_gap` tells the agent to plan gap sites as the vendor. Verified live: `zz-not-a-real-vendor-123.com` returns "No vendor ... in the Link Marketplace." Fix: accept an unknown domain as `vendorDomain` (like the app), or create the vendor row in the same write.
2. `update_link_plan_item` description says it can change the vendor, but the schema has no vendor field. Add it.
3. **"Off needs no confirm" with no dryRun:** `set_maps_schedule` and `set_competitor_pulls` switch a client OFF immediately with no dryRun option. Add `dryRun` to both (and to any other setter that lacks it), so an agent can preview before switching anything.
4. `game_plan` returns a bare `[]` when everything is archived; every other tool returns `{project, ...}`. Return the same wrapper with a count of archived rows.

## 1. Client setup and facts (high)
Claude can't onboard or correct a client without the browser.
- `create_project` (name, domain, gscProperty optional) and `update_project` for: name, notes, industry, startedAt, **business** (legal/GBP name, address, phone, email, hours, lat/lng, price range, radius, description, logo), **owner** (name, role, bio, photo ref), brandTerms, serviceTerms, cities, competitorNames, localPlaces, aiAliases. Trash/restore stay in the app.
- `get_project` read: all of the above in one call (today no tool returns business or owner facts).
- **URL exclusions**: `set_exclusions` (add/remove patterns and pages) + read. Every GSC number the MCP reports is skewed by junk/spam URLs it can't hide (`src/components/ExclusionManager.tsx:63,122,145`).

## 2. Search Console control (high)
- `gsc_sync_now` → `POST /api/gsc/refresh` (`server/gscApi.mjs:419`). `refresh_data` only reloads the MCP cache.
- `gsc_status` (fleet): per client sync state, last sync, days missing, last error, backfill progress (`GET /api/gsc/status`, `:229`).
- `gsc_track` on/off (`:427`), with dryRun.
- `gsc_devices` / `gsc_countries` (`:531-534`), the routes exist, no tool uses them.

## 3. Hacked-site check (high)
- `site_integrity` read: the Today's Focus spam-query/compromised-page alarm (`src/components/SiteIntegrityCard.tsx:42,91`, `scanQueriesForSpam`, `checkSiteIntegrity`). Free, data already stored. Fleet mode (all clients, only those flagged) is the useful one.

## 4. Spend and keys status (high)
- `spend_status`: today's spend vs daily ceilings per provider (`GET /api/spend`, `server/index.mjs:675`) + which provider keys are set (`GET /api/providers`, `:522`, true/false only, never the key). Claude must see headroom before any paid run.

## 5. Run-now actions (high/medium), all confirm-gated with a cost preview
- `run_due_checks` → `POST /api/market/run` (organic + map pack + Local Finder for one client). Today only organic can run on demand.
- `gbp_read_now` (`/api/market/gbp/run`), `area_pull_now` (`/area/pull`), `take_screenshot_set` (`/shots/set`).
- `placement_recheck` (+ `placement_status`) → `/api/placement/recheck`, `/status`.
- `evidence_run_now` → `POST /api/evidence/run` (redirect "Test now").
- LinkMap: `linkmap_job` cancel/retry, `linkmap_scan_now`, `linkmap_verify_redirects` (`server/lmApi.mjs:232,242,247`).

## 6. Backlink triage (high)

**BUILT 2026-10-09 (MCP session B), `mcp/tools/backlinkTriage.mjs`.**
- `set_domain_flag` (spam / clean; one domain or up to 200) and `undo_domain_flag`: previewed first, `confirm: true` to apply, `evidence` required, the answer lists every client the domain is in, warns when it is a Marketplace vendor you bought from, and refuses a client's own site. `list_domain_flags` reads them. Nothing is deleted: the vault's patch route cannot delete, so the undo puts the previous mark back, and a first mark's undo writes flag `none`, which every reader treats as no mark. Server change: `domainFlag`, `linkVerdict` are patchable tables (`server/vaultPatch.mjs`).
- `set_link_verdict` (alive / unclaimed / removed / 404 / dead / toxic, per client, on a site or one link) and `list_link_verdicts`. A verdict re-set shows `was` and the call that restores it. Clearing a verdict stays the app's button (it is a delete).
- `list_backlinks` / `refdomain_summary` filters: DR / UR / traffic ranges, anchor contains, referring domain, live / lost, reported lost by a tool, lost by a date, first / last seen ranges, verdict (incl. not-reviewed), indexation, Ahrefs spam flag, links count, sorts; `mangools` added to `tool`. Each link now carries your verdict.
- `backlink_overview` (buckets, tool overlap and every combination, rel, link status, indexation, reviewed, quarantined and why, the imports, changes since the previous import) and `injected_domains` (with the ready `set_domain_flag` call).
- `set_domain_flag` spam / clean / undo, with evidence. Applies to every client, so require `confirm` and show which clients it touches. (Kalraj decides if Claude may do this; today it is app-only by design.) Never anything disavow.
- `set_link_verdict` alive / unclaimed / removed / 404 / dead / toxic (`src/components/VerdictButton.tsx:112,130`).
- `list_backlinks` / `refdomain_summary` filters: DR/UR/traffic ranges, anchor contains, lost/live, lost-by date, first/last seen, verdict, indexation, referring domain, sort; add `mangools` to `tool`.
- `backlink_overview`: tool overlap, bucket counts, "changes since previous import" (`latestImportDiff`).
- `injected_domains` read (links to made-up pages, Compare tab).

## 7. Link Marketplace and Link Plan (high/medium)

**BUILT 2026-10-09 (MCP session B), `mcp/tools/vendors.mjs`, `mcp/tools/linkSpend.mjs`.**
- `upsert_vendor` (add by domain, or edit: prices with null to clear, tags replace / add / remove, contacts replace / add / remove, notes replace or append, status). DR and traffic stay import / live-check only.
- `list_vendors` `needsData` and `untagged`; `link_plan` rows carry fees, paid date, invoice reference and the kit's status; `get_placement_kit` reads one kit in full with its checks run now.
- `link_spend`: fleet rollup by client and by vendor, month / 3m / 12m / all, per currency, with the app's cost per verified link.
- `upsert_vendor`: add vendor, edit price (min/avg/median/sellers), tags, contacts, notes (replace, not only append).
- `list_vendors`: filters for "needs data" and "untagged".
- `get_placement_kit` read (today only reachable through an update dry run). `link_plan` rows: add kit status, fees, paidAt, invoiceRef.
- `link_spend`: fleet rollup by client and by vendor, range month/3m/12m/all (`src/views/LinkSpend.tsx:46-47`).

## 8. Rank tracking (high/medium)

**BUILT 2026-10-09 (MCP session B), `mcp/tools/rankTable.mjs`.**
- `list_tracked_keywords` returns the whole rank table in one call (`positions: false` for the roster alone): 7-day position and change, 28-day average, clicks, ranking URL now and over 28 days, wrong-page and URL-swap flags, latest Google check position and move, Local Finder when on, the chosen competitors' positions, where it is checked from, schedule. It reads stored data and never runs a check.
- `rank_movers`: `table: true` (every keyword before / after, paged), `mixAdjusted`, `googleAnomaly`.
- `set_rank_schedule` `cadence: "inherit"` (with `keyword`) resets a keyword to the client's cadence.
- `choose_competitor`: one competitor on every keyword it ranks for (the Competitors tab's Choose). `set_keyword_competitors` was already the one-keyword replace.
- `list_tracked_keywords` with positions: 7-day position and change, 28-day average, clicks, ranking URL, wrong-page/URL-swap flags, latest Google and Local Finder rank, competitors, checkFrom, per-keyword schedule. One call per client instead of one per keyword (`src/views/rank/TrackedPanel.tsx:385-421`).
- `rank_movers`: full before/after table option, mix-adjusted position, Google-anomaly flag (`src/views/RankTracker.tsx:154-160,444-481`).
- `set_rank_schedule`: allow resetting a keyword to "same as client".
- `choose_competitor` across every keyword it ranks for (Competitors "Choose", `competitors/CompetitorList.tsx:133-140`); `set_keyword_competitors` replaces one keyword's list.

## 9. Citations / Sources and Action Queue (medium)

**BUILT 2026-10-09 (MCP session B), `mcp/tools/citations.mjs`, `mcp/tools/actionQueue.mjs`.**
- `source_gap`, `citation_plan`, `queue_citation`, `set_citation_status` (to do / submitted / live), `unqueue_citation`. Citations are `linkAction` rows exactly as the app writes them; `linkAction` is now a patchable table. `unqueue_citation` sets status `dismissed` (nothing is deleted) and the app's lists now leave a dismissed citation out (`src/lib/useSources.ts`, `computeGap`, and `queueCitation` puts one back).
- `action_queue`, `queue_link_action`, `update_queue_item` (status, kind force-index / outreach / ignore, notes; `dismissed` hides). Items of the queue's other kind are not listed, created or changed.
- Sources gap per client + `queue_citation` / `set_citation_status` / `unqueue_citation` (`backlinks/SourceGapRow.tsx:236-264`, Game Plan and Work Plan link-building sections).
- Action Queue read + status/kind/notes (`backlinks/ActionQueue.tsx`), excluding disavow kinds.

## 10. Services, profiles, intake (medium)
- Services: add, rename/confirm, map page, brands, target keywords, tiers/prices, notes, retire (`src/views/client/Services.tsx`). `list_site_pages` read: add tiers/prices/nameConfirmed.
- Profiles (citation/sameAs inventory): seed, add, edit status/URL/links-back/in-sameAs/checked date (`Client.tsx:270,1097,1141`).
- Intake: tick applied, note, carry answer into the record.

## 11. Reports and fleet rollups (medium)
- `set_report_headline` (+ revert) → `/api/reports/headline`; `build_all_reports` → `/api/reports/build-all`. Approve and share stay the owner's click.
- `ai_portfolio` (`/api/ai/portfolio`) and `ai_competitors` (`/api/ai/competitors`); `set_ai_tracking` gets `samples`; `ai_tick`.
- `gbp_history` daily rating/reviews/photos (`/api/market/gbp/history`).
- Opportunity reads: decaying and near-me presets, CTR gap, compare deltas, page-level opportunity score.

## 12. Imports and checks via server (low/medium)

**BUILT 2026-10-09 (MCP session B), `mcp/tools/imports.mjs`, `mcp/parseExports.mjs`. Free routes only; the plan changed where noted.**
- `import_competitor_backlinks`: a competitor's Ahrefs / Semrush / Mangools export file from this computer → the server's market store (`/api/market/backlinks/import|rows|commit`). The file is read by the app's own parser (the backlinks worker, loaded through tsx with a stand-in `self`), so detection, columns, rel and lost flags are the app's. Parts of one export become one import; dryRun parses and shows what it would replace.
- `run_site_inventory` (robots.txt + sitemaps, plain HTTP, free; the app's merge rules: a confirmed kind survives, first-seen kept, nothing deleted; dryRun reads without storing), `reguess_page_kinds`, `set_page_kind`, `confirm_page_kinds` (the Schema screen's controls; confirmed rows are marked `kindSetBy: claude`). Server: `sitePage` is a patchable table.
- `trace_redirects` (plain HTTP, free; saved as `redirectResult` rows, which `links_to_page` and `redirect_results` read; `redirectResult` is patchable) and `check_domain_dr` (Ahrefs' free Domain Rating with the server's key; reads only, nothing saved).

**Changed from the plan, and why:**
- The client's OWN backlink files and Search Console zip / CSV stay an import in the app. Those rows live in the browser's tables and reach every device through the vault; thousands of them written through the patch route would grow the vault (which has to stay small) and make every browser download it again. Competitor files go to the market store, which is built for bulk.
- The own-site API fetch (`/api/market/backlinks/fetch`) is paid and hands the rows to the app to import; nothing is stored on the server, so there is nothing for the MCP to start.
- Companion jobs not exposed: `live-check` (`verify_link_placement` already checks a placement), `index-check` and `domain-traffic` (paid), `schema-scan` and `entity-resolve` (the app stores their results by its own rules; schema output is the Schema builder's).
- Server-side import of GSC zip/CSV and own backlink CSV (today parsed only in the browser worker), competitor export upload (`/api/market/backlinks/import|rows|commit`), own-site backlink API fetch (`/api/market/backlinks/fetch`).
- Companion job kinds as tools: redirect-trace, live-check, index-check, domain DR (free), domain traffic (paid), site-inventory (sitemap crawl), schema-scan, entity-resolve.
- Schema screen writes: set page kind, re-guess, confirm kinds (SchemaBuilder covers schema output, so only the inventory matters here).

## 13. Small gaps (low)
Annotation edit/remove (launch date move), PR release cancel/archive, kit archive, syndication remove, issue filter by createdBy + text search, screenshot of an older chosen check, list all SERP checks, `review_serp_change` accepting `annotationId`, general file upload + signed link read, storage usage, backup status.

## Keep out of the MCP (deliberate, agreed)
Disavow anything; deleting GSC data/orphans or imports; API keys and integration tokens; Google OAuth; report approve/share; home-pin confirm; whole-vault PUT and backup restore.

## Acceptance
1. Dry-run `create_link_plan_item` with vendor `zz-not-a-real-vendor-123.com` on SFSC succeeds and shows the vendor domain stored.
2. `set_maps_schedule {on:false, dryRun:true}` changes nothing.
3. `create_project` dry run for Next Level Detailing shows business + owner fields; `get_project` returns them.
4. `gsc_status` lists all clients with sync state; `gsc_sync_now` on one client starts a sync.
5. `site_integrity` fleet mode returns only flagged clients, with the queries that triggered it.
6. `spend_status` returns today's spend and ceilings with no secrets.
7. `list_tracked_keywords` on SFSC returns 7-day position and latest Google rank for every keyword in one call.
8. `link_spend` returns the fleet by client and by vendor for 3 months.
9. Every new write tool has dryRun, writes createdBy "claude", and shows up in `list_activity`.
10. Re-generate `docs/MCP-TOOLS.md` with `node mcp/list-tools.mjs`.
