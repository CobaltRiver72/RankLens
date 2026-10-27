# Market: one page for winning local search (2026-10-13)

Kalraj: combine SERP Tracker, SERP Explorer, AI Visibility, the map grid and Competitors into one page, so he sees the data
properly, makes plans, and does SEO "in a very new way, instead of doing what other people say online".

SEO-Main reviewed the first draft, and its 8 points are in. The mockup was built from SFSC's real data (13 Oct); its lessons are
below.

## The idea
Stop tracking rankings one channel at a time. Measure **how much of each market the client owns**: a market is one intent in
one area, such as "PPF in Naples". It is measured in the **five places a customer finds a shop**:
- Google results;
- the map pack;
- the map grid;
- AI answers (ChatGPT, Gemini, AI Mode, Copilot);
- Google's AI Overview.

Then the page shows who beats the client where, and why. It ranks the next moves, and checks whether they worked. The existing
pages stay as the drill-downs.

## The rules (from SEO-Main's review and the mockup)
1. **Visibility is position-weighted, never impressions.**
   - Google results: the share of #1's clicks at the client's position (`src/lib/engine/ctrCurve.ts`).
   - Map pack: the top 3 only.
   - Grid: the share of grid points in the top 3.
   - AI: named in N of M answers, with the sample count.
2. **Every number comes from a check located in that market's city.** Store the place with each reading and show it on the cell.
   A Search Console average is never used as a market position.
3. **A market is an intent, not a keyword list.**
   - Variants collapse (by the core service, `coreService` in `src/lib/engine/enrich.ts`, plus the city).
   - Demand is the **max** volume of the variants, never the sum.
   - Without volumes, markets weigh equally, and the page says so.
4. **Coverage before share.** Each of the five columns, and demand, has a "not measured" state, with what it costs a month to
   switch on and the switch right there. Nothing blank pretends to be a zero.
5. **One competitor across all places.**
   - Merge the domain (organic), the cid (map) and the name in AI answers (`who` already matches domains).
   - Flag chosen competitors that don't rank, and suggest the ones that do. The owner picks: one click to accept.
6. **Hard-to-win cells.**
   - A map cell far outside the shop's area (the grid shows where) reads "hard to win". It is shown, but left out of Next moves.
7. **Honest Next moves.**
   - Cost is the real one: the cost ledger and the vendors' prices (CloudPush pages cost cents, Legiit orders dollars, the web
     team's hours).
   - Gain is labelled an **estimate** until `what_works` has enough measured changes; then it is RankLens's own evidence.
   - Causes include LinkMap's blockers (redirect chains, broken internal links, missing content), cannibalisation, AI sources the
     client isn't on, the backlink gap (§14.1) and the GBP gap (§14.2).
   - **Never a disavow.**
8. **The fleet view:** one row per client, with markets won or lost this week per service. It is the morning check across all
   clients.

Smaller rules:
- AI readings show how confident they are (samples per prompt; 2–3 samples cost more, and the switch says so).
- "Did it work?" uses control keywords and Google updates (`change_outcome`).
- There is a client-safe export of the Scoreboard for the monthly report.

## What the SFSC mockup showed
- 3 of the 5 places weren't measured: the map pack, the grid and demand are off, and AI had one reading. Coverage has to come
  first, or the page lies.
- AI never cites the client's pages: 0 of 54 answers. The sources AI uses are directories and installer lists the client isn't on.
  That is a new kind of move (citations for AI), next to links.
- Two chosen competitors don't rank organically. One of them (ceramicpronaples.com) is an AI favourite, so "competitor" must be
  per place.
- The biggest levers already sit in RankLens: LinkMap's redirect and broken-link findings, and the cannibalisation issue. The
  page's job is to put them in front of the right market.

## The page (Market, first in the sidebar's "Search & visibility" group)
1. **Coverage strip:** the five places plus demand. Each one shows measured / one reading / not measured, with its cadence, last
   reading, the monthly cost to switch on, and the switch.
2. **Scoreboard:** one row per market (service × area, money markets first), with the five place cells and "Who's ahead".
   - Each cell is coloured win / close / losing / not measured / hard to win, with its number and its place.
   - Clicking a cell opens the proof: the SERP Explorer check, the grid heat map, or the AI answer.
3. **Who owns what:** one row per merged competitor, showing per place where they win, how often AI cites them, and their
   strengths (links and link weight, GBP categories and reviews). Below it, the chosen-competitor check.
4. **Why you're losing:** causes grouped by the place they hurt, each with its evidence and source.
5. **Next moves:** ranked by gain ÷ cost, each with the markets and places it helps, the effort and cost, and the evidence.
   - Actions: Add to Work Plan / Queue citations / Ask LinkMap / switch on.
   - The ranking reads the estimate label from rule 7.
6. **Did it work?** One timeline per market with the five places and every change marked: work items, page patches, citations,
   GBP changes, the drip notes.
7. **Phones:** cards. No sideways scroll at 1280, 800 or 375 px.

## How it's built
**Data, one shared shape.** `GET /api/market/overview?client=` (the app), `GET /api/v1/clients/:id/market` (LinkMap and Jev)
and the MCP's `market_overview` all return:

```
{ client, asOf, checkedFrom,
  coverage: [{ place: "organic"|"mapPack"|"grid"|"ai"|"aiOverview"|"demand", state: "measured"|"partial"|"off",
               cadence, lastAt, costPerMonthUsd, switch }],
  markets: [{ id, service, area, tier, keywords: [query], targetPage, demand: { searches, worthUsd, source } | null,
              cells: { organic|mapPack|grid|ai|aiOverview: { state: "win"|"close"|"losing"|"off"|"hardToWin",
                       value, label, detail, checkedAt, place, proof: { kind, id } } },
              ahead: [{ entityId, why }] }],
  competitors: [{ entityId, name, domains, cids, places: { organic, mapPack, grid, ai, aiCited }, strengths, chosen, ranks }],
  chosenCheck: [{ market, notRanking: [domain], suggested: [domain] }],
  causes: [{ id, place, markets: [id], title, evidence, source, issueId? }],
  moves: [{ id, title, why, markets, places, effort, costUsd, gain: { value, basis: "estimate"|"evidence" },
            action: { kind, target } }],
  timeline: { markets: { [id]: { series: { place: [{ at, value }] }, changes: [{ at, kind, title, ref }] } } } }
```

`GET /api/market/fleet` returns one row per client: the markets won or lost this week, per service.

**Pure logic** sits in `src/lib/market/` (new files), so the screen, the route and the MCP read the same numbers:
- `markets.ts`: intents;
- `visibility.ts`: the five measures and their colours;
- `entities.ts`: the merge;
- `coverage.ts`;
- `causes.ts`;
- `moves.ts`.

## Sessions
- **MK-DATA:** the shape above (routes, MCP `market_overview` and `fleet`, the pure files, tests). It reuses:
  - the market store's checks;
  - `gbpCompare` and the GBP gap;
  - the grid results;
  - the AI store's matrix, sources and named entities;
  - the issue register and LinkMap findings;
  - the backlink gap;
  - the cost ledger and vendors;
  - `what_works` and `change_outcome`.
- **MK-PAGE:** the page, `src/views/Market.tsx` and `src/views/market/*`, plus the sidebar entry.
  - It is built against a fixture of the shape above (`test/fixtures/market-overview.json`, written first and agreed with
    MK-DATA), then switched to the route.
  - Cells link to SERP Explorer, the grid, AI Visibility and Competitors.
- **Later, one session:** the fleet view on Portfolio, the client-safe export, and SERP Explorer as the log of every paid check
  (Google, grid, AI). That starts after the first two are live.

## MK-PAGE status (13 Oct)
- Built: `src/views/Market.tsx` and `src/views/market/*` (Coverage, Scoreboard, Owners with the chosen check, Causes, Moves, DidItWork), the sidebar entry (first in "Search & visibility", view key `market`) and the command bar entry.
- Data: `useMarketOverview` in `src/views/market/useMarketOverview.ts` reads `test/fixtures/market-overview.json` today (the page says "Sample data" and writes nothing to the client). Switching to the server is the one `SOURCE` constant there; the route may answer the overview itself or as `{ ok, overview }`.
- Links: cells open SERP Explorer (with the search typed in), the map grid, AI Visibility or Competitors. A switch opens the screen that already has the estimate-then-confirm (SERP Tracker for Google, map pack and volumes; Local → Map grid; AI Visibility → Settings). Market has no spend path of its own.
- Writes (not in sample mode): "Add to Work Plan" (a work item, idempotent) and "Choose" for a suggested competitor; both are local and free.
- Not yet checked in a browser (no tests, tsc or dev server were run on the laptop).

## As built by MK-DATA (the data side)
The shape is `src/lib/market/types.ts` (one file, imported by the app, the server and the MCP). What it adds to the sketch above:
- A market has `status` (won / close / lost / unmeasured) and `ahead` carries the place it is ahead in. A market is **won** when at least half
  of its measured places are wins, **close** when none wins but one is close or a win, **lost** otherwise. Cells that are `off` or `hardToWin` count
  neither way.
- A cell's `state` is win / close / losing / off / hardToWin. `off` has `value: null` and the label "not measured": never 0. Colours:
  - Google results: top 3 wins, 4-10 is close, else losing; `value` is the share of #1's clicks (ctrCurve).
  - Map pack: same positions; `value` counts the top 3 only.
  - Grid and AI (and the AI Overview): 50% wins, 20% is close.
  - A map or grid cell whose check point is more than 20 miles from the shop's pin is `hardToWin` (needs the keyword's own check point and a pin).
- The AI Overview cell reads the AI store's `ai_overview` platform; the AI cell reads every other platform. Brand-check prompts are left out (as
  ai_visibility does) and a prompt belongs to a market through its `keyword`.
- A market is the core service (`coreService`) plus the city. The city is the one in the query, else the one the keyword is checked in, else "near
  me". "ppf" and "paint protection film" are different services to `coreService`: they are two markets until the owner merges the keywords.
- `coverage` has six rows (the five places and demand). `costPerMonthUsd` comes from the switches' own cost helpers (`monthlyCost`,
  `mapsMonthlyCost`, `scanCost`, `aiCost` priced with the suggested prompts when none are saved, `monthlyVolumesCost`); it is null when the place is on.
  The AI Overview rides on the AI switch (its own cost is null).
- `moves[].gain.basis` is "evidence" only when `what_works` has 5 or more measured changes of that kind; the move's kind maps to `what_works`' kinds
  (`moves.ts`). A switch-on move is a coverage gain, never labelled a ranking gain. A move that reads like a disavow is dropped. An issue already
  linked to a not-done work item is "in the plan" and makes no new move.
- Causes come from the issue register (LinkMap's findings first; sitewide ones reach every market that is not winning on Google), the
  cannibalisation issues (`iss|...|cannibal:<keyword>`), the AI sources, the backlink gap (the same `computeBacklinkGap` as the MCP, whole-client
  mode), the GBP gap (`gbpGap` on the money keywords with chosen map competitors) and the grid. A place that is not measured is a cause of its own.
- `notes` holds the lines the page prints once (no volumes; pin not confirmed; AI has one reading).

Routes and tools (nothing spends, nothing writes):
- `GET /api/market/overview?client=` and `GET /api/market/fleet` (`server/marketApi.mjs`), the collector is `server/marketOverview.mjs`.
- `GET /api/v1/clients/:id/market` (`server/v1Market.mjs`, scope `read`, every text through `lmGuard`).
- MCP `market_overview` (`sections`, `market` to narrow) and `market_fleet` (`mcp/tools/market.mjs`).
- Pure logic in `src/lib/market/`: `markets`, `visibility`, `entities`, `coverage`, `causes`, `moves`, `overview` (the assembler). Tests:
  `test/market_lib_check.ts`, `test/market_overview_check.mjs`, `test/market_mcp_check.mjs`.

### Changed by MK-DATA-2 (docs/MARKET-FIXES.md)
- **Markets:** `markets.ts` holds `DEFAULT_SERVICE_RULES` (fillers, brand modifiers, a synonym table, question words). A service is the
  `coreService` with fillers and brands stripped and synonyms folded to a label ("PPF", "Window tinting", "Ceramic coating", "Auto detailing",
  "Boat detailing"); the market id is the lowercase label plus the city. `buildOverview` takes `serviceRules` for a client's own table.
- **AI prompts** map to a market by their own text (`marketForText`: the service found in the words, the town named, else the home town);
  a prompt that carries a `keyword` still uses it.
- **`checkedFrom`** is the label of where the checks ran ("Naples (city center); the shop's pin is not confirmed"). The pin counts as the
  shop's only when the checks' own `from.kind` says `home` or `point`. A cell's `place` is a plain string.
- **Status:** `unmeasured` when fewer than 2 of a market's five cells are measured.
- **Causes:** a LinkMap finding names the markets whose target page its pages are on or link to (`pages: {total, onTargets}`); one on no
  market's page is `scope: "site"` with no markets. The AI-sources cause no longer waits for AI cells. A cannibalisation issue lands on a market
  by its page, else by its keyword read as text.
- **Moves:** a fix's gain is weighed by the markets touched, its severity and its pages; the links-to-redirect, missing-"/" and wrong-scheme
  findings are one "Fix internal links" move; site-wide fixes worth little are one "Small fixes (N)" move (`group: "small"`, `items`). Cost is
  the web team's hours (`hours`) at `webTeamHourlyUsd` (the cost setting of that name) when set, else "unpriced: web team hours (about N h)".
  `ahead[].why` is the short form ("Google #1", "AI 11 of 16") with `rank`, `named`, `of`.

## Share of market (2026-10-27)

The overview frozen once a month, so Kalraj sees (Market page) and the client reads (monthly report) what the client holds of each market, and how that moved.

- **What is stored.** Per client and month (`market_share` in `reports.sqlite`, with the reports, so the daily R2 copy carries it; nothing is ever deleted, a `final` row is frozen by a trigger): per market the client's cell in each place (`value` 0..1, `label`, `leader` = the first business ahead, `youLead`), the market's `share` (0..100), the places `notMeasured`, and an `overall` share. `kind`: `sofar` (the month running, replaced about daily), `final` (the month's end), `unavailable` (nothing stored to rebuild it from; the row says why). Shape and maths: `src/lib/market/share.ts`.
- **The share.** The mean of the measured places' values among the five that count (Google results, map pack, map grid, AI answers, AI Overview); the keyword-as-typed AI cell is stored and shown on the page but is not in the share or the client copy. Fewer than 2 measured places: no share (null), never a zero. A hard-to-win map or grid cell is left out. Overall: markets weighted by searches a month, equally when no volumes are read; the change against last month counts only markets that had a share both months (like for like).
- **When it is taken.** `server/reportService.mjs` `shareTick` (the reports timer, every pass): every active client gets the month so far (read again when older than 20 h), the last finished month frozen, and up to 6 earlier months that have no row. A finished month is the last `sofar` taken in its final 3 days (as read), else the overview rebuilt as of the month's end (`collect(clientId, { at })` over stored checks, scans and AI runs: `backfilled: true`). **Never a paid call.** `POST /api/reports/market-share/run?client=&months=` (the page's "Fill in earlier months", up to 24) does the same for one client. A report build takes the month and the month before if they are missing.
- **Read.** `GET /api/reports/market-share?client=&month=` (default: the month running, taken on first read; a past month is only read) returns the snapshot, `view` (each change: up / down / same / first) and the stored months. MCP: `market_share(project, month?)`.
- **In the client report** (`src/lib/report/marketShare.ts`, section "Your share of the market", first in "Where you rank now"): one line on top ("You hold about 24% of the PPF in Naples market, up from 18% last month."; with several markets "Across your 3 markets you hold about …"), then one short table per market (at most 6; the rest counted): the places as rows with where the shop stands, the change (↑ Up / ↓ Down / No change / First month), and who leads. Places not measured and markets with no share are left out of the client copy; they are on the Market page only. The line is one of the headline lines; a market that fell is in the honest part. The owner can untick "Include … in this report" on a draft (`POST /api/reports/section`, kept across rebuilds in `report.hidden`).

