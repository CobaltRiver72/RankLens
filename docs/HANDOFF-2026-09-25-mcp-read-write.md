# Handoff — MCP read + write (Claude runs every client through RankLens)

**Date:** 2026-09-25. **Session/branch:** `claude/ranklens-rate-limiting-1bffa8`.
**Spec:** [`ROADMAP-2026-09-25-seo-suite.md`](ROADMAP-2026-09-25-seo-suite.md) §2 (the user's, in full).
**Tool reference:** [`MCP-TOOLS.md`](MCP-TOOLS.md) — generated, 67 tools (48 new). Round 2 fixes: §6.

Read this before touching the vault routes, `db.ts`, the work/playbook stores,
or `mcp/`. Other sessions: the invariants in §4 are what keeps Claude's writes
and the browser's saves from destroying each other.

## 1. What changed, and why

Claude sessions in the SEO vault use RankLens through `mcp/server.mjs`, which
was read-only. It can now write, but the vault is one JSON file that browsers
save **whole**. A second writer that did the same (download, change a row,
upload everything) would overwrite whatever it held stale. So the write path is
record-level:

| Piece | Where | What |
|---|---|---|
| Record-level vault routes | `server/vaultPatch.mjs`, `server/vaultCore.mjs` | `GET /__vault/tables?names=a,b` returns a few tables' raw bytes (byte-sliced, never parsed; gzipped over 64 KB). `POST /__vault/patch {ops}` upserts rows into a few whitelisted tables and splices them back between the untouched bytes, inside the vault's write lock, after re-checking `X-Vault-Base-Mtime`. |
| Rate limits | `server/index.mjs` | own buckets: `vtables` 120/min, `vpatch` 60/min (not the snapshot's 10). |
| MCP write client | `mcp/vaultWrite.mjs` | read → compute → patch; 412 → recompute from a fresh read, max 3 retries, then fail loudly. Table reads cached by vault mtime (a `/meta` check says when the cache is still exact). |
| Shared pure models | `src/lib/work/model.ts`, `src/lib/issues/model.ts`, `src/lib/linkplan/model.ts`, `src/lib/projectDomain.ts`, `src/lib/provenance.ts` | Loaded by the app **and** by the MCP (Node type stripping; only `import type` or `./x.ts` imports with no runtime deps). `store.ts` / `playbook.ts` now call `buildWorkItem`, `patchWorkItem`, `playbookCandidates`, `withStepAdded`… so the doneOn rule and deterministic playbook ids have one definition. |
| Schema v24 | `src/lib/db.ts` | new stores `issue`, `linkPlanItem`, `linkBudget`; optional columns (no bump): `Project.domain`, provenance fields on WorkItem/Issue/GamePlanItem/Annotation/TrackedKeyword/Playbook, `TrackedKeyword.location/device/priority/tags`, `Annotation.url`. Cascade delete (`projects.ts`) and export (v9) include the new tables. |
| Issues UI | `src/views/Issues.tsx`, `src/lib/issues/store.ts` | per-client register (sidebar **Issues**) and **Issues · all clients**. Status changes only; never deletes. |
| GSC store additions | `server/gscStore.mjs`, `server/gscApi.mjs` | `rankingUrls` → `/api/gsc/query-urls` (which URL ranked each day, from `d_qp`); `fleetSummary` → `/api/gsc/fleet` (every property's totals in one query). |
| City parser fix | `src/lib/engine/enrich.ts` | the `"<city>, <state>"` branch now applies the same checks as the comma-less one (ambiguous state codes need a known city; service/question words are never a city). "is tint legal, in georgia" was the city "legal" in Indiana. |
| MCP engine | `mcp/engine.mjs` | carries Ahrefs' `isSpam` (OR across tools), which the quarantine needs. |
| Quarantine + anchors | `mcp/anchors.mjs` | the app's quarantine rule (override → toxic verdict → Ahrefs spam), per domain, and the app's anchor classifier, shared by `anchor_report`, `anchor_plan_check`, `list_backlinks`, `quarantine`. |
| Tools | `mcp/tools/*.mjs`, `mcp/toolkit.mjs` | work, issues, annotations, rank, marketplace/link plan, site data/fleet. `server.mjs` now exports `server` and only opens stdio when run as a program. |

## 2. How to verify

```bash
cd mcp && npm install && cd ..
npm install --no-save fake-indexeddb
npx tsc -b --noEmit && npm run build
node test/vault_patch_check.mjs        # splice, tombstones, validation, routes, precondition, counts
node test/mcp_write_check.mjs          # the §2.10 acceptance run: real server, real MCP client
TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/vault_fixes_check.ts   # includes scenario "mcp"
```

All suites pass except the four that were already failing (`metrics_cache_check`,
`metrics_fixes_check`, `metrics_migration_check`, `real_check`; see the audit doc).

`test/mcp_write_check.mjs` proves, on two throwaway clients: project resolution
by name / any domain spelling / id and refusal of unknown ones; a work item
dry-run → create → idempotent re-create → update → complete (doneOn) → reopen
(doneOn cleared) → soft-drop, and disavow refused; an issue created,
deduped, verified and linked to its work item, with the fleet rollup; a
playbook applied to one month for two clients, re-applied with nothing created,
the grid, retire/revive keeping the step key; an annotation returned by
`gsc_history` on the day of the seeded cliff; a tracked keyword with a URL swap
and cannibalization flagged in `rank_history`, and `rank_movers`; a budget, a
planned link (vendor price, linked work item), a verified dofollow placement
and a nofollow one marked lost; and **a browser save landing between Claude's
read and write: 412, recomputed, 200, and the browser's rename and note intact**.

Scenario `mcp` in `vault_fixes_check.ts` runs the app's real `vault.ts` + Dexie:
a browser holds an **unsaved** edit to the row Claude patches. Result: the
browser's edit wins that row, Claude's other row and new issue survive the
browser's save, and the browser pulls them into IndexedDB.

## 3. The conflict status is 412, not 409

The spec says "on 409". The vault has always answered a stale base with
**412 `stale-base`** (browser PUTs included), and the patch route uses the same
code so there is one meaning. 409 is `tables-missing` / `shrink-refused` /
`no-vault`, which are not retryable.

## 4. Invariants (do not break)

1. **The patch route never deletes and never seeds a vault.** Upsert only;
   refuses a row that is tombstoned or whose client is tombstoned; 409 when no
   vault exists yet.
2. **Only whitelisted tables are patchable** (`PATCHABLE_TABLES` in
   `vaultPatch.mjs`): project, workItem, playbook, gamePlanItem, annotation,
   trackedKeyword, linkVendor, issue, linkPlanItem, linkBudget, serpCheck. GSC rows,
   backlink imports and paid Ahrefs results are written only by the app.
3. **A new table must be in `db.ts` before anything writes it.** A browser
   that pulls a table it does not know marks itself outdated and stops saving
   (by design). Deploy the schema first; the patch can only follow.
4. **A browser's unsaved edit beats a patch on the same row.** That is the
   merge rule in `vault.ts` for every writer; do not "fix" it for Claude.
5. **linkVendor paid fields**: `update_vendor_status` changes status/notes only.
   The browser's merge still folds in newer paid lookups by timestamp.
6. **No disavow through the MCP**: the kind is not in the tool enums,
   `apply_playbook` refuses a playbook with such a step, and `scrubDisavow`
   runs over every tool's output (`toolkit.mjs`). The in-app generator stays.
7. **Work item rules live in `work/model.ts`** — change them there, and both
   the app and the MCP follow.

## 5. Costs and known gaps

- Each Claude write moves the vault version; open tabs now wait for the
  writes to settle and re-pull the snapshot once per burst (§6). Bulk tools
  still help; a per-table sync would remove the cost (audit open item 4).
- `rank_history` has no Ahrefs source (not stored per day) and does not read
  the browser's `rankFact` (never uploaded); Search Console from the lifetime
  store is the per-day source, SERP checks the located one.
- Vendors have no dofollow or language field, so `list_vendors` cannot filter
  on them (it says so).
- `backfill_project_domains` has not been run against the live vault; run it
  with `dryRun: true` first.
- The MCP runs from the main checkout; after this lands, fast-forward
  `~/Claude/RankLens` and **run `npm install` in `mcp/`** before starting a new session.

## 6. Round 2 (same day): what the SFSC write test found, and the fixes

Claude ran every write tool against So Fresh So Clean. Everything reported
success, but several things never reached a screen. Fixed:

| Found | Fix | Where to see it |
|---|---|---|
| MCP-added tracked keywords invisible in Rank Tracker (it read only `rankFact`, the per-browser cache) | New **Tracked keywords** panel built from `trackedKeyword`; positions read from the lifetime store (`/api/gsc/series` + `/api/gsc/query-urls`), summarised by `src/lib/rank/trackedPositions.ts`, which the MCP's `rank_history` now also uses, so both report the same numbers. Shows target page, location/device/priority/tier/tags, Claude badge, "Wrong page ranks", URL swaps, days off target. "No data yet" instead of hidden. | Rank Tracker (top) |
| SERP Tracker ignored the roster | **Tracked keywords** panel: each keyword at its saved location (`src/lib/serp/location.ts` turns "Naples, FL" into DataForSEO's "Naples,Florida,United States") and device, "never checked", select and check with the same estimate/12-hour guard. MCP `run_serp_check` (plan and cost without `confirm: true`). | SERP Tracker (top) |
| `verify_link_placement` passed a homepage link for a /paint-protection-film/ placement | Each link is followed through its redirects and compared with the planned target: `verified` / `wrong-target` / `lost` (missing or not dofollow) / `unreachable` (status unchanged). Anchor compared separately (`anchorMatch`). HTML entities decoded. New plan status `wrong-target`. | Link Plan → Last check |
| `anchor_plan_check` dropped verified links | planned, ordered, live and verified all count until a backlink import has the link (then counted once, from the import) | MCP |
| Dry runs read as done | every summary says "Would …"; `writeReport` prefixes any that do not | MCP |
| No Link Plan screen, no budget editing | **Link Plan** screen per client and month: budget (editable), committed vs left, rows with vendor, price, status (editable), live URL, last check | sidebar → Link Plan |
| No way to see where Claude's writes landed | Server **activity log** (`server/activityLog.mjs`): every patch sent with `X-Vault-Actor: claude` is logged with before/after, `GET /__vault/activity`. **Claude activity** screen (per client and all clients) merges it with rows marked `createdBy/updatedBy: "claude"` from before the log existed; "Open" lands on the record, highlighted (`src/lib/recordNav.tsx`). | sidebar → Claude activity |
| No "who made this" on lists | `ClaudeBadge`, `EvidenceLine`, and an All / By Claude / By you filter on Work Plan & Log, Issues, Game Plan, Rank Tracker, Link Plan; playbooks marked in Campaigns | every list |
| Every Claude write re-downloaded the vault in every tab | `vault.ts` poll waits for a remote version to settle (unchanged for one poll, max 20 s) before pulling | — |
| Generic titles on playbook / link-plan items | Work Plan rows say "From the playbook: …" / "From the link plan: …" and link there (with the month) | Work Plan |
| Campaign grid: "not applied" looked like "planned" | hatched, dashed, "–" cells; legend; "Applied to / All clients" switch | Campaigns |
| Issues: linked work not clickable, verification hidden | verifiedHow shown with the date; linked work items open in the Work Plan; "Recorded by" visible | Issues |
| Sidebar overflowed short windows and scrolled the whole app (top bar included) | nav scrolls on its own | everywhere |

Other: `serpCheck` is now patchable (append-only rows from `run_serp_check`);
the acceptance test's test client moved to `test-detailer.invalid` so link
checks never reach a real site; `test/rank_serp_check.mjs` covers the new pure
pieces.

**Not done:** Kalraj's own UI/UX list never arrived (the prompt had a
placeholder). `backfill_project_domains` still has not been run on the live
vault (it does cover clients resolved through `client`, like SFSC).

## 7. Round 3 (same day)

| Found | Fix | Where |
|---|---|---|
| Issues screen collapsed: title "Is", one word per line, table invisible, sidebar squeezed | `PageHeader` wraps its actions onto their own line instead of squeezing the title; the sidebar is `shrink-0`; `FillView` scrolls when its content is taller than the window; the Issues table has a minimum height | Issues (any narrow window) |
| SERP "Check other keywords" on Philadelphia | already fixed in round 2 (the report came from a tab on the old build); the state now starts blank rather than Pennsylvania when the client's is unknown | SERP Tracker |
| A check where the client was not found showed "—" | "Not in top N" (N = organic results returned) and "Not in pack" / "No pack shown", same words in both SERP tables and the MCP | SERP Tracker |
| Rank Tracker: panel full of positions above "No rank history yet" | the comparison is labelled as this browser's own backfill; with the store live, the text says the tracked keywords above already have live data | Rank Tracker |
| "Wrong page ranks" read as current | "Wrong page 8 of 28 days", muted with "target ranks now" when the last 7 days' top page is the target; the column shows the page ranking now (7 d). `rank_history` gains `rankingUrlLast7Days`, `daysWithRankingData`, `targetRanksNow` | Rank Tracker |
| Playbooks missing from activity | client-less records (playbooks) are part of every client's activity, in the server log's project filter and on the screen | Claude activity |
| Changed fields as raw JSON | `src/lib/activityFormat.ts`: "Status: verified → wrong-target", "Last check: dofollow link to /?utm…, anchor "Visit website", wrong target"; shared by the screen and `list_activity` | Claude activity |
| No way to ask "where did it land" | MCP `list_activity` (project or all, since, type): time, record, readable changes, the screen that shows it | MCP |
| Trash icons | Work Plan: "Drop" (it always soft-dropped; the icon said delete). Game Plan: "Remove" now archives (`archivedAt`) instead of hard-deleting; adding the same keyword again revives the row. Campaigns: "Archive playbook" (it always archived) | Work Plan, Game Plan, Campaigns |

## 8. Round 4: small issues (same day)

| Found | Fix | Where |
|---|---|---|
| From Link Marketplace, clicking Issues highlighted Issues but kept showing the marketplace until another screen was clicked | Could not be reproduced locally (dev, production build, live-size data). The one React path that keeps an old screen mounted after the menu changed is a Suspense boundary shared by every view: while the new view's code downloads, the old view is hidden rather than removed. The boundary is now keyed per view (the old view goes in the same commit), and every view's code is fetched in the background 4 s after startup, so a click no longer waits on a download | `src/App.tsx` |
| SERP checks read only the top 10, so a client at #17–45 always read "Not in top 10" | Depth is now chosen per run: Top 10 / 30 / 50 / 100, default 100, remembered per browser. The companion sends `depth` per item (one page when not given, so old callers pay nothing more); the estimate and the hosted daily DataForSEO ceiling count every page. MCP `run_serp_check` takes `depth` (default 100) | SERP Tracker, `companion/providers/dataforseo.mjs`, `server/companionMount.mjs`, `mcp/tools/rank.mjs` |
| Game Plan items could not be archived through the MCP | `update_game_plan_item` takes `archive: true` (the app's Remove; kept, never deleted) and `archive: false` (brings it back); `game_plan` leaves archived items out unless `includeArchived`, and now reads the table directly so a change shows at once instead of after the 5-minute whole-vault cache | MCP |

**SERP depth cost.** DataForSEO bills Google Organic per 10 results, so depth
100 is ten SERPs: $0.006 a keyword on the standard queue (was $0.0006), $0.02
live (was $0.002). For scale: 60 clients × 10 tracked keywords weekly is
2,600 checks a month, about $15.60 at depth 100 against $1.56 at depth 10.
The run panels show the price per keyword next to each depth, and the
confirmation shows the total before anything is spent.

**Vault size.** Stored checks keep page one in full (what the SERP view
shows) and deeper organic results as rank + domain only, plus the URL when it
is the client's own page; other modules from deeper pages are dropped
(`src/lib/serp/depth.ts`, `compactSerpItems`). Every organic result stays, so
"#23" and "Not in top 100" still read from the stored items. A check records
the depth it asked for (`SerpCheck.depth`; none = 10), and a shallower check
no longer counts as "checked in the last 12 hours" for a deeper run.

## 9. Hardening from the audit review (2026-09-28)

The audit session's review of the write path (docs/AUDIT-2026-09-24.md,
"Follow-up 2026-09-25 (2)") reported four problems in this session's code.
All four are fixed:

| Finding | Fix | Test |
|---|---|---|
| MEDIUM: `/__vault/patch` took any `keyPath`, so `{op:"put", table:"project", keyPath:"name", row:{id:"p-other", name:"Acme"}}` replaced (dropped) the project named Acme | `PRIMARY_KEY` per table in `server/vaultPatch.mjs` ("id" for all); any other keyPath is a 400 `bad-key-path`. This also removes the shared-index problem with two keyPaths in one patch | `test/vault_patch_check.mjs` |
| LOW: `readTables` handed out its cached arrays, so an in-place edit followed by a failed write leaked into the next read | the cache stores, and hands out, copies (`structuredClone`) | `test/mcp_write_check.mjs` |
| INFO: `/__vault/activity?before=` paged by `at`, which every entry of one patch shares, so a page boundary inside a bulk create skipped the rest | each entry carries `n` (its place in the patch); `before` takes the `next` cursor (`"<at>:<n>"`) the route now returns on a full page; a bare time still means "older than this" | `test/vault_patch_check.mjs` |
| BUG: an interrupted daily GSC backup (VACUUM INTO straight to `gsc-<date>.sqlite`) opened empty, was kept as one of the seven, and blocked that day's retry | `backupTo` writes `<dest>.partial`, checks it (`PRAGMA quick_check`, has tables), then renames; the daily job deletes any `gsc-*.sqlite` that has a `-journal` beside it (left by the old code) before deciding whether today is done | `test/gsc_store_check.mjs` |

Not changed: tombstones still prune at 90 days, and `/__vault/tables` still
reads the whole file. Both were reported as information only.

The GSC store scaling proposals (worker-thread reads, weekly compressed
backups, incremental vacuum) are **parked**: the storage choice (Hostinger
SQLite or Cloudflare) comes first, and no lifetime GSC is loaded for the
other clients until that database is built and tested.

## 10. Links to a page (2026-09-28)

Paste one of a client's URLs, or a path on its site ("/ceramic-coating/"),
and see every backlink that reaches it. **Backlinks → Links to a page** in
the app; `links_to_page` in the MCP (69 tools). Both run
`src/lib/backlinks/linksToPage.ts`, so they give the same answer.

A link "reaches" the page in one of three ways, each labelled:

- **This URL:** the link's target is the page by the importer's own URL key, so http/https, "www.", a trailing slash and tracking parameters don't count.
- **Another spelling:** letter case, a query string, `/index.html` (the lenient key agrees).
- **Via redirect:** the link names another URL that a redirect check traced to this page. On SFSC, `/ceramic-coatings-naples-fl/` redirects to `/ceramic-coating/`. That page had 12 referring domains by its own URL and has 90 once the redirect is counted, 192 of its 204 links through it.

It also shows:
- a summary: referring domains, links, dofollow, new in 90 days, lost (checked) and reported lost (a crawler's flag);
- Search Console's own incoming-link count, from the newest "Top target pages" import;
- the other URLs counted as this page;
- one row per referring domain, or every link;
- the anchor mix, with the same classifier as Anchors;
- the Link Plan items aimed at the page.

A URL that itself redirects says so and offers the page it lands on. The
"most-linked pages" picker folds redirected URLs into the page they land on.
Spam-quarantined domains are left out unless "Include spam" is ticked, with
All Links' rules, since the links come through Anchors' `useReportLinks`.

Ways in:
- the page drawer ("Backlinks to this page");
- a target page in the Link Plan;
- a row of Anchors → By target page.

All of them go through `src/views/backlinks/openLinksToPage.ts`, a small file that doesn't load the Backlinks code.

Refactor: the URL-key functions moved unchanged from `canonical.ts` to a pure
`src/lib/backlinks/urlKey.ts` (re-exported from `canonical.ts`), so the MCP
keys a pasted URL exactly the way the importer keyed the links.

Tests: `test/links_to_page_check.mjs` covers the rules, and
`test/mcp_write_check.mjs` covers the tool end to end: a path, a redirect,
Google's count and plan items.

## 11. DR from the metrics cache in the MCP (2026-09-28)

The app fills a backlink's empty DR and traffic from the shared metrics cache:
paid Ahrefs checks and Marketplace imports, in `domainMetricsResult`. The
MCP didn't, so a domain the app showed at DR 55 read `null` through
`list_backlinks`, `links_to_page`, `anchor_report` and `refdomain_summary`,
and lists sorted by DR came out in a different order.

The pure half of `src/lib/metricsCache.ts` (host keys, folding rows into the
newest answer per host, `fillMetricGaps`) moved unchanged to
`src/lib/metricsCore.ts`, which `metricsCache.ts` re-exports. `mcp/anchors.mjs`
`linksWithQuarantine` now fills links and domains by the same rules:
- the key is the domain's host, which in the app is its domain key;
- the newest answer wins;
- a DR the export carried is never overwritten.

A filled value says where it came from (`domainRatingFrom`: "ahrefs check" or
"metrics import"). Covered in `test/mcp_write_check.mjs`.

## 12. Keyword cannibalisation (2026-09-28)

This finds the keywords where two or more of a client's pages compete, so
Google splits the impressions between them (and swaps which one it shows)
instead of ranking one page well. It's a **Cannibalisation** screen, after
Pages in the sidebar, and `cannibalisation_report` in the MCP (70 tools).
Both run `src/lib/rank/cannibalisation.ts`.

- **Data:** Search Console's keyword × page rows for the range. Only the
  lifetime store has them, since a standard export has no keyword ↔ page link.
  Other clients get an explanation instead of an empty table.
- **A page competes** when it takes 10%+ of the keyword's impressions (and 5+)
  at an average position in the top 30. A keyword is judged when it has 20+
  impressions. Spellings of one URL (a #fragment, a query string) are one page.
- **Left out by default** (both have a switch):
  - branded keywords;
  - the **Business Profile link**: the homepage tagged `?utm_source=GBP`/GMB/google business, which is the map-pack listing at ~#1 and not an organic page. On SFSC it made 51 "cannibalised" keywords out of 28 real ones.
- **Severity:**
  - high: the target page (a tracked keyword's or a Game Plan target) is not leading, or a close split (the second page has 30%+ and both are in the top 20);
  - medium: the second page has 20%+;
  - low: otherwise.
- **Page pairs:** pages that compete on the most keywords, the merge-or-differentiate candidates. Clicking a pair lists its keywords.
- **The keyword sheet:** each page's share, position and clicks; the target and whether it leads; how often the daily top page changed (from `query-urls`); "Backlinks" per page; and **Record as an issue**. That creates a duplication issue with dedupeKey `cannibal:<keyword>`, which is the key the MCP tells Claude to use, so nothing is recorded twice.

On live SFSC data (last 90 days): 422 keywords checked, 28 cannibalised
(5 high), 798 impressions split off. The top pair is
`/blog/best-ceramic-coating-cars-naples-fl-guide/` vs `/ceramic-coating/` on
6 keywords. For "southwest florida ceramic coatings", the top page changed 19
times in 87 days.

Tests: `test/cannibalisation_check.mjs`, and `test/mcp_write_check.mjs` for
the tool end to end.

## 13. SFSC follow-up, storage comparison, preload fix (2026-09-28)

- **SFSC:** Claude recorded through the MCP:
  - a high duplication issue, "the ceramic coating blog guide competes with /ceramic-coating/ on 6 keywords" (dedupeKey `cannibal:southwest florida ceramic coatings`);
  - two linked October Work Plan items: fold the guide into `/ceramic-coating/`, then 301 it.

  The evidence: over 90 days the guide had 39 keywords, 636 impressions, 0 clicks and 0 backlinks, all shared with the service page, and the top page swapped 19 times in 86 days.
- **Storage:** see `docs/STORAGE-COMPARISON-2026-09-28.md`. The recommendation is to stay on SQLite on Hostinger, add nightly off-server backups (R2) and worker-thread reads, and test before loading anyone. It waits on Kalraj's decision and the Hostinger plan details.
- **Preload fix (audit follow-up 2026-09-28, Low):** a failed background preload no longer reloads the page. `src/lib/backgroundPreload.ts` makes the `vite:preloadError` handler stand down while the preload runs. Reproduced with a missing Campaigns chunk: before the fix the page reloaded at about 7.7 s with nobody touching it; after, it stays. Clicking Campaigns still reloads once to pick up a new build, as designed.

## 14. Hostinger hardening for the lifetime GSC store (2026-09-29)

Kalraj decided to keep the store on SQLite on Hostinger. Cloudflare R2
off-server backups come later, after the VisualMap/LinkMap connection works.
Built:

| What | Where | Why |
|---|---|---|
| **Reads on a worker thread.** Summary, keywords, pages, keyword × page, series, ranking URLs, fleet, devices and countries run on a thread with its own read-only connection. In WAL mode a reader never blocks the writer. If the worker can't start, crashes or hangs (60 s), the read is answered on the main thread, as before. Writes and cheap metadata stay on the main thread. `RANKLENS_GSC_READ_WORKER=0` turns it off. `/api/gsc/status` shows `reader`. | `server/gscReader.mjs`, `server/gscReadWorker.mjs`, `server/gscApi.mjs` | Audit item 12: a big read held every request |
| **Incremental vacuum.** New stores are incremental from the start, and an existing one is converted once, at its first open (the 21 MB live store takes about a second). A delete answers immediately; `compactInSlices` then frees space 1,024 pages at a time with the event loop free between slices. `compactIfSparse` (boot, tests) frees only the free pages; it no longer rewrites the file. | `server/gscStore.mjs` | Audit item 13 |
| **Paced backup.** The daily copy uses `sqlite.backup()` in a worker, 256 pages a step, sleeping between steps to hold about 5 MB/s (`RANKLENS_GSC_BACKUP_MBPS`). It's written as `.partial`, switched to a self-contained file, verified (`quick_check` and tables), then renamed. It never runs twice at once. Where Node has no `backup()`, it uses `VACUUM INTO`, still off the main thread. | `server/gscBackup.mjs`, `server/index.mjs` | The plan's disk does 20 MB/s, shared by 3 sites |
| **Load-and-crash self-test.** Runs in its own folder (`STATE_DIR/gsc-selftest`), never on the live store:<br>1. loads N synthetic sites shaped like SFSC plus large ones;<br>2. times every read through the worker, and measures main-thread pauses and memory;<br>3. kills a writer mid-write and checks integrity and that no day is half-written;<br>4. interrupts a backup, restores one and compares row for row;<br>5. deletes a large property and compacts in slices.<br>It writes `report.json` and removes everything else. On the server: `POST /api/gsc/selftest?confirm=run[&sites&big&days&writeMBps]` (it refuses without 3× the size free), `GET /api/gsc/selftest`, `POST /api/gsc/selftest/stop`. It runs as a child process, so a failure can't take the site down. | `server/gscSelfTest.mjs`, `server/gscSelfTestRunner.mjs` | The gate before loading every client (comparison §4) |

Tests: `test/gsc_hardening_check.mjs` covers:
- conversion, and new stores starting incremental;
- the worker giving the same answers as the store for every read;
- the main thread staying free: a 68 ms read paused it 68 ms directly and 2 ms via the worker;
- fallback when the worker can't open the store;
- sliced compaction;
- the paced backup: pacing, verification, and an interrupted one never kept;
- the runner end to end.

**Not done yet:**
- Running the self-test on Hostinger. It writes about 1 GB, paced, and needs Kalraj's OK and a quiet hour.
- "Track all" and the backfill, which come only after that passes.
- R2 off-server backups (after LinkMap).

## 15. Loading only what's needed, and deletes that reach the server (2026-09-29)

**The Hostinger self-test** (60 sites plus 2 large, 993 MB, Node 22.18) passed 11 of 12 checks:
- reads through the worker paused the main thread 17.6 ms at most;
- the crash, backup (5.0 MB/s) and restore checks all passed.

The failure: deleting a large property held the main thread for **12.7 s**, and compaction slices for 0.4 s. Fixed:
- `deleteSiteInSlices` deletes day slices that adapt to about 50 ms each; each slice removes its rows and its `fetched` markers in one transaction;
- compaction slices adapt to about 40 ms.

The API's delete uses the sliced version. Locally, a large delete now pauses the main thread 42 ms at most.

**Network audit.** On load and while idle, the app made:
- one `/__vault/meta` every 4 s, forever, even in a hidden tab;
- a whole-vault download (11 MB) whenever anything changed, one Claude record included;
- a client-list push on every page load.

Every screen otherwise asks only for what it shows (cached for 10 minutes). Fixed:
- **Table-by-table pulls:**
  - `/__vault/meta?tables=1` returns a fingerprint per table (sha1 of its bytes, cached per version);
  - `/__vault/tables` also serves `~tombstones` and, with `hashes=1`, the fingerprints of the exact bytes read;
  - `vault.ts` `pullChanged` downloads only the changed tables plus the tombstones.

  This is safe because a merge only adds or updates the rows it's given, and deletes only through tombstones. Anything that doesn't line up falls back to the full pull. Covered by `vault_fixes_check` "partial": Claude's patch and a delete from another device both arrive with no whole-vault download.
- **Polling:** none while the tab is hidden (it checks at once when shown again); every 20 s after 2 minutes idle.
- **The client-list push:** sent only when the list changed, or daily. It now also waits for the vault to load, so a half-loaded browser can't replace the server's list with a short one.

**Deleting a project now deletes it on the server too.** `src/lib/projectPurge.ts`, before the local delete, removes:
- the project's Search Console history, unless another project shares the property (`DELETE /api/gsc/data`);
- its backlink cache (`DELETE /api/companion/v1/clients/:id/data`);
- its activity entries (`DELETE /__vault/activity?project=&confirm=`).

A failure there throws, and nothing is deleted. The dialog lists what goes and reports what the server removed.

Verified end to end on a local production server, with a throwaway client holding data everywhere:
- after the delete, every place was empty and the client left the registry;
- the other 38 clients were unchanged (the one difference was an issue this browser had recorded locally the day before).

Tests:
- `vault_patch_check` (activity purge);
- `companion_check` (cache delete, path ids refused);
- `gsc_hardening_check` (sliced delete).

Deliberately unchanged:
- Soft states, which are archives by earlier decisions, not deletes: Work Plan "Drop", Issues "Won't fix", Game Plan "Remove", Campaigns "Archive playbook", Link Plan "cancelled".
- The shared paid-metrics cache (`domainMetricsResult`).
- The server's dated backups, which age out on their own (7 days).

## 16. Heavy writes on a worker thread (2026-09-29)

The full Hostinger self-test still saw one delete slice hold the main thread
for 5.4 s. Traced on Hostinger, a lighter run's slices took 20–219 ms for the
same work, with a steady WAL, so the code isn't slow. The plan's throttled
disk (20 MB/s, shared) can make one ordinary write wait seconds once its
allowance is spent, and the full run had just written about 2 GB.

So heavy writes no longer run on the main thread:
- `server/gscWriter.mjs` and `server/gscWriteWorker.mjs` run a worker with its own read-write connection (`housekeeping: false`), handling:
  - `replaceDays` (the fetcher, via `createGscIngest({ write })`);
  - `deleteSiteInSlices` (`DELETE /api/gsc/data`);
  - `compactInSlices`.
- Calls run one at a time, in order.
- It falls back to the main thread if the worker can't start or dies. Every call is idempotent, so a retry is safe.
- Both write connections set `busy_timeout = 15000`, so a small main-thread write (tracking on or off) that meets a worker transaction waits instead of failing.
- `RANKLENS_GSC_WRITE_WORKER=0` turns it off, and `/api/gsc/status` shows `writer`.

Also:
- The first and last day of a property are found by index seeks: `MIN` and `MAX` asked together, or through a `UNION`, scanned every row.
- Delete slices start at 2 days.
- Compaction checkpoints every 8 slices.
- The self-test traces each slice and deletes through the writer.

Locally, a large delete and its compaction now pause the main thread under 1 ms (14 checks pass). `gsc_hardening_check` covers:
- the worker's writes matching the store's;
- the fetcher writing through it;
- the main thread staying free (1 ms) during a heavy delete;
- a main-thread write waiting its turn;
- the fallback.

## 17. Off-server backup to Cloudflare R2 (2026-09-29)

The daily copy now also leaves Hostinger: `server/offsiteBackup.mjs` +
`server/r2Client.mjs` (S3 API, SigV4 via node:crypto, no SDK). No Worker is
involved — the Hostinger server uploads straight to RankLens's own bucket,
`ranklens-backups`, which is separate from the account's other projects
(setup-kit, cloudpush, nvscustoms). The code refuses any bucket whose name does
not start with `ranklens`, so it can never prune another project's bucket.

**What goes up**, once a day under `sets/<YYYY-MM-DD>/`, each gzipped: today's
verified local GSC backup (never the live store), the vault, the activity log
and the client registry. `manifest.json` (sha256 + sizes) is written last; a
set without it is unfinished and is removed. The Google token and companion
token are never included. Each set is read back from R2 and checked against
its manifest before it counts.

**Staying free (R2 free tier: 10 GB-month, 1M writes, 10M reads):**
- Hard cap, 8 GB by default (`RANKLENS_R2_MAX_GB`, clamped to 9.5 whatever it
  says). Room is made before upload by removing the oldest sets (never the
  newest). An upload that would still pass the cap stops at that part and its
  parts are discarded. The test proves the bucket never goes over, even
  mid-upload.
- Retention: 7 daily, 4 weekly and 6 monthly sets (about 14).
- About 2,000 writes a month. Downloads are free.
- Unfinished multipart uploads from a restart are aborted on the next run.

**Schedule:** hourly check from 20 min after boot. It waits for today's local
GSC backup and is a no-op once today's set exists (state in
`$RANKLENS_STATE_DIR/offsite/state.json`). Disk reads are paced at 5 MB/s
(`RANKLENS_R2_READ_MBPS`).

**Routes** (signed in):
- `GET /api/backup/offsite` — status, sets, bytes used, cap, last run.
- `POST /api/backup/offsite/run?confirm=run` — runs now, 202; follow it with
  GET.
- `POST /api/backup/offsite/verify?date=latest|YYYY-MM-DD` — downloads,
  gunzips and hashes; writes nothing.

**Env (hPanel):**
- `RANKLENS_R2_ACCOUNT_ID`, `RANKLENS_R2_ACCESS_KEY_ID`,
  `RANKLENS_R2_SECRET_ACCESS_KEY`. The token must be Object Read & Write,
  scoped to `ranklens-backups` only.
- Optional: `RANKLENS_R2_BUCKET` (default `ranklens-backups`),
  `RANKLENS_R2_MAX_GB`.
- Unset means off, and the boot log says what is missing.

**Restore:** `node scripts/r2-restore.mjs --list`, then
`--date latest --out ./restore`. It downloads, unpacks and checks the set.
Putting a file back into the live server is a separate, deliberate step.

**Tests:**
- `test/offsite_backup_check.mjs` (17), against `test/lib/fakeR2.mjs`, an
  in-memory S3 that checks every signature. SigV4 is also checked against
  AWS's published example.
- `test/offsite_server_check.mjs` runs the real server process.

## 18. Track all, Portfolio, pre-delete copy cleanup (2026-09-29)

**Track all** (`server/gscTrackAll.mjs`, `POST /api/gsc/track-all`) is a
standing switch over the per-property `tracked` table:
- While it is on, every property a registered client points at is tracked,
  including clients added later (checked at the start of each fetcher run).
- Turning a property off by hand is remembered as an opt-out, so the switch
  never turns it back on.
- Turning the switch off only stops adding properties. Nothing is untracked
  or deleted.
- Its state lives in `gsc/track-all.json`, beside the store.
- Switching it on needs `?confirm=track-all`.
- The newly tracked properties go into the fetcher's own queue, one at a time.
  Each one backfills the ~16 months Google still has.

The fetcher now waits out Google's "too much" and retries 3 times, after 30
s, 60 s and 120 s. That covers 429, 5xx and quota messages; a 403 is not
retried. If the limit lasts beyond that, only that property stops for the run.
`companion/gsc.mjs` errors now carry `status`.

`/api/gsc/status` gains:
- `backfill`: `{tracked, complete, daysMissing, daysExpected}`;
- `properties[url].backfill`: `{daysMissing, complete}` per tracked property;
- `trackAll`.

**Portfolio** (`src/views/Portfolio.tsx`, the first all-client entry in the
sidebar) shows every client in one table:
- clicks, impressions and position for the last settled 28 days against the
  28 before, with fleet totals and counts of clients up or down 10%+;
- each client's GSC history state: complete, syncing (days to go), queued,
  error with the reason, not tracked, or no property.

The Track all switch and its progress bar live on this screen. It polls every
5 s only while the fetcher runs, otherwise once a minute, and never while the
tab is hidden.

**Pre-delete copies.** The whole-store copies taken before a permanent client
delete (`purge-*.sqlite`) are kept 30 days, and never more than the newest 5
(`prunePurgeCopies` in `gscBackup.mjs`, run with the hourly backup check).

**Phone top bar:** it had crept back to 19 px wider than a 375 px screen once
"vs previous period" was added. The date label drops the year on a phone, and
the compare button is tighter. Checked on Portfolio, Today and Campaigns.

Tests: `test/gsc_track_all_check.mjs`.

## 19. Alerts (2026-09-29)

`server/gscAlerts.mjs` and `GET /api/gsc/alerts[?client=&fresh=1]` work out
what needs attention for every tracked client. They compare the last settled
week (the last 3 days are left out, because Google lags) with the four weeks
before it, averaged to a week.

| Alert | When |
|---|---|
| Clicks down | 30%+ down on a 20+ click week (high at 50%+) |
| Impressions down | 40%+ down on a 500+ week |
| Top-10 keywords slipped | 8+ clicks in the four weeks, now 5+ places lower or gone (high if one had 40+ clicks) |
| Pages at half | pages that had 5+ clicks a week, now at half or less |
| Clicks up | 30%+ up, a "win to tell the client" |
| Sync failing | the fetcher's last try failed |
| Sync stale | nothing new stored for 7+ days |

A client whose four-week baseline isn't fully stored yet gets no data alerts,
because a half-done backfill would read as a surge.

Results are cached 30 minutes, and reads go through the read worker. The list
shows as "Needs attention" on Portfolio, with wins apart, and as the MCP tool
`alerts` (project, severity, fresh). Tests: `test/gsc_alerts_check.mjs`.

## 20. Project domains written; Search Console property matcher (2026-09-29)

- `backfill_project_domains` was run on live with the user's OK. It set 32
  domains. Six projects still have none: FD Window Tint, Superior Sounds,
  Pristinedetailmn, Saints Auto Glass, Car Kulture and Pure Precision Custom
  Detailing.
- `App.tsx`'s registry fingerprint now includes `project.domain`. Before, a
  change to the domain alone waited up to a day for the registry's refresh
  push.
- The Portfolio card "Clients without a Search Console property"
  (`GscPropertyMatcher.tsx`, `lib/gsc/matchProperties.ts`) works like this:
  - It lists the properties the connected Google login can see (sites.list)
    and matches them by domain. A Domain property comes first, then
    https://www., https://, and http.
  - Only root properties count, so a /blog/ property never matches. A
    look-alike host never matches either.
  - A property that login cannot read (`siteUnverifiedUser`) is "no access".
  - Clicking Apply (per client, or Apply all) sets the property, pushes the
    registry, and starts `/api/gsc/refresh` for each client (the 16-month
    backfill).
  - Clients with no match are listed as "Not found in your Google account",
    for the user to get access to.

Tests: `test/gsc_match_properties_check.ts`.

## 21. HARD RULES: Search Console is connected and synced by the user only (2026-09-29)

These are the user's rules, and they replace §18's "Track all" and §20's
Apply buttons:

- **Only the user connects a client to Search Console**, by hand, on
  Imports. Portfolio's card is now a read-only "Search Console connection
  check" (`GscConnectionCheck.tsx`). For each client it shows connected and
  synced, connected but never synced, or not connected. "Check my Google
  account" says whether the property is in the Google login's list, and only
  reads. "Open in Imports" goes to that client's connection.
  `GscPropertyMatcher.tsx` is deleted.
- **Nothing syncs automatically.** "Track all" is removed: `gscTrackAll.mjs`,
  the `/api/gsc/track-all` route and its UI. A property is tracked only by
  the user's own sync (`/api/gsc/refresh` from Imports).
  `server/gscTrackAllRetire.mjs` runs once at boot while
  `gsc/track-all.json` exists. It untracks exactly the properties the switch
  added (tracked within a minute of its `since`), then renames the file to
  `.retired`. The user chose "stop syncing, keep data" for those 19.
- **No Google connection, no sync.** `canSync` is the companion's
  `status().connected`:
  - `gscIngest` runs and refreshes do nothing without it (no request, no
    write) and report `fetcher.blocked`;
  - `/api/gsc/refresh` and `/api/gsc/track?on=1` answer 409
    `gsc-not-connected` before anything is marked;
  - `/api/gsc/status` reports `google: {connected, reason}`, and Portfolio
    shows a red "nothing is syncing" banner.
- **Claude's MCP** has no tool that connects a property or starts a sync.
  If one is ever added, it only proposes, and it waits for the user's yes.
- **Accuracy:** Portfolio and `fleet_overview` show 28-day numbers only for
  clients being synced. A stopped client's data is kept but not shown as
  current, because it would read as a false drop.

Tests: `test/gsc_sync_rules_check.mjs`, which replaces `gsc_track_all_check`.

## 22. Connected clients sync in the background; connecting through the MCP asks first (2026-09-30)

The user refined §21:
- **The user connects** each client's property: on Imports, or through the
  MCP when they ask for it.
- **Once a client is connected, it syncs in the background**, with no
  buttons.
- The hard rules stay: nothing syncs while Google is disconnected, and
  nothing ever connects a client except the user.

- **`server/gscAutoSync.mjs`** checks every 2 minutes. While Google is
  connected, every registered client that has a property and isn't tracked
  yet gets tracked, and its sync is queued with the fetcher (the 16-month
  backfill first). Clients with no property are never touched. Under this
  rule, the clients §21 stopped resume syncing, because their properties are
  set.
- **The MCP tool `connect_gsc_property`** takes project, property and
  confirm:
  - Without a property, it lists the Google account's properties that match
    the client's domain.
  - Without `confirm`, it previews only: the current property, the proposed
    one, whether the login can read it, and whether another client uses it.
  - With `confirm: true`, which goes only after the user's yes, it writes
    `project.gscProperty` into the vault, then calls
    `POST /api/gsc/connect?confirm=<property>`. That call updates the registry
    entry and starts the sync. If the server refuses, the vault write is
    rolled back.
- **New server routes:**
  - `GET /api/gsc/google-properties` (read-only);
  - `GET /api/gsc/connect` (preview);
  - `POST /api/gsc/connect`, which needs `confirm` to equal the property and
    refuses when Google isn't connected, when the login can't read the
    property, or when another client already uses it.
- **Portfolio's connection check** lists only the clients that are not
  connected. It stays read-only; "Open in Imports" takes you to the client.

Tests: `test/gsc_sync_rules_check.mjs` §6 and §7, and `mcp_write_check`.

## Round 7, Session C: monthly PR (2026-09-30; pure parts first, the rest after Session A landed, see "Session C, finished" below)

**Status: partial, on purpose.** Session A (the tables, file store and the
approved-release lock) was not on `main` when this session ran, so everything
that needs it is **not built**. What is built touches only files Session C owns
and imports nothing from Session A. Nothing is wired into `server/index.mjs`,
the MCP or the app, so this deploys inert.

### Built

| File | What it does |
|---|---|
| `src/lib/pr/syndication.ts` | `parseUrlList` (pasted text → clean, de-duplicated URLs, refused lines listed), `normalizeSyndicationUrl`, `controlUrl` (a made-up page on the same host), `classifyControl`, `judgeSyndication`, `registrableDomain`. |
| `src/lib/pr/template.ts` | `templateFingerprint(html)`: a hash of the page skeleton, from the top and bottom of the page, so the article length doesn't change it. `""` when there's too little structure. |
| `src/lib/pr/networks.ts` | `groupIntoNetworks`: placements that share a site, a distribution partner in the same week, or a template in the same week are one network. Gives total placements, independent sources and unique domains. |
| `src/lib/pr/report.ts` | `summarizeSyndication`: live, link-missing, gone, unverified, **independent live sources next to total placements**, dofollow count, hosts whose status codes can't be trusted, and a one-line headline. |
| `server/syndication.mjs` | `controlTest`, `controlTests` (one per host), `checkSyndicationBatch`. Every hop is checked so a pasted private address, or a redirect into one, is refused (`assertPublicUrl`). |
| `test/pr_syndication_check.mjs` | Covers all of the above, including a local test server with an honest-404 host, a 200-for-everything host and a redirect-to-home host. |

### The control test, as built

- One made-up address per **host**, not per registrable domain, because
  subdomains on blog platforms behave differently.
- Verdicts: `honest-404`, `soft-200`, `soft-redirect`, `blocked`, `error`,
  `unreachable`.
- A link found in the page counts as live whatever the host says. A 200 with
  **no** link on a soft host is `suspect-soft-404`, never "live". `statusTrusted`
  is true only for an honest-404 host.

### Decisions I made that the main session should confirm

The original §3 text isn't in the repo, so these come from the Session C list in `ROUND-7-PLAN.md`:
1. **Network rule:** `same-domain`, or `partner+week`, or `template+week`, chained.
   A rolling 7-day window (`WINDOW_DAYS`), not a calendar week. A placement with
   **no date** counts as inside the window, so the report never claims
   independence it can't show.
2. **"Independent sources"** counts networks. "Independent live" counts networks
   with at least one live, linked placement.
3. **Template fingerprint** is a hint only; it never groups placements without
   the same week.

### Not built (waiting on Session A)

- `create_pr_release`, `approve_pr_release`, `add_syndication_urls` in `mcp/tools/pr.mjs`.
- `src/views/PrReleases.tsx`.
- Versioned releases, the approval lock and the stored fact-check result. These
  need `prRelease` and the vault patch guard.
- Saving syndication rows to the `syndication` table, including the network group.
- Acceptance 6 end to end. **It needs SFSC's August 2026 syndication URLs.**
  SFSC's August link plan and annotations are empty, and I didn't page its 9,417
  backlinks for first-seen dates in August.

### For the main session / other sessions

- `checkSyndicationBatch` takes `checkLink(url, clientDomain, {targetPage, anchorText})`.
  Pass Session D's shared `checkPlacement` once it has moved out of
  `mcp/tools/marketplace.mjs`. Ask D to also return a hash of the page HTML, or
  the HTML itself, so `templateFingerprint` can run without a second fetch.
- **Node and `.ts` imports.** `server/syndication.mjs` imports
  `src/lib/pr/syndication.ts`. No server file imports a `.ts` file today. Hostinger is
  set to "Node 22.x"; before wiring it into `server/index.mjs`, check
  that the live Node strips types without a flag (22.18 or later), or this import will crash the boot.
  Session D's shared-module plan has the same dependency.
- My worktree's `node_modules` was stale (no `fake-indexeddb`, no `mcp/node_modules`),
  so 19 suites failed to start. `npm ci` in the root and in `mcp/` fixed it.

### Tests

All 58 `test/*_check.*` suites pass, including the ones that used to fail
(after `npm ci`), and `npx tsc -b --noEmit` is clean.

## 23. Round 7, Session A: the foundation (2026-09-30)

See `docs/ROUND-7-PLAN.md`. This is what Sessions B–E build on.

**The file store.** `server/filesStore.mjs` and `server/filesApi.mjs` use the
R2 bucket `ranklens-files`, with the same R2 account and token as backups.
- **Keys:** content-addressed, `f/<2>/<sha256>`, so an upload is stored and
  counted once.
- **Size:** at most 10 MB per file. The bucket has a **hard 4 GB cap**
  (`RANKLENS_R2_FILES_MAX_GB`, clamped at 4). The backup cap drops 8 → 5 GB
  (max 5.5), so 9 GB in all, under R2's free 10 GB.
- **Types, judged by the bytes:** PNG, JPEG, WebP, GIF, PDF, and gzipped HTML
  (declared `text/html`, stored with `Content-Encoding: gzip`). No SVG, since
  it can carry script.
- **No deletes.**
- **Routes,** signed-in only; POST is same-site and 60/min:
  - `POST /api/files` (raw body + `Content-Type`, optional `X-File-Name`)
    → 201 `{ref}`, or 200 `{ref: {…, deduped}}` when it's already there;
  - `GET /api/files/usage`;
  - `GET /api/files/<sha256>` → 302 to a 5-minute presigned R2 link, so an
    `<img src>` works;
  - `?json=1` → `{url, expiresAt}`.
- `r2Client.mjs` gains `presignQuery`, tested against AWS's worked example,
  and `presignGet`.
- Client helpers: `src/lib/files/files.ts` (`uploadFile`, `fileUrl`,
  `filesUsage`) and `mcp/filesSource.mjs` (`uploadFile`, `fileLink`).

**The tables** (Dexie v25; `src/lib/placement/types.ts`, all at once):
- `placementKit`, `placementVersion`, `authorProfile`, `prRelease` and
  `syndication` are project-scoped.
- `googleUpdate` is global.
- `FileRef`, `CheckFinding`, `PR_LOCKED_FIELDS` and `PR_LOCKED_STATUSES` are
  defined there too.
- Cost fields go on `LinkPlanItem` itself: `fees`, `paidAt`, `invoiceRef`,
  `invoice`.
- All of them are registered in vaultPatch's `PRIMARY_KEY` and
  `PROJECT_SCOPED`, in the MCP's `KEY_PATH`, and in vaultSource's map.

**The hard rules on the server** (`src/lib/placement/guards.ts`, pure, and
the same code in the app, the MCP and the server; `server/vaultGuards.mjs`):
- The agency name (`/shop[\s._-]*positioner/i`) is refused anywhere in a
  kit, release or author profile: copy, byline, alt text or caption, links.
- "Disavow" is refused anywhere in them.
- A kit's `authorProfileId` must be one of the same client's non-archived
  profiles.
- A link plan item moving to ordered (or beyond) whose kit has no author, or
  breaks a rule, is refused.
- An approved (or later) release's locked fields can't change, even if the
  status is set back.

How it runs:
- It checks both the patch path and the whole-vault PUT, the legacy envelope
  included.
- Only new or changed rows are judged.
- It refuses with 409 `placement-rule` and `{violations}`.
- It fails closed if the rules can't load.
- The PUT walks the upload on a worker thread (about 90 ms off the event loop
  for a 78 MB vault), and the live slices are cached from the last write.
- The browser shows the refusal as "blocked" with the rule's message and
  retries each minute. The MCP surfaces the message as it is.

Tests: `test/placement_foundation_check.mjs`. It covers the hard rules, the
file store against the fake R2 (which now also checks presigned links and
their expiry), and a real server: upload, 302, "the vault grew by the
reference only" (acceptance 5), refusals on both write paths, and the new
tables patching and reading.

**For B–E:** use these tables and types as they are. If one needs a field,
ask the main session rather than changing `db.ts` or `types.ts`.

## 25. Round 7, Session B: placement kit and pre-order checks (2026-09-30)

Built on Session A's tables and guards, unchanged. Files: `src/lib/placement/checks.ts`,
`src/lib/placement/kit.ts`, `mcp/tools/placement.mjs`, `src/views/linkplan/*`.

### The six checks (`checks.ts`, one pure module for the app, the MCP and the server)

`runPlacementChecks(input)` returns `{findings, blocks, warnings, passed, notChecked, canOrder}`.
A check that lacks its data goes in `notChecked` with the reason; it never reads as passed.

| Check | Level | What it does |
|---|---|---|
| `agency-name` | **block** | `shop positioner` in any case, spacing or dots, in the copy, byline, title, link text or URL, alt text, caption or source. Uses `guards.ts`, so it is the server's rule. |
| `author` | **block** | No author; not one of the client's saved, non-archived profiles; or a byline that isn't that person (`bylineMatches` in `guards.ts`: "Name", "By Name", "Name, Role" only; never "and", "&", "with"). The server's rule, imported, not copied. |
| `disavow` | **block** | The word anywhere in what goes out. |
| `anchor-mix` | warning | Exact-match: from **5+ referring domains**, warns when `(exact + planned new-domain exact + this one) / (domains + planned new domains + this one)` is **over 20%**; below 5, warns when this would be **more than 1 exact-match link per page per month** (the plan's, plus backlinks first seen that month outside the plan). A planned link only adds a domain if its vendor isn't linking already. The message and `detail` carry the numbers. Also warns when the kit's anchor isn't the planned anchor (and then is not listed as passed). |
| `target-page` | warning | Target is https, has no utm/gclid parameters, is on the client's own site, is the page the plan says, is one of the known site pages, and the copy really links to it with that anchor. |
| `business-facts` | warning | NAP against `Project.business` and `owner`: phone numbers, street address, postcode, and the business name spelled as on record. |
| `fact-statement` | warning | "Founded/established/opened in YYYY", "N years in business", "serving … for N years" against `foundingDate` (not a bare "since" or anyone's "years of experience"); superlatives that need evidence ("best", "#1", "award-winning"; not "only"); and at least one sentence with the business's name, what it does AND where. |
| `footprint` | warning | Jaccard of 5-word shingles ≥ **0.8** against every other kit and PR release in the vault (says whose); and **3+ of one client's placements in a month on one vendor network**. |

`storageBlocks()` is the subset the server refuses to *store* (agency name, disavow, unsaved author). The app and
the MCP refuse those before writing; "no author yet" and "byline isn't the author" only stop the order.

### Decisions I made that the main session should confirm

The original plan §1 isn't in the repo, so the wording of the five warnings comes from the names Session A put in
`CheckFinding["check"]` (`anchor-mix`, `target-page`, `business-facts`, `fact-statement`, `footprint`) and from the
Decisions table. **If §1 means something different by `target-page`, `business-facts` or `fact-statement`, tell me
and only `checks.ts` changes.**
1. **Exact = domains.** The 20% rule counts referring *domains*, as the Decisions table says. The older
   `anchor_plan_check` counts anchors per domain and type; it is untouched and can disagree by a point or two.
2. A link still in the plan but not yet in the backlink data counts on both sides of the share. One already in the
   backlinks (by live URL) is not counted twice.
3. The "per month" rule counts planned, ordered, live and verified exact links to the same page in the kit's month.
4. `fact-statement` and `business-facts` only ever warn, and only on what the client's record contradicts or lacks.
5. One kit per planned link (`kit|<linkPlanItemId>`). A **sent** kit can't be edited; the change goes in a new kit.
6. Marking a kit **sent** freezes `pv|sent|<kitId>` (a `placementVersion`, kind `sent`, with every link in the copy
   and its rel). Session D diffs the Live version against it.

### MCP tools (`mcp/tools/placement.mjs`; 84 tools on the server now, with Sessions C and D merged, `docs/MCP-TOOLS.md` regenerated)

- `create_placement_kit`: article (HTML or text), anchor/target default from the plan item, `author` (saved id or
  name), byline, images (a local `path` is uploaded to the file store, or a stored `file` ref), extra links. Runs the
  checks and stores them. Idempotent (a planned link with a kit returns it). dryRun supported.
- `update_placement_kit`: edit, re-check (no changes = re-check), `status: ready | sent`. Any edit puts the kit back to draft.
- `list_author_profiles`, `upsert_author_profile`: a social profile **requires evidence**; nothing is guessed.
  Profiles are archived, not deleted. Same name = same profile.
- Hard blocks are refused in the tool with the rule's words (nothing written) and the server refuses them again.

### App (`src/views/linkplan/`)

- **Link Plan** has an "Open kit" column (a sheet): title, article, anchor/target, author picker, byline, images
  (uploaded to the file store, alt text required), the checks (blocks red, warnings amber with numbers, "not checked"
  grey), Save / Mark ready / Mark sent, **a copy button on every field**, and the author profiles list (add, edit,
  archive). The app refuses to save what the server would refuse, so nothing sits in the browser database retrying forever.
- The status dropdown refuses ordered/live/… for a link whose kit has a hard block (same rule the server enforces).
- **Edits outside my files, for the main session to review:** `src/views/LinkPlan.tsx` (the Kit column, the status gate,
  the sheet; ~35 lines), `mcp/server.mjs` (one import, one register call), `mcp/list-tools.mjs` (three names in `WRITE`),
  `docs/MCP-TOOLS.md` (regenerated).

### Acceptance

| # | Result |
|---|---|
| 1 | Agency name in byline, copy, alt text, caption or a link is refused: by the tool (nothing written), by the app (Save disabled), and by the server on a browser save (409 `placement-rule`). |
| 2 | Warned, with the numbers; never blocks. Both rules, the 5-domain boundary, and exactly 20% passing are tested. |
| 3 | A second client's copy at ≥ 0.8 is flagged ("82% … another client's kit"); a release counts too. |
| 9 | Two kits use the same saved profile (same name and bio); an author outside the client's list is refused. |

### Tests

- `test/placement_checks_check.mjs`: the checks and the kit/author builders (pure).
- `test/placement_kit_db_check.ts`: the app's writes against a fake database, including what is refused and the order gate.
- `test/placement_kit_mcp_check.mjs`: a real server + MCP client: profiles, refusals, the anchor rule, reuse across clients,
  ready → sent, the edit lock, and a browser save refused by the server.
- All 62 `test/*_check.*` suites pass and `npx tsc -b --noEmit` is clean. The kit sheet was checked in the browser on a
  throwaway vault (blocks, copy fields, sent lock, no sideways scroll).

### Left / for others

- **Anchor counts in the app** use the reconciled backlink data the Anchors tab uses (`useReportLinks`, `useClassifier`),
  so the 20% rule needs a backlink import to run; without one it says "not checked" or falls to the per-month rule.
  The MCP reads the same through the vault snapshot.
- **Pre-order check on Session C's releases:** `footprint` already compares against `prRelease` copy. A release-side
  check (agency name and lock) is the server guard's; I didn't build a release checker.
- **Session D:** `placementVersion` Sent rows are created by `update_placement_kit status=sent` and the app's Mark sent.
- **Not built:** an "order" button. Ordering is still the status change on the link plan row (gated by the kit).
- In a fresh worktree run `npm ci` at the root and in `mcp/` before the suites (same note as Session C).



### Session C, finished (2026-09-30)

Built on Session A's tables, file store and server guard.

**MCP tools** (`mcp/tools/pr.mjs`, listed in `docs/MCP-TOOLS.md`):

| Tool | What it does |
|---|---|
| `create_pr_release` | A month's release as a draft (headline and body required). When the month's release is locked (approved, sent or published) it starts the **next version** as a draft: the copy carries over, pass only what changes, and there's no fact check or approval yet. A month with a draft already is refused (edit it). Images are local files, stored in the file store; the release keeps only the reference. |
| `update_pr_release` | Edit a draft's copy. Record the **fact check** (`facts`: each pass/fail with evidence; the result is pass only if every fact passes). Record the distribution (service, cost, send date). Mark `sent`/`published`. |
| `approve_pr_release` | Without `confirm`, it **previews** (what locks, warnings, which versions it supersedes) and writes nothing. With `confirm: true`, only after the user's yes, it locks the copy, stamps `approvedBy` (never "Claude") and supersedes earlier draft/approved versions of the month. |
| `add_syndication_urls` | Bulk URLs (`urls` and/or pasted `text`, up to 300). Each gets a **404 control test** on its host and a link check. Rows carry status, link present, rel, anchor, target, control test, `verifiable`, network group, first seen and, once a link that was there is gone, `lostAt`. Re-adding a URL re-checks it. `organic: true` marks pickups not distributed by the release's service. `check: false` records without fetching. |
| `list_pr_releases`, `pr_syndication_report` | The versions, and **total placements beside independent sources** (live, dofollow, link-missing, gone, unverified, networks, hosts whose status codes can't be trusted). |

**App:** `src/views/PrReleases.tsx`, sidebar item "Monthly PR". It shows the versions, the draft editor, the copy locked once approved, the fact-check panel, approval with an "approved by" name and a confirm, distribution and cost, and the placements table with the control-test result and network. The browser can't fetch other sites, so placements added there are recorded **unchecked**; `add_syndication_urls` checks them. Store and rules: `src/lib/pr/store.ts`, `release.ts`, `syndicationRows.ts`.

**Rules built in:**
- A stored fact check always belongs to the copy as it is now. A copy edit drops it, and a new version starts without one.
- A **failed** fact check blocks approval. A **missing** one is allowed and recorded on the release as a `fact-statement` warning. This is my call; the plan doesn't say. It is one line in `reviewForApproval` if you want "missing" to block too.
- Status only moves forward (draft → approved → sent → published). A version that has already gone out is history, not "superseded".
- The agency-name and disavow refusals are checked in the tools and the app first, so the message is plain. The server enforces them anyway.

**Tests:** `test/pr_mcp_check.mjs` (real server, real MCP client, fake network; covers acceptance 6 end to end, including a raw patch to an approved release being refused 409 `placement-rule`), `test/pr_store_check.ts` (Dexie and the pure rules), and `test/pr_syndication_check.mjs`. I checked the view in a browser against a throwaway vault, at 1024 and 375 wide.

**Acceptance 6:** the machinery works on throwaway data. SFSC's August 2026 list isn't entered: SFSC's August link plan and annotations are empty, and the user hasn't sent the URLs. Once they do, run `add_syndication_urls` with the release's `distributionPartner`, then `pr_syndication_report`. Approve the August release first (the tools won't approve for the user).

**For the main session:**
1. **A hole in Session A's PR lock** (`src/lib/placement/guards.ts`): the guard compares the stored status with the new one. A write that sets an approved release back to `draft` with its copy unchanged passes. The next write, from `draft`, can then change the copy. I verified both steps against `guardViolations`. The fix is to refuse any move from a locked status back to `draft`. My tools and the app never rewind, but a raw patch can. I did not edit `guards.ts` (Session A's file).
2. **Syndication columns.** The `Syndication` type has no field for the distribution partner, the published day or the page-template fingerprint, which the network grouping needs. Rows carry them as extra fields (`SyndicationRecord` in `syndicationRows.ts`). Please move them into `types.ts` when convenient: `distributionPartner?: string`, `publishedAt?: number`, `templateFingerprint?: string`.
3. **Shared files I touched** (one line each, in case of merge conflicts): `src/App.tsx`, `src/components/layout/Sidebar.tsx`, `src/components/CommandBar.tsx`, `src/store/appState.tsx` (new view key `"pr"`), `src/lib/recordNav.tsx`, `mcp/server.mjs` (`registerPrTools`), `mcp/list-tools.mjs`, `docs/MCP-TOOLS.md` (regenerated).
4. **Session D:** `add_syndication_urls` calls `checkPlacement` from `mcp/tools/marketplace.mjs`, through `makeCheckLink` in `server/syndication.mjs`. It keeps working when D moves it, because that file re-exports it. `makeCheckLink` reads the page the check fetched, without a second request, for the template fingerprint. A weekly server re-check of PR placements can call `checkSyndicationBatch` and `rowFromCheck` directly: they set `lostAt` the first time a link that was there is gone.
5. **Node and `.ts`** (my earlier question): settled. The server already imports `guards.ts` (`server/vaultGuards.mjs`) and boots live, so `server/syndication.mjs` importing `.ts` is fine.
6. **A server route to check from the app** isn't built. The app records placements unchecked, and Claude checks them. A route would need `server/index.mjs` (not mine) and the `assertPublicUrl` guard is already in `server/syndication.mjs` for it.

### Review fixes (main session's review, 2026-09-30)

- **B1.** When HTML is given, `copyText` is always read from it (`copyBoth`, `patchKit`); `kitCopy()` does the same for rows
  written elsewhere. A separately supplied text is ignored, so NAP, facts and footprint judge what the vendor receives.
- **S1.** The duplicate `bylineMatches` is gone; `checks.ts` uses the server's `kitViolations`, and `byline-mismatch` (and
  "byline with no author") map to the `author` check. `storageBlocks()` now includes `byline-mismatch`.
- **S3.** A link with no kit can be ordered; the Link Plan shows the amber warning "No placement kit: no author, copy or checks on
  record." (`orderWarning`, `LinkPlan.tsx`). Not done in the MCP: `update_link_plan_item` is `marketplace.mjs`, not mine. **For the
  main session:** add the same one-line warning to its result when a link with no kit moves to ordered or later.
- **S4.** Vendor-network rule in `footprint`: warns at 3+ of one client's placements in the same month on one network.
  **There is no seller, marketplace or networkGroup field on `linkPlanItem` or `linkVendor`**, so the network key is
  `networkOf()`: a Link Marketplace vendor tag `network:<name>`, `seller:<name>` or `marketplace:<name>`; else a syndication's
  `networkGroup`; else the vendor's own domain. Tag the vendors that share a seller to make it bite. A real field would be better:
  ask the main session if you want one on `linkVendor` (owned by Session A).
- **S5.** The statement needs name + what it does + where in one sentence ("Acme Auto is in Austin" warns); `kit.link.sentence`
  is tested too. False positives fixed: "only" is not a claim; a bare "since 2020"; "10 years of experience" (a person's, not the business's).
- **S6.** `brandTerms` are out of the name-spelling check (they still help find the statement sentence).
- **S7.** Addresses compare after normalising directions (N/North…), street types (St/Street…) and dropping suite/unit; postcodes
  are found after a state, "zip", a comma, or one of the client's cities (not after any capitalised word).
- **S8.** `upsert_author_profile` requires `profileEvidence` to create a profile, and its description tells Claude to save only a
  person the user has confirmed is real.
- **Minor.** The anchor rule's per-month count includes exact backlinks first seen that month that the plan doesn't hold, and
  planned links only count as new domains when their vendor isn't linking (distinct, so two from one vendor are one). A drift
  warning isn't also "passed". `KitPanel` keeps a kit's own anchor type (there is a selector now). Images are uploaded only after
  the hard-block check passes, in the MCP (placeholders first) and the app (a picked image is held in memory until Save). The Sent
  version keeps the author's name and bio, the byline and the images (as extra fields on the row: `SentVersion` in `kit.ts`;
  `PlacementVersion` in `types.ts` doesn't declare them, **main session: add them there if you want them typed**). The image licence
  has its own copy button and field.

### Re-review fixes (2026-09-30)

- **Service terms match from the start of a word** (as `enrich.ts` does): "window tint" is in "window tinting".
- **`save()` / `advance()` catch errors** and show them as a red message; a rejected image upload ("Upload failed (HTTP 404)" in
  the preview) is seen, not swallowed. After a save the stored image refs replace the picked files, so a second Save can't re-upload.
- **Session E's sections are mounted** in the kit sheet below the editor: `<LinkCosts item={item} />` and `<LinkResults item={item} />`
  (both files untouched; nothing needed from them). The sheet opens with Costs and Results headings in the preview.
- **`planPressure`** no longer counts an item's own live backlink as a second exact link in its month.
- **Postcodes** are found after a state, "zip", or one of the client's cities, not after any capitalised word ("Today, 50000 drivers" is fine).
- **`footprint` says "not checked"** (with the reason) when nothing was compared, instead of "passed".
- The `storageBlocks` comment is current (a byline mismatch also blocks storage; only "no author yet" is storable).
- Left to the main session: the no-kit warning in `update_link_plan_item` (MCP).

## 24. Round 7, Session D: verification and monitoring (2026-09-30)

Built on Session A (tables, file store, guards). No screenshots: a gzipped
HTML snapshot plus the link context.

**The weekly re-check is OFF in production** (`RANKLENS_PLACEMENT_MONITOR=1` turns
it on; main session's gate in `server/index.mjs`). The review fixes below are
in; it stays off until the main session signs it off.

**What was built**
- `src/lib/placement/checkPlacement.ts`: `checkPlacement`, `extractLinks`,
  `anchorMatch` and `decodeEntities` moved out of `mcp/tools/marketplace.mjs`,
  which re-exports them. `checkPlacement` returns exactly what it did. New
  beside it: `checkPlacementDetailed`, `scanAnchors`, and the linear scanners
  `metaTags`, `pageSaysNofollow` and `stripTags`.
- `src/lib/placement/diff.ts` (pure):
  - The live version: article text (approximate: the biggest `<article>`, else
    `<main>`, else the body without nav, header and footer; capped at 8,000
    characters), the links the writer put in (exact), and the link context
    (anchor, sentence, rel, href, resolved URL).
  - `diffVersions` against Sent: anchor changed, target changed, links added
    and removed (exact), and `copySimilarity` (approximate: the share of the
    sent copy's 5-word shingles still on the page). "Copy rewritten" is below
    0.7.
  - `placementAlerts`, `resultSignature`, `itemAfterCheck`, `looksUnreadable`.
  - `shingles`, `jaccard`, `containment`.
- `server/placementWorker.mjs`: one check in a worker thread. The fetch is
  `companion/net.mjs`'s `safeFetch` (see blocker 1 below).
- `server/placementMonitor.mjs`: the timer, the due rules, the vault writes,
  the alerts and the indexed checks (below).
- `mcp/tools/placementVerify.mjs`: MCP `record_live_version`.
- `src/components/PlacementAlertsCard.tsx`: a card on Today's Focus.

**Review fixes (main session's list), and how each was done**
1. *Pinned address.* The fetch is `safeFetch`: the address is checked inside the
   DNS lookup of the socket that connects, on every redirect hop, so the answer
   can't change between the check and the connect. One deadline covers connect,
   headers and body; the decoded body is capped at 5 MB. Tested with a
   hostname that resolves to loopback. `server/syndication.mjs` is Session C's:
   not touched. It imports `createGuardedFetch` from `placementMonitor.mjs`, so
   that export stays (same signature). With the real network (the global
   `fetch`, which it passes when none is given) it now pins the connection
   through the same `safeFetch`, so C's checks get the pinning without an edit;
   C's own `assertPublicUrl` still runs first on every hop. C may switch to
   `createPageFetch` (placementWorker.mjs) directly.
2. *Attempts.* Due is 6½ days after the later of the last check and the last
   ATTEMPT, both kept in `monitor.json` (`attempts`). A page that can't be read
   is an attempt, so it is tried weekly, never hourly; the unreachable streak
   counts weekly tries (a low `page-unreachable` at three). A failed patch
   (409/413/500) changes nothing about due-ness, and `indexTried` stops it
   re-spending on DataForSEO. Tested with 30 hourly ticks.
3. *Regex stalls and the event loop.* The robots-meta regex is gone: `<meta` tags
   are scanned in one pass. Every other regex or rope over page HTML that was
   quadratic went with it (`stripTags`, `dropElements`, `largest`, `pageTitle`);
   5 MB of unclosed `<meta`, `<a`, `<script`, `<`, comments and `<article` are read in
   under 0.3 s each (an unclosed-`<meta` page took 189 s before). The fetch,
   scan, live version and gzip all run in a worker thread that is killed at 60 s
   and then concludes nothing.
4. *PR syndications.* Rows are written by Session C's `rowFromCheck`, so
   `lostAt` means "link missing" here as in the report. The target and anchor
   are the release's first link, not `s.target`. Nofollow is raised only when
   the link was dofollow (and stays raised while it holds).
5. *One miss is not a loss.* A missing link, a link that isn't dofollow, or one
   pointing elsewhere is held: no status change, no version, no snapshot, no
   alert. A second look at least 4 hours later (`CONFIRM_GAP_MS`) confirms it,
   and `lostAt` is the day of the FIRST miss. Seen again on the second look, it
   was a blip and nothing is written. A forced run straight after the first is
   not a confirmation. A 200 page that looks like a consent or bot wall, or a
   script-only page (`looksUnreadable`), and 401/403/429/5xx, conclude nothing.
6. *Memory.* The page's HTML never leaves the worker; the main thread gets the
   result and, when a version is wanted, the version and the gzipped snapshot.
7. *Quieter diff.* Only links the writer put in count: not the publisher's own
   links (same registrable domain as the page) and not share buttons. A link to
   the client is always kept.
8. *record_live_version.* A full or missing file store saves the version without
   the snapshot and says so.
9. *Alerts wired.* The MCP `alerts` tool now merges placement alerts (source
   `placement`; it still works when the Search Console store is down). Today's
   Focus has a card per client (nothing when there is nothing). Indexed is
   checked within a scan of verification: verified placements with no indexed
   status are asked about on the next scan without re-fetching, and
   `record_live_version` asks the server at once (`POST /api/placement/index`).
- *Live date.* When `record_live_version` or the monitor finds a link live or
  verified for the first time, the item gets `liveAt` (`liveAtPatch`, from
  `results.ts`: the day it was first verified if known, else the check's day;
  never moved) and the "link live" annotation (`linkLiveAnnotation`) is written as
  an INSERT with its fixed id, once, as `update_link_plan_item` does. The
  annotation is only sent on the check that gave the item its `liveAt`
  (`newLiveAt` in `diff.ts`). The actor is `claude` or `monitor`.
- *Minor.* Nothing is read from the vault when nothing is due (`nextScanAt`, at
  most 6 hours between looks). `verifiedAt` stays the first verified date.
  Patches go in pieces of about 1 MB.

**How it runs**
- It covers every `linkPlanItem` with a `liveUrl` and status live, verified,
  wrong-target or lost, and every `syndication` row.
- Vault writes go through the vault's own handlers in process (Hostinger
  refuses a request to its own port: ECONNREFUSED 127.0.0.1:3000, seen live), so
  the guards, the write lock and 412 all apply. The actor is `monitor`.
- A live `placementVersion`, with its diff against Sent and a snapshot in R2, is
  written only when the result changed or the item has none yet; never on an
  unchanged week, never on an unconfirmed miss.
- Indexed status: one DataForSEO `site:` query (about $0.002) through the
  companion's daily ceiling, at most 25 a run, monthly. Saved on
  `linkPlanItem.indexed` and `syndication.indexed`. `unknown` (retried after a
  week) when there is no key, the ceiling is reached or the provider fails;
  never `indexed` without an answer.

**Routes and tools**
- `GET /api/placement/alerts[?project=]`: the active alerts, in the shape of the
  Search Console alerts plus `source: "placement"`, `url`, `placementTable`,
  `placementId`.
- `GET /api/placement/status`: last run, last error, next scan, how many are
  awaiting a second look, and whether snapshots and the indexer are on.
- `POST /api/placement/recheck[?all=1|?id=]`: a pass now (what is due; everything;
  or one). Errors answer 502 with the reason.
- `POST /api/placement/index?id=`: is that page in Google now (one paid query).
- MCP `record_live_version { planItemId, liveUrl?, snapshot?, evidence?, dedupeKey?, dryRun? }`:
  fetches the page, stores the snapshot (or says it couldn't), writes the live
  version with its diff and context, marks the item verified / wrong-target /
  lost like `verify_link_placement`, asks the server for the indexed status,
  answers with the flags and a 5-minute snapshot link. An unreachable page
  records nothing.

**Alert kinds** (severity): `link-lost` (high; medium when it was only ever
marked live), `link-nofollow`, `link-moved`, `anchor-changed` (14 days),
`link-restored` (good, 14 days), `page-unreachable` (low).

**Tests** (all `test/*_check.*` pass with `fake-indexeddb` installed; `npx tsc -b --noEmit` is clean)
- `test/placement_verify_check.mjs`: pure. The move is unchanged, the article
  block, link context and diff (acceptance 4), WordPress-style author, category,
  tag and share links not counted as added, shingles, alerts, signatures,
  `lostAt` and the first `verifiedAt`.
- `test/placement_monitor_check.mjs`: the pinned fetch and hostile 5 MB pages; a
  check in a worker killed at its limit; indexed (verification, monthly,
  unknown, capped, ceiling); due-ness (30 hourly ticks, a failed patch, patches
  in pieces); one miss held, confirmed with the first miss's date, a blip, walls;
  PR rows; and a real server process with the worker and the in-process vault
  (R2 snapshots, acceptance 4 and 8).
- `test/mcp_write_check.mjs`: `record_live_version` (dry run, context, snapshot,
  dedupe, no-store fallback, indexed not-checked when the monitor is off).

**Outside D's files** (for the main session to keep or move)
- `server/index.mjs`: the routes, the post-`listen()` dynamic import, and the
  optional `RANKLENS_PLACEMENT_CONFIRM_GAP_MS` (tests set it to 0).
- `mcp/server.mjs` registers the tool; `mcp/tools/site.mjs` merges the alerts;
  `src/views/TodaysFocus.tsx` has the card.
- `src/lib/linkplan/model.ts`: optional `lostAt` and `indexed` on `LinkPlanItem`
  (no Dexie version change).
- `test/mcp_write_check.mjs`: the fake R2 and the scenarios.
- Not wired: a screen for a live version, its diff, the snapshot
  (`/api/files/<sha256>`), `lostAt` or `indexed` (Session E's Results tab and B's
  kit view are the natural places). `diff.ts` exports `shingles` and `jaccard`
  for B's "80%+ similar" check.

**Before turning it on**
- Set `DATAFORSEO_LOGIN`/`PASSWORD` if indexed status is wanted (otherwise
  `unknown`).
- The first real run is about 5 minutes after boot, over every live link in the
  vault; it writes `lastCheck`/status on those rows, stores snapshots, and
  spends at most $0.05 on indexed checks. A first miss on any of them is held,
  not raised.

**Left**
- A page that renders its links with JavaScript and isn't caught by
  `looksUnreadable` reads as a miss (held, then lost on a second look). Same as
  `verify_link_placement`; no browser rendering.
- The live article text is approximate on odd templates; the links diff is exact.
- Indexed is a `site:` query: "not-indexed" for a very new page can change in a
  few days; the monthly recheck (a week when unknown) corrects it.

### Session C, review fixes (2026-09-30)

All of the main session's review items, in its order. Tests: `test/pr_syndication_check.mjs`, `test/pr_mcp_check.mjs`, `test/pr_store_check.ts`.

**Blocker**
1. **SSRF guard** (`server/syndication.mjs`). `isPrivateAddress` now reads an IPv6 address as its 16 bytes and judges any IPv4 inside it. Refused: `::`, `::1`, all of `::/96` (so `::7f00:1`), IPv4-mapped (`::ffff:127.0.0.1`, `::ffff:7f00:1`, `::ffff:a9fe:a9fe`), IPv4-translated, NAT64 `64:ff9b::/96` (embedded IPv4 judged) and `64:ff9b:1::/48`, 6to4 `2002::/16` (embedded IPv4 judged), Teredo and the rest of `2001::/23`, documentation ranges, and anything outside `2000::/3`. IPv4 now also covers 192.0.0/24, 192.0.2/24, 192.88.99/24, 198.18/15, 198.51.100/24 and 203.0.113/24. `localhost.` is refused. The tests cover each form, as a bare address and as it reaches the guard inside a URL, plus decimal and hex IPv4 hosts and a mapped answer from DNS.

**Should fix**
2. **One guarded fetch.** `makeCheckLink` and the control test use Session D's `createGuardedFetch` (manual redirects, each hop checked, 5 MB cap), loaded lazily because `placementMonitor.mjs` imports this file. The page body is read once, through the guarded fetch, for the template fingerprint. A test shows a redirect into `169.254.169.254` is refused.
3. **Hosts that answer 200 to an invented URL.**
   - The invented page is in the **same folder** as the syndicated URL (`/press/2026/08/ranklens-control-…`), and the control test is per host folder.
   - When the host answers it with a page, that page is scanned for the client's link (`clientLinkOnControl`).
   - A URL that ends where the invented one ended (same final URL) is `gone`.
   - **New state `live-unverified`:** the link is there, but the host answers 200 to anything. It is kept out of `live`, `liveDofollow` and `independentLive`, and is counted separately (`liveUnverified`, with a warning).
4. **Independence.**
   - The same distribution partner is **one network whatever the dates**. `firstSeenAt` is no longer a date for grouping; only `publishedAt` is, and only for the template rule.
   - A placement with no partner that isn't marked organic (`organic` is now stored on the row) is **"partner-unknown"**: those rows are one network until someone says where they came from. The report and the tool warn, with the fix (re-add with a partner, or `organic: true`).
   - The template fingerprint needs at least 20 structural blocks (it was 8).
5. **Fact check.**
   - Every passing fact needs an http(s) `evidenceUrl`: `factCheckFrom` refuses otherwise, and approval is blocked for a stored check that lacks evidence.
   - The app has an evidence input, a passes checkbox and remove.
   - The server's freeze on the fact check is yours and is unchanged.
6. **Approval and status need the user's yes.**
   - `approve_pr_release` with `confirm` needs `evidence` (the user's yes, quoted). It stores `approvedVia` ("mcp" or "app") and `approvalEvidence`.
   - `update_pr_release` with `status: sent|published` needs `confirm: true` and `evidence`. It stores `sentVia`/`sentEvidence` and `publishedVia`/`publishedEvidence`. The app stores `via: "app"`.
   - With a status change, `evidence` is the user's yes, not the release's creation evidence.
7. **Indexed, and the missing columns.** The report, the MCP output and the app table show `indexed` (`indexed?.status ?? "unknown"`), HTTP status, target, first seen and last checked.
8. **Long batches.**
   - `add_syndication_urls` checks and saves in chunks of 25, with an overall deadline (`deadlineSeconds`, default 240).
   - After the deadline no new check starts. The rest are recorded unchecked and listed in `remainingUrls`, so nothing is lost.
   - Control tests are cached across chunks, and the client's own link follows are cached for the whole call (59 pages made 1 fetch to the client site in the test).

**Minor**
- Stored `networkGroup` and the report now agree: both group over the client's whole month, across release versions (test: stored group == report network for every placement).
- `PrReleases.tsx` saves only the fields that changed and clears the boilerplate with `""`. `undefined` no longer counts as a change, so saving one field doesn't drop the fact check.

**For the main session**
- The row fields this adds beyond `types.ts`: `organic`, `pageFinalUrl`, `controlTest.finalUrl` and `controlTest.clientLinkOnControl` on `Syndication`; `approvedVia`, `approvalEvidence`, `sentVia`, `sentEvidence`, `publishedVia` and `publishedEvidence` on `PrRelease`. Please add them to `types.ts` with the three from the earlier note.
- Session D's monitor skips rows with `verifiable === false`, so `live-unverified` rows are not re-checked weekly. Its `syndicationAfter` doesn't know the new states; it sets `lostAt` from the link alone.

## 24. Google updates list (main session, 2026-09-30)

`src/lib/placement/googleUpdates.ts` holds Google's ranking updates from 2024
onwards, with rollout start and end.
- **Source:** read from Google's Search Status Dashboard ranking history on
  2026-09-30. Each update has its incident URL. The two end dates the page
  summaries disagreed on were checked on their incident pages.
- **Outages** ("ongoing issue") are left out.
- **Functions:** `allGoogleUpdates(tableRows)` merges the built-in list with
  the `googleUpdate` table, where a table row with the same name corrects it.
  `googleUpdatesInRange(updates, start, end)` returns the updates whose
  rollout overlaps the window; one still rolling out runs to today.
- **MCP tools:** `list_google_updates` (start/end) and `add_google_update`. The
  second takes Google's own page as the source only
  (status.search.google.com or developers.google.com/search) and has a
  dryRun.
- **Session E:** use `googleUpdatesInRange` for the "what else happened"
  list.

Tests: `test/google_updates_check.mjs`, plus a section in `mcp_write_check`.

## 25. Round 7, Session E: costs and results (main session, 2026-09-30)

Session E never ran on its own, so the main session built it.

- **`src/lib/placement/costs.ts`** (pure):
  - `spendSummary` gives committed (ordered or later), paid, unpaid,
    verified now, and lost or wrong-target. It also gives the **cost per
    verified link two ways**: all-in (every committed dollar ÷ verified
    links) and verified-only.
  - `budgetByMonth`, `spendBy(vendor|project)` and `prSpend` (releases sent
    or published).
  - Money is kept per currency and never summed across currencies.
  - `looksLikePaymentDetails` refuses a Luhn-valid card number or an IBAN
    as an invoice reference.
- **`src/lib/placement/results.ts`** (pure):
  - **`liveAt`** is a new field on `LinkPlanItem`: the first day the link
    was seen live or verified, set once and never moved.
    `liveAtPatch()`.
  - `linkLiveAnnotation()` makes the kind-`links` annotation with the fixed
    id `ann|link-live|<itemId>`, so writing it twice changes nothing.
  - `windowResult()` gives the 28/56/90-day before/after around the live
    date. The live day is in neither side. A window whose after-side isn't
    settled yet (3-day lag) is **not ready**, never a result.
  - `overlapsFor()` lists the Google updates (googleUpdates.ts), the
    client's other annotations, and work done on the same page.
  - `resultLabel()` returns `indicative-not-proof` when anything overlaps.
- **Hooks** set `liveAt` and write the annotation in the same write:
  - MCP `create_link_plan_item`, `update_link_plan_item` (which also takes
    an explicit `liveAt` for a link recorded after the fact) and
    `verify_link_placement`;
  - the app's `updateLinkPlanItem` (one Dexie transaction).
- **MCP tools** (`mcp/tools/placementReport.mjs`):
  - **`record_cost`**: price, fees, currency, paid date, invoice reference,
    and optionally an invoice file from a local path, which goes to the file
    store. Card numbers and IBANs are refused.
  - **`placement_report`** (month, or from/to): spend against budget and by
    vendor, verified links, cost per verified link, PR spend with the month's
    syndication summary (independent sources), and each live link's
    before/after for its target page and up to 5 tracked keywords, with the
    overlaps and the label.
- **`src/views/LinkSpend.tsx`** is the fleet "Link spend" screen, By client
  or By vendor, with This month / 3 / 12 months / All. It's in the sidebar
  and the command bar. It was checked at 1024 and 375 px on a throwaway
  local vault.

**Left for after Session B's fixes:** the Costs and Results tabs on the Link
Plan item. They go in B's kit panel, and use the same pure modules plus
`/api/gsc/series`.

**Session D:** have `record_live_version` and the server monitor set
`liveAt` and write the annotation the same way (`liveAtPatch` +
`linkLiveAnnotation`, insert).

Tests:
- `test/placement_results_check.mjs`;
- a section in `mcp_write_check`, which is **acceptance 7**: a link marked
  live on 2026-05-19 gets its annotation, once, with the date kept, and
  `placement_report` shows its 28-day before/after with the May 2026 core
  update listed, as indicative, not proof.

### Session C, second review (2026-09-30)

- **Control URL for a URL ending in "/".** The folder is taken from the path without its trailing slash, so `/press/story/` gets its invented page in `/press/` (beside the article), not under it. A host that sends unknown sub-paths back to their parent no longer makes a live placement "gone" or sets `lostAt`.
- **"Gone" by redirect** now needs all of these: the syndicated URL itself redirected (not just a trailing slash), it landed where the invented page landed, and the invented page did not land on the syndicated URL. `judgeSyndication` takes `url` for this.
- **Template fingerprint is linear.** One pass of `indexOf` calls, no regex over the page; attributes are read up to 2,000 characters and the page up to 2 MB. Unclosed `<script`, `<div`, `<!--`, `<div class="` and a lone `>` at the end of 5 MB all cost milliseconds (the test asserts under 1.5 s for each; they measure 0 to 30 ms).
- **Re-adding with `organic: true` clears the old `distributionPartner`**, and re-adding with a partner clears `organic`.
- **Control tests keep the SSRF guard** in every entry point: `guardedFetchFor` defaults to `assertPublicUrl`, so `RANKLENS_ALLOW_PRIVATE_FETCH=1` no longer switches it off for `controlTests` or the batch (the test sets the variable and checks nothing private is fetched).
- **A link on a host whose control test was blocked, errored or unreachable** is `live-unverified`, not `live`. (A host that was never tested still counts as live on the link.)
