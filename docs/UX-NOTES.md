# UX notes: things Kalraj wants, kept for later

Ideas and friction found while using RankLens. Not built yet unless marked. Newest first.

## 2026-10-14 (setting up NVS Customs)

### A. A separate keyword list for each kind of tracking
- Today one tracked-keyword list feeds everything: Google checks, the map pack check, the Local Finder, the map grid (picked
  from the same list) and the AI keyword runs.
- Wanted: choose the keywords for **Organic SERP**, **Map grid** and **AI visibility** separately. The same keyword can be in
  more than one list, but it doesn't have to be.

### C. Search volume from several sources, side by side
- Today: one number, Google Ads volume from DataForSEO (Keyword volumes switch, monthly, per city), plus Search Console
  impressions.
- Wanted: Ahrefs, Semrush, Mangools, DataForSEO and GSC next to each other for the same keyword, so the best one can be picked
  or blended. Kalraj will think this through before anything is built.

### B. The map pack and Local Finder checks have no schedule of their own
- They follow the client's Google check schedule (Daily → both daily). Kalraj expected to choose daily / weekly / bi-weekly /
  monthly for them.
- **Built 2026-10-14** (branch `claude/st-redesign`): SERP Tracker → Tracking setup gives each a Frequency (Same as Google checks,
  Daily, Weekly, Every 2 weeks, Monthly); MCP `set_maps_schedule` / `set_local_finder` take `cadence`.

### No place in the app to set a tracked keyword's city
- A keyword's location can only be set through the MCP (`add_tracked_keyword`, `update_tracked_keyword`). "Checked from" in the
  keyword panel moves the point the check is made from, not the keyword's city. A keyword with no city is skipped by every
  scheduled check ("1 without a location can't be checked").
- **Built 2026-10-14** (branch `claude/st-redesign`): Client → Location has a **Keyword location** (local by default, from the
  business address; State or Nationwide when chosen) that new keywords take; the SERP Tracker banner gives it to keywords with
  none in one click; the keyword panel's **Location** chooses client default / another city / the state / nationwide (with device
  and priority); **Set location…** does several at once. Per-service locations are not built.

### D. "Where do we stand right now?" on the map
- The map pack check reads Google Maps 100 deep, but SERP Tracker only shows the 3-pack position from the Google check. The
  client's own Google Maps position (#1–#100) is read and not shown.
- The map grid only runs on demand or weekly per keyword; no one-time baseline, bi-weekly or monthly choice.
- **Built 2026-10-14** (branch `claude/st-redesign`): the Keywords tab's **Maps** column shows the client's own Maps position
  (#1–100, with its move) and the 3-pack under it; the map grid has One time now / Weekly / Every 2 weeks / Monthly per keyword
  (Tracking setup and Local → Map grid; MCP `set_grid_schedule` `schedule`).

## 2026-10-14 (later)

### More screenshots for chosen keywords
- Beyond the first picture of each new keyword and the monthly set: take extra pictures of certain keywords when Kalraj picks them
  (for example weekly for a main keyword during a campaign). Later.

### One plan for what is tracked where
- Tracking settings are spread over SERP Tracker (Google, map pack, Local Finder, volumes, screenshots), Local → Map grid (grid
  scans), AI Visibility (questions, keyword runs) and Market (reads all of them). Plan them as one: what each client tracks,
  where it is switched on, what it costs in total. The SERP Tracker "Tracking setup" tab is the first step.

## 2026-10-14 (Kalraj's decisions on volumes and screenshots)

### Keyword volumes: a one-time check that lives in SERP Explorer, not a monthly switch
- Volume barely changes, so it is **checked once**, and **rechecked only when Kalraj asks**. Nothing refreshes it every month.
- **All the sources side by side:** Ahrefs, Semrush, Mangools, DataForSEO and Search Console (impressions) for the same keyword
  (this replaces item C above).
- **It belongs in SERP Explorer** (looking things up), not SERP Tracker (what is tracked over time). SERP Tracker reads the
  numbers from Explorer whenever it shows them.
- **Until built:** leave SERP Tracker's monthly "Keyword volumes" switch off. Build later.

### Report screenshots: a first picture, then pictures of wins only
- **No schedule:** no daily, weekly, every-2-weeks or monthly picture set.
- **A first picture** of each keyword when it is added (the "before"). Already built.
- **A picture whenever a ranking improves** (a gain worth showing in the report, e.g. a better Google position, into the 3-pack,
  up on Google Maps), never when it drops.
- **Until built:** leave the monthly set off.

## 2026-10-29: controls live far from where the data is read
- Kalraj: "very wrong positioning of the buttons … made RankLens very hard to use". Fetching / uploading backlinks lived only on Imports → Backlinks while the links are read on Backlinks. First fix: Backlinks → "Get backlinks" opens the same card in a side panel, set to the competitor on screen.
- Same pattern elsewhere to review in the redesign: keys and limits (now Settings), map grid settings vs Tracking setup, competitor choosing on three screens (Competitors, Keyword page, Backlinks → Compare).
- "Which tools have we pulled for this client / competitor?" had to be read off the Competitors → Imports grid: now a strip on the card.

## 2026-11-12: no way to mark a FORMER client (later, Kalraj: "leave it, we'll work on that later")
- The Slack bot listed NVS Customs (no longer a client) in work plan answers: RankLens has no "former client" state, so every project counts as a client everywhere (bot, Portfolio, work lists, reports) and its paid checks (rank tracking, map grids, AI) may still run.
- Proposed: a "Former client" switch in Client → Settings. Keeps all data (nothing deleted, can be switched back), hides the client from the Slack bot, Portfolio, work lists and reports, and stops every paid check for it.
- Clients to confirm with Kalraj when it is built: NVS Customs (former); maybe Acme Plumbing (Sample), Monochrome Tattoo, Colbern Comm, EVO Solution, WeAreCarCare, Pristinedetailmn.
