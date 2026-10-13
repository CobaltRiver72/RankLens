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
