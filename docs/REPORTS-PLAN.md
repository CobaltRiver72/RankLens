# Automatic client reports (plan v1, 2026-10-07)

**The user's ask:** everything we fix, change or do for a client, in RankLens or LinkMap, lands in the client's
report on its own. Reports build themselves; nobody asks Claude through the MCP to put one together.

**What exists** (`src/lib/report/monthly.ts`, `gather.ts`, Reports screen, MCP `client_report(s)`):
- a monthly report per client from real data: Search traffic, Work completed (Work Log items marked done), Links
  (planned / live / verified, cost), Press release, Site issues, Next month;
- built on request; nothing invented; disavow never shown.

**The gaps:**
1. Most changes reach the Work Log only if someone marks them done.
2. Rankings, map pack, GBP and results aren't in it.
3. Nothing builds or saves a report on its own.

---

## 1. One record of what was done, filled automatically with proof

Every change becomes a Work Log item, **marked done by the evidence**, not by memory. Dedupe keys stop doubles.

| Change | Created when | Marked done when (evidence) |
|---|---|---|
| Page removed or merged (301) | site plan decision approved (contract §10) | "Verify redirects" passes: the source answers 301 to the target, which answers 200 (date kept) |
| Links changed away from a removed page (`inlinksToFix`) | same | LinkMap's next crawl no longer finds the old link and finds the new one |
| On-page change (title, headings, sections, entities) | page change approved (Decisions) | LinkMap's next crawl sees the change on the live page (before → after kept) |
| Internal link added | LinkMap link suggestion approved | LinkMap's next crawl finds the link (anchor and placement kept) |
| Backlink / article placed | Link Plan item | the placement monitor verifies it live (already built) |
| Press release | PR release | syndication URLs verified (already built) |
| GBP change by us (category, services, post, photos) | owner logs it, or Claude via MCP | the GBP change log sees it on the profile (date kept) |
| Review replies | — | GBP tracking sees new owner replies (count per month) |
| Anything else done by hand | owner adds it in the Work Plan | the owner ticks it done |

**LinkMap → RankLens: AGREED, contract §11** (watch list, observations per crawl, bad scans never undo work,
redirects stay with RankLens). The original proposal below is superseded by §11:
- After each crawl, LinkMap posts **observations** for approved items: `POST /api/v1/clients/:id/observations`
  (scope `results`), `{workItemId | decisionId, observed: "live" | "not-yet" | "reverted", at, before?, after?,
  evidence url}`.
- RankLens marks the item done on `live`, keeps the before/after, and flags `reverted`.

Every done item gets a **plain client-facing line** at creation, e.g.:
- "Combined the Estero ceramic coating page into the Estero page and redirected it, so Google sees one strong page
  instead of two weak ones."
- "Added links from 3 service pages to the ceramic coating page."

The line is checked by the hard-rule guard (no agency name in copy, no disavow). The owner can edit it.

## 2. What the report shows (new sections; each skipped cleanly when there's no data)

1. **Headline:** 3–5 plain lines, built from the biggest changes and wins.
2. **Search traffic** (exists).
3. **Rankings:** tracked keywords at the start vs the end of the month, Google and map pack side by side, plus
   keywords that reached the top 3 or page 1. If the map grid is on: the share of top 3 across the area, start vs end,
   with a small grid image.
4. **Google Business Profile:** reviews gained vs the main competitors, rating, reply rate, posts. Profile changes we
   made.
5. **Work completed** (extended): grouped as Pages cleaned up / Page improvements / Internal links / Links and
   articles / Press / Google Business Profile / Other. Each item has its plain line and date, and before → after
   where kept.
6. **Did it work?:** for work finished 28, 56 and 90 days earlier, the "Did it work?" verdicts (exists in the Work Log).
   Labelled indicative.
7. **Links and press** (exists).
8. **AI visibility** (only if switched on): named in x of y answers, vs last month.
9. **Market changes** (only if notable): "Google now shows more directories for 'ceramic coating near me'; we're
   adjusting the page."
10. **Next month** (exists, plus approved Decisions not yet done).
11. **Notes on these numbers** (exists).

## 3. Built automatically, reviewed by the owner, never sent on its own

- **When:** on the 4th of each month (Search Console settles in about 3 days), the server builds every active
  client's report for the previous month.
- **Storage:** the HTML is saved to the file store (R2), with a small record in the vault:
  `{clientId, month, status: draft | approved, fileRef, builtAt}`.
- **Reports screen:** a "Ready for review" list. The owner opens one, edits the headline or any line, then clicks
  **Approve**. That locks it and gives a print/PDF and a private share link.
- **It is never emailed or sent to a client automatically.** Sending stays a person's action.
- **Rebuild:** a draft can be rebuilt at any time (new data, fixed lines). An approved report stays as it was.
- **MCP:** `client_report` returns the stored report. It no longer composes anything.

## 4. Style

- The Shop Positioner report style (the `seo-report-deck` rules: plain language for shop owners, on-page vs off-page
  split, the honest part) applied to the HTML report.
- Keep it **one style for every client**, print-friendly, and readable on a phone.

## 5. Build order

| Step | What | Who |
|---|---|---|
| R1 | **BUILT 2026-10-07.** Auto-done from evidence for what RankLens already sees (redirect verify, placement monitor, PR, GBP change log, review replies) + plain client lines | RankLens session |
| R2 | **BUILT 2026-10-07.** New report sections (Rankings, GBP, grouped work with before → after, Did it work?, AI if on, market changes) | RankLens session |
| R3 | **BUILT 2026-10-07.** Monthly auto-build, stored drafts, Ready-for-review list, Approve and lock, share link | RankLens session |
| R4 | Observations endpoint (contract) + LinkMap posts observations after each crawl | both (contract first) |
| R5 | **BUILT 2026-10-07.** One style for every client (see R5 as built) | RankLens session |

## R1 as built (2026-10-07)
- `src/lib/report/evidence.ts` (pure) + `server/evidence.mjs` (every 6 hours, and "Test now" / `POST /api/evidence/run?client=`). Free; it writes only Work Log rows.
- A Work Log item is **done by evidence** (`doneBy: "evidence"`, `proof {source, at, url?, before?, after?}`, `doneOn` = the day it was seen) for: a Link Plan item the placement monitor
  **verified** (a vendor's "live" is not proof); a press release with live copies; a logged GBP change (category, photos, post, hours) that the GBP change log saw on the client's OWN profile after the
  item was made (services aren't in the change log, so they stay the owner's to tick); the owner's replies to reviews (one item a month, the last three months); a redirect item whose test passes
  (`check {kind: "redirect", from, to}`: the old address answers 301 to the new one, which answers 200, no chain; the check is SSRF-guarded). A person's tick is `doneBy: "owner"`; reopening clears the proof.
- `clientLine`: the plain sentence a client reads, written when the item is created (evidence, Decisions' page changes, fan-out ideas), editable in the Work Log, MCP `create_work_item` /
  `update_work_item`; a line that breaks a hard rule (agency name, disavow) is replaced when generated, refused when typed (client, MCP and the vault's 409).
- Not part of R1: the site plan's approvals and LinkMap's crawl observations (contract §10 / §11, R4).

## R2 as built (2026-10-07)
- **Headline:** candidate lines with a weight; the report opens on the 5 biggest (traffic, reached the top 3 on Google or in the map pack, reached page 1, map grid, links, press, AI, work).
- **Rankings** (`src/lib/report/rankings.ts`, fed by `GET /api/market/report-data?client=&month=`, `server/reportData.mjs`): each tracked keyword's position on Google and in the map pack near the start of the month
  (the last stored check up to two days in, if made within ten days before the 1st; else the first in the month) against the last check of the month; desktop checks; a keyword checked once has no "before";
  reached top 3, reached page 1, slipped off page 1; "not found" means not in the results read.
- **Google Business Profile:** the Local session's comparison section (reviews gained, rating, reply rate, posts) stays as it was; the profile changes WE made are the "Google Business Profile" group under Work completed.
- **Work completed** grouped as Pages cleaned up / Page improvements / Internal links / Links and articles / Press / Google Business Profile / Other (`src/lib/report/workGroups.ts`): the item's plain client line (or "what kind of work, where":
  never the internal title), the date, "seen by RankLens" for items done by evidence, before → after where kept.
- **Did it work?** finished work about 28, 56 and 90 days old (within ten days) that has a real verdict from the Work Log's reading (improved / declined / flat / mixed), labelled indicative; the readings are picked
  window first (`pickForResults`) in the app and the MCP.
- **AI visibility** (AI-3, only when answers were read that month) and **Changes in Google's results** (notable page-type and AI-box changes from the change log; only when there are some).
- Old `work.byArea` stays in the data for the MCP; the page shows the groups.

## R3 as built (2026-10-07)

**Update, 13 November 2026:** Monthly approvals can be reopened by the signed-in owner in the app, after confirmation. Reopening atomically archives the exact approval in immutable, never-deleted `client_report_history`, then returns the working row to draft. Earlier versions are listed with approval/reopen dates and open read-only. The private link keeps serving the last archived approval until reapproval, then the new approval with the same token. Rotation and revocation still work while reopened; reapproval does not restore a revoked link. Draft PDF downloads print the current draft with a DRAFT label. MCP and Slack readers add `approvedVersions`; neither can reopen. Since we started and Year in review are unchanged. The original descriptions below apply until an explicit owner reopen.
- **Where reports live:** the server's own SQLite file `STATE_DIR/reports/reports.sqlite` (`server/reportStore.mjs`), not R2 plus a vault record as first planned: the server builds them, and a small file needs no signed links. One row per client and month: `status` draft | approved, the HTML, the data, the headline edit, `builtAt`, `approvedAt`, the private-link token.
- **When:** `server/reportService.mjs` checks every 3 hours; from the 4th (UTC) it builds the previous month for every client that has no report yet. A client that fails is logged and skipped; the rest still build. `RANKLENS_REPORTS=0` turns it off. `/healthz` `up.reports`.
- **Drafts:** a build runs the evidence check first, keeps the owner's headline edit and "Prepared by". Rebuild is allowed on a draft only.
- **Approve** (`confirm: true`, the screen asks): locks the report for good; rebuild and edit are refused (409). A person approves; MCP never can.
- **Private link:** `/r/<192-bit token>`, no sign-in, `no-store`, `noindex`, rate-limited; "New link" replaces it, "Turn the link off" revokes it. Only an approved report has one. RankLens never emails or sends anything.
- **Reports screen:** month, "Prepared by", client list with Draft / Approved / None chips, Rebuild draft, Print / PDF, Approve, private link, and an editor for the headline (1–5 lines) and the work lines (saved on the work item as its `clientLine`, then the draft is rebuilt). Lines are checked against the hard rule (agency name, disavow) as you type.
- **MCP:** `client_report` reads the stored report; `client_reports` lists them (and writes stored files); `build_client_report` builds a DRAFT (dry run available, refused when approved). It never returns the private link.

## R5 as built (2026-10-07)
- The `seo-report-deck` skill is **not on this laptop**, so R5 applies the plan's own rules rather than the skill's template. If the skill's look should replace this, the CSS is one constant (`REPORT_CSS` in `src/lib/report/monthly.ts`) and the section order is `renderReportHtml`.
- **One style for every client:** the same stylesheet, nothing per client (a test compares two clients). Self-contained: no scripts, no outside files.
- **Plain language, shop-owner order:** "This month in short" first; then traffic, rankings, Google Business Profile, work, Did it work?, links, press, AI, market changes, next month.
- **On-page vs off-page:** "Work completed" splits into "On your website" (pages cleaned up, page improvements, internal links) and "Away from your website" (links and articles, press, Google Business Profile), each side only when it has work.
- **The honest part** (replaces "Notes on these numbers"): "Needs attention" (lost links, keywords that slipped off page 1, work whose reading was flat or down, open high-priority issues) and "About these numbers" (the data caveats). Notes written for the person running RankLens are made client-safe (`plainNote`).
- **Phone and paper:** a 560 px layout (two-column figures, 16 px text), `@page` margins, colours kept in print, tables and list items not split across pages. Place names read "Naples, Florida", not "Naples,Florida,United States".

## Review fixes (2026-10-08, docs/REVIEW-2026-10-08-siteplan-reports.md "Reports")
- **#5** A Business Profile photo count or opening-hours change is **not proof of done** (customers upload photos, Google edits hours). It is noted on the open item once ("RankLens saw on …; it can't tell who made it") and the item stays open for the owner to tick. Category changes and posts by the client's own listing still count.
- **#6** "Next month" prints each item's client line (or the standard wording), never the internal title; a drafted item's reason is checked by the hard-rule guard and internal "RankLens saw" lines never print. A final guard (`htmlRuleProblem`) reads the rendered page's visible text before anything is saved (build, rebuild, headline edit): a page that names the agency or says "disavow" is refused (422) and the earlier draft stays. The owner's own "Prepared by" is the only place the agency may be named.
- **#7** `reports.sqlite` is in the daily R2 set (`reports.sqlite`): a verified `VACUUM INTO` copy of the live store (`reportStore.backupTo`), kept one per day under `STATE_DIR/reports/backups/`.
- **Minor:** the default builder clears the table cache before reading the vault; the automatic pass has an in-flight guard.

## Your share of the market (2026-10-27)
- **A new section of the monthly report**, first in "Where you rank now": how much of each market (a service in an area) the shop holds, the five places a customer finds a shop as rows (Google results, Google map, Map grid, AI answers, Google's AI box), the change since last month (↑ Up, ↓ Down, No change, First month) and who leads each place, under one line on top ("You hold about 24% of the PPF in Naples market, up from 18% last month."). Both brand skins and the PDF (the page is the same HTML).
- **Free, from stored snapshots.** The numbers are the monthly Share of market snapshots (docs/MARKET-PLAN.md, "Share of market"), read from `reports.sqlite`; building a report takes the month's and last month's snapshots if they are missing, from stored data only. No snapshot, an unavailable month, or no market with two places read: no section, never an empty one (the gap is noted for the reviewer).
- **Plain words.** A place that was not measured is left out of the client copy (the Market page shows it). A market with fewer than two places read has no share and is left out. No em dash, no jargon ("map pack" prints "Google map"); it passes the same rules as every part.
- **Hide before approval.** A draft has a box "Include "Your share of the market" in this report" (`POST /api/reports/section`, body `{ section: "marketShare", hidden }`): the draft is rebuilt without the part, in the page, the headline and the honest part; a rebuild keeps it out (`report.hidden`). An approved report is locked. Claude never approves (`client_report` reads it: `report.marketShare`, `report.hidden`; `market_share` reads the snapshots).


## Pictures, goals and a report that fits the client (2026-11-02)
Built on the branch `claude/report-share-goals-75c89a`; tests `test/report_custom_check.ts`, `test/report_custom_server_check.mjs`, `test/mcp_report_custom_check.mjs`.

**Pictures** (`src/lib/report/marketCharts.ts`, drawn inside "Your share of the market"): inline SVG only (no library, no script; prints to PDF), in the brand's own colour, each with a title, a description and a plain sentence.
- *Donut*: the client's overall share with the big number in the middle. The slices of other businesses are the top 3 that are named as ahead of the client in the places we check, sized by how many of those places each one leads, out of the places where the client is not first, spread over the part that is not the client's; the rest is "Everyone else". The slices always add up to 100. This is a picture of who is ahead, not a measured share per competitor: the sentence says so.
- *Where you show up*: one bar per place (Google results, Google map, Map grid, AI answers, Google's AI box) = the client's average over the markets where it was measured (0 to 100), an "Overall" bar (the overall share, the same number as the donut), last month's average as a faint grey tick, "Strongest: X. Most room to grow: Y." under it (only when two places differ). A place nobody measured is left out of the bars and named once in small print ("Not shown: ..."), never drawn as zero.
- Either picture can be switched off per client (preferences below). A report stored before the pictures has no `charts` and is drawn as it was.

**Goals** (`src/lib/report/goals.ts`; server table `report_goal` in `reports.sqlite`): a goal for the overall share and, optionally, one per place, each with a one-line note (plain words, 140 characters). Kept by the month they are FOR; the report of month M shows (a) the goals set for M against where the client landed (hit when reached, close within 5 points, missed; "so far" for a month still running; "Not measured" when the place has no reading, never zero) and (b) the goals for M+1 with where the client stands now. `POST /api/reports/goals?client=&month=M` sets the goals for M+1; it is refused (409) once the report of M or of M+1 is approved. A replaced set is kept in the row's history. `suggestGoals` (overall +3, each measured place +5, capped at 100) only fills the form or is returned by `report_layout`; nothing is ever set without a person or Claude saving it.

**Customising** (`src/lib/report/custom.ts`; tables `report_prefs`, `report_edits`):
- *Preferences per client, every month*: the order (the listed sections first, the rest in the kit's order), the sections left out, the client's requirements as notes ("always lead with AI"; never printed), the chart set. Saved on the server, applied each time a draft is built and to the client's open drafts at once; an approved report is never redrawn.
- *Edits per draft*: this draft's order, sections hidden or shown again, a note under any section, custom text blocks (title and a short paragraph, placed after a section or after the short version, up to 12). Refused on an approved report, also as a dry run.
- Section ids: marketShare, rankings, mapGrid, googleShots, search, analytics, marketChanges, gbp, gbpTable, ai, aiKeywords, honest, didItWork, onpageWork, issues, offpageWork, links, pr, authority, goals, next. The honest part can be moved, never hidden. The short version's stat boxes follow what is left out; the headline is built from the data, so `report_layout` warns when a hidden part is still mentioned in it (edit it with `set_report_headline`).
- Nothing is deleted: a section is hidden, a block or a note is switched off (text kept), replaced preferences and goals are kept. Every client text (block title and text, note, goal note) passes the plain-words check: not empty, short, no agency name or "disavow", no long dash, none of the kit's jargon words or off-page tactics (`clientTextProblem`); the server refuses with the reason.
- The page: `reportSections` gives every section an id; `layOut` applies order, hidden, notes and blocks; `renderBrandDoc` numbers a part each time the group changes. The report data carries `custom` and `goals`, so an approved report keeps exactly what it was made with.
- App: Reports → Monthly → a draft → "Make this report fit the client" (goals with a Suggest button, the client's preferences, this draft's notes and blocks).
- MCP: `report_layout` (read; sections with ids, hidden and why, preferences, blocks, goals, suggestion, outline, warnings, optional HTML), `set_report_preferences`, `edit_report_draft`, `set_report_goals` (all dryRun first; `by: "claude"` is recorded). No tool approves, shares, sends or deletes. Standing rules are in `mcp/instructions.mjs` ("MONTHLY CLIENT REPORTS").

## What goes in: the selection model, chart blocks, templates, the editor (2026-11-02, second part)
One model, two front ends (the app's editor and the MCP tools). Tests: `test/report_selection_check.ts`, `test/report_custom_server_check.mjs`, `test/mcp_report_custom_check.mjs`.

**Selection** (`src/lib/report/selection.ts`): a per-section object of data choices, stored per client (defaults, in the preferences) and per draft (overrides), the draft's laid over the client's.
- Fields (what each section supports is `SUPPORTS`; anything else is refused with a sentence): `include` / `exclude` / `pin` / `limit` (which keywords, AI platforms, work items, links, pictures, how many), `devices` (rankings: computer and/or phone), `compare` (`{ vs: previous-month | start | year-ago }` or two days), `items` (PER ITEM, keyed by keyword), `size` (map grid pictures), `text.intro` (your own intro; null puts the built one back).
- **Dates per item.** Rankings: each search carries its own `before` and `after` day, picked from days a check exists for that search (`GET /api/market/report-options` lists them with where the client stood); the section's `compare` applies to rows with no choice of their own; a day with no check is refused with the days that exist. Map grid: each keyword's own before and after scan by id, which must be the same grid (size, spacing, source: a BrightLocal import is allowed and labelled, never mixed with our own grid) and the before must be older; otherwise refused with the reason (and, if the data changed under a saved choice, the before is not drawn and the reviewer's `gaps` say why).
- **Printed.** When the choices set the comparison, every rankings row prints its own two days ("8 Aug → 28 Oct") and the intro says so; every map picture already prints its scan's date. Without choices the page is what it was.
- **Where it applies.** Dates, scans and chart blocks change what is READ: a change rebuilds the draft (`report.builtWith` records what a build used). The rest (lists, text) is applied to a copy at draw time (`selectionApply.ts`), so the report's own data is never changed and a choice can be taken back.
- Left out of the model for now: Search Console and Analytics table periods, locations of a search, per-prompt AI cycles, competitor lists in the authority table.
- A client's defaults can hold include / exclude / pin / limit / devices / `compare.vs` / size / text, not dates or scans of one month.

**Chart / KPI blocks** (`kpi.ts`, numbers read in `mcp/tools/reportKpi.mjs`): a metric (`share.overall`, `share.organic|mapPack|grid|ai|aiOverview`, `grid.top3`, `grid.avgRank`, `ai.mention`, `gsc.clicks`, `gsc.impressions`, `ga4.leads`), a month (default the report's) and a comparison (the month before, a year ago, or a month), drawn as a KPI card, a two-bar SVG (title, description) and a plain-words caption ("Clicks from Google: 412 in October 2026, up 8% from 380 in September 2026."). Stored data only; a month with no reading says so and is never zero. Placed after a section like a text block; switched off, never deleted.

**Templates** (`template.ts`, table `report_template`): a named set of order, hidden sections, pictures, section defaults and text / chart blocks. Applied to a client's defaults ("every month") or to one draft (which also gets the blocks it lacks; applying twice adds no copy). Archived, never deleted; the version replaced is kept. Routes `/api/reports/templates`, `/templates/apply`.

**The editor** (Reports → Monthly → a draft → "Make this report fit the client"): Templates, What goes in (per section: the comparison, how many, picture size, which items, each search's before and after day, each keyword's before and after scan, your own intro; the form's patch is `selectionForm.ts`), Chart blocks, Goals, This client every month, This draft only. The report below redraws from what is saved (the live preview).

**MCP**: `report_layout` also lists every section's selection (client default, draft, effective) and what is available; `edit_report_draft` takes `selection` and `kpis`; `set_report_preferences` takes `selection`; `report_templates`, `save_report_template`, `apply_report_template`. dryRun first, drafts only, nothing approved or sent, nothing bought.

**Not built yet**: the same controls on "Since we started" and "Year in review" (their stored pages are keyed by id, not client and month, and need their own edits table).
