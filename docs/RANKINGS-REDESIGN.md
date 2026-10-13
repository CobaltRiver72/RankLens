# SERP Tracker and SERP Explorer: the redesign (2026-10-13)

Kalraj: the two pages are messy, and their names are confusing. Fix the UI and UX of both, and rename them.

## The new names
| Today | New name | What the page answers |
|---|---|---|
| Rank Tracker | **SERP Tracker** | "Where does each keyword I track rank, and is it moving?" |
| SERP Tracker | **SERP Explorer** | "What exactly did Google show for this search, and what did each check cost?" |

- Only the labels change: the sidebar, page titles, the command menu, links inside the app, and the help text.
- The view keys (`ranktracker`, `serp`), deep links, MCP tool names and API routes stay as they are, so nothing outside the
  app breaks.
- The sidebar group "Search Console data" keeps its pages. Its "Keywords" page becomes **"Search Console keywords"**, so it isn't
  confused with the SERP Tracker.
- Names chosen by Kalraj 2026-10-13. Today's "SERP Tracker" label moves to the old Rank Tracker page, so the app's links and
  help text that say "SERP Tracker" must be checked one by one: each now means one or the other page.

## What's wrong today
**Rank Tracker:**
- Two sources of position sit side by side without saying which is which:
  - Search Console's average position (free, from Google's own data);
  - the real Google check (paid, the "Google" column).
- The tracked table has about 14 columns, and the most important one isn't first.
- The backfill control and the "before / after a date" comparison sit in the middle of the page, so the page reads as three
  tools stacked.
- The keyword's own panel (competitors, What it takes, the backlink gap, page changes, checks) is the real hub, but nothing says
  you can open it.

**SERP Tracker:**
- Four panels stack before the history, which is the thing you come for and sits at the bottom:
  - tracked keywords;
  - LinkMap's requests;
  - the run form (Local / State-level / device / depth);
  - the history.
- The run form speaks DataForSEO's language ("local_pack", "statewide organic snapshot", "scope"). The depth picker mixes
  results and dollars.
- The history table's first row hides under its header after a scroll. One keyword's checks are scattered rows, not one line
  with a trend.
- Spend is hard to see.
  - New (2026-10-13, already built): the DataForSEO balance at the top, a Cost column (DataForSEO's own price, "~" for the
    list price on older checks), and the balance before and after each "Check again".
  - Missing: this month's SERP spend at a glance.

## The new pages
### SERP Tracker (was Rank Tracker)
- **Header:** the client, how many keywords are tracked, when the last Google check ran, and the schedule (daily / weekly / off)
  with its monthly cost.
- **One table, one row per tracked keyword:**
  - keyword; target page;
  - **Google position**, labelled "Google (checked <day>)", with ▲/▼ against the previous check and a small trend line;
  - map pack position;
  - **Search Console average** (7 days), labelled as such, with clicks;
  - searches a month and worth;
  - competitors (count) and flags.

  The rarely used columns are hidden by default (Local Finder, 28-day average, source).
- **Clicking a row opens the keyword's panel** (today's Competitors sheet), and the row says so ("Open").
  - Tabs inside the panel: Overview (positions over time, both sources, one chart), Competitors, What it takes, Backlink gap,
    Page changes, Checks.
  - Its Checks tab is the SERP Explorer history for that keyword, with "Check again" (the existing `CheckAgain` component).
- **"Compare around a date"** (today's pivot table) moves to a tab on the page: "Keywords" | "Compare around a date". Backfill
  becomes a small "History: N days stored · Pull more" control in that tab.
- **Phones:** rows become cards. Check at 800 px and 375 px: no sideways page scroll.

### SERP Explorer (was SERP Tracker)
- **Header:**
  - the DataForSEO balance;
  - this month's Google-check spend for this client, from the stored checks' cost (DataForSEO's price, list price for older
    ones, marked);
  - "Check now".
- **Tabs:** "History" (default) | "Check now" | "LinkMap asks" (only when there are requests).
- **History:**
  - **Grouped by search** (keyword + place + device): one line each, with the newest position, map pack position, ▲/▼, a trend
    line, the last checked time, the number of checks, and the total cost.
  - **Expand a line** to see every check of it (date, positions, cost), and click one for the snapshot (today's detail sheet,
    with its position history and "Check again").
  - **"Check again"** on each line; "Check these again" above, for what the search and filters show.
  - A "Show every check" switch gives the flat list (today's table) for export.
- **Check now:** one form instead of two panels.
  - Pick tracked keywords (each at its own place and device) and/or type others.
  - Plain words: "At a place" (city, area or "near me") / "Across a state"; "Phone" / "Computer"; "How many results: top 10 /
    20 / 50 / 100".
  - The price is shown beside the choice.
  - The estimate, then "Yes, spend $X". Afterwards it says what it cost and the balance before → after.
  - "Re-check ones done in the last 12 hours" stays, worded plainly.
- **LinkMap asks:** today's `LinkmapChecks` card, as a tab.
- **Phones:** the grouped lines become cards; no sideways page scroll at 800 px and 375 px.

## Rules
- Mind the label swap: a sentence anywhere in the app that says "SERP Tracker" about the old page must now say "SERP Explorer".
- **Nothing removed:** every number, control and link on the pages today stays reachable (moved is fine).
- **Spend:** no new spend path. Every paid action still shows its estimate and needs the second click (the existing
  `runSerpChecks`, `CheckAgain` and schedule controls). The spend limits are untouched.
- **Plain words:** no DataForSEO jargon on screen ("local_pack" → "map pack", "organic" → "Google results", "scope" → "where").
- **The data stays put:** `serpCheck` and `trackedKeyword` keep their shapes; derived numbers are computed, not stored.
- **The MCP doesn't change:** the tools read the same data.
