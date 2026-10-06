# Local and AI visibility: the plan (v1, 2026-10-06)

The user asked for accurate local rankings, a BrightLocal-style map grid, Google Business Profile (GBP) intelligence
on clients and competitors, every competing shop in an area, and tracking of prompts and keywords across ChatGPT,
Claude, Gemini, Perplexity, Google AI Overviews, AI Mode and others. The research behind it, with every endpoint and
price: `docs/DATAFORSEO-RESEARCH-2026-10-06.md`.

Build sessions follow this file. Change it here, never only in code.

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

## Phase AI: AI visibility tracker (new screen)

> Filled in from the AI research (`docs/DATAFORSEO-RESEARCH-2026-10-06.md` §AI) when it lands. Sections: platforms
> and endpoints, prompt sets, sampling, metrics, data, UI/UX, MCP, costs.

---

## Phase D: demand and value (Rank Tracker)

- **Google Ads `search_volume`** per client city: one task per city per month for all tracked keywords
  ($0.06/task). Small cities that come back null fall back to the county, then the state, labelled.
- **`ad_traffic_by_keywords`** gives the clicks and CPC for a "$ value per month" at positions 1–3. It's an
  estimate, labelled.
- **UI:**
  - Rank Tracker gets columns "Searches/mo (Naples)" and "Worth/mo", and sorts by value.
  - What it takes and the Link Plan can weight by value.
- **MCP:** `keyword_volumes(project, refresh?, confirm)`.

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
| 4 | AI visibility | medium–large | new session "AI" (can start in parallel with L1; it doesn't need L0) |
| 5 | L3 area shops, D volumes, R extras | small each | whichever session is free |

**Estimated monthly API cost per client with everything on** (16 keywords; weekly grid, GBP daily, AI weekly): see
the AI section for its share. Excluding AI: about $4 per client, about $160 for 40 clients. Each is switched on per
client by the user.

## Decisions for the user

1. **The new screen "AI Visibility"** in the client sidebar (under Competitors). GBP lives inside Competitors and
   the map grid inside Local, so no other new top-level pages.
2. **Grid default:** 7×7, 1 mile, weekly when switched on.
3. **Which clients first:** SFSC as the pilot for every phase.
