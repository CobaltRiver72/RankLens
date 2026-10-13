# Market, round 2: competitors by service, keyword AI, speed (2026-10-13)

Kalraj's three asks, in one plan:
1. **Who competes for what.** Competitors grouped by service (Ceramic coating, PPF, Window tinting…). A competitor in all three
   shows in all three. Tags show where they compete: Google results, map, AI. This applies everywhere in RankLens, not only on
   Market.
2. **Two kinds of AI visibility:**
   - A, the prompts (questions people ask a chatbot), as today;
   - B, the keyword itself ("ppf naples" typed as-is): Google's AI Overview on that search, AI Mode, and the chat assistants
     (ChatGPT, Gemini, Claude, Perplexity, Copilot) given the same keyword.
3. **Market is slow:** about 6 s the first time, 0.3 s within a minute. That's the server building everything on demand, not a
   bug in the page.

## 1. Competitors by service, everywhere
**One shared model:** `src/lib/market/competitorMap.ts`. Every competitor is one entity (domain + map listing + the name in AI
answers, merged as Market does). Its footprint is a grid of **service × place**:

| | Google results | Map (pack + grid) | AI · questions | AI · keyword |
|---|---|---|---|---|
| Ceramic coating | #1 on 2 of 3 keywords | top 3 at 41% of the grid | named in 4 of 16 | in the AI Overview on 1 of 3 |
| PPF | … | … | … | … |

- **Service:** the same rules as Market's markets (synonyms, fillers, brands → variants). A keyword belongs to one service, and a
  service is a set of markets (Naples, Estero…).
- **Tags in every list:** compact chips such as `Ceramic · Google #1` `PPF · AI 6/16` `Tint · Map 35%`. The chip colour shows whether
  they beat you there. Filter chips at the top: by service and by place.
- **Threat:** the number of service × place cells where they beat the client. It sorts every competitor list (the biggest threat
  first).
- **Why they win** (per service, from data RankLens holds):
  - links and link weight to their page for that service (§14.1);
  - GBP categories and reviews (§14.2);
  - content (LinkMap's page score);
  - the sites AI cites them from.

**Where it shows:**
- **Market:** "Who owns what" becomes one tab per service (Ceramic | PPF | Tint | …). Each tab is a table of that service's
  competitors with the four places and "why they win". The same competitor appears in each service it competes in.
- **Competitors page:** the same service tabs over today's lists. The organic / map / both lists become the place filter.
- **SERP Tracker keyword panel:** the Competitors tab shows the keyword's service competitors with their tags, marking which ones
  are chosen for this keyword.
- **SERP Explorer check sheet:** each result in the Google page carries the competitor's tags (who this is, across services).
- **AI Visibility and the map grid:** "who's named" and "who owns the map" use the same entity, with its tags.
- **MCP:** `competitor_map` (per client: service × place per competitor). LinkMap reads it at `/api/v1/clients/:id/competitor-map`.

## 2. AI visibility: questions and keywords
- **A · Questions** (today's prompts): unchanged.
- **B · Keyword** (new): for each tracked keyword, exactly as typed:
  - **Google AI Overview:** read from the Google check that already runs daily (no extra cost). RankLens keeps whether an AI
    Overview showed, its text (capped), the businesses it names in order, and the pages it cites. Today the SERP check trims most
    of this away, so it is kept from now on.
  - **Google AI Mode** with the keyword.
  - **The chat assistants** with the keyword as the prompt: ChatGPT, Gemini, Claude, Perplexity, Copilot.
- **Cost:**
  - The AI Overview is free (already paid in the Google check).
  - AI Mode and the assistants are paid per keyword per platform. About $3–4 a month for 16 keywords on 5 platforms weekly,
    shown before the switch. The switch is per client, off by default.
- **Where it shows:**
  - The AI Visibility page gets two tabs: "Questions" | "Keywords".
  - The keyword tab is a table of keyword × platform: named or not, the position in the answer, the sources cited.
  - Market's AI column splits in two, "AI · questions" and "AI · keyword".
  - The SERP Tracker row gets an "AI Overview" chip (shown / you named / cited).
  - The SERP Explorer snapshot shows the AI Overview block with its named businesses and sources.
- **MCP:** `ai_keyword_visibility`, and `ai_answer` takes a keyword run.

## 3. Speed (the RankLens PM, now)
- The first build of a client's Market reads everything: the market store, AI, the grid, the vault, the backlink and GBP gaps, the
  issues. That takes about 6 s.
- **Fix:**
  - keep each client's overview for 10 minutes;
  - rebuild it in the background after each scheduled run (Google checks, the grid, AI) and after an issue changes;
  - the page shows the kept one at once, with "updating…".
  - The timeline (44 KB of the 97 KB) loads only when "Did it work?" is opened.
- **Also:** the AI-listing cause still names competitors' own websites as "places that could list you". Filter every competitor's
  domain, not only those ahead in a market.

## Sessions: 2, side by side
- **CMP-SVC:** part 1.
  - Files: `src/lib/market/competitorMap.ts` (new, pure), the routes and MCP, the "Who owns what" tabs in `src/views/market/Owners.tsx`,
    `src/views/Competitors.tsx`, `src/views/competitors/*`, the chips in `src/views/rank/*` (Competitors tab) and
    `src/views/serp/SerpDetailSheet.tsx`.
  - The AI Visibility and grid "who's named / who owns" chips are done last.
- **AI-KW:** part 2.
  - Files: keeping the AI Overview in `src/lib/serp/serpCheck.ts` / `companion/providers/dataforseo.mjs` trimming; the keyword runs
    in the AI store and scheduler (`server/aiStore.mjs`, `aiScheduler.mjs`, `aiApi.mjs`); the AI Visibility "Keywords" tab
    (`src/views/AiVisibility.tsx`, `src/views/ai/*`); Market's split AI column (`src/lib/market/visibility.ts`,
    `src/views/market/Scoreboard.tsx`).
  - Coordinate with CMP-SVC on `types.ts` (the new place `aiKeyword`).
- **Both:**
  - Read `docs/MARKET-PLAN.md` and this file.
  - No tests, tsc, dev server or browser on this machine.
  - Push `claude/cmp-svc` and `claude/ai-kw`, and report to "RankLens General Builder".
- **The PM:**
  - part 3 now;
  - then merges, tests against SFSC's live data, checks in the browser at 1280 / 800 / 375 px, and deploys.

## CMP-SVC status (13 Oct): part 1 built, branch `claude/cmp-svc`
Not run (no tests, tsc, dev server or browser on the laptop). The PM merges, tests and checks it at 1280 / 800 / 375 px.
- **Model:** `src/lib/market/competitorMap.ts` (pure). `buildCompetitorMap` turns the entities' per-market readings and the client's own reading
  (`readClient`) into a footprint per competitor over service × place: Google results, map pack, grid, AI questions, AI keyword, AI Overview.
  A cell says whether the competitor **beats** the client in at least one of the service's markets (`beatsIn` of `compared`); where the client is
  not measured it says nothing (`null`), never "beats". **Threat** = the service × place cells where it beats the client; every list sorts by it.
  Chips (`tags`): `Ceramic coating · Google #1`, `PPF · AI 6/16`, `Window tinting · Map #2 · 35%` (red = beats the client, green = holds its own,
  grey = not measured there). `why` (per service): sites linking to it, the pages of its own that rank, its Business Profile, the sites AI cites it from.
  LinkMap's page score is not in it (nothing stores one for a competitor's page); per-page link weight is not either (`linkWeight` stays null).
- **types.ts:** `Competitor` gains `byMarket`, `services`, `threat`, `tags` and `places.aiKeyword`; `MarketOverview.competitorMap`; the block at the end
  of the file (`FootPlace`, `MarketReading`, `CompetitorTag`, `FootprintCell`, `ServiceFootprint`, `CompetitorFootprint`, `ServiceGroup`, `CompetitorMap`).
  AI-KW owns `Place` and the cells; `FootPlace` is `Place | "aiKeyword"`, so it works before and after their change.
- **entities.ts:** `buildEntities` also takes `marketOfPrompt` and `aiKeywordRuns` (AI-KW's keyword runs: a `RunRow` plus `keyword`; `buildOverview`
  reads `aiKeywordRuns` from its inputs) and returns each competitor's `byMarket` readings.
- **Route and tools:** `GET /api/market/competitor-map?client=` (from the kept overview, so quick), LinkMap's `GET /api/v1/clients/:id/competitor-map`
  (every text through `lmGuard`), MCP `competitor_map` (`service`, `competitor`, `limit`).
- **Screens:** Market's "Who owns what" is one tab per service (`src/views/market/Owners.tsx`; older data without a map keeps the flat table).
  Competitors page: a service filter, chips and threat sort on every row, and "Named by AI only" after the Google and map lists
  (`src/views/competitors/CompetitorList.tsx`). SERP Tracker's keyword panel, Competitors tab: "Who competes in <service>" with chips and Choose
  (`src/views/rank/CompetitorsSheet.tsx`). SERP Explorer sheet: chips on each Google and map result (`SerpDetailSheet.tsx`). Map grid "Who owns the
  map" and AI Visibility → Competitors carry the chips too. Shared: `src/views/market/Chips.tsx`, `src/lib/market/useCompetitorMap.ts` (one read a minute).
- **Test:** `test/competitor_map_check.ts` (written, not run).

## Built: part 2, AI-KW (2026-10-13, branch claude/ai-kw)
- **Keyword runs** are ordinary AI runs (`ai_run`) with prompt id `kw:<keyword>` and prompt kind `keyword`. `AiStore.rows()` leaves them out, so no
  question number changed; `keywordRows()` reads them. Switch: `aiTracking.keywords` (+ `keywordPlatforms`), off by default, independent of `on`; its own
  weekly/monthly cycle, one sample per platform (`src/lib/ai/keywords.ts`: ids, plan, price, board). Cost is shown in Settings and the MCP before the switch.
- **Google AI Overview** is kept from the Google check: `companion/providers/dataforseo.mjs` keeps the `ai_overview` item (text ≤1,200 chars as `description`, ≤10
  `references`), the market store keeps it in `serp_item` (`ai_overview`, text and references in `extra`), `overviewRead()` reads who it names with the AI store's own
  matching. A check made before `OVERVIEW_KEPT_FROM` (set it to the deploy day) says nothing; a check without the box after it reads "none shown".
  The check does not send `load_async_ai_overview`, so a box Google loads late is "shown, not read" (not counted). Asking for it costs extra per check: not done.
- **AI Visibility** gets a Keywords tab (Prompts is now labelled Questions). `GET /api/ai/keywords`, `POST /api/ai/keywords/run`; MCP `ai_keyword_visibility`,
  `run_ai_keyword_check`, `ai_answer` with `keyword: true`, `set_ai_tracking` with `keywords` / `keywordPlatforms`.
- **Market**: new place `aiKeyword` ("AI · keyword"), a cell per market, a coverage row (switch kind `aiKeywords`), "who is ahead", a timeline series, a Scoreboard
  column. `OverviewInputs.aiKeywordRuns` / `aiKeywordOverviews` are filled in `server/marketOverview.mjs` (brand keywords left out).
