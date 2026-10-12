# Local and AI visibility: the plan (v1, 2026-10-06)

The user asked for accurate local rankings, a BrightLocal-style map grid, Google Business Profile (GBP) intelligence
on clients and competitors, every competing shop in an area, and tracking of prompts and keywords across ChatGPT,
Claude, Gemini, Perplexity, Google AI Overviews, AI Mode and others. The research behind it, with every endpoint and
price: `docs/DATAFORSEO-RESEARCH-2026-10-06.md`.

Build sessions follow this file. Change it here, never only in code.

> **PRIORITY CHANGE (user, 2026-10-06): finish the workable core THIS WEEK, most of it today.**
> - **Build now:**
>   - the RankLens ⇄ LinkMap connection working end to end, with Jev's verdicts flowing;
>   - turning results into decisions (Work Plan / Link Plan items the user approves);
>   - **L0** accuracy only.
> - **DEFERRED until the user says go:** L1 GBP intelligence, L2 map grid, L3 area shops, D volumes, R extras, and
>   the whole AI visibility phase.
>
> The plans below stay as written for later.

---

## 0. Principles (apply to every phase)

1. **Accuracy before features.**
   - Every check records where it was really run from, plus DataForSEO's `check_url`.
   - A check that doesn't match what was asked is flagged suspect, never shown as truth.
2. **Nothing spends until it's switched on.**
   - Every paid feature is OFF per client.
   - Switching it on shows the monthly cost and asks a second click.
   - Every call goes through the server's spend guard (`createSpendGuard`, daily ceilings).
   - One price catalog serves the app, the server and the MCP.
3. **Bulk data lives in server SQLite** (the market store or its own file), never the vault. The vault holds only
   small settings: switches, points, prompt lists.
4. **One screen per question:**
   - "where do I rank on the map?" → the **Local** screen;
   - "who am I up against, and what changed?" → **Competitors**;
   - "how do I show up in AI answers?" → a new **AI Visibility** screen.

   GBP lives inside Competitors, because it's about comparing.
5. **MCP parity.** Everything on screen is readable by Claude, and every paid action has a dry run that shows the
   cost before `confirm: true`.
6. **LinkMap can read it.** Each new data set gets a read endpoint under `/api/v1` (see
   `docs/LINKMAP-API-CONTRACT.md`), so LinkMap and Jev use it without Claude in the middle.
7. **Plain words in the UI.**
   - Every number says where it came from and when.
   - Estimates say "estimate".
   - Empty states say what to switch on and what it costs.
8. **Test free first.** DataForSEO's sandbox (`https://sandbox.dataforseo.com/v3/`) returns dummy data in the real
   shape. Server env `DATAFORSEO_SANDBOX=1` points every call there. All tests and UI sweeps use it or a fake.
   One real check (cents) confirms each new request format before a client is switched on.

---

## Phase L0: accuracy foundation — BUILT 2026-10-06 (not yet confirmed on real data)

**Built as planned, with these changes (decided while building):**
- **Maps depth is 100 by default** and a schedule saved at 20 is read as 100 (same price: billed per 100). `MapsSchedule` gained `zoom` (default 14) and `searchPlaces` (`false` = send `search_places: false`; off by default until the real test decides).
- **A mismatch is judged by location code only.** We ask by numeric code (from the free list, cached weekly in `STATE_DIR/dataforseo/locations-us.json`); if DataForSEO answers with another code the check is set aside. A coordinate has no code to compare, so what DataForSEO echoes for a coordinate is read in the one real test check.
- **Claude only suggests the pin.** `set_home_point` never sets `confirmedAt`; the user confirms in Client → Location. Moving a pin needs confirming again.
- **Pin matching is strict:** by website, or by a name that is identical or begins with the other (the shorter 12+ characters).
- **A new starting point** for a keyword is one change-log event (`origin-change`); no rank moves are read across it.
- **`DATAFORSEO_BASE_URL`** (local addresses only) points at a fake DataForSEO for tests and UI checks.
- **Extra routes:** `GET /api/market/listings`, `POST /api/market/find-listing` (live queue, $0.002, second click), `GET /api/market/geocode` (OpenStreetMap, for "another city's center").
- **Code:** `src/lib/serp/point.ts`, `src/lib/dataforseo/prices.ts`, `companion/providers/locations.mjs`, `server/geocode.mjs`, `mcp/tools/localPoint.mjs`, `src/views/client/Location.tsx`, `src/views/rank/CheckedFrom.tsx`, `src/components/PinMap.tsx` (Leaflet, loaded on demand). Tests: `local_accuracy_check.mjs`, `local_point_mcp_check.mjs`.

**Still open:** the one real test check on SFSC (< 1 cent, needs the user's yes) and the user confirming SFSC's pin.

**Original spec:**

## Phase L0: accuracy foundation (small; first; blocks L2 and helps all)

### Backend
- **`companion/providers/dataforseo.mjs`**
  - **Organic:** send `location_coordinate = "lat,lng,200"` (the radius is in mm, so 0.2 m: an exact point) when
    the keyword or client has a point.
  - **Maps:** send `"lat,lng,<zoom>z"` (default 14z, to confirm with the test check), `search_places: false` for
    near-me/service keywords (test both on SFSC first), and **depth 100** (same price as 20: billed per 100).
  - **Fallback:** where there's no point, use the exact `location_code` from the free `/serp/google/locations/us`
    list (cached on disk weekly), never a typed name.
  - **Keep on every result:**
    - `check_url`, `se_results_count`, `datetime`;
    - the task `data` echo (location, language, device, se_domain).
- **`serp_check`:** new columns `check_url`, `asked_location`, `used_location`, `se_domain`, `results_count`.
  - Used ≠ asked → suspect (reuse guard A in `server/rankScheduler.mjs`).
- **Points**
  - `project.homePoint = {lat, lng, cid, placeId, source: "gbp"|"manual", confirmedAt}`.
  - Found from the client's own listing in a Maps check (Maps items carry lat/lng/cid/place_id).
  - **The user confirms it once.**
  - `TrackedKeyword.checkFrom?: {kind: "home"|"point"|"city", lat?, lng?, label}`. Default: home for "near me" and
    the client's own city; the city's point for other cities (e.g. Estero keywords from Estero).
- **Sandbox:** `DATAFORSEO_SANDBOX=1` switches the base URL in one place.
- **Prices:** one catalog `src/lib/dataforseo/prices.ts`, used by the server and the UI (organic per 10, maps per
  100, local finder, business data, AI endpoints, keywords).

### UI/UX
- **Client → "Location"** card: a small map with the shop pin.
  - "Found from your Google listing: 123 Main St. Is this right?" → **Confirm** / **Move pin** (drag) / **Use
    another listing**.
  - Until it's confirmed, checks keep using the city, with a banner: "Rankings are checked from the middle of
    Naples. Confirm your shop's pin for exact results."
- **Rank Tracker → a keyword → "Checked from"** chip (Shop / Estero center / custom), editable.
- **SERP detail sheet:**
  - "Checked from" with a mini-map pin;
  - **"Open this search in Google"** (`check_url`) with the tip "open in a private window";
  - a red "Location didn't match: set aside" banner on suspect checks.

### MCP
- `set_home_point` (dryRun / confirm) and `set_keyword_check_from`.
- `serp_snapshot` shows `checkedFrom`, `checkUrl` and `suspect`.

### Done when
- Tests pass: payload building, echo capture, mismatch → suspect, sandbox switch.
- **One real test check on SFSC (< 1 cent, user's yes)** confirms the coordinate format, the zoom and
  `search_places`.
- SFSC's pin is confirmed by the user.

---

## Phase L1: GBP intelligence (inside Competitors) — BUILT 2026-10-06 (the paid reads are OFF for every client)

**Built as planned, with these notes (decided while building):**
- **Free part:** the Maps check now keeps each listing's extra categories, photos, claimed, rating spread and opening hours (`serp_item.extra`, JSON). The Competitors page has a 4th tab, **Business profiles**: a comparison table (you on top, then the main competitors, then the map pack's busiest, at most 10), a **What to fix** box (plain items, each with its evidence and source), and a business drawer. A cell where the client trails most competitors is tinted; hovering a number shows its source and date.
- **Paid part, per client switch "GBP tracking" (OFF; `project.gbpTracking`):** daily `my_business_info` snapshots with change detection into dated `gbp_*` events (shown in **What changed**), weekly `reviews` (newest 20, de-duplicated on `review_id`; an optional one-off read of the last 200), weekly `my_business_updates` (posts). Every read goes through the spend guard first; a failed read waits a day; nothing is read for a client whose switch is off. The switch shows the monthly cost and asks a second click; "Read now" shows its cost and asks a second click.
- **Cost, six businesses (client + main competitors + the map pack's busiest):** profiles $0.27, reviews ≈ $0.04, posts ≈ $0.06: **≈ $0.37 a month**, plus ≈ $0.09 once for the 200-review backfill. One catalog (`src/lib/dataforseo/prices.ts`) prices it.
- **Who is read:** the client, the businesses in BOTH the organic and the map top 10, then the map pack's busiest, at most 10, each needing a Google cid. **Since 2026-10-12 (Part G, `docs/COMP-GAP-PLAN.md`):** the client, then the map competitors the owner chose for the main keywords, then those two groups; at most 25. A switch that is on keeps the number the owner agreed at its second click.
- **Code:** `src/lib/gbp/{types,compare,tracking,client}.ts`, `server/gbpTracker.mjs`, the Business Data calls in `companion/providers/dataforseo.mjs`, `mcp/tools/gbp.mjs`, `src/views/competitors/{BusinessProfiles,BusinessDrawer}.tsx`. Tests: `gbp_check.mjs`, `gbp_mcp_check.mjs`.
- **MCP:** `gbp_compare`, `gbp_reviews`, `gbp_changes`, `set_gbp_tracking` (cost first, `confirm: true` to switch on). **LinkMap:** `GET /api/v1/clients/:id/gbp` and `/gbp/changes` (contract updated first).
- **The request formats for the three Business Data families (a business asked for as `cid:<id>`, `sort_by: newest`) follow DataForSEO's docs but have not been confirmed on a real account:** one real read of one business (a few hundredths of a cent) confirms them before any client is switched on. Needs the user's yes.

**Not built (still planned for L1):** the Portfolio column "Reviews last 30 days vs competitors" and the Today's Focus alerts (unanswered reviews, a rating drop, a competitor's review spike). They are small once the data exists.

**Original spec:**

## Phase L1: GBP intelligence (inside Competitors)

### Data
- **Free:** from the Maps check we already run. Every map listing's category, additional categories, rating,
  reviews, rating breakdown, photos, claimed, hours, lat/lng. Store them all: `serp_item` gets the extra columns, or
  a JSON `extra`.
- **Paid, per client switch "GBP tracking" (OFF):**
  - **`my_business_info`:** the client plus its **main competitors** (the "both" list plus the map top 5),
    **daily**. About $0.27/month per client. Snapshots go in a `gbp_profile(cid, day, json)` table with change
    detection.
  - **`reviews`:** `sort_by=newest`, depth 20, weekly, deduped on `review_id`. About $0.05/month. A one-off backfill
    of the last 200 reviews per business, with its cost shown.
  - **`my_business_updates`:** posts, weekly. About $0.06/month.
- **Changes** (category added or removed, hours, name, photo count jumps, review spike, rating drop, new post) become
  `serp_event` rows (kind `gbp_*`). They then show up in the existing **What changed** log next to rank moves.

### UI/UX: Competitors gets a 4th tab, **"Business profiles"**
- **A comparison table:** you on top, then main competitors. Columns:
  - primary category, extra categories;
  - rating;
  - reviews (total, last 30 days, last 90);
  - reply rate, median reply time;
  - photos;
  - posts in the last 30 days;
  - hours;
  - claimed.

  A cell where you trail most competitors is tinted. Hover shows the numbers and the date.
- **"What to fix" box** (plain, actionable, each with its evidence):
  - "4 of 5 competitors list 'Paint protection film service' as a category; you don't."
  - "They get ~9 reviews a month; you get 3."
  - "12 reviews have no reply: reply to the 5 newest first."
  - "Competitors post weekly; your last post was 41 days ago."
- **A business drawer** (click a row): profile facts, review chart (count by month), the newest reviews (reply
  status), review topics (Google's own `place_topics` plus `review_highlights`), its GBP changes over time.
- **Reviews tab inside your own drawer:** unanswered reviews to reply to (with links), and topics customers
  mention. The topics feed page content ideas (LinkMap can read them via `/api/v1`).
- **Settings:** "GBP tracking" on/off with its monthly cost, next to the existing schedule controls.

### MCP
`gbp_compare(project)`, `gbp_reviews(project, cid?, unansweredOnly?)`, `gbp_changes(project, from, to)` and
`set_gbp_tracking` (cost, confirm).

### Fleet
Portfolio gains a "Reviews last 30 days vs competitors" column. Today's Focus gets alerts for unanswered reviews, a
rating drop, or a competitor's review spike.

---

## Phase L2: the local map grid (inside Local) — BUILT 2026-10-07 (nothing scans unless a person starts it)

**Built as planned, with these notes (decided while building):**
- **Local has two tabs: Demand** (the old screen, unchanged) **and Map grid.** Keyword picker, grid size (5/7/9) and miles apart (saved on the client: `project.mapGrid`), a scan picker (history), "Compare with" (a ± change overlay per dot: ▲2, ▼1, new, lost), **Scan now · $0.029** (second click), a weekly switch per keyword (OFF; its monthly cost shown, second click), a Leaflet map with a numbered dot per point (green 1–3, yellow 4–10, orange 11–20, grey not found; the shop's own point ringed in red; every dot 36 px, so tappable at 375 px), a tap-a-dot box ("From here: #1 …, #2 …, #3 you"), a competitor overlay ("Show: Rival Detailing"), four metric cards with the change since the scan before, "Who owns the map" and a trend of share of top 3 and average total rank.
- **A scan needs the shop's pin CONFIRMED by the user** (Client → Location). Without it the tab says so and nothing can be scanned.
- **Cost:** 49 Maps checks at $0.0006 = **$0.029 a keyword** for 7×7 (25 points $0.015, 81 points $0.049), reserved through the spend guard BEFORE any check is posted. A weekly scan of one keyword is about $0.13 a month. Each point reads 20 results (billed per 100, so the same price): rank 21 and beyond is "not found".
- **How it runs:** the scan is posted 100 to a POST on the standard queue and runs in the background (a few minutes); the page polls and jumps to the new scan when it finishes. A restart closes a scan left running. A point whose check failed is kept, flagged "!", and left out of every number; all points failing is a failed scan. One scan per keyword at a time.
- **Storage:** the market store (`grid_scan`, `grid_point`, `grid_biz`): per point the client's rank and the business keys in rank order (up to 20), so any competitor's rank at every point can be read back. About 12 KB a scan.
- **Weekly:** `project.mapGrid.weekly` lists the keywords; the scheduler starts a scan for each one last scanned a week or more ago (at most 6 a pass). Never forced by "Check now". **A failed scan counts** (fixed 2026-10-07 after the review in `docs/REVIEW-2026-10-07-ai1-grid.md`, which found a failed scan being re-bought every 15 minutes): after a failure it waits a day, tries once more, and after two failures in a row it stops and says so (`run.grid.gaveUp`); a scan by hand is always possible.
- **Also fixed from that review:** the tracker start-ups (GBP, grid, area) are each isolated, so one failing to load can no longer take the rank schedule and `/api/market` down; a bigger grid for keywords already on the weekly switch needs the same confirm as a new keyword (MCP and app); two scans of one keyword cannot start at once; a scan is drawn with its own size and spacing; a stored scan's `top[rank - 1]` is the business at that Google rank (gaps and repeats no longer shift the ranks after them).
- **MCP:** `grid_scan` (cost first, `confirm: true` to start), `grid_results` (the four numbers, the change, a text map, who owns the map), `grid_competitors` (their numbers and in which direction they beat you), `set_grid_schedule` (size, spacing, the weekly keywords; cost shown). **LinkMap:** `GET /api/v1/clients/:id/grid[?keyword=]` (contract updated first).
- **Code:** `src/lib/grid/{geometry,metrics,client}.ts`, `server/gridScanner.mjs`, `src/views/local/MapGrid.tsx`, `mcp/tools/grid.mjs`. Tests: `grid_check.mjs`, `grid_mcp_check.mjs`.

**Not built (still planned for L2):** the side-by-side view of two scans (the ± overlay is built), and the Portfolio column "Share of top 3 (map grid)" with the alert for a drop of 20+ points between scans. The request format (`lat,lng,14z`, `depth 20`, 49 tasks in a POST) is the same one the shop-pin check confirms: **one real scan of one keyword ($0.03) confirms it before the weekly switch is used for any client; needs the user's yes.**

**Original spec:**

## Phase L2: the local map grid (inside Local)

### Data
- Per client, a grid config: `{size: 5|7|9, spacingMiles, zoom, center = homePoint}`. Default 7×7, 1 mile, 14z.
- Per keyword:
  - **"Scan now"** (cost shown first), and an optional **weekly scan** switch (OFF).
  - One Maps check per point, posted 100 per POST, through the spend guard. 7×7 = $0.029 per keyword per scan.
- **Tables** (market store):

  ```
  grid_scan(id, client, keyword, center_lat, center_lng, size, spacing, zoom, device, started_at, finished_at, cost, status)
  grid_point(scan_id, row, col, lat, lng, rank NULL=not found, top3 JSON [{cid,title,rank}], suspect)
  ```
- **Metrics per scan:**
  - **Average rank** (found points only);
  - **Average total rank** (not found counts as 21);
  - **Share of top 3** (the percentage of points where you're 1–3);
  - **Found at** (the percentage of points).
  - Per competitor (by cid): the same four, for "who owns the map".

### UI/UX: Local gets tabs: **"Demand"** (today's screen) and **"Map grid"** (new)
- **Top bar:** keyword picker, scan date picker (history), grid size, **Scan now · $0.03**, weekly switch.
- **A Leaflet map** (OpenStreetMap-based free tiles, no Google key):
  - A dot per point with the rank number: green 1–3, yellow 4–10, orange 11–20, grey not found. The shop pin sits
    in the middle.
  - Click a dot: "From here: #1 Detailers of Naples, #2 Naples Ceramic Coatings, #3 you."
- **"Compare"** shows two scans side by side, or a ±change overlay per dot.
- **Competitor overlay:** pick a competitor and see their ranks on the same grid, i.e. where they beat you.
- **Metric cards** with the change since the last scan, and a small history line per keyword.
- **Mobile:** the map is full width and the metric cards stack. Dots stay tappable (≥ 32 px).
- **Empty state:** "Confirm your shop's pin first (Client → Location)" when there's no point.

### MCP
`grid_scan(project, keywords, size?, spacing?, confirm)` (cost first), `grid_results(project, keyword, date?)`
and `grid_competitors(project, keyword)`.

### Fleet
Portfolio gets a "Share of top 3 (map grid)" column. A drop of 20+ points between scans raises an alert.

---

## Phase L3: every shop in the area (inside Competitors) — BUILT 2026-10-07 (OFF for every client)

**Built as planned, with these notes (decided while building):**
- **Competitors has a 5th tab, All shops nearby:** a switch (OFF; the most a pull can cost shown, a second click), the radius (10/25/50 km), Pull now (cost shown, second click), a map (your shop red; new shops green; shops in the map pack amber with their keyword count; the rest grey), and a list: rating, reviews, claimed, distance, "ranks for: 3 keywords in the map pack / none", a **new** badge, and **Watch** (adds the shop's website to the client's competitor list).
- **How it runs:** once a month (every 28 days) for clients whose switch is ON and whose shop pin the user has CONFIRMED: one live Business Listings search for the client's categories (found by name in DataForSEO's free category list: car detailing, window tinting, paint protection film, auto restyling; cached a week) within the radius of the pin, the busiest 150 by review count. **Cost: $0.012 + $0.00036 a business, at most $0.066 a pull (about $0.07 a month); the most it can cost is reserved through the spend guard BEFORE the call**, and the real cost (the call plus what came back, about $0.05 for 100 shops) is recorded.
- **New shops:** the first pull is the baseline. A shop that is absent from it, first seen in a later pull, within 60 days, is **new**: flagged, and one dated change-log event ("New window tinting listed 4.0 km away: Acme Tint.") in What changed. A shop keeps the date RankLens first saw it.
- **Code:** `src/lib/area/{area,client}.ts`, `server/areaShops.mjs`, `listingsCategories` / `listingsSearch` in `companion/providers/dataforseo.mjs`, `mcp/tools/area.mjs`, `src/views/competitors/AreaShops.tsx`; tables `market_business` and `area_pull`. Tests: `area_check.mjs`, `area_mcp_check.mjs`.
- **MCP:** `area_businesses`, `set_area_shops` (cost first, `confirm: true` to switch on). **LinkMap:** `GET /api/v1/clients/:id/area[?newOnly=1]` (contract updated first).
- **`/healthz` now also says `market: "on"` once the market store and its API are up** (`"starting"` before, `"unavailable"` if they failed), so a deploy can be checked without signing in.
- **The request format is the one thing not confirmed on a real account** (the coordinate with the radius in km, the category ids): one real pull (under 7 cents) confirms it before any client is switched on; needs the user's yes.
- **Not built:** the Today's Focus alert feed (the new-shop event shows in What changed).

**Original spec:**

## Phase L3: every shop in the area (inside Competitors)

- **Business Listings `search`:**
  - Categories: car detailing, auto window tinting, paint protection film, auto restyling; checked against the free
    categories list per client.
  - Radius: 25 km around the home point.
  - **Monthly** (≈ $0.05 per client), per client switch (OFF).
- **Table:** `market_business(client, cid, title, categories, rating, reviews, lat, lng, first_seen, last_seen)`.
- **UI:** Competitors gets a 5th tab, **"All shops nearby"**.
  - A map plus a list: rating, reviews, claimed, and "ranks for: 3 keywords in the map pack / none".
  - **New shops** since the last pull are badged. An alert reads "New tint shop opened 4 km away".
  - **"Watch as competitor"** adds the shop to the client's competitor list.
- **MCP:** `area_businesses(project, newOnly?)`.

---

## Phase AI: AI visibility tracker (new screen "AI Visibility") — AI-1 BUILT 2026-10-06, AI-2 and AI-3 BUILT 2026-10-07 (OFF for every client; the Claude / Perplexity price check is built and NOT yet run, it waits for the user's yes; LLM Mentions' request format is unconfirmed until its first real pull)

The question it answers: when someone asks an AI "best ceramic coating in Naples FL", is the client named, how high,
is its site cited (which page), who else is named, and which sites does the AI trust? And how does that change over
time?

### Platforms and how each is read (DataForSEO, research in `docs/DATAFORSEO-RESEARCH-2026-10-06.md` §6)

| Platform | Endpoint | What it is | Local context | Std price per run |
|---|---|---|---|---|
| ChatGPT | LLM Scraper (`chat_gpt/llm_scraper`), `force_web_search: true` | **the real app answer customers see**, plus `chat_gpt_local_businesses`, `brand_entities`, `sources`, `search_results`, `fan_out_queries` | city in the prompt (country-level location) | $0.0012 |
| Gemini | LLM Scraper (`gemini/llm_scraper`) | the real app answer, with `sources` | `location_coordinate` = the client's city point, plus the city in the prompt | $0.0012 |
| Google AI Overviews | Organic SERP advanced, `load_async_ai_overview: true` | the AI box on Google, with `references` | coordinate (same as L0) | +$0.0006 on the organic check we already run |
| Google AI Mode | `/serp/google/ai_mode` | Google's AI Mode answer, with references | coordinate + zoom | $0.0012 |
| Bing Copilot | Bing organic advanced, `ai_overview` item | the Copilot search summary (not Copilot chat) | Bing location | $0.0006 |
| Claude | LLM Responses (`claude/llm_responses`), a Haiku model, `web_search` + `force_web_search` + `web_search_city` | **an API answer, not the consumer app**: labelled so | `web_search_city` | ~$0.02–0.04 (tokens pass through; measure) |
| Perplexity | LLM Responses `sonar` | **an API answer**: labelled so | city in the prompt | ~$0.006–0.01 (measure) |

- **Not available anywhere:** Grok, Meta AI, DeepSeek, Copilot chat, Claude's consumer app. The UI says so instead
  of pretending.
- **Optional:** a ChatGPT "API with your city" variant (LLM Responses + `web_search_city`), next to the app scrape.
- **LLM Mentions** (a database of AI Overview and ChatGPT answers, US-wide, monthly history, now pay-as-you-go):
  - a monthly discovery pull, "which AI answers already cite or name you", ≈ $0.5–1 per client;
  - "which domains AI cites for these topics", for the Sources tab.

### Prompt sets (the vault keeps them: small)
- `project.aiPrompts = [{id, text, kind, keywordId?, platforms[], starred, active}]`.
- **Generated from tracked keywords and edited by the user**, never sent unseen:
  - per keyword, a commercial prompt ("best ceramic coating in Naples FL") and a question ("who installs PPF in
    Naples FL", "how much does window tint cost in Naples");
  - plus about 6 brand/compare prompts ("is {client} good for PPF", "{client} vs {competitor}");
  - plus "near me" prompts, **only on the platforms that take coordinates** (Gemini, AI Overviews, AI Mode).
- About 30 per client. Prompts are ≤ 500 characters.
- **Identity matching:**
  - client = name variants + domain + phone + GBP title;
  - competitors = the chosen competitors + map competitors + the "both" list;
  - aliases are editable in Settings.

### Sampling and cadence
AI answers change between runs:
- **3 samples per cycle** on ChatGPT, Gemini, Claude and Perplexity, reported as "named in 2 of 3";
- **1 sample** on AI Overviews, AI Mode and Copilot;
- **weekly** by default, plus **daily for up to 5 starred prompts**;
- a 4-week rolling average for trends.

### Data (server SQLite, `ai.sqlite` or the market store; never the vault)
```
ai_run(id, client, prompt_id, platform, sample, run_at, endpoint, model, location_mode, cost_usd, status, check_url, error)
ai_answer(run_id, mentioned, rank, cited, cited_urls JSON, competitors JSON [{name, mentioned, rank, cited}],
          sources JSON [{domain, url, rank}], fan_out JSON, sentiment, snippet, markdown)
```
- Full `markdown` is kept for the latest 4 cycles. Older runs keep the extracted fields and a short snippet around
  each mention, so 40 clients don't fill the disk.
- Per-run cost comes from DataForSEO (`money_spent` on LLM Responses).

### Metrics (per prompt × platform, per client, over time)
- **Visibility:** the share of runs that name the client.
- **Average rank:** the position among the businesses the answer names. The order comes from `local_businesses` /
  `brand_entities` when present, otherwise from the first mention in the text.
- **Citation rate**, and **the cited pages**: which of the client's pages earn citations.
- **Share of voice vs competitors:** client mentions ÷ all tracked-brand mentions. Citation share the same way.
- **Sentiment** of the sentence naming the client.
  - DataForSEO has none. A small classifier call through LLM Responses (one vendor, ≈ $0.001), per client switch,
    OFF by default.
- **Sources leaderboard:** the domains AI cites most for the client's topics (Yelp, Reddit, BBB, manufacturer dealer
  locators…), each marked "you're listed / not listed". Unlisted ones become citation or link targets: one click
  adds them to the Link Plan.
- **Fan-out queries** (the searches the AI ran): content ideas, readable by LinkMap.

### UI/UX: client sidebar "AI Visibility" (under Competitors), five tabs
1. **Overview**
   - A score card per platform: visibility, average rank, citation rate, each with the change since last cycle.
   - A trend line.
   - A share-of-voice bar: you vs the top competitors.
   - "What changed this week" (gained or lost mentions).
2. **Prompts**
   - A matrix: prompts down, platforms across. Each cell shows "2/3", the rank, and a cited icon, coloured by
     visibility. Filter by keyword or kind; star a prompt for daily runs.
   - **Click a cell for the answer drawer:**
     - the answer text with the client and competitors highlighted;
     - its sources with ranks;
     - fan-out queries;
     - the samples side by side;
     - history;
     - the "check" link where the platform gives one.
3. **Sources:** the leaderboard above, with listed / not listed and "add to Link Plan".
4. **Competitors:** who AI recommends instead of you, per platform. Each competitor's visibility and the prompts
   where they're named and you aren't.
5. **Settings**
   - The prompt editor (generate from keywords → review → save).
   - Platforms on/off.
   - Samples, cadence, starred prompts.
   - Brand aliases.
   - **Monthly cost shown live as you change things.**
   - "Run now", with its cost and a second click.

- **Labels:** every API-based platform (Claude, Perplexity) carries "API answer: may differ from the app".
  Not-available platforms are listed greyed out with "not offered by our data provider".
- **Mobile:** the matrix collapses to one platform at a time (a platform picker), and the cells stay tappable.
- **Fleet:** Portfolio gets an "AI visibility" column (the average across platforms). Today's Focus gets alerts:
  "No longer named by ChatGPT for 'best ceramic coating in Naples' (was 3/3)".

### MCP
- `ai_prompts(project)` and `suggest_ai_prompts(project)` (from keywords; writes nothing).
- `set_ai_prompts(project, prompts, dryRun)`.
- `ai_visibility(project, platform?, from?, to?)`.
- `ai_answer(project, promptId, platform, date?)`.
- `ai_sources(project)`.
- `run_ai_check(project, promptIds?, platforms?, confirm)` (cost first).
- `set_ai_tracking(project, {...}, confirm)`.

### LinkMap API
- `/api/v1/clients/:id/ai`: visibility per prompt and platform, cited pages, sources, fan-out queries. Update the
  contract first.
- LinkMap uses sources as citation targets and fan-out queries as content gaps.

### Cost (30 prompts, standard queue; Claude and Perplexity are estimates until a 10-call pilot reads `money_spent`)

| Tier | What | Per client / month | 40 clients |
|---|---|---|---|
| **Core** (recommended start) | ChatGPT + Gemini (3 samples) + AI Overviews + AI Mode + Copilot, weekly | ≈ $1.30 | ≈ $53 |
| **Standard** | Core + Claude and Perplexity on the 10 most important prompts, 1 sample, weekly | ≈ $3 | ≈ $120 |
| Full | everything, 3 samples, weekly | ≈ $16 | ≈ $630 |
| + daily starred | 5 prompts daily on Core platforms | + ≈ $1 | + ≈ $40 |

### Build order
- **AI-1 (BUILT 2026-10-06; deviation: AI Overviews are a separate organic call at about $0.0012 a run, not a flag on the organic check, so `companion/providers/dataforseo.mjs` stays untouched; the request formats for AI Mode `lat,lng,14z` and Gemini by coordinate are unconfirmed until one real check):**
  - data tables, prompt sets (generate, edit, save) and identity matching;
  - ChatGPT and Gemini scrapers, AI Overviews (flag on the organic check), AI Mode, Copilot;
  - the Overview and Prompts tabs with the answer drawer, Settings with live cost;
  - MCP read tools.
- **AI-2 (BUILT 2026-10-07):**
  - Claude and Perplexity through LLM Responses, after the 10-call cost pilot (user's yes);
  - the Sources and Competitors tabs;
  - alerts, the Portfolio column, `run_ai_check`;
  - the LinkMap endpoint.
- **AI-3 (BUILT 2026-10-07):** the LLM Mentions monthly discovery (own switch, about $0.62 a month, once a month), sentiment (own switch, a tiny model call per sentence, "unclear" never guessed), fan-out content ideas (Sources tab, Add to Work Plan), the client report section.

## Phase D: demand and value (Rank Tracker) — BUILT 2026-10-07 (OFF for every client)

**Built as planned, with these notes (decided while building):**
- **Rank Tracker gets a "Keyword volumes" control and two columns: "Searches / mo" (the keyword's own city, with the area written under it) and "Worth / mo"** (sortable, so keywords can be ordered by value). The keyword's sheet shows both in its header. The control is a per-client switch, OFF; it shows the monthly cost and asks a second click.
- **How it runs:** once a month, one Google Ads `search_volume` task per PLACE the client's tracked keywords are checked in ($0.06 a task of up to 1,000 keywords), posted to the standard queue, reserved through the spend guard BEFORE each is posted. The answer takes 1–3 hours, so each task is written down (`kw_task`) and collected on later passes (free, and it continues if the switch is turned off meanwhile). A task unanswered after 24 hours is given up on; a failed task waits a day, and two failures in a row stop it.
- **A small city with no number:** the keyword is asked again for the county (the city's parent in Google's own list), then the state, and **the number says which area it is for** ("Florida (state)"), highlighted in amber: never shown as the city's. A keyword with no number at all shows "no data", never 0. Cost: one task per place, up to two more per place if a city falls back ($0.06 for SFSC's 16 keywords in Naples; $0.18 at worst).
- **"Worth a month at #1" is an ESTIMATE:** searches × 28% (the typical share of clicks at #1) × the Google Ads CPC, labelled "est." everywhere. **I did not use `ad_traffic_by_keywords`**: the search-volume answer already carries the CPC, so a second paid call per keyword would add cost for nothing.
- **Code:** `src/lib/volumes/{volumes,client,types}.ts`, `server/volumes.mjs`, `adsLocations` / `volumesPost` / `volumesGet` in `companion/providers/dataforseo.mjs`, `mcp/tools/volumes.mjs`, `src/views/rank/VolumesControl.tsx`; tables `kw_task` and `kw_volume`. Tests: `volumes_check.mjs`, `volumes_mcp_check.mjs`.
- **MCP:** `keyword_volumes` (read; with `refresh` + `confirm` it posts a new set) and `set_keyword_volumes` (cost first, `confirm: true`). **LinkMap:** `GET /api/v1/clients/:id/volumes` (contract updated first).
- **Not built:** weighting What it takes and the Link Plan by value (the numbers are there to read: `worthPerMonthAtRank1`). **The request format is the one thing not confirmed on a real account:** one real task (6 cents) confirms it before a client is switched on; needs the user's yes.

**Original spec:**

## Phase D: demand and value (Rank Tracker)

- **Google Ads `search_volume`** per client city: one task per city per month for all tracked keywords
  ($0.06/task). Small cities that come back null fall back to the county, then the state, labelled.
- **`ad_traffic_by_keywords`** gives the clicks and CPC for a "$ value per month" at positions 1–3. It's an
  estimate, labelled.
- **UI:**
  - Rank Tracker gets columns "Searches/mo (Naples)" and "Worth/mo", and sorts by value.
  - What it takes and the Link Plan can weight by value.
- **MCP:** `keyword_volumes(project, refresh?, confirm)`.

## Phase R: report extras — BUILT 2026-10-08 (every paid part OFF for every client)

**Built as planned, with these notes (decided while building):**
- **Local Services Ads (free, always on).** The organic answer's `local_services` box is kept advertiser by advertiser (`serp_item` rows of type `local_services`, read apart from the item limit so they never push organic results out). Rank Tracker's Google column shows an "Ads N" chip (amber: competitors run ads; green: the shop does too); the SERP detail has a section with the plain sentence ("2 competitors run Local Services Ads for this keyword"); `serp_snapshot` returns `localServicesAds`. The shop is recognised by website, phone or exact Business Profile name.
- **Local Finder rank (switch OFF per client).** A third check kind, `finder`, beside `organic` and `maps`; Rank Tracker → Google checks → "Local Finder rank" (a checkbox with its cost and a second click) and a "Local Finder" column. It follows the client's Google schedule (that must be on), 20 results by default, **$0.0006 per 10 results: shown as $0.0012 a check** (whether 20 results is one charge or two is unconfirmed, so two is what is shown); SFSC's 16 keywords daily is about $0.58 a month. Checked from the exact shop point when the pin is confirmed. A thin result (far fewer businesses than the check before) is set aside like a thin map check. MCP: `local_finder_ranks`, `set_local_finder`.
- **Screenshots ($0.004 each, two ways, both OFF/asked).** (1) On demand: the SERP detail has "Save a picture · $0.004", a second click. (2) A monthly "report set": Rank Tracker → "Report screenshots", a per-client switch (up to 6 keywords a month by default, so $0.024 a month; money keywords first, then the most valuable). Each picture is reserved through the spend guard, downloaded the moment DataForSEO gives its one-day link, and copied into the file store (R2, `ranklens-files`, by sha256): a check already photographed is never bought twice; a set that produced nothing waits a day. **It refuses BEFORE spending** when the file store isn't set up, the check isn't in the store, has no task id, or is older than 29 days (DataForSEO keeps a search for 30). **Only checks made from 8 Oct 2026 on carry the task id**; older ones can't be photographed. MCP: `save_serp_screenshot` (dry run until `confirm`), `serp_screenshots`, `set_report_screenshots`.
- **The client report gains three sections** (each only if the server holds the data; nothing invented; the agency's name is never added; what the AIs said is the AI session's own section, not repeated here): *Visibility on the map* (each keyword's newest finished grid scan by the month's end, against the scan before it: share of spots in the top 3, found at, average position), *Google Business Profile* (the shop next to up to four businesses it is compared with, as of the day read; the reply-rate columns only when the paid reads are on), *Google's results on the day* (the pictures). In the app a picture shows from the file store; the MCP's saved HTML has the pictures inside the page. A scan or comparison newer than the month's end is not used for that month's report (the profile comparison and the AI numbers are today's, and say "as of").
- **Code:** `src/lib/serp/lsa.ts`, `src/lib/rank/finderSchedule.ts`, `src/lib/shots/{shots,client}.ts`, `src/lib/report/local.ts`, `server/shots.mjs`, `trimFinderItems` / `finderCheck` / `serpScreenshot` / `lsaAdvertisers` in `companion/providers/dataforseo.mjs`, `mcp/tools/reportExtras.mjs`, `src/views/rank/ShotsControl.tsx`; the store gains `serp_shot`, a `task_id` on checks and the `finder` kind. Tests: `report_extras_check.mjs`, `report_extras_mcp_check.mjs`, `report_local_check.mjs`.
- **Not confirmed on a real account (one small real check each, needs the user's yes):** the exact shape of the Local Services box (read defensively), the Local Finder request/answer (20 results, `lat,lng,Nz`), and the screenshot request (`POST /v3/serp/screenshot` with `task_id`) and answer. Each is a fraction of a cent. **Not built:** a "Local Services Ads" alert in Today's Focus, a Portfolio column for Local Finder rank, LinkMap routes for any of this.

**Original spec:**

## Phase R: report extras

- **SERP screenshots:** on demand from the SERP detail, plus a monthly "report set" switch ($0.004 each). Copied to
  R2 the same day (the image URL lasts 1 day).
- **Local Finder rank** ("More places") as an extra Rank Tracker column, per client switch.
- **Local Services Ads watch:** a free flag from the organic results ("2 competitors run Local Services Ads for
  this keyword").
- **The client report** gains map grid, GBP comparison and AI visibility sections. The agency name rules apply.

---

## Cross-cutting

- **One "Tracking & costs" panel per client** (Rank Tracker → schedule control expands into it).
  - Every paid feature with its on/off, cadence, estimated monthly cost, spend so far this month, and last run:
    Google checks, map top 10, map grid, GBP tracking, area shops, AI visibility, volumes, Local Finder,
    screenshots.
  - A fleet total on Portfolio.
- **Spend guard:** new categories where needed (Business Data, AI). The daily ceiling stays the server env. A run
  that would pass it stops and says so.
- **Jobs:** extend the existing scheduler (`server/rankScheduler.mjs`) with passes per feature: due by cadence,
  batch 100 per POST, standard queue, results via polling (`tasks_ready`). Pingback is not needed.
- **Today's Focus:** one alert feed for map grid drops, GBP changes, unanswered reviews, new nearby shops, and AI
  visibility drops.
- **LinkMap API:** add read endpoints for GBP, the grid, area shops and AI visibility to `/api/v1` (update the
  contract file first).
- **Tests:** pure libs (metrics, diffs, grid geometry, prompt sets), server passes against a fake DataForSEO, MCP
  end-to-end on a throwaway server, and UI sweeps at 800 and 375 px with the sandbox.

## Order, sessions and costs

| Order | Phase | Size | Session |
|---|---|---|---|
| 1 | L0 accuracy foundation | small | here, or one new session |
| 2 | L1 GBP intelligence | medium | new session "Local" |
| 3 | L2 map grid | medium | the same "Local" session, after L1 |
| 4 | AI visibility (AI-1 → AI-2 → AI-3) | medium–large | new session "AI" (can start in parallel with L1; it doesn't need L0, but uses the L0 point for coordinates when present) |
| 5 | L3 area shops, D volumes, R extras | small each | whichever session is free |

**Estimated monthly API cost per client with everything on** (16 keywords; weekly grid, GBP daily):
- Local: about $4 per client, about $160 for 40 clients.
- AI visibility "Core": +$1.30 per client (+$53 for 40); "Standard": +$3 (+$120 for 40).

Each is switched on per client by the user.

## Decisions for the user

1. **The new screen "AI Visibility"** in the client sidebar (under Competitors), and which AI tier to start with
   (Core recommended). GBP lives inside Competitors and
   the map grid inside Local, so no other new top-level pages.
2. **Grid default:** 7×7, 1 mile, weekly when switched on.
3. **Which clients first:** SFSC as the pilot for every phase.

## Review fixes, AI session (2026-10-08, docs/REVIEW-2026-10-08-ai-volumes-extras.md "For the AI session")
- **#1** A failed LLM Mentions pull is recorded (`ai_attempt`): the automatic pass waits a day after a failure and stops after two in a row; a person's "run now" always goes ahead and a good pull clears the count. A tick with no key sends nothing and counts nothing.
- **#4** A failed sentiment call rests the whole pass for an hour, waits a day for that answer, and after two failures stores "unclear" (never retried).
- **#8** The report's source list is titled "Sites the AIs cite most" (the app only knows the client's own domain, not the sites it is listed on).
- **#10** `latestCycle` uses the newest cycle with nothing still queued or waiting (`cyclePending` on the rows); the first-ever cycle is used while half read.
- **#11** Turning the monthly discovery on asks a second time even while AI tracking is off (`spendsMoreThanSaved`, `monthlySpend`).
- **#12** A subset "run now" sends what its dry run priced (manual extras where the cycle's slot is already filled; a slot still on its way is not bought twice); one price check at a time; sentiment needs exactly one of the three words; `DATAFORSEO_BASE_URL` is accepted for a local address only.
- Test: `test/ai_review_volumes_check.mjs`.
