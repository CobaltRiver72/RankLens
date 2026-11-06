# Start here (new laptop, 2026-10-01)

**Latest handoff (2026-10-06): `docs/HANDOFF-2026-10-06-serp-changes-maps.md`. Read it after this file.**

The whole project — goal, every screen, every tool, what's done, what's left
and when it's finished — is in **`docs/PROJECT-OVERVIEW.md`**. Read that first.

This is the handoff from the main session on the old laptop. Read this next,
then `docs/ROUND-7-PLAN.md`, `docs/memory/*.md` (the old laptop's memory
notes, which hold the user's HARD RULES), and the handoff log
`docs/HANDOFF-2026-09-25-mcp-read-write.md` (§9–§25).

## Setup
- **Repo:** `main` is the latest. Hostinger deploys from the branch
  `claude/github-repo-push-84767e`, so **always push both** `main` and that
  branch. A push auto-deploys in about 2 minutes; watch `startedAt` on
  https://saddlebrown-horse-415982.hostingersite.com/healthz to confirm.
- **First steps:** `npm install`, then
  `(cd mcp && npm install)` and `(cd companion && npm install)` if they have
  package.json files.
- **Tests:** run every `test/*_check.*`:
  - `.mjs`: `node test/x.mjs`;
  - `.ts`: `TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/x.ts`.

  Also run `npx tsc -b --noEmit`. All 68 suites passed on 2026-10-01.
- **Claude's MCP (optional):** the server is `mcp/server.mjs`. It needs the
  env `RANKLENS_URL` (the site) and `RANKLENS_PASSWORD`. **The user** sets
  these. Claude never handles passwords.

## Hard rules (also in docs/memory)
- **Search Console:**
  - Only the user connects a client's property: on Imports, or through the
    MCP `connect_gsc_property` after the user's explicit yes.
  - A connected client then syncs in the background.
  - Nothing syncs without a Google connection.
  - Never connect or sync anything automatically.
- **Data:**
  - Never write the live vault without cause; test on throwaway local data.
  - No hard deletes through the MCP.
  - No disavow, anywhere.
  - No files in the vault; they go in the R2 file store.
  - Never store card or bank details.
  - Never invent an author or a social profile.
- **R2 (Cloudflare):**
  - Buckets: `ranklens-backups` (5 GB cap) and `ranklens-files` (4 GB cap).
    The total stays under the free 10 GB, so the bill stays at $5/mo.
  - Don't touch the account's other projects (setup-kit, cloudpush,
    nvscustoms).
- **Round 7:**
  - Pre-order checks are warnings only.
  - **Hard blocks:** the agency name ("shoppositioner", any spelling, even
    hidden in HTML), an author not on the client's saved list, and disavow.
  - An approved PR is locked.
- **The user:** write plainly, keep it short, and give a recommendation.

## State of round 7 (see docs/ROUND-7-PLAN.md)
- **A (foundation):** done and live.
- **B (kit and checks):** done. Its last review passed.
- **C (PR):** done. Its last 3 small fixes are in the commit "Session C
  round-3 fixes", on main.
- **D (verification and monitor):** fixes pushed (fa6ef83, 3161cc7,
  73acce4, b83a441), but **not yet re-reviewed**. The re-review was cut off.
- **E (costs and results):** done (main session). Its sections are mounted in
  the kit sheet by B.

## What's left, in order
1. **Re-review Session D** (verify, don't trust):
   - each earlier blocker is fixed: pinned DNS; no hourly re-fetch, with a
     `lastAttemptAt`; HTML parsing that's linear or on a worker with a time
     limit (measure it with 2–5 MB hostile pages); two misses before "lost";
     PR nofollow alerts only after dofollow; no HTML kept in memory; quieter
     diff; `record_live_version` without the file store; alerts in Today's
     Focus and the MCP;
   - **critical:** b83a441 makes the monitor write through the vault's
     handlers in-process. Confirm it still goes through the same precondition
     (412), the round-7 guards (`server/vaultGuards.mjs`), the write lock,
     tombstones and the guard cache;
   - fix anything small yourself, and run all tests.
2. **Turn the monitor on** only after that passes. It is OFF unless
   `RANKLENS_PLACEMENT_MONITOR=1` (`server/index.mjs`). Either set the env in
   hPanel (the user does it) or change the default. Watch the first runs.
3. **DONE 2026-10-01:** the R2 token covers `ranklens-files`. A test upload
   was checked live: 1 file of 70 bytes, shown through `/api/files/<sha>`.
   Note: the browser can't `fetch()` a signed R2 link (CORS). `<img src>`
   and plain links work. Never read file bytes from page scripts.
4. **Run the acceptance list** in docs/ROUND-7-PLAN.md (1–9) on throwaway
   data:
   - acceptance 6 uses `test/fixtures/sfsc_pr_wave_2026_08.json` (24 URLs, 1
     release, which should group to 1 independent source);
   - acceptance 7 is already covered in `test/mcp_write_check.mjs`.
5. **Browser-check** the kit sheet's Costs and Results sections, and the
   Link spend screen, at 1024 and 375 px.
6. **Pristinedetailmn, DONE 2026-10-01:** the user confirmed
   cornerstonetint.com is a different business. Its `gscProperty` was
   removed from the vault project and the registry, and it is untracked, so
   nothing syncs for it.
   - **Left over:** 490 days of `sc-domain:cornerstonetint.com` history still
     sit in the GSC store, belonging to no client and shown nowhere.
   - The admin cleanup action is now built: it backs up the whole store,
     requires typing the property, and checks again that no client uses it.
     Do not run it on live data without the user's explicit choice.
7. **Stage 2:** monthly plan drafts, "Did it work?", monthly reports and the
   orphan cleanup action are built; see the later progress log. The UI/UX list
   is still awaited. LinkMap stays on hold.

## Progress log

### 2026-11-06: reporting system v3 repair

Shared calculations, date/source cohorts, AI/GBP reporting, brand identity, evidence-backed work, client-specific priorities, setup information and versioned fleet defaults are implemented in release `reporting-v3-2026-11-06-r2`. The five-client October/November automatic/retained replay passes 163 assertions; the separate current 407 build-24 handoff passes 16 preservation assertions; 49 regression suites, the service-table UI and real default-server inventory checks, and the checked production build pass. The fleet migration proof covers 45 eligible clients, two exclusions and seven exact legacy AI hides. Native GBP activation still needs explicit owner consent, authorized mapping and confirmed Google API approval. Final deployment/live receipts and previews are recorded in the reporting review folder's `STATUS.md`; implementation alone does not establish deployment. See `docs/REPORTING-SYSTEM-V3.md`.

- 2026-10-01 (old laptop): handoff written; R2 files verified live; Pristinedetailmn disconnected. Next: Stage 1 step 1 (re-review Session D).

Newest entry last. Every entry: the date, what was done, what was verified and how, what's next. (The laptop that takes over mid-task starts from the last entry.)

### 2026-10-01 (new laptop, Claude Sonnet 5.5): setup and step 1, the Session D re-review

**Setup.** `git pull` (up to date), `npm install` in the root, `mcp/` and `companion/`. This laptop pushes with a deploy key (`~/.ssh/buildseo_ranklens`, host alias `github-buildseo-ranklens`); push and pull were tested. Node here is v24.15 (Hostinger runs 22.x).

**Baseline.** 66 of 68 suites passed and `npx tsc -b --noEmit` was clean. The 2 failures were **test clock bugs, not product bugs**: `test/placement_monitor_check.mjs` hard-coded its simulated clock to 2026-10-01 while a check stamps itself with the real `Date.now()`, so once the real date passed that day nothing was "due"; `test/gsc_alerts_check.mjs` built data around a fixed "now" but its route test used the real clock. Fixed: the monitor test starts its clock at `max(2026-10-01, Date.now())`; `createGscApi` takes an optional `now` (production unchanged) and the test passes it.

**Step 1: what I checked**
- *b83a441 (the monitor writes in process) — the critical check.* The monitor calls `vault.handle`, the same function the HTTP route calls after sign-in, so the sign-in and rate limit are skipped (the server is trusting itself) and everything after them applies. I read `patchRows` in `server/vaultCore.mjs` and wrote **`test/placement_inprocess_vault_check.mjs`** (new), which drives `createInProcessVault` against a real `createVaultRoutes` with `requirePrecondition: true` as `server/index.mjs` configures it. It proves: a stale or non-numeric base mtime is refused 412 and nothing is written; a fresh base writes and the activity log names `monitor`; two patches on one base are serialised by the write lock (one 200, one 412); the round-7 rules refuse the agency name hidden in an entity (409 `placement-rule`); an approved PR's copy can't be edited (409 `pr-locked`, so the guard sees what this path wrote); a tombstoned row is refused (`refused-deleted`) and stays deleted; read-only mode gives 503; a patch never creates a vault. Mutation-checked: with the precondition switched off the test fails on the 412 line.
- *Earlier blockers*, read in the code and covered by `placement_monitor_check.mjs`: pinned DNS (`companion/net.mjs` guarded lookup on the agent and the request, literal IPs checked, one deadline, decoded-body cap); weekly attempts (due is 6.5 days after the later of last check and last attempt, kept in `monitor.json`); two misses before "lost" (4 h apart, `lostAt` = the first miss's day); PR nofollow only after dofollow (`expectFollow`); page HTML never leaves the worker; quieter diff; `record_live_version` without the file store; alerts in Today's Focus and the MCP `alerts` tool.
- *Hostile pages.* I measured the whole check (fetch, scan, live version, gzip) on 34 shapes of 5 MB page (script in the session scratchpad; the shapes are in `test/placement_hostile_fixes_check.mjs`). It found **three real defects**, now fixed:
  1. **Quadratic anchor scan.** `scanAnchors` looked up the next `</a` afresh for every `<a …>`; on 5 MB of unclosed `<a href="x">` (also `<a x>`, and unclosed client links) it ran **past 40 s** (killed by my harness). In production the 60 s worker limit would have turned that into "unreachable" for ever. Now the lookup is cached: **1.8 s** worst, 0.5 s typical.
  2. **A false "lost" on pages with İ.** `toLowerCase()` turns the Turkish İ (U+0130) into two characters, which moved every offset after it; the page was sliced at the wrong places and the link was cut out (2,000 İ before the link: "lost"). New `src/lib/placement/lowerHtml.ts` (`lowerKeepLength`; İ is the only one-to-one exception over all code points) is used in `checkPlacement.ts`, `diff.ts` and `pr/template.ts`. A link on such a page is now found with its own anchor.
  3. **`readable()` in `guards.ts` was quadratic on the server's event loop, on every vault write**: 100,000 `<` took 10 s, 200,000 took 40 s. Now one pass (`dropTags`).
- *A hard-rule gap in the same function (Session A's guard).* `/<[^>]*>/` treated a stray `<` as a tag, so `"< Shop<b></b>Positioner"` lost "Shop" inside a made-up tag and **the agency name got through** (confirmed against the old code: no violation). `dropTags` now opens a tag only at `<` followed by a letter, `/`, `!` or `?`, as a browser does, so that text is refused. This can only reveal more text, never less. Tested, including a fuzz against the old regex with the same rule.
- Also: each check's worker now has a 384 MB heap cap (`resourceLimits`), so a runaway page can only cost its own thread.

**Tests added:** `placement_inprocess_vault_check.mjs`, `placement_hostile_fixes_check.mjs`.

**Next:** step 2, turn the monitor on by default (`server/index.mjs`) once the full suite is green and pushed; then watch the first runs.

### 2026-10-01 (new laptop): step 2, the monitor is on

- `server/index.mjs`: the placement monitor is now **on by default**. `RANKLENS_PLACEMENT_MONITOR=0` turns it off (hPanel env + restart); the old `=1` still works. Pushed to `main` and `claude/github-repo-push-84767e`; `/healthz` `startedAt` changed to 1790888517141 (14:02 PDT), so the deploy is live.
- **What I could verify from outside** (I have no sign-in on the live site, so `/api/placement/status` answers 401 to me): I polled `/healthz` every 10 s for the first 7 minutes. No restart (one `startedAt`), and the answer time stayed at about 0.4 s through the first run (due about 5 minutes after boot, so around 14:07) — no slow server. One 7.5 s answer at 52 s after boot, before the monitor's first tick: not the monitor (start-up work).
- **Not yet verified, needs the user's sign-in:** the first run's own result. Ask the user to open https://saddlebrown-horse-415982.hostingersite.com/api/placement/status while signed in and paste it. Expected after the first run: `lastRun` with `due` = every live link, `lastError` null, `awaitingSecondLook` = links that were missing once (these are NOT flagged), `wrote` true if any row changed. Then check `/api/placement/alerts` for any "link lost" (there should be none from a single look) and that `nextScanAt` is within 6 hours, not minutes (no hourly re-fetch loop).
- First-run cost: indexed checks only if `DATAFORSEO_LOGIN`/`PASSWORD` are set on the server: at most 25 queries at about $0.002 (under $0.05), inside the companion's daily ceiling; otherwise "unknown".
- To switch it off at once: set `RANKLENS_PLACEMENT_MONITOR=0` in hPanel and restart.

### 2026-10-01 (new laptop): steps 3 and 4, acceptance 1–9 and the browser checks

**Step 3: the acceptance list (ROUND-7-PLAN.md), every item run on throwaway data** (fresh temp state dirs, random ports, a fake network, a fake R2; no live data, nothing real fetched). All pass:
1. *Agency name blocked, on the server too.* `placement_kit_mcp_check` (real server + real MCP client): the agency name in the byline, copy, alt text, a link URL and "disavow" are each refused with "Nothing was written"; a browser whole-vault save with it in a byline is 409 `placement-rule`; `placement_foundation_check` covers 6 spellings. Plus the new stray-`<` case (see step 1).
2. *Exact-match past the limit is warned, with the numbers* (`placement_kit_mcp_check`, `placement_checks_check`): "This would be exact-match link 2 to this page this month (limit 1). The page has only 0 referring domains, so the limit is per month until it has 5." It is a warning; the kit can still be ordered.
3. *Reusing an article is flagged*: "82% of this copy matches another client's kit (Test Detailer / blog-one.example). Reusing an article leaves a footprint; write this one fresh."
4. *A live version with a changed anchor shows the diff*: `placement_verify_check` (pure) and `placement_monitor_check` through the real server (`diff.anchorChanged`).
5. *An image upload lands in `ranklens-files`; the vault only holds the reference*: `placement_foundation_check`, real server + fake R2: upload 201, the vault file did not change by the upload, and after saving the reference it grew by < 1 KB for a 300 KB file; the bytes come back from R2 by the signed link; signed out gets 401.
6. *SFSC's August 2026 wave*: new `test/pr_wave_fixture_check.mjs` loads the REAL fixture `test/fixtures/sfsc_pr_wave_2026_08.json` (24 URLs, one release, MarketersMedia), enters them through the MCP `add_syndication_urls` on a real server with a fake network laid out as the fixture says (23 on one `/article/<slug>/<id>` template, the financialcontent one apart). Result: **24 placements, 24 live (23 dofollow, the Holliston one nofollow), each with a control-test result, "24 placements, 24 live, from 1 independent source"**; entered twice it makes no duplicates. (The fixture had not been used by any test before.) With the distribution partner left off, rows count as one network until the user says where they came from (`pr_mcp_check` covers that).
7. *A link marked live on a date makes an annotation; `placement_report` shows the 28-day before/after with the overlapping Google update*: `mcp_write_check` ("acceptance 7"): annotation once with the date kept, `record_cost` refuses a card number, 28-day window with the May 2026 core update listed as "Indicative, not proof".
8. *A weekly re-check on a removed link raises an alert and records the day it was lost*: `placement_monitor_check` through a real server process (worker thread, in-process vault): held once, confirmed on the second look with `lostAt` = the first miss's day, and ended when the link came back.
9. *Two kits, one saved author, same name and bio; an outsider is blocked*: `placement_kit_mcp_check` / `placement_checks_check`.

**Step 4: the browser checks.** Built the app (`npm run build`), seeded a throwaway state dir through the real MCP tools (3 invented clients, one with a 120-character name; budgets; links in every state; two kits; costs; a live link with Search Console days; the 24-URL wave) and ran the real server on it. Checked in the browser at 1024 px and at 375 px (device emulation, 2x), with the recipe's detectors (page sideways scroll, scroll boxes, content past its card, squeezed text, long selects, the top bar): **no layout breaks**.
- *Kit sheet* (Link Plan → Open kit): top, Costs (price, fees, paid on, invoice number, save, attach) and Results (window table, "Indicative, not proof" banner, overlap list) at both widths.
- *Monthly PR*: release form (locked), fact check, the 24-row "Where it was published" table: its table scrolls inside its own box (1024 px wide; at 375 only the Page column shows until swiped, rows are tall because the Link column wraps). Not a break, but a candidate for the UI/UX list.
- *Link spend*: By client and By vendor, at both widths.
- *Portfolio*: at both widths.
- *Link Plan* for the long-named client at 375.

### 2026-10-01 (new laptop): step 5, round 7 sign-off — ONE check still open

Round 7 is built, reviewed and live. Everything in steps 1–4 is done and verified as logged above (70+ suites and `tsc` green on this laptop before the last push; acceptance 1–9 run; kit sheet, Monthly PR, Link spend and Portfolio checked at 1024 and 375 px with no layout breaks).

**The one open check: the monitor's first real run on the live site.** I cannot sign in there. Until the user pastes `/api/placement/status` (and `/api/placement/alerts`) and it shows `lastError: null`, a sensible `lastRun`, no "link lost" from a single look and `nextScanAt` hours (not minutes) away, round 7 is "done pending that check". If it shows anything else, set `RANKLENS_PLACEMENT_MONITOR=0` and read `placementMonitor.mjs` `runOnce`.

Stage 2 is now built below. The user's UI/UX list has not been supplied; one candidate from the completed browser check is the wide 24-row Monthly PR placements table on a phone. The orphaned `cornerstonetint.com` history has an admin action, but the user must choose and confirm any live deletion. LinkMap remains on hold.

### 2026-10-01 (new laptop): Stage 2, built in this order. LinkMap stays on hold (the user's call).

The user asked to keep building and report when everything is done, so these are logged as built; each has its own test. All are **read-only on the vault** until the operator approves something.

**#6 "Did it work?" for finished work** (`src/lib/work/results.ts`, `mcp/tools/workResults.mjs`, `src/views/work/DidItWork.tsx`)
- For a done work item with a page, keyword or the whole site as its subject: clicks, impressions and position 28/56/90 days before vs after `doneOn` (the day itself in neither; a window not settled yet, with the 3-day lag, is "too soon", never a result).
- **Judged against the whole site's move in the same days** (clicks and position): a page that rose 72% in a month the whole site rose 72% is "no clear change". Fewer than 30 clicks is "too few to tell". Clicks up with position worse is "mixed".
- Beside every result: Google updates, annotations and other finished work on the same subject (or sitewide) in the window; the label is "indicative, not proof" whenever anything overlaps, never stronger.
- `byKind`: which kinds of work tend to move things (median site-adjusted clicks change); under 5 measured is "too few to say".
- MCP `work_results {project, since?, until?, kind?, limit?}`. App: a "Did it work?" button on every row of the Work Log (reads on click, never on render).
- Tests: `work_results_check.mjs` (pure), the end-to-end part of `work_plan_mcp_check.mjs`, a section in `mcp_write_check.mjs`.

**#5 Draft the monthly plan** (`src/lib/work/plan.ts`, `mcp/tools/workPlanDraft.mjs`, `src/views/work/DraftPlan.tsx`)
- Proposes next month's items, each with its reason and numbers: refresh a page that lost 25%+ of at least 30 clicks (28 days vs the 28 before), push striking-distance keywords (positions 4–15, brand searches left out, grouped by the page that ranks), rewrite title/description where a keyword ranks well but gets under half the typical clicks, fix open high/critical issues with no work item, investigate drop alerts, and the monthly report.
- Skips (and says why) anything already planned or being done, drafted before (same `dedupeKey`), or done in the last 45 days (give it time to show). Never invents a number; with no Search Console only issues, alerts and the report are drafted.
- **Nothing is written by the draft.** MCP `draft_monthly_plan {project, month?, maxItems?}` returns each proposal with a `create` block for `bulk_create_work_items` (after the user approves). App: Work Plan → "Draft a plan": tick what you want, Add; the reason is kept in the item's notes and shown as "Why:" on its row.
- Tests: `work_plan_check.mjs` (pure), `work_plan_mcp_check.mjs` (real server, seeded Search Console days, approval writes planned items once and they are never proposed again).

**#7 Monthly client reports** (`src/lib/report/monthly.ts` + `gather.ts`, `mcp/tools/clientReport.mjs`, `src/views/Reports.tsx`)
- One report per client per month: Search Console for the month vs the month before and the same month last year (clicks, impressions, CTR, position), pages that gained, keywords that reached page 1, what to watch, top searches; work finished in the month by area (the operator's own notes; an "early read" only when there is one); links (planned, live, verified, lost, spend, cost per verified link) and press release (placements, independent sources); open issues; next month's plan; and a "Notes on these numbers" box (month not settled, no previous month stored, no Search Console).
- Nothing invented. `preparedBy` (the agency's name) is printed only if passed in; it is never added on its own. Output is one self-contained printable HTML page, escaped, no scripts or external files.
- MCP `client_report {project, month?, preparedBy?, withResults?, includeHtml?}` and `client_reports {month?, projects?, preparedBy?, outDir?}` (the batch: one line per client; with an absolute local `outDir` it writes `<client>-<yyyy-mm>.html` files, the only thing it writes). App: **Reports** (All clients): pick the month, open a client, Print / save as PDF.
- **The old laptop's `seo-report-deck` skin was not available here**, so the page is a neutral, clean layout, not the Shop Positioner style. Restyle `renderReportHtml` (one function, the CSS block) when that style is at hand.
- Tests: `client_report_check.mjs` (pure), the report section of `work_plan_mcp_check.mjs`.

**Fleet scale and accuracy review (2026-10-01).** The batch runs at most four clients at once; independent Search Console reads for a report run in parallel. A throwaway 40-client MCP batch is the acceptance check, with unique files for duplicate client names. Partial-month traffic compares the same elapsed calendar days with the previous month and year; in the first three days of a new month it shows no settled Search Console data instead of sending a reversed date range.

MCP is now 92 tools (`docs/MCP-TOOLS.md` regenerated).

**Orphaned Search Console data (cornerstonetint.com): the admin action is built, NOT run.** `GET /api/gsc/orphans` lists stored properties no client uses; `DELETE /api/gsc/orphans?property=<p>&confirm=<p>` removes one. It refuses without the exact confirm, for a property a client uses, for one still being synced, or for one that isn't stored; it takes a whole-store backup first (`purge-orphan-<property>-<time>.sqlite`, kept apart from the daily rotation) and does nothing if the backup fails. There is **no MCP tool for it, by design.** App: Portfolio shows a "Search Console history no client uses" card (only when there is something) with "Remove…": type the property to confirm. Tested in `test/gsc_orphans_check.mjs` and end to end in the browser on throwaway data. **The user must press it themselves, on the live site, to remove the 490 days of `sc-domain:cornerstonetint.com`; nothing was removed from live data.**

### 2026-10-02: 40-client acceptance and final concurrency review

- Monthly batch report and plan MCP acceptance now exercise 40 throwaway clients (23 with Search Console, 17 without), including duplicate display names. Four reports run at a time; all 40 exports get distinct filenames.
- Closed the orphan cleanup race across both app GSC routes and the companion's browser registry-sync route. A shared per-property reservation is held through backup/deletion; registry sync returns 409 without saving if it tries to connect a reserved property. The added companion handler check verifies the existing registry remains intact.
- Independent code review found no remaining issue in that race.
- All `test/*.ts` and `test/*.mjs` checks passed. `npm run build` passed (existing Vite warnings remain for mixed GSC imports and the 687.78 kB main chunk).
- LinkMap remains on hold. The live monitor sign-off still needs the authenticated `/api/placement/status` and `/api/placement/alerts` values from the user; no live orphan data was removed.

### 2026-10-02: Monthly PR placements on a phone
Below 768 px (`md`) the placements table is now a list of cards (URL, status, then HTTP, link, target, control test, indexed, first seen, last checked, network); the wide table stays at `md` and up. Checked in the browser at 375 px (24 cards, no sideways scroll, table hidden) and 1024 px (table shown, cards hidden). `src/views/PrReleases.tsx`.

### 2026-10-02: independent code review of Stage 2, and its fixes
An independent review (`/code-review high`, commit range b4d135b..HEAD) found 10 issues; all addressed:
- **Report comparisons used the wrong baseline for a finished month** (the previous month and the year-ago month were cut at the current month's last day, e.g. August 1–30). Elapsed-day comparison now applies only to a month still in progress; a finished month is compared with the whole of the month before. Tested incl. February.
- **Plan drafts could say "write new content" for a keyword that already has a page**, because only the first 15 keywords got a ranking-page lookup. The lookup now covers the keywords the draft can use (`needsPage`: striking distance, or ranking well enough that CTR matters), top 30, and a keyword whose page wasn't looked up is never called an orphan (`lookedUp`). MCP and app.
- **App-added drafted items lost their subject kind** (`audit` + a URL became sitewide). `NewWorkInput.subjectKind` added; the app passes the draft's.
- **A client's report printed internal work-item notes** in "next month". Only drafted items' own reasons (`plan:` items) are shown; an operator's notes are never printed in a client report.
- **The app's Reports and Draft screens ignored the client's URL exclusions and listed trashed clients**, unlike the MCP. New shared `src/lib/gsc/clientSearchData.ts` applies exclusions the same way (a page dropped; a keyword hidden when every page it ranks on is excluded); trashed clients are not listed (app and `client_reports`).
- **The report counted lost and wrong-target links as "live".** Live now means live or verified; lost/wrong-target are counted apart.
- **Reports could show a late answer for the wrong month/client.** A request counter now ignores stale results.
- **"Fixed this month" for issues was derived from `updatedAt`**, which moves on any edit. Issues carry no fixed-on date, so the report now says only what is open.
- **The companion imported a file outside its own folder** (`../server/gscPropertyLocks.mjs`). The lock now lives in `companion/gscPropertyLocks.mjs` (on `globalThis`, so every copy in one process shares it); `server/gscPropertyLocks.mjs` re-exports it. Honest limit, written there: it only covers handlers in the same Node process.
- Tidying: one list of open issue statuses (`OPEN_ISSUE_STATUSES`), a dead clause removed, `nextMonthOf` reused.

### 2026-10-02 (this laptop): second review of Stage 2 and of the orphan/guard work, and their fixes
Two more independent reviews (Stage 2; orphan delete + rules + monitor). Fixed:
- **Numbers only from history that is stored, synced, complete and settled.** New `src/lib/gsc/coverage.ts` `usableRange()` (the one rule) from `/api/gsc/clients`' new `history` (`complete`, `from`, `through`). A client that is not connected, not synced, still downloading its 16 months, or stopped (its days end where it stopped) gets no "did it work?", no Search Console drafts and no report numbers, with the reason. A report whose month (or comparison month / year-ago month) isn't wholly stored shows no partial numbers. MCP and app.
- **"Did it work?"**: judged against the *rest* of the site (the page's own clicks taken out of the site's), a site going to zero no longer gives Infinity, a page with no rows inside a complete history reads as zero clicks (it fell out), and windows outside the stored history say "incomplete data".
- **Plan drafts**: pages that dropped to zero clicks are now found; the draft's month is the one shown on Add; Add is once-only (double click, another tab); changing the month clears the draft; long or non-Latin URLs/keywords no longer share a draft key; the CTR figure is called a rule of thumb.
- **Client reports**: disavow work never appears (done or planned); months of different lengths are compared per day and say so; "Watching" no longer promises a fix, each page says whether it's on next month's plan; the app's report now matches the MCP's (domain, hidden keywords, early "did it work?" reads); the batch runs 2 clients at a time; `outDir` must be in the home or a temp folder, never the app's.
- **Orphan delete**: lists and deletes nothing when the server has no client list (it would make every property look orphaned); all whole-store copies run one at a time and check free disk first; DELETE on `/api/gsc/*` is rate-limited (5 per 10 min); orphan copies are counted apart from client-delete copies (a burst can't push those out); half-written `.partial` copies are removed after a day, and on a timeout.
- **Rules (agency name / disavow)**: also read with every `<…>` dropped, so `Shop<1>Positioner`, `Shop<> Positioner`, `dis<>avow` are caught again; `%E2%80%8B`-style UTF-8 escapes, em dash / middle dot / slash between the words, Cyrillic look-alikes and full-width letters are caught. Still linear on 5 MB.
- **Link scanner**: the `<img alt>` lookup was quadratic (12 s on 400 KB); now 5 ms.
- **Monitor**: `RANKLENS_PLACEMENT_MONITOR` accepts 0/false/off/no; its test waits on the child's own "listening" line with one 60 s deadline, waits for the child to exit, and its 5 MB timing limit is 5 s.
- Tests: new `gsc_coverage_check.mjs`; added cases to `work_results`, `client_report`, `work_plan`, `gsc_orphans`, `gsc_sync_rules`, `placement_hostile_fixes`. MCP test seeds now mark the whole 16-month history fetched and the connected clients tracked, as live.

### 2026-10-03 (this laptop): competitors plan, and its Phase 1 built
The next roadmap is `docs/COMPETITOR-PLAN.md` (competitors per keyword, scheduled rank checks, competitor backlinks,
then the planning brain). User decisions: all three APIs (DataForSEO Backlinks, Ahrefs, Semrush units), default
schedule daily / top 20 but OFF until a client is switched on, pilot client SFSC. **Phase 1 is built** (see the plan's
Phase 1 status): market store + scheduler on the server, Rank Tracker schedule control / Google and Competitors
columns / Competitors panel, 5 MCP tools. 79 of 79 suites pass; checked in the browser at 800 px and 375 px on an
invented client (no real data, no DataForSEO key, nothing spent). Live: the scheduler runs but every client is off.

### 2026-10-05: SFSC pilot started; competitors Phase 2 built
SFSC (So Fresh So Clean Detailers) had no tracked keywords: 16 added through the MCP from its Search Console data
(tagged `pilot`), and the first Google check run (16 × top 20, $0.0192). Most Naples money keywords are outside the
top 20 in that check although Search Console's averages look better. Phase 2 (competitor backlinks: import as a
competitor, Backlinks → Compare, link gap, 3 MCP tools) is built: see docs/COMPETITOR-PLAN.md. The new MCP tools
(Phase 1 and 2) need the RankLens MCP server reconnected to appear in Claude.

### 2026-10-05 (later): SFSC schedule on, competitors chosen, Phase 3 built
SFSC's schedule is on (daily, top 20, ~$0.58 / 30 days). Competitors chosen by Claude on 14 of its 16 keywords
(the two with only directories in the top 10 are left empty); "ceramic coating near me" moved from mobile to desktop
(the mobile check returned out-of-area results). Forums and job/deal sites are now marked as non-competitors.
Phase 3 (API pulls from DataForSEO / Ahrefs / Semrush) is built: see docs/COMPETITOR-PLAN.md. Semrush needs
SEMRUSH_API_KEY in Hostinger before it can be used.

### 2026-10-05 (later): API fetch fixes, saved API keys, Imports → Backlinks, DataForSEO as a backlink tool
- Ahrefs returned only 250 rows because the account's plan caps rows per request and the API has no offset: fetches
  are now paged by first_seen. DataForSEO now pages by offset (1,000 a request, up to 20,000).
- API keys (DataForSEO, Ahrefs, Semrush) can be saved in the app (Imports → API connections): kept on the server in
  STATE_DIR/secrets/api-keys.json, never returned, applied without a restart, entered only from the app's page.
  "Test connection" (free) shows DataForSEO's balance and whether its Backlinks API subscription is active.
- Imports → Backlinks: export files or an API fetch, for the client or a competitor. The client's API-fetched links
  are imported like an export; DataForSEO is a backlink tool of its own (cyan "D" chip, `inDataforseo`).
- 83 of 83 suites pass; Imports checked at 800 px and 375 px.

### 2026-10-05 (evening): DataForSEO fixes, junk links on the client, monthly competitor pulls, "What it takes"
- DataForSEO "one per domain" now asks for one real link per domain (with anchors); site-checker spam domains are
  caught; a source's DataForSEO rank shows as "rank N" ("—" for 0).
- Client junk links (`src/lib/backlinks/injected.ts`): referring domains whose links mostly go to pages the site
  doesn't have (SFSC: ~8,500 of 9,417 links from 139 domains). Compare shows the count and "Mark all as spam".
- Monthly competitor pulls (off until switched on per client; `set_competitor_pulls` in the MCP), inside the spend
  limits; a newer links import retires an older refdomains one.
- "What it takes" (`src/lib/market/whatItTakes.ts`; Rank Tracker → keyword → Competitors → "Work it out"; MCP
  `what_it_takes`): the target page vs the competitors ranking above it, the gap, pace, anchor plan within the Link
  Plan rule, sites first, and "Add N to Link Plan" (adding twice adds nothing). See docs/COMPETITOR-PLAN.md.
- 86 of 86 suites pass.

### 2026-10-06: target pages for SFSC, a bad scheduled check, and the next build
- All 16 SFSC keywords have target pages; What it takes asks for one in the panel when missing.
- The 06:02 UTC scheduled run returned non-local organic results (a bad check; a re-check was normal).
- **Next: `docs/HANDOFF-2026-10-06-serp-changes-maps.md`**: guard against bad checks, map pack top 10,
  separate organic and map competitors ("both" = main competitors), and a SERP change log with page-type
  ("consensus") changes over time.

### 2026-10-06 (later, new session): item A built, a bad check never replaces a good one
Detector `src/lib/serp/suspect.ts`; the scheduler flags, keeps and re-tries (see docs/COMPETITOR-PLAN.md, "Bad scheduled
checks"). The SFSC 06:02 UTC run is marked suspect by the one-time re-read of history on the first run after deploy
(`/api/market/status` → `suspectBackfill`). New `test/serp_suspect_check.mjs`; baseline was 86 suites + tsc green.

### 2026-10-06 (later): item B built, map pack top 10 (OFF for every client)
DataForSEO Google Maps SERP, $0.0006 a check (per SERP of up to 100 results; checked on dataforseo.com). Per-client switch
`project.mapsSchedule`, off until turned on, cost shown first, follows the Google schedule. SFSC would be about $0.29 a
month. Stored in the market store as `maps` items. See docs/COMPETITOR-PLAN.md. New `test/maps_check.mjs`.

### 2026-10-06 (later): items C and D built, the Competitors page and the SERP change log
New sidebar page **Competitors**: organic / map pack / both, "What changed" (dated change log with review notes, page-type
changes, probable Google updates) and "Who moved when". 4 new MCP tools (`market_competitors`, `serp_changes`,
`competitor_timeline`, `review_serp_change`). See docs/COMPETITOR-PLAN.md. Tests `serp_changes_check.ts`, `serp_changelog_check.mjs`.

### 2026-10-06 (later): item E built, What it takes counts the map pack
Map pack positions beside organic ones for the client and each competitor; competitors above in the map pack join the
comparison; `competitor_positions` carries map positions. See docs/COMPETITOR-PLAN.md.

### 2026-10-06 (later): LinkMap API, step 1 built (integration tokens)
Tokens for LinkMap's access to `/api/v1/*`: hashed, scoped, made and revoked only in the app (Imports → API connections →
Integration tokens), bearer-only, 120 a minute. Contract §7 records the shapes agreed with the LinkMap session. Nothing is
switched on for any client. Build log: docs/COMPETITOR-PLAN.md, "RankLens side of the direct API".

### 2026-10-06 (later): LinkMap API, step 2 built (read API); a change-log fix
`/api/v1/clients/:id/{pages,keywords,links,placements,prs,serp,competitors,what-it-takes}` and `/api/v1/clients`, bearer token with the
`read` scope. What-it-takes is RankLens's own computation. The SERP change log now reads a keyword's target page from `pageUrl`
(it read a field that doesn't exist, so the page-type mismatch note never fired); history is re-read once after deploy.

### 2026-10-06 (later): LinkMap API, step 3 built (the job queue)
`/api/v1/jobs/{claim,:id/heartbeat,:id/complete,:id/fail}` for LinkMap, the queue panel and the per-client "Send to LinkMap" switch (Link
Plan → LinkMap card; OFF for every client; nothing is queued while off). Results are stored with the completion; showing them is step 4.

### 2026-10-06 (later): LinkMap API, steps 4 and 5 built (results shown; MCP tools)
LinkMap's results show in the kit sheet (LinkMap score), the Link Plan (value / ROI column) and Rank Tracker (Page changes), always labelled estimate
(and "Jev not run" / upper bound when it was), and pass the agency-name / disavow guard before display. MCP: `request_linkmap_score`, `linkmap_results`.
Nothing is switched on for any client; SFSC is the user's switch after the end-to-end test with LinkMap. Full build log: docs/COMPETITOR-PLAN.md,
"RankLens side of the direct API"; the contract is docs/LINKMAP-API-CONTRACT.md.

### 2026-10-06 (later): Local phase L0 built, accuracy (deployed on the user's go)
Checks run from the shop's exact pin once the user confirms it (Client → Location); each check keeps the Google link, what was asked and where it ran;
a check from another place than asked is set aside; maps read 100 businesses; `DATAFORSEO_SANDBOX=1`. New MCP: `set_home_point` (suggests only),
`set_keyword_check_from`. Not yet run: the one real test check (user's yes first). L1 and later are deferred. See docs/LOCAL-AND-AI-PLAN.md, Phase L0.

### 2026-10-06 (later): the review of the LinkMap API fixed (7 findings)
Reads under load no longer use the shared rate limits; a stale score is marked "out of date" (content hash) and an edit reverted shows the older score; result
types are validated and the screens can't be crashed by a strange one; the guard covers keys, errors and versions; jobs belong to a token id; bad path escape is 400;
`score_page` uses the canonical page key. See docs/COMPETITOR-PLAN.md.

### 2026-10-06 (night): release check of the workable core
Walked Rank Tracker, SERP detail, Competitors, Client → Location, Backlinks → Compare, Imports (API connections, Integration tokens), Link Plan and the kit sheet at 800 px and
375 px on a throwaway server (a fake DataForSEO on this machine, a seeded market store and vault), and ran the related MCP tools once against it. No page-level sideways
scroll, no console errors, empty states say what to do. Fixed: What it takes kept a stale result (and no way to work it out again) after the chosen competitors changed; it now
clears, and says where its numbers came from and when. Link gap's empty state (and `link_gap`) say to try "1 competitor"; a server with the rank schedule off says so in words.


### 2026-10-06 (evening): Decisions, LinkMap results become work you approve
LinkMap's suggestions and page changes each get **Apply** (anchor, anchor type, target page: on the planned link and its kit, after the kit's checks),
**Add to Work Plan** and **Dismiss**, in the kit sheet, in Rank Tracker → keyword → Page changes and in a **From LinkMap** list on the Work Plan screen. Each
asks for a click and shows what will change first. One work item per decision (stable key, so adding twice adds nothing), marked from LinkMap, carrying
reason, evidence pages, page and keyword. A dismissal is remembered (new synced table `lmDecision`). An out-of-date score, a bought link or a sent kit
can't be applied. MCP: `linkmap_decisions`, `apply_linkmap_decision` (dryRun first). Contract §8. Nothing spends. The AI visibility build is parked on
branch `wip/ai-visibility-hold` (not pushed, not deployed) until the user says go.

### 2026-10-06 (later): the app's Content-Security-Policy now reaches the browser live
Hostinger's CDN (hcdn) replaces the app's CSP header with its own `upgrade-insecure-requests` (its own HTTP→HTTPS 301 carries it too, so it is the edge's,
not the app's). The policy now also goes out as a `<meta http-equiv>` tag in the sign-in page and the SPA shell (`server/csp.mjs`), which the edge leaves alone;
the browser enforces both. `frame-ancestors` stays header-only (meta ignores it); X-Frame-Options DENY covers framing. `curl -I` will still show only the
edge's header: check the page body (`curl -s …/login | grep http-equiv`) instead.

### 2026-10-07: Local phase L1 built, Google Business Profile intelligence (paid reads OFF)
Competitors has a 4th tab, **Business profiles**: you vs your main competitors on categories, rating, reviews, photos, claimed and hours (free, from the stored map checks), a "What to fix"
list with evidence, and a business drawer. The per-client **GBP tracking** switch (OFF for every client; cost shown, second click) reads daily profile snapshots, weekly reviews and posts
(about $0.37 a month for six businesses). New MCP: `gbp_compare`, `gbp_reviews`, `gbp_changes`, `set_gbp_tracking`; LinkMap read route `/api/v1/clients/:id/gbp`. Tested on a fake DataForSEO only; the
Business Data request formats still want one real read (a few hundredths of a cent, the user's yes first). Portfolio column and Today's Focus alerts for GBP are not built. See docs/LOCAL-AND-AI-PLAN.md.


### 2026-10-06 (night): the review of Decisions, 5 defects and a nit fixed
The 5-minute scan no longer cancels a manual "Score again" (a dedupe hit cancels only queued jobs for other content). The CSP now allows the file store's R2 host in
`img-src` (exact origin from the R2 env, no wildcard), so kit images and author headshots load behind the meta tag. Apply never writes a withheld notice, the agency
name or disavow, only takes a target page on the client's own site, and needs a known-current score. The MCP refuses apply/add on an applied decision like the app.
A 429 from the vault passes its own Retry-After. Tests: `test/lm_decisions_review_check.ts`.

### 2026-10-07 (later): Local phase L2 built, the map grid (nothing scans unless a person starts it)
Local has two tabs: **Demand** (as before) and **Map grid**: pick a keyword, press **Scan now · $0.029** (second click), and 49 Google Maps checks from points around the shop are drawn as
numbered dots (green 1–3 … grey not found), with four numbers (average rank, average total rank, share of the top 3, found at), who owns the map, a ± change against an earlier scan and a
weekly switch per keyword (OFF; about $0.13 a month each). Needs the shop's pin confirmed (Client → Location). New MCP: `grid_scan`, `grid_results`, `grid_competitors`, `set_grid_schedule`;
LinkMap route `/api/v1/clients/:id/grid`. Tested on a fake DataForSEO only. Not built: side-by-side scans, the Portfolio column and the 20-point-drop alert. See docs/LOCAL-AND-AI-PLAN.md.


### 2026-10-06 (night): AI visibility, stage AI-1 (switched OFF for every client)
New screen **AI Visibility** (Overview, Prompts matrix with the answer drawer, Settings). Prompts are generated from the tracked keywords and you review and save them; nothing is
sent unseen. Core tier (ChatGPT, Gemini x3, Google AI Overviews, AI Mode, Bing Copilot, weekly) is about $1.30 a client a month; Settings shows the cost live and asks a second click
before anything is switched on. Claude and Perplexity stay locked until a 10-call cost pilot (your yes first). Grok, Meta AI, DeepSeek and Copilot chat are shown as not offered. Own
SQLite file `STATE_DIR/ai/ai.sqlite`, AI category in the spend guard (`MAX_AI_USD_PER_DAY`, default $5). MCP: `ai_prompts`, `suggest_ai_prompts`, `set_ai_prompts` (dryRun first, never
switches tracking on), `ai_visibility`, `ai_answer`. Not yet run against the real provider: the first real check confirms the AI Mode and Gemini request formats. AI-2 (Claude and
Perplexity, Sources and Competitors tabs, alerts, LinkMap endpoint) and AI-3 are next.

### 2026-10-07: AI visibility, stage AI-2 (still OFF for every client)
AI Visibility now has Sources (the sites the AIs cite, "you're listed / link planned / not listed", **Add to Link Plan** after a confirming click; your pages they cited; the searches
the AIs ran, each an **Add to Work Plan** content idea) and Competitors (who the AIs name instead of you, per platform, and the prompts where they are named and you aren't).
Today's Focus shows "No longer named by ChatGPT for '…' (was 2/3, now 0/3)"; Portfolio has an **AI visibility** column ("21 of 27 ▼15 · 2 lost"). **Claude and Perplexity** stay locked until the
price check (Settings → "Check the price…": 10 real calls, about $0.19, second click; their real `money_spent` then replaces the estimate; labelled "API answer"): **built, not run: it waits for the user's yes.**
MCP: `ai_sources`, `run_ai_check`, `run_ai_pilot`, `set_ai_tracking` (all dry runs until `confirm: true`). LinkMap: `GET /api/v1/clients/:id/ai` (contract §9). `/healthz` now has `up: {market, linkmapRead, linkmapQueue, ai}`.
Fixed on the way: "What changed" and the Today's Focus alert named the wrong prompt and platform (a prompt id contains "|", and the change key was split on it).
### 2026-10-07: the AI part of the AI-1 / grid review fixed (docs/REVIEW-2026-10-07-ai1-grid.md)
Queued AI runs are re-checked just before they are posted (client not trashed, switch still on, run of the current cycle; a price-check run is exempt), so nothing is bought after the switch goes off.
Mentions: a domain matches on its boundaries (notsfsc.com, sfsc.com.au no longer count), a client name inside a longer competitor name is the competitor's (longest name first), name variants never shrink to a
trade, a place or a national brand ("Ceramic Pro Naples" stays whole). ChatGPT's `search_results` are kept apart and never count as citations (links written in the answer do). `set_ai_prompts` keeps a prompt's
platforms, keyword and id, shows the monthly cost before and after, and needs `confirm` to raise it while tracking is on. Daily and manual answers are trimmed like the cycles'; runs are asked from a confirmed,
rounded pin only; "Run now" for a subset fills that cycle's slots instead of leaving the cycle to buy them again. `/healthz` also has `up: {linkmapRead, linkmapQueue, ai}` next to `market`. Tests: `test/ai_review_fixes_check.ts`.

### 2026-10-07 (later): Local phase L3 built, every shop in the area (OFF for every client)
Competitors has a 5th tab, **All shops nearby**: a per-client switch (OFF; at most $0.066 a pull, about $0.07 a month, second click) for a monthly search of every shop in the client's categories
within 25 km of the shop, with a map, a list (rating, reviews, claimed, distance, which rank in the map pack), a **new** badge for shops that appear after the first pull, and **Watch**. Needs the
shop's pin confirmed. New MCP: `area_businesses`, `set_area_shops`; LinkMap route `/api/v1/clients/:id/area`. `/healthz` now reports `market: "on"`. Tested on a fake DataForSEO only.

### 2026-10-07 (later): Local phase D built, search volume and value (OFF for every client)
Rank Tracker has a **Keyword volumes** control (OFF; one $0.06 task per city a month, second click) and two columns, **Searches / mo** (in the keyword's own city; a county or state number is
labelled as such) and **Worth / mo** (an estimate: searches × 28% × CPC). Answers come 1–3 hours after the task is posted. New MCP: `keyword_volumes`, `set_keyword_volumes`; LinkMap route
`/api/v1/clients/:id/volumes`. Tested on a fake DataForSEO only.

**Phase R (report extras), built 2026-10-08, every paid part OFF.** Free: Local Services Ads are read from every Google check (an "Ads" chip in Rank Tracker, a section in the SERP detail, `localServicesAds` in `serp_snapshot`).
Paid, per client, cost shown and a second click: **Local Finder rank** (Google checks → checkbox; a "Local Finder" column; $0.0012 a check at 20 results; MCP `set_local_finder`, `local_finder_ranks`) and
**Report screenshots** ($0.004 a picture: "Save a picture" in the SERP detail, or a monthly set of up to 6 keywords behind a switch under Rank Tracker; copied to file storage; MCP `save_serp_screenshot`,
`serp_screenshots`, `set_report_screenshots`). Only Google checks made from 8 Oct 2026 on can be photographed (they keep DataForSEO's task id). The monthly client report gains *Visibility on the map*, *Google
Business Profile* and *Google's results on the day* sections, each only when the data exists. Tests: `report_extras_check.mjs`, `report_extras_mcp_check.mjs`, `report_local_check.mjs`. Tested on a
fake DataForSEO only; one real small check each (Local Services box, Local Finder, screenshot) is still to do with the user's yes.

**Site plan for LinkMap (contract §10), built 2026-10-08.** Read API: `/api/v1/clients/:id/gsc/pages` and `/gsc/page?url=` (Search Console per page in 28d / 90d / 12m / lifetime, URL variants folded,
only from synced settled history, else 409 `not-ready`; a page's top queries and non-spam backlinks) and `/site-plan` (each page's state back to LinkMap). New job kind `site_plan` (Link Plan → LinkMap →
**Site plan** → "Plan these pages…", or MCP `request_linkmap_score` kind `site_plan`). The plan comes back as **one card per page**: click flips green (approve → one Work Plan item "301 <page> → <target>,
and change these links:") and red (reject); a page with clicks or backlinks to lose (RankLens's own check) wears a red band and needs a second click. "Copy redirect list" and "Verify redirects" (free HTTP
check of each approved 301). MCP: `linkmap_site_plan`; approve/reject through `apply_linkmap_decision` (`acknowledgeRisk` for red pages). Rules and as-built notes: `docs/LINKMAP-API-CONTRACT.md` §10 and §10.5.
**What LinkMap's crawl saw (contract §11):** `GET /api/v1/clients/:id/watch` lists approved work a crawl can test (for each link to change: the old link gone, the new one there); `POST .../observations`
(scope `results`, one batch per crawl, idempotent) marks an item done when LinkMap says `live` and every check passed (the crawl's date); a `reverted` is a warning on the card, never a reopen. Redirects stay with "Verify redirects".
**Site plan review fixes (2026-10-08):** an approved 301 can no longer end up in a chain across plans (a page that is the target of an approved 301, a target another plan removes, a link re-pointed at a removed page: all block approval and stay off the copy list); a live redirect check counts only for the current target and after the owner's answer; a crawl from before approval can't mark work done; observation checks and texts are restricted; a replay doesn't re-mark reopened work. Tests: `site_plan_check.mjs`, `site_plan_server_check.mjs`, `site_plan_review_check.mjs`.
**Volumes / Local Finder / Local Services review fixes (2026-10-08):** a keyword-volume post that fails is written down (a day's wait, two in a row stop it: it was re-bought every pass); no county/state fall-back is bought after the switch goes off or for a trashed client; keywords over 80 characters or 10 words are left out and listed ("no data"), a task Google rejected is an error; one keyword in two cities keeps both numbers (`kw_volume2`, keyed by place; the API rows carry `place`); the Local Finder rank matches the shop's cid first; an unreadable Local Services box is a placeholder, not "1 competitor"; Local Finder zoom has a 4z minimum, and a failed Local Finder or map check waits a day (a week after three) instead of being posted every pass.
**Web 2.0 label (contract §7, v1.7):** each row of `/api/v1/clients/:id/links` has `sourceKind: "web2" | null` (a user subdomain of a blog-hosting platform: the list is `src/lib/backlinks/web2Hosts.ts`); a small "Web 2.0" chip on
the client's link rows. A label only: nothing is quarantined or counted differently. `tools/web2_scan.mjs` (your read-scope token in `RANKLENS_TOKEN`) lists hosts with many user subdomains and generic anchors that are not on the list yet. Test: `web2_check.mjs`.
Tests: `site_plan_check.mjs`, `site_plan_server_check.mjs`. (the §11 rules are in `site_plan_check.mjs` and the end of `site_plan_server_check.mjs`).



### 2026-10-07: AI visibility, stage AI-3 (both extras OFF by default)
Settings has two more switches. **Monthly discovery (LLM Mentions):** once a month, DataForSEO's database of Google AI Overview and ChatGPT answers (every question, US / English) is asked which answers already name or
cite the client's web address and which sites the AIs cite for its top three topics: about $0.62 a month at most, cost first on "Run it now…", shown under Sources → "Already in the AI databases". **Sentiment:** one tiny
model call per sentence that names the client (about $0.001), "positive / neutral / negative", "unclear" when the reply is none of them (never guessed, not retried); shown in the Overview and the drawer. Fan-out
searches are content ideas (Add to Work Plan). The monthly client report gets an **AI visibility** section ("named in 7 of 9 answers", API answers labelled, what was lost, the sites the AIs lean on) when answers were
read that month. MCP: `ai_discovery`, `run_ai_discovery` (dry run until confirm), `set_ai_tracking` takes `mentions` and `sentiment`; `client_report` carries the section. LinkMap: `sentiment` per platform and `discovery`
on `/api/v1/clients/:id/ai` (contract §9, only while the switches are on). A client whose name has a city in it ("Demo Detailing Naples") is matched by its full name only: add an alias in Settings for how the AIs say it.

### 2026-10-07: automatic client reports, R1 (done by evidence + plain client lines)
The Work Log fills itself from what RankLens sees, each item marked done **by evidence** on the day it was seen with the proof kept: a verified paid link, a press release with live copies, a Google Business Profile change
the owner logged (seen by the change log on the client's own profile), the owner's review replies (one item a month), and a redirect item whose test passes (add one in Work Plan → Add work → Redirect: old and new
address; RankLens tests it by itself every few hours or on "Test now"). A person's tick stays the owner's word. Every item has a **plain client line** (editable in the Log, refused if it names the agency or says
disavow); MCP `create_work_item` / `update_work_item` take `clientLine` and a `redirect` test. `/healthz` `up.evidence`. Plan: docs/REPORTS-PLAN.md. R2 (new report sections), R3 (monthly drafts and Approve), R5 (the style) next; R4
(LinkMap observations, contract §11) waits for the LinkMap side.

### 2026-10-07: automatic client reports, R2 (the new sections)
The monthly report now opens on a headline of the 3–5 biggest changes and has: **Rankings** (each tracked keyword near the start of the month against the end, Google and the map pack side by side, what reached the top 3 or
page 1, what slipped), **Work completed** grouped the way a shop owner thinks of it (pages cleaned up, page improvements, internal links, links and articles, press, Google Business Profile, other) as the plain client lines with
"seen by RankLens" on what was proved and before → after where kept, **Did it work?** at 28 / 56 / 90 days (indicative), and **Changes in Google's results** when something notable moved. Never an internal title or the
agency's name. The Rankings and market parts come from `GET /api/market/report-data?client=&month=`. Next: R3 (built on the 4th, stored drafts, Approve), then R5 (the style).
- 2026-10-07 (RankLens session): Reports R3 built: monthly auto-drafts on the 4th, stored in `STATE_DIR/reports`, Approve locks, private link `/r/<token>`, nothing is ever sent. `up.reports` in /healthz. Next: R5 (one print-friendly style). R4 waits on LinkMap.
- 2026-10-07 (RankLens session): Reports R5 built: one style for every client (on-site vs off-site work, "The honest part", phone and print rules). The `seo-report-deck` skill is not on this laptop, so the plan's rules were applied; swap the look in `REPORT_CSS` if the skill's template should win. R4 still waits on LinkMap.

### 2026-10-07 (later): map grid scans are visible and survive a restart
Local → Map grid shows "Scanning… 34 of 81 points answered" with a bar, the elapsed time and a plain note (Google Maps checks usually take 1–5 minutes, sometimes longer); every point is saved the moment its answer arrives, so a half-finished scan already draws its dots. `grid_results` returns `scanning[]` with the same numbers, and LinkMap's grid rows carry `progress` (contract §grid). Each point's DataForSEO task id is stored (`grid_task`) when the batch is posted; on start-up a scan that was running resumes polling its open tasks (answers stay free to fetch for 30 days) and is marked failed only if the tasks themselves fail or the 45-minute deadline passes, with nothing bought again. Scheduled Google Maps and Local Finder checks do the same through a `list_task` ledger. Keyword volumes (`kw_task`) and AI runs (`ai_run.task_id`) already kept their task ids and resume. **Not covered yet:** scheduled organic checks still lose their paid tasks on a restart. Tests: `test/restart_check.mjs`.
- 2026-10-08 (RankLens session): Reports review fixes: GBP photos/hours no longer mark work done, Next month goes through the hard-rule guard, a final guard over the report page before saving, `reports.sqlite` is in the daily R2 backup, clear table cache + one automatic pass at a time. Tests: `test/reports_review_check.mjs`, `evidence_check.ts`.
- 2026-10-08 (RankLens session): AI review fixes #1, #4, #8, #10, #11, #12 (failed Mentions/sentiment calls are no longer re-sent every tick; half-read cycles don't drive the numbers; subset runs, pilot guard, sentiment parse, local-only DataForSEO base). Test: `test/ai_review_volumes_check.mjs`. The Local session's items (volumes, Local Finder, LSA) are theirs.

### 2026-10-08 (RankLens session): the final review (docs/REVIEW-2026-10-08-final.md) fixed, and 118 Web 2.0 hosts added
Site plan: a 301 that is approved or done holds its target even after a newer plan changes that card (to another target, keep or improve): the Work Plan's redirect items (not dropped) now count as incoming 301s, so B → D can't be approved while A → B stands; a rejected removal no longer blocks anything; a `newTarget` is checked on every card kind. Grid: a scan left running (no key, an unreadable vault, every start-up try failed) is picked up again by every scheduler pass; open tasks older than DataForSEO's 30 days close it (saved points kept); an unreadable vault throws instead of failing every resumed scan as "client is gone"; running scans' keywords are held before anything waits; one resume at a time; a task id without status 20100 is not a task. Volumes: "stop after two failures" counts passes, not task rows, and keywords too long to ask no longer make a pull look done for 30 days; the screenshot set's worth and the MCP `keyword_volumes` use the keyword's own place; a Local Services box with only a heading is "not listed". `WEB2_HOSTS` gained the 118 hosts of the 2026-10-08 scan, exactly as listed (none of the "do not add" ones); the LinkMap PM should mirror it. Six MCP/server tests ended with exit code 0 even when a check failed (their failure timer was unref'd); fixed.

### 2026-10-08: RankLens v1 DONE
Every plan phase is built, reviewed, fixed and live: competitors, local (L0–L3, D, R), AI visibility (AI-1 to AI-3),
the LinkMap connection (contract §1–§11, proven live on SFSC), and automatic reports (R1–R5). The last review fixes
are in (7c2c5e3) and the Web 2.0 list has 128 hosts. **What's on, what costs money, how to switch on:
`docs/SWITCHES.md`.** Still to come on the RankLens side: only using it (switching features on per client; each
first real request costs cents). LinkMap continues on its own plan.

### 2026-10-09 (data session 1): Phase 1, Protect (docs/DATA-PLAN.md §2–§3), BUILT
Every store is in the daily off-server set now: `market.sqlite`, `ai.sqlite` and `places.sqlite` beside GSC, reports, the vault, activity and the client list, plus the key list of `ranklens-files`. Databases are copied with SQLite's online backup on a worker thread (paced to ~5 MB/s), must pass `integrity_check` before upload (a damaged one is left out and raises an alert), and the manifest carries each one's row counts. Retention: 7 daily, 5 weekly, 13 monthly (the first set of the month), plus every January 1st and the set of each client's `startedOn` day kept for good; the cap guard (5 GB, a setting the owner changes in the app, never raised by code) removes past-retention sets, then the oldest unprotected, never the newest, and otherwise stops and alerts. The monthly restore test (`server/restoreDrill.mjs`, the 2nd, paced, scratch folder) brings the newest monthly set back and compares each database with the manifest's row counts; a failure raises an alert. The monthly size check (`server/sizeWatch.mjs`) warns at 50 GB on the server or 80% of the cap, naming the biggest tables. AI answer text is kept 13 months (a client's first round for good); the first finished map-grid scan of each keyword is marked `baseline`; deleting a client for good first writes `archive/<client>/<date>.tar.gz` to R2 (13 months) and deletes nothing if that fails (`server/clientArchive.mjs`, `src/lib/projectPurge.ts`). The Backups card is on Imports; MCP `backup_status` is read-only (no tool changes the cap). `tools/backup-pull/` (the Mac's weekly third copy: script, launchd file, README) is built and NOT installed. Runbook: `docs/RESTORE.md`. Tests: `test/data_protect_check.mjs`, `backup_pull_check.mjs`, `backup_mcp_check.mjs`, `backups_lib_check.ts`, and the updated `offsite_backup_check.mjs`, `offsite_server_check.mjs`, `ai_review_fixes_check.ts`.

### 2026-10-09 (data session 2): baselines and "Since we started" built (DATA-PLAN §5.2, §6)
Client → Business has a **Project start date** (`startedOn`). Saving it makes the server write that client's **baseline** (within about 10 minutes, or "Write the starting point now"): a locked copy of Search Console (28 days before), every keyword's Google and map-pack position, each keyword's first map grid scan (every spot), AI Visibility (named in X of Y, brand checks left out, the round's id, a few answers' words), the shop's rating and reviews, links by first-seen date and work done. A start date in the past uses what was stored on or nearest after it, and every figure says which day it really comes from. A new date writes a new baseline; the old one is kept, marked replaced (triggers in `reports.sqlite` refuse any edit). **Monthly frozen summaries** are written once from the 4th (not the 1st: Search Console has not settled the month's last days on the 1st), for every completed month since the start. **Reports → Since we started**: baseline against today on one page in the monthly report's style, every number with its source and day; draft, rebuild, print/PDF, approve (locks), private link. The agency name never appears unless the owner types a "prepared by"; no disavow. Tables `baseline`, `monthly_summary`, `since_report`; routes `/api/reports/baseline|summaries|since|overview`; code `src/lib/report/{snapshot,aiSnapshot,since,startDate}.ts`, `server/snapshotData.mjs`, `mcp/tools/reportSnapshot.mjs`; added routes `/api/market/snapshot` and `/api/ai/snapshot` (read-only). `startedAt` (the SERP change log's date) is kept equal to `startedOn`. Test: `test/baseline_report_check.mjs` (seed in `test/lib/baselineSeed.mjs`). Next: Phase 5 (Year in review, CEO portfolio, MCP reads).

### 2026-10-09 (data session 2, later): Year in review, CEO portfolio and the MCP reads (DATA-PLAN §6)
Reports now has four tabs: Monthly, Since we started, **Year in review** (the monthly summaries as trend charts, the biggest wins from stored numbers, a ruled space for next year's plan; it says "N of 12 months covered" until 12 are stored; draft, approve, private link like the others) and **All clients** (the internal CEO portfolio: each baseline against its newest monthly summary, one line each, totals over clients that have both sides, never sent to a client). *What worked best* comes from the Learn phase's playbook table (`src/lib/work/playbookTable.ts`), passed in as `patterns` by `server/index.mjs`; kinds with fewer than 5 measured results are left out, and with none the section is left out, never faked. MCP: `client_baseline`, `client_monthly_summaries`, `client_since_report`, `client_year_review`, `portfolio_report` (reads) and `build_since_report`, `build_year_review` (drafts); no tool approves. Tests: `test/baseline_report_check.mjs`, `test/baseline_report_mcp_check.mjs`, `test/year_portfolio_check.ts`. `test/vault_fixes_check.ts` hangs on this Mac (Node 24) with or without these changes.


### 2026-10-09 (data session 1): Phase 3, Record (docs/DATA-PLAN.md §4, §5.6), BUILT
Log a change (two clicks from any screen; the existing annotation table), the page watch (a free weekly read of each client's target and top pages, every read kept, changes with before → after; `watch.sqlite` in the backups) and the Timeline screen (Plan & deliver): position / clicks / map coverage / AI named-in for the client, a page or a keyword, with a dot for every event and the start-day line. Server: `server/pageWatch*.mjs`, `pageFacts.mjs`, `learnData.mjs`, `learnApi.mjs`; app: `src/components/LogChange.tsx`, `src/views/timeline/`, `src/lib/timeline/`; MCP `page_changes`, `client_timeline`. Tests: `page_watch_check`, `page_watch_server_check`, `timeline_events_check`, `learn_api_check`.

### 2026-10-09 (data session 1): Phase 4, Learn (docs/DATA-PLAN.md §5.3–§5.5), BUILT
"Did it work?" now also reads the daily rank checks, the map grid and AI Visibility (`src/lib/work/outcomes.ts`, `learnData.outcome`; judged against untouched keywords; too soon / too few to tell kept); every event on the Timeline has it. New screen **What worked** (All clients group): the playbook table (which kinds of change were followed by a gain, how many measured, the typical size; `src/lib/work/playbookTable.ts`, re-exported by `playbook.ts`) and the link dose table (0 / 1–2 / 3–5 / 6+ links a month, then the position 30/60/90 days later, by link kind and anchor type; `src/lib/links/dose.ts`; under 5 pages is "too few to say"). `/api/learn/outcome|links|playbook`; MCP `change_outcome`, `what_works`; `createReportService`'s `patterns` seam is wired to the playbook table. Tests: `outcomes_check.ts`, `outcome_data_check.mjs`, `links_dose_check.ts`, `learn_study_check.mjs`, `learn_api_check.mjs`.
