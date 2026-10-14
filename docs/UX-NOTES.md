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

### No place in the app to set a tracked keyword's city
- A keyword's location can only be set through the MCP (`add_tracked_keyword`, `update_tracked_keyword`). "Checked from" in the
  keyword panel moves the point the check is made from, not the keyword's city. A keyword with no city is skipped by every
  scheduled check ("1 without a location can't be checked").

### D. "Where do we stand right now?" on the map
- The map pack check reads Google Maps 100 deep, but SERP Tracker only shows the 3-pack position from the Google check. The
  client's own Google Maps position (#1–#100) is read and not shown.
- The map grid only runs on demand or weekly per keyword; no one-time baseline, bi-weekly or monthly choice.

## 2026-10-14 (later)

### More screenshots for chosen keywords
- Beyond the first picture of each new keyword and the monthly set: take extra pictures of certain keywords when Kalraj picks them
  (for example weekly for a main keyword during a campaign). Later.

### One plan for what is tracked where
- Tracking settings are spread over SERP Tracker (Google, map pack, Local Finder, volumes, screenshots), Local → Map grid (grid
  scans), AI Visibility (questions, keyword runs) and Market (reads all of them). Plan them as one: what each client tracks,
  where it is switched on, what it costs in total. The SERP Tracker "Tracking setup" tab is the first step.
