# Competitors, scheduled rankings and the planning brain — the plan

Written 2026-10-03 from the user's brief. Both sessions (RankLens and LinkMap) build from this file;
change it here, not in chat. Nothing in it is built yet unless a line says so.

## The goal, in the user's words (condensed)

Everything is connected. When a keyword is set up in the Rank Tracker, RankLens keeps fresh data for it
from Search Console, DataForSEO, Ahrefs and Semrush on the schedule we choose (daily, weekly, monthly,
custom). For each keyword, **the user and Claude choose the competitors** (the 3–4 that matter), and we
store their positions, pages, backlinks and anchors — imported as files or pulled through the MCP — and
compare them against us. LinkMap reads the pages (ours and theirs); RankLens holds the data and the plans;
Claude uses both through the MCP to make the decisions. **No new pages where an existing one can carry it.**

## Rules for this work

- **Extend existing screens.** Rank Tracker becomes the keyword hub; Backlinks gets a "compare" view;
  the existing SERP detail sheet gets a Competitors tab. No new top-level pages without the user's yes.
- **Competitors are chosen, never assumed.** RankLens *suggests* (the domains in the stored top 10);
  the user or Claude confirms. Claude's choices go through the MCP with `dryRun` first and are logged
  as Claude's, like every other MCP write.
- **Bulk data never goes in the vault.** The vault keeps only small, hand-picked things: which competitors,
  which schedule. Positions history, competitor backlinks and anchors live in a server SQLite store, like
  Search Console (`server/gscStore.mjs`), read through `/api/market/*`.
- **Money:** every paid pull goes through the existing spend guard (`companionMount.mjs` `createSpendGuard`,
  daily ceilings). A schedule shows its monthly cost before it is saved. Files from all three tools are always
  accepted, free.
- **Nothing invented.** A number shows its source and date; a competitor with no data says so.
- No disavow anywhere; the agency name never appears in anything client-facing (existing hard rules).

## What already exists (2026-10-03)

| Piece | Where | Note |
|---|---|---|
| Tracked keywords (target page, city, device, tier, priority, tags) | `trackedKeyword`, Rank Tracker | No competitors, no schedule |
| Our daily position from Search Console | `rankFact` (browser only) + server GSC store | Free, ours only |
| SERP checks: top results, local pack, every domain ranking | `serpCheck` via the companion → DataForSEO (task mode) | **Manual only**; stored in the vault (will not scale to daily) |
| `serp_snapshot`, `run_serp_check` (cost shown, confirm) | `mcp/tools/rank.mjs` | Competitors computed on the fly, not stored |
| Backlink imports: GSC, Ahrefs, Semrush, Mangools CSVs | `src/lib/backlinks/detect.ts` | Every row is assumed to be **the client's**; no "whose links" field |
| Anchor classifier and profile | `src/lib/backlinks/anchors.ts`, `anchor_report` | Ours only |
| Competitor *business names* (for the Local grid) | `project.competitorNames` | Per client, names not domains |
| Ahrefs API | `companion/providers/ahrefs.mjs` | DR / traffic only, no backlinks |
| Background jobs | `gscAutoSync.mjs`, `placementMonitor.mjs` | The pattern a schedule follows |

## Phase 1 — the keyword hub (Rank Tracker) — BUILT 2026-10-03

**Status:** built and tested on throwaway data; deployed with the schedule OFF for every client (nothing spends
until a client's schedule is switched on). Not yet run on SFSC (the user's go). What was built:
- `server/marketStore.mjs` (`STATE_DIR/market/market.sqlite`): every check, by hand or scheduled; hand-made and
  Claude's checks in the vault are copied in hourly. `server/rankScheduler.mjs`: every 15 min, due by cadence,
  through the spend ceiling; the latest scheduled check per keyword is ONE vault row (`sched|…`), history stays
  in the store. `RANKLENS_RANK_SCHEDULER=0` turns the timer off. `server/marketApi.mjs`: `/api/market/*`.
- Rules: `src/lib/rank/schedule.ts`, `src/lib/rank/competitors.ts`. Fields: `project.rankSchedule`,
  `project.competitorDomains`, `trackedKeyword.competitors`, `trackedKeyword.schedule`.
- Rank Tracker → Tracked keywords: the schedule control (cost over 30 days, a second click to confirm more
  spend, "Check now" shows what is due and its cost first), a Google column (position and move since the last
  check), a Competitors column, and the Competitors panel (top 4 now, suggestions to tick, the keyword's own
  cadence, you vs each competitor check by check).
- MCP: `suggest_competitors`, `set_keyword_competitors`, `competitor_positions`, `rank_schedule`, `set_rank_schedule`.
- Tests: `test/rank_schedule_check.mjs`, `test/competitors_mcp_check.mjs`.
- Phase 1 step 4 changed: the existing SERP history stays in the vault (no one-time move); new history goes to
  the store, so the vault only grows by one row per scheduled keyword.

The original plan:

1. **Competitors per keyword.** `trackedKeyword.competitors: { domain, page?, chosenBy: user|claude, since }[]`
   (vault, small). A client-level list too (`project.competitorDomains`), so a domain chosen once is offered
   for every keyword. Suggestions come from the stored top 10.
2. **Schedules.** Per client default + per keyword override: daily / weekly / monthly / custom days, depth
   (top 10/20/100), device, city. The editor shows the monthly cost
   (e.g. 40 clients × 20 keywords × weekly × top 20 ≈ $4/month; daily ≈ $29/month at today's DataForSEO price).
3. **A server scheduler** (copy of the placement monitor's pattern: hourly tick, "due" by last run, state on
   disk, spend guard, switch off with an env var) runs the due checks through the existing companion job.
4. **SERP history moves to the server store** (`market.sqlite`): one row per check, per position (domain,
   url, title, type), so "who held the top 4 for this keyword on any date" is one query. The vault keeps
   only the latest check per keyword for the screens that read it today. A one-time move of the existing rows.
5. **The Rank Tracker row** gets: our Search Console position, our checked position, the chosen competitors'
   positions and their trend, and "who's top 3–4 now". The detail sheet gets a **Competitors** tab.
6. **MCP:** `set_keyword_competitors`, `suggest_competitors`, `set_rank_schedule` (cost preview, confirm),
   `competitor_positions` (history per keyword and per competitor).

*Done when:* SFSC's money keywords check on schedule for a week, cost matches the preview, and the user
and Claude have chosen competitors for each.

## Phase 2 — competitor backlinks and anchors (imports first) — BUILT 2026-10-05

**Status:** built and tested on throwaway data (79/79 suites; browser at 800 px and 375 px).
- Store: `bl_import` / `bl_link` in `market.sqlite`; an import counts once committed; the newest per competitor +
  tool + report is current (older kept). API under `/api/market/backlinks/*` (chunked upload).
- App: Backlinks → Import → **Whose links are these?** (this client / a known competitor / another competitor);
  competitor files go to the store, never the client's reconcile; Search Console exports are refused for a
  competitor. Backlinks → **Compare** tab: you vs each competitor (referring domains, links, dofollow, anchor mix —
  "branded" is each site's own name, exact/partial use the client's keywords) and the **link gap** with
  "Plan a link" (planned item: the site as vendor, home page, branded, this month — edit in Link Plan).
- MCP: `competitor_backlinks`, `link_gap`, `anchor_compare` (read-only). Importing a FILE through the MCP is not
  built (the parser is browser-only); Phase 3's API pulls run on the server and can be started by Claude.

**SFSC pilot (2026-10-05):** 16 tracked keywords added (Naples money keywords; Estero, Bonita Springs, Marco Island
supporting), first check run (top 20, $0.0192). Waiting on: the user switching SFSC's schedule to Daily, choosing
competitors, and exporting the chosen competitors' backlinks.

The original plan:

1. **"Whose links are these?"** on the existing Backlinks import dialog: the client, or one of the client's
   competitors. Competitor rows go to the server store, never into the client's reconcile, anchor profile
   or the vault. All existing parsers (Ahrefs, Semrush, Mangools, GSC) are reused.
2. **MCP import:** `import_backlinks_file` (a local path, with the owner) so Claude can load exports too.
3. **Compare view** on the Backlinks page (a tab, not a page), us vs the chosen competitors:
   referring domains, dofollow share, anchor mix (same classifier for everyone), news/PR sites,
   links per target page, growth per month.
4. **Link gap:** sites linking to 2+ competitors and not to us — the outreach and paid-PR shortlist,
   one click to a Link Plan item.
5. **MCP:** `competitor_backlinks`, `anchor_compare`, `link_gap`.

*Done when:* for SFSC's top 3 competitors, an Ahrefs and a Semrush export load, the compare view and
`link_gap` agree, and nothing changed in the client's own backlink numbers.

## Phase 3 — pulling instead of importing (APIs, within the caps) — BUILT 2026-10-05

**Status:** built and tested against fake provider responses (80/80 suites). `server/backlinkPull.mjs`:
- DataForSEO `backlinks/live` (or `referring_domains/live`): $0.024 a request + $0.000036 a row (~$0.06 per
  1,000); the response's own `cost` is recorded. Its 0–1000 rank is stored apart from DR.
- Ahrefs `site-explorer/all-backlinks` (history live): units per row by column, at least 50; estimated with
  `AHREFS_UNITS_PER_ROW` (default 6), the real use read back from the account and booked against the ceiling.
- Semrush `backlinks` / `backlinks_refdomains`: 40 units a line; needs **`SEMRUSH_API_KEY`** in Hostinger
  (not set yet); new daily cap `MAX_SEMRUSH_UNITS_PER_DAY` (default 20,000).
- Mangools LinkMiner `/linkminer/links` (2026-10-21, the fourth source): 500 links a page, one request at a time with
  11 seconds between them (their burst limit is 3 per 30 s; a 429 waits its `retry_after` and resends; a spent pool,
  `CreditLimit`, is never retried). No dollars: every returned link draws on the plan's monthly Backlink rows (1.2M on the
  M Agency plan), read free from `/kwfinder/limits` first, and a pull that could use more than are left is refused. Key
  `MANGOOLS_API_KEY` (saved in Imports → API connections); daily cap `MAX_MANGOOLS_ROWS_PER_DAY` (default 50,000 rows). It
  runs as a background job on the server (`POST …/pull` answers 202 with a jobId; `GET …/pull-status`); stored as an "api"
  import with tool `mangools`. `server/mangoolsClient.mjs`, `test/mangools_*_check.*`.
- Every pull: estimate first, reserve through the daily ceiling, then call; up to 1,000 rows; stored as an
  "api" import (the newest per competitor + tool + report is current).
- `POST /api/market/backlinks/pull` (without `confirm=1`: the estimate only); app: Backlinks → Compare →
  "Pull from an API" (Estimate, then "Yes, pull"); MCP: `pull_competitor_backlinks` (confirm to spend).
- **Spam (2026-10-05, after the first real SFSC pulls):** competitor referring domains go through
  `src/lib/market/spam.ts` — the client's own quarantine inputs (global spam / not-spam marks, toxic verdicts,
  Ahrefs' flags on its links) plus the competitor data's signals (export/API spam flag, template networks such as
  the SEOExpress anchors, SEO-sales anchors, throwaway SEO domains). Hidden by default in Compare (numbers, anchor
  mix, link gap) and in the MCP (`includeSpam` to see them, with the reason); "Spam" / "Not spam" in the link gap
  set the same global mark as the Spam tab.
- **Fetch fixes (2026-10-05):** DataForSEO now pages by `offset` (1,000 a request, up to 20,000, "N of M it
  knows about"); Ahrefs returns at most a plan-set number of rows per request (250 on this account, 25 on
  Standard) and has no offset, so it is paged by date (`first_seen` desc, then `where first_seen <= oldest seen`,
  duplicates dropped; a tie bigger than a page is stepped past and said). Every page is reserved through the ceiling.
- **API keys in the app (Imports → API connections, `server/apiKeys.mjs`):** DataForSEO login/password, Ahrefs and
  Semrush keys saved on the server only (`STATE_DIR/secrets/api-keys.json`, owner-only), never returned to a
  browser, applied to the environment at once (no restart), removable (Hostinger's env value comes back);
  changes only from the app's page (Sec-Fetch-Site same-origin), never the MCP. "Test connection" is a free call.
- **Imports → Backlinks:** one place for whose links (client / competitor / another competitor) and how (export
  files from Ahrefs / Semrush / Mangools / Search Console, or an API fetch with Estimate → Yes). The client's own
  API-fetched links are imported like an export (`src/lib/backlinks/apiImport.ts`); DataForSEO is now a backlink
  tool of its own (`dataforseo_backlinks` / `dataforseo_refdomains`, `inDataforseo`), alongside Ahrefs, Semrush,
  Mangools and Search Console.
- **Monthly pulls (2026-10-06, built):** `project.competitorPulls` (off until switched on): the server's scheduler
  re-pulls every competitor chosen on the client's active keywords once a month (29 days), 5 a pass, inside the
  ceiling; a failed pull waits a day. App: Compare → "Keep competitors fresh"; MCP: `set_competitor_pulls`.
- **The client's own junk links (2026-10-06, built):** `src/lib/backlinks/injected.ts` finds referring domains whose
  links mostly go to pages the site doesn't have (SFSC: ~8,500 links from 139 sites); Compare leaves them out of
  the client's row and offers "Mark all as spam" (the Spam tab's global mark). (today a pull is started by a person or Claude).

The original plan:

DataForSEO Backlinks first (same account, same spend guard), then Ahrefs and Semrush **only if the user's
plans include API access**. Scheduled monthly per chosen competitor; each domain pulled once even when it
competes on many keywords. Files stay supported for everything.

## "What it takes" (Phase 5 stage D, the off-site numbers) — BUILT 2026-10-06

`src/lib/market/whatItTakes.ts`, in Rank Tracker → a keyword's Competitors panel → "Work it out", and the MCP's
`what_it_takes`. For one keyword: the client's target page against the chosen competitors ranking ABOVE it in
the latest check (up to 3, with link data; spam left out): linking sites to the ranking page and the whole
site, strong ones (DR 40+), dofollow, new a month, anchors by referring domain. Then: need = their median
page linking sites − the client's; pace = their median, 2–8 a month; the anchor plan within the Link Plan's
exact-match rule (≤20% from 5 linking sites, else one a month) and partial ≤35%; keyword anchors that worked
for them; sites first (linking to their ranking pages, not to the client); a month-by-month plan that "Add to
Link Plan" turns into planned items (reason in the notes, stable keys: adding twice adds nothing).
Indicative: links are one input. Shared pieces: `competitorAnchors.ts` (their brand = branded, keyword types by
the client's keywords), `useCompetitorSpam.ts`.

## Bad scheduled checks (handoff item A) — BUILT 2026-10-06

`src/lib/serp/suspect.ts`, applied by `server/rankScheduler.mjs`. Every new scheduled check is read against the good
check before it: far fewer organic results than the depth asked (under half, unless that keyword is always short),
several of the top 10 naming another state, or the site and most of its chosen competitors dropping out at once on
most (60%, at least 3) of a client's keywords in the same run. A suspect check is KEPT, flagged (`serp_check.suspect`),
and does not become the latest: Rank Tracker, What it takes (`/api/market/latest`, `positions`) and the vault's `sched|`
row stay on the last good check. It is re-tried once an hour later through the spend guard; if that is set aside too,
the next normal slot is accepted (a lasting change is real; the check gets a `note`). A keyword with no good check
before it is never suspect. The SERP detail sheet lists set-aside checks ("suspect check (re-checked)"); the
Competitors sheet says a newer check was set aside. One-time re-read of history at the first run after deploy
(`suspectBackfill` in `/api/market/status`): applies the rules to every stored scheduled check and marks the
06:02 UTC run of 2026-10-06 for SFSC (`KNOWN_SUSPECT_RUNS`), then puts the vault rows back to the last good check.
Test: `test/serp_suspect_check.mjs`.

## Map pack top 10 (handoff item B) — BUILT 2026-10-06, OFF for every client

The organic SERP only carries Google's 3-result local pack. The top 10 comes from DataForSEO's **Google Maps SERP**
(`/v3/serp/google/maps/task_post` + `task_get/advanced`; `mapsCheck` in `companion/providers/dataforseo.mjs`).
**Price (dataforseo.com, checked 2026-10-06):** per SERP of up to 100 results — $0.0006 standard queue, $0.0012
priority, $0.002 live. Checks use the standard queue at depth 20 (one Google Maps page), so one map check costs the same
as one organic page: **$0.0006**. SFSC's 16 keywords daily: about **$0.29 a month**; 40 clients × 20 keywords daily
about $14.40 a month. (`src/lib/serp/depth.ts` `MAPS_COST_PER_SERP`, `mapsCheckCost`.)
- Its own per-client switch, `project.mapsSchedule = { on, depth }`, OFF until turned on (Rank Tracker → the schedule
  control's "Map pack top 10" checkbox shows the cost and asks a second click; MCP `set_maps_schedule`, confirm to
  spend). It follows the client's Google check schedule (cadence, device), so that must be on. Rules:
  `src/lib/rank/mapsSchedule.ts`.
- The scheduler (`runMapsPass` in `server/rankScheduler.mjs`) runs after the Google checks: each batch is reserved
  through the daily DataForSEO ceiling first, stored in `market.sqlite` (`serp_check.kind = 'maps'`, items `type =
  'maps'`: position, name, website domain/url, cid, place id, rating, votes, category, address, phone) and never put in
  the vault. A business with no website is kept by its cid / place id. A map check with far fewer businesses than the
  good one before it is set aside and re-tried, like a bad organic check.
- Read: `GET /api/market/latest?client=&kind=maps`, `history?...&kind=maps`; `preview` shows `mapsDue` and the total cost.
- Tests: `test/maps_check.mjs`; the MCP part in `test/competitors_mcp_check.mjs`.

## Competitors page: organic, map pack, both (handoff item C) — BUILT 2026-10-06

New sidebar page **Competitors** (the user lifted the "no new pages" rule for it), three tabs. Tab 1 "Competitors"
(`src/views/competitors/CompetitorList.tsx`, rules `src/lib/market/competitorsView.ts`): built from the latest stored check of
each keyword (organic top 10, map top 10). **Organic competitors** and **map competitors** are listed separately; a
business in BOTH is badged "Both: main competitor", listed first, and shown with its organic and map positions per
keyword. The client's own organic and map positions sit on top. A map listing is matched to an organic domain by its
website; with no website, by a confident name match to the domain's brand ("Ceramic Pro Naples" / ceramicpronaples.com;
mostly-generic names never match); otherwise it stays map-only, kept by its cid / place id. "Choose" adds a competitor to
the client's list and to the keywords it ranks on (competitors are websites: a business with no website can't be chosen).
No map data yet: the tab says so and shows what switching it on would cost (it never spends). MCP `market_competitors`.

## SERP change log (handoff item D) — BUILT 2026-10-06

Tab 2 "What changed" and tab 3 "Who moved when" of the Competitors page; MCP `serp_changes`, `competitor_timeline`,
`review_serp_change`.
- **Daily diff** (`src/lib/serp/changes.ts`, run by the scheduler after every pass, `server/serpChanges.mjs`): each good
  check against the good check before it, per keyword: who entered or left the organic top 10 and the map top 10, moves of 3+
  places, the client's own moves (organic and map), SERP features appearing or going (AI overview, local pack, People also
  ask, videos, featured snippet ...), and the first look of each keyword as a baseline. Suspect checks never take part.
  Stored in `market.sqlite` `serp_event` (stable ids: reading a pair twice stores nothing twice; the first read after a deploy
  covers all stored history).
- **The consensus** (`src/lib/serp/pageType.ts`): each top-10 result is a directory, forum/social, blog/news article, local
  business page, national brand or marketplace (plain rules over domain, address, title; "local business page" is the
  default). The dominant type needs 4 results and a lead, else the SERP is "mixed". A dominant-type change (directories →
  articles) is a high-importance `page-type-change`; the dominant type not matching the target page's type (the page kind in
  the sitemap inventory: service/location/home → local business page; blog/blogpost → article) is a `page-type-mismatch`,
  noted when it starts, not every day: "consider changing the page's layout or type".
- **Days:** a day many keywords changed on (3 and at least half of those checked) is one "probable Google update"; it can be
  logged as an annotation (kind `algorithm-update`) with one click.
- **Review:** every change and every day takes a note, a "reviewed" tick and an "action taken" (`serp_event_note`, server
  side; notes stay when events are re-read). Counting starts at `project.startedAt` (set on the tab), else the first check.
- **Who moved when:** a row per competitor, a column per date, positions in the cells, our row on top; organic and map
  pack separately; one keyword or each one's best position; 14/30/90 days.
- API: `GET /api/market/changes`, `POST /api/market/changes/note`, `GET /api/market/checks`.
- Tests: `test/serp_changes_check.ts` (pure), `test/serp_changelog_check.mjs` (server), the MCP part of
  `test/competitors_mcp_check.mjs`. Checked in the browser at 800 px and 375 px on invented data.

## What it takes counts the map pack (handoff item E) — BUILT 2026-10-06

`whatItTakes` (and the panel, and MCP `what_it_takes`) now reads the keyword's latest map check when the client tracks the
map pack: the client and each chosen competitor show **organic and map pack positions** (`mapsPositionOf` in
`src/lib/market/competitorsView.ts`: matched by the listing's website, or by name when it has none). A competitor above the
client in the map pack joins the comparison and the "no link data yet" list, shown as "organic #12 · map pack #2". One
that is above only in the map pack and has no page in Google's organic results adds a note, not page numbers (links are
compared page to page); a note also says where the client is in the map pack and who is above, and that the map pack
follows the Business Profile (categories, reviews, distance) more than page links. With no map check nothing changes.
MCP `competitor_positions` adds `mapPack` (map positions per check, and the top 10 now). Tests: the map pack cases in
`test/what_it_takes_check.mjs`, the MCP part of `test/competitors_mcp_check.mjs`.

## RankLens ⇄ LinkMap ⇄ Jev: direct API (decided 2026-10-06, not built yet)

The apps talk through their APIs, with no Claude in the middle for data. RankLens holds integration tokens, a read
API, a job queue that LinkMap (on the Mac) pulls from, and the results it posts back: placement value / ROI per
link, page change lists. Jev is called only from LinkMap. RankLens is the one place that computes "links needed".
Spec: `docs/LINKMAP-API-CONTRACT.md`. Prompts: `docs/PROMPT-RANKLENS-LINKMAP-API.md` (RankLens side),
`docs/PROMPT-LINKMAP-WORKER.md` (LinkMap side).

## Where checks run from (Local phase L0) — BUILT 2026-10-06
Exact-point checks from the shop's confirmed pin (Client → Location), the saved Google link and echo for every check, a wrong-place
check set aside as suspect, maps depth 100, the sandbox switch, one price catalog. Details and the changes made while building:
docs/LOCAL-AND-AI-PLAN.md, Phase L0. L1, L2, L3, D and R are deferred until the user says go.

## Business profiles (Local phase L1) — BUILT 2026-10-06, the paid reads OFF for every client
Competitors → **Business profiles**: the client's Google Business Profile next to its main competitors' (categories, rating, reviews, photos, claimed, hours) and a
"What to fix" list with evidence, free from the stored map checks; with the per-client "GBP tracking" switch on (about $0.37 a month for six businesses, cost shown, second click):
daily profile snapshots (changes become dated events in What changed), weekly reviews with the owner's replies, weekly posts. Details: docs/LOCAL-AND-AI-PLAN.md, Phase L1.

## The local map grid (Local phase L2) — BUILT 2026-10-07, nothing scans unless a person starts it
Local → **Map grid**: the shop's Google Maps rank at 49 points around it (7×7, a mile apart), drawn as numbered dots, with four numbers, who owns the map, a ± change against an earlier scan,
a weekly switch per keyword (OFF). Needs the user's confirmed shop pin. About $0.029 a scan. Details: docs/LOCAL-AND-AI-PLAN.md, Phase L2.

## Every shop in the area (Local phase L3) — BUILT 2026-10-07, OFF for every client
Competitors → **All shops nearby**: a monthly Business Listings search of the client's categories within 25 km of the shop (at most $0.066 a pull; cost shown, second click), kept with
the date first seen, so shops that appear after the first pull are flagged new (and logged in What changed). Details: docs/LOCAL-AND-AI-PLAN.md, Phase L3.

## Search volume and value (Local phase D) — BUILT 2026-10-07, OFF for every client
Rank Tracker → **Keyword volumes**: each tracked keyword's Google Ads searches a month in its own city (a county or state number is labelled as such) and what ranking #1 is worth (an
estimate), monthly, one $0.06 task per place; columns "Searches / mo" and "Worth / mo". Details: docs/LOCAL-AND-AI-PLAN.md, Phase D.

### Phase R: report extras (2026-10-08)

Rank Tracker → the Google column shows an **Ads** chip when Local Services Ads run for the keyword (free); Google checks → **Local Finder rank** (OFF; $0.0012 a check at 20 results, second click) adds a "Local Finder"
column; **Report screenshots** (OFF; $0.004 a picture, up to 6 keywords a month) and "Save a picture" in the SERP detail keep pictures of Google's results in file storage; the monthly client report gains the map
grid, Business Profile and AI-answer sections. Details: docs/LOCAL-AND-AI-PLAN.md, Phase R.

## Phase 4 — what the top pages have (with LinkMap)

For each money keyword, LinkMap reads the top 3–4 competitor pages (only those pages, not whole sites)
through the same page model as ours: title, headings, first lines, entities, phrases, word count, schema,
layout, internal links and their anchors. Stored per page and date; compared against our target page.

## Phase 5 — the planning brain

The earlier stages, now fed by competitors:

| Stage | What | Where |
|---|---|---|
| A | Jev reliable on SoFlo (the gate for everything LinkMap does) | LinkMap |
| B | Page model: entities and phrases per page / section / site, weighted by place on the page | LinkMap + InfraNodus / OpenAI |
| C | Gaps into a plan: new pages, merges, internal links, content — each with its reason and the competitor evidence — sent to RankLens as work items | both |
| D | Off-site numbers: "the top 3 average N linking domains and M news PRs; you have X: about K links over T months, these sites first" → link campaigns | RankLens |
| E | AI drafts the fixes; the user approves; nothing goes live on its own | both |
| F | Learning: "Did it work?" results adjust the weights | RankLens |

## Order and who does what

1. **Now, LinkMap session:** fix Jev (city pages under `/area-we-serve/`, category archives in dupes,
   confidence bars tuned on real answers), re-run the SoFlo pilot.
2. **Now, RankLens:** Phase 1, then Phase 2. Pilot on SFSC; then the other clients.
3. Phase 3 after the user confirms which API plans exist; Phase 4 after Jev passes; Phase 5 last.

## Decisions (2026-10-03)

- **APIs the user has:** DataForSEO Backlinks, Ahrefs API (units) and Semrush API (units). All three get
  pulled in Phase 3; files from all three stay supported. Each paid pull still shows its cost first.
- **Default schedule:** daily, top 20. A client's schedule is switched on per client (nothing spends until
  it is); the default when switching on is daily / top 20.
- **Pilot client: SFSC** (not SoFlo). Built and tested on throwaway data first; the live SFSC run is the
  user's go.
- Still the user's: the daily spend ceiling (today `MAX_DATAFORSEO_USD_PER_DAY`, default $25) and the
  competitors per keyword (with Claude).

### RankLens side of the direct API: build log (docs/LINKMAP-API-CONTRACT.md)

- **Step 1, integration tokens: BUILT 2026-10-06.** `server/integrationTokens.mjs` (hashed storage in
  `STATE_DIR/secrets/integration-tokens.json`, owner-only; `rl_` + 32 random bytes shown once; scopes read / jobs / results; 120
  requests a minute per token with a sliding window; at most 20 active), `server/v1Api.mjs` (the bearer-only router for
  `/api/v1/*`, mounted before the session gate so a cookie is never accepted there; failed attempts limited per address),
  `GET /api/v1/me`. Made and revoked only from the app (`/api/settings/integration-tokens`, `Sec-Fetch-Site: same-origin`):
  Imports → API connections → "Integration tokens". Tests: `test/integration_tokens_check.mjs` (store with a fake clock, then a
  real throwaway server); shared helper `test/lib/throwawayServer.mjs`.
- **Step 2, read API: BUILT 2026-10-06.** `server/v1Read.mjs`: clients, pages, keywords, links, placements (article text, the
  monitor's newest live version), prs, serp, competitors, what-it-takes, all under `/api/v1/clients/:id/…`, scope `read`, paged,
  spam left out, text capped at 200 KB, nothing spends or writes. Links and what-it-takes run THE MCP tools' functions
  (`linksWithQuarantine`, `anchorClassifier`, `computeWhatItTakes`, now one exported function) through an in-process transport
  (`setTransport` in `mcp/vaultSource.mjs`: a loopback request with a session cookie minted by the server, never a password), so
  the numbers equal what the app and Claude show; the table cache is cleared after each such request so big tables don't stay
  resident. Test: `test/v1_read_check.mjs`. Also fixed in this pass: the SERP change log read a keyword's target page from
  `targetPage`, a field that doesn't exist (it is `TrackedKeyword.pageUrl`), so "the top 10 no longer matches the target page" never
  fired on real data; history is re-read once after deploy (`EVENTS_VERSION` 2).
- **Step 3, the job queue: BUILT 2026-10-06.** `server/lmQueue.mjs` (the `lm_job` and `lm_result` tables in `market.sqlite`: leases with a
  fencing `lease` string, heartbeat, retry with backoff, dedupe on content, cancel the older queued job of the same subject, complete in
  one transaction, monotonic ids), `server/lmEnqueue.mjs` (what each change queues, pure), `server/lmApi.mjs` (`/api/v1/jobs/*` for
  LinkMap with the `jobs` scope, `complete` also needing `results`; `/api/linkmap/*` for the app) and a scanner every 5 minutes
  (`RANKLENS_LINKMAP_SCAN=0` turns it off). The per-client **Send to LinkMap** switch is `project.linkmapSync = { on, since }`, OFF for
  every client: nothing is queued while it is off, and a job queued earlier isn't handed out after it is switched off. UI: Link Plan →
  the LinkMap card (the switch with a confirm click, the queue with waiting / running / done / failed, cancel, retry, "check for changes
  now"). Test: `test/lm_queue_check.mjs` (the queue with a fake clock, the lease-expiry race, one-transaction complete, backoff, the
  planner, then a real server: scopes, the switch OFF, a full round trip).
- **Step 4, results shown: BUILT 2026-10-06.** A result is stored exactly as LinkMap posted it (`lm_result`, written in the same transaction as the
  completion) and every text RankLens DISPLAYS from it first passes the hard rules (`server/lmGuard.mjs`, built on
  `src/lib/placement/guards.ts`: the agency's name and disavow, read the way a browser would: tags dropped, hidden characters, full-width
  letters and percent-escapes folded); an offending text is replaced whole and counted (`withheld`). Shown in `src/components/LinkmapScore.tsx`:
  the kit sheet's **LinkMap score** (value, verdict, ROI, factors, reasons, suggestions, "Score again"; the live stage once the link is live),
  a **LinkMap** value / ROI column in the Link Plan, and **Page changes** for a keyword's target page in Rank Tracker (the keyword's sheet). Every
  number says "estimate" while `estimate` is true; a result posted without Jev shows "Jev not run", "upper bound" and no verdict. Suggestions
  are suggestions: nothing edits a kit, a page or the Link Plan. Tests: `test/lm_results_check.mjs`.
- **Step 5, MCP: BUILT 2026-10-06.** `request_linkmap_score` (queues ONE job at the user's request; refused while the client's switch is off;
  dryRun queues nothing; a newer request replaces the older queued one) and `linkmap_results` (one record's newest result with what's waiting and a
  newer failure, or every record of a kind with the queue's counts). Both go through the app's `/api/linkmap/*` routes, so they read the same tables and
  the same guard as the app. `docs/MCP-TOOLS.md` regenerated. Test: `test/lm_mcp_check.mjs`.
- **Nothing is switched on for any real client.** The user switches SFSC on (Link Plan → LinkMap) after the end-to-end test with LinkMap.
- **Review fixes, 2026-10-06** (`docs/REVIEW-2026-10-06-linkmap-api.md`, 7 findings, each with a test; contract §7 "Review fixes (v1.2)" first):
  (1) the read API's reuse of the MCP functions made loopback requests that used up the per-address vault limits (a worker's `/links` and
  `what-it-takes` calls returned 500 and could lock the browser and MCP out): those requests now carry a per-boot secret and skip the per-address
  buckets (a forged header does not), and a 429 from below is a 429 with `Retry-After`; (2) A→B→A edits: a dedupe hit now cancels the subject's other queued
  jobs and re-queues a replaced one, and every job and result carries a content hash, so the Link Plan and kit sheet say "out of date" when the score is of
  other content and show the older score again if the article is reverted; (3) result validation checks every field's type and the screens coerce defensively;
  (4) the agency-name/disavow guard also covers object keys, job error text and `linkmapVersion`; (5) a job belongs to the token (its id), not its name;
  (6) a malformed `%` escape is 400; (7) `score_page` subjects use the canonical page key. Tests: `test/lm_review_fixes_check.mjs`, `test/lm_ui_check.ts`,
  and the updated `test/lm_queue_check.mjs`. The load test fails (62 of 132 calls not 200) with the internal header removed.
