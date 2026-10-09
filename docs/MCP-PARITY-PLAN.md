# MCP parity plan (round 8, 2026-10-09)

**Status:** §0 DONE (commit 7d719a7, checked live on SFSC by Claude Desktop). §1–§13: being built by **MCP session A** (§1, §2,
§3, §4, §5, §10, §11, §13) and **MCP session B** (§6, §7, §8, §9, §12). Mark each section BUILT here when it is live.
**Session A (2026-10-09): §1, §2, §3, §4, §5, §10, §11 and §13 BUILT** (the parts that cannot be built from the MCP are listed under each
heading as "Not built"). Live testing is the PM's job.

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
**BUILT (session A).** `get_project`, `create_project`, `update_project`, `set_exclusions` (`mcp/tools/clients.mjs`). Changes from the plan text:
`create_project` / `update_project` take **no `gscProperty`** (a call that passes one is refused): only the user connects Search Console
(`connect_gsc_property`, after their yes). The owner's date of birth and gender are recorded by the app and stay out of the MCP (never returned, never
written). Business and owner merge field by field (`null` clears one field); the lists replace. Rules and exclusions reach the Search Console store when
the app next loads (the browser pushes the client list), and a new client is registered with it the same way. `resolveProject` now re-reads once when a
client is not in its 30-second list, so a client just created can be used at once.
Claude can't onboard or correct a client without the browser.
- `create_project` (name, domain, gscProperty optional) and `update_project` for: name, notes, industry, startedAt, **business** (legal/GBP name, address, phone, email, hours, lat/lng, price range, radius, description, logo), **owner** (name, role, bio, photo ref), brandTerms, serviceTerms, cities, competitorNames, localPlaces, aiAliases. Trash/restore stay in the app.
- `get_project` read: all of the above in one call (today no tool returns business or owner facts).
- **URL exclusions**: `set_exclusions` (add/remove patterns and pages) + read. Every GSC number the MCP reports is skewed by junk/spam URLs it can't hide (`src/components/ExclusionManager.tsx:63,122,145`).

## 2. Search Console control (high)
**BUILT (session A).** `gsc_status`, `gsc_sync_now`, `gsc_track`, `gsc_devices`, `gsc_countries` (`mcp/tools/gscControl.mjs`). Only for clients the user
already connected: a client with no property is refused, nothing here connects one. `gsc_sync_now` on a client whose sync is stopped, and `gsc_track`
off, need `confirm: true`. These are server actions, not vault rows, so they do not appear in `list_activity` (that log is the vault's patch log).
- `gsc_sync_now` → `POST /api/gsc/refresh` (`server/gscApi.mjs:419`). `refresh_data` only reloads the MCP cache.
- `gsc_status` (fleet): per client sync state, last sync, days missing, last error, backfill progress (`GET /api/gsc/status`, `:229`).
- `gsc_track` on/off (`:427`), with dryRun.
- `gsc_devices` / `gsc_countries` (`:531-534`), the routes exist, no tool uses them.

## 3. Hacked-site check (high)
**BUILT (session A).** `site_integrity` (`mcp/tools/health.mjs`): the same word lists and thresholds as `src/lib/integrity/check.ts`, run on the last 28 days of
the Search Console store and the client's record (vocabulary: name, business facts, services, brands, cities and places, the state, the site's page paths).
Fleet mode lists only flagged clients and names the clients it could not check.
- `site_integrity` read: the Today's Focus spam-query/compromised-page alarm (`src/components/SiteIntegrityCard.tsx:42,91`, `scanQueriesForSpam`, `checkSiteIntegrity`). Free, data already stored. Fleet mode (all clients, only those flagged) is the useful one.

## 4. Spend and keys status (high)
**BUILT (session A).** `spend_status` (`mcp/tools/health.mjs`): DataForSEO dollars, Ahrefs units and AI dollars against their ceilings, what is left, and
which provider keys are set (true/false). It does not show Semrush.
- `spend_status`: today's spend vs daily ceilings per provider (`GET /api/spend`, `server/index.mjs:675`) + which provider keys are set (`GET /api/providers`, `:522`, true/false only, never the key). Claude must see headroom before any paid run.

## 5. Run-now actions (high/medium), all confirm-gated with a cost preview
**BUILT (session A).** `run_due_checks`, `gbp_read_now`, `area_pull_now`, `take_screenshot_set`, `placement_status`, `placement_recheck`, `evidence_run_now`,
`linkmap_job`, `linkmap_scan_now`, `linkmap_verify_redirects` (`mcp/tools/runNow.mjs`). Every paid one is a preview (runs, cost, today's spend and what is
left) until `confirm: true`, is refused up front when the cost is more than what is left, then goes through the server's spend guard; none switches a feature on.
One server change: `GET /api/market/preview` takes `force=1`, so a forced run can be priced first. `placement_recheck` takes exactly one of `id`, `project` or
`all`; its page fetches are free and its index checks (about $0.002 each) are priced and kept inside the ceiling by the guard.
- `run_due_checks` → `POST /api/market/run` (organic + map pack + Local Finder for one client). Today only organic can run on demand.
- `gbp_read_now` (`/api/market/gbp/run`), `area_pull_now` (`/area/pull`), `take_screenshot_set` (`/shots/set`).
- `placement_recheck` (+ `placement_status`) → `/api/placement/recheck`, `/status`.
- `evidence_run_now` → `POST /api/evidence/run` (redirect "Test now").
- LinkMap: `linkmap_job` cancel/retry, `linkmap_scan_now`, `linkmap_verify_redirects` (`server/lmApi.mjs:232,242,247`).

## 6. Backlink triage (high)
- `set_domain_flag` spam / clean / undo, with evidence. Applies to every client, so require `confirm` and show which clients it touches. (Kalraj decides if Claude may do this; today it is app-only by design.) Never anything disavow.
- `set_link_verdict` alive / unclaimed / removed / 404 / dead / toxic (`src/components/VerdictButton.tsx:112,130`).
- `list_backlinks` / `refdomain_summary` filters: DR/UR/traffic ranges, anchor contains, lost/live, lost-by date, first/last seen, verdict, indexation, referring domain, sort; add `mangools` to `tool`.
- `backlink_overview`: tool overlap, bucket counts, "changes since previous import" (`latestImportDiff`).
- `injected_domains` read (links to made-up pages, Compare tab).

## 7. Link Marketplace and Link Plan (high/medium)
- `upsert_vendor`: add vendor, edit price (min/avg/median/sellers), tags, contacts, notes (replace, not only append).
- `list_vendors`: filters for "needs data" and "untagged".
- `get_placement_kit` read (today only reachable through an update dry run). `link_plan` rows: add kit status, fees, paidAt, invoiceRef.
- `link_spend`: fleet rollup by client and by vendor, range month/3m/12m/all (`src/views/LinkSpend.tsx:46-47`).

## 8. Rank tracking (high/medium)
- `list_tracked_keywords` with positions: 7-day position and change, 28-day average, clicks, ranking URL, wrong-page/URL-swap flags, latest Google and Local Finder rank, competitors, checkFrom, per-keyword schedule. One call per client instead of one per keyword (`src/views/rank/TrackedPanel.tsx:385-421`).
- `rank_movers`: full before/after table option, mix-adjusted position, Google-anomaly flag (`src/views/RankTracker.tsx:154-160,444-481`).
- `set_rank_schedule`: allow resetting a keyword to "same as client".
- `choose_competitor` across every keyword it ranks for (Competitors "Choose", `competitors/CompetitorList.tsx:133-140`); `set_keyword_competitors` replaces one keyword's list.

## 9. Citations / Sources and Action Queue (medium)
- Sources gap per client + `queue_citation` / `set_citation_status` / `unqueue_citation` (`backlinks/SourceGapRow.tsx:236-264`, Game Plan and Work Plan link-building sections).
- Action Queue read + status/kind/notes (`backlinks/ActionQueue.tsx`), excluding disavow kinds.

## 10. Services, profiles, intake (medium)
**BUILT (session A).** `list_services`, `upsert_service`, `seed_profiles`, `upsert_profile`, `update_intake_answer`, `carry_intake_answer`
(`mcp/tools/services.mjs`); `list_site_pages` now returns each service's id, name state and tiers. The vault's patch route now accepts `servicePage`,
`profileEntry` and `intakeAnswer`. **Not built: retiring a service** (the app has no archive state for services, only delete, which stays in the app).
`upsert_profile` needs `evidence` to set a status of `live` or a checked date.
- Services: add, rename/confirm, map page, brands, target keywords, tiers/prices, notes, retire (`src/views/client/Services.tsx`). `list_site_pages` read: add tiers/prices/nameConfirmed.
- Profiles (citation/sameAs inventory): seed, add, edit status/URL/links-back/in-sameAs/checked date (`Client.tsx:270,1097,1141`).
- Intake: tick applied, note, carry answer into the record.

## 11. Reports and fleet rollups (medium)
**BUILT (session A).** `set_report_headline`, `revert_report_headline`, `build_all_reports`, `ai_portfolio`, `ai_competitors`, `ai_tick`, `gbp_history`,
`opportunities` (`mcp/tools/reportAdmin.mjs`); `set_ai_tracking` takes `samples`. `opportunities` covers keywords and pages with the quick wins, low CTR,
zero-click, branded, near-me and decaying presets, the CTR gap, the opportunity score (extra clicks a month) and the change against the period before
(rows that vanished count as lost). `ai_tick` previews and needs `confirm: true`; it is refused while AI tracking is off.
- `set_report_headline` (+ revert) → `/api/reports/headline`; `build_all_reports` → `/api/reports/build-all`. Approve and share stay the owner's click.
- `ai_portfolio` (`/api/ai/portfolio`) and `ai_competitors` (`/api/ai/competitors`); `set_ai_tracking` gets `samples`; `ai_tick`.
- `gbp_history` daily rating/reviews/photos (`/api/market/gbp/history`).
- Opportunity reads: decaying and near-me presets, CTR gap, compare deltas, page-level opportunity score.

## 12. Imports and checks via server (low/medium)
- Server-side import of GSC zip/CSV and own backlink CSV (today parsed only in the browser worker), competitor export upload (`/api/market/backlinks/import|rows|commit`), own-site backlink API fetch (`/api/market/backlinks/fetch`).
- Companion job kinds as tools: redirect-trace, live-check, index-check, domain DR (free), domain traffic (paid), site-inventory (sitemap crawl), schema-scan, entity-resolve.
- Schema screen writes: set page kind, re-guess, confirm kinds (SchemaBuilder covers schema output, so only the inventory matters here).

## 13. Small gaps (low)
**BUILT (session A), except the removals.** `update_annotation`, `list_serp_checks`, `screenshot_of_check`, `upload_file`, `file_link`, `storage_usage`,
`offsite_backup_status` (`mcp/tools/smallGaps.mjs`); `list_issues` takes `createdBy` and `text`; `review_serp_change` takes `annotationId`.
**Not built: removing an annotation, cancelling or archiving a PR release, archiving a kit, removing a syndication.** The app has no archive state for any of
them, so a soft state written from the MCP would still show in every screen; each needs a state in the app first (then a one-line tool). `upload_file` reads
one image or PDF (up to 10 MB) from this computer and refuses hidden and credential folders.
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
