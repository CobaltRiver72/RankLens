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
