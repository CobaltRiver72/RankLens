# Prompt: SERP Tracker redesign (session "ST-REDESIGN")

You are building the SERP Tracker page redesign in RankLens (repo `/Users/kalrajvirk/Claude/RankLens`, React + Vite + Dexie app,
Node server in `server/`, MCP in `mcp/`). Kalraj (the owner) approved the layout from two design concepts. The RankLens PM session
is called **"RankLens General Builder"**: it tests, merges and deploys your work, and you report to it with SendMessage.

Read first:
- `docs/RANKLENS-BLUEPRINT.md`, the **SERP Tracker** section (every control the page has today; none may be lost).
- `docs/UX-NOTES.md`, items B and D and "No place in the app to set a tracked keyword's city".
- `docs/RANKINGS-REDESIGN.md` (the last redesign of this page and SERP Explorer).

Files: `src/views/RankTracker.tsx` (the page; the view key stays `rank`, the name stays "SERP Tracker"), `src/views/rank/*`
(`ScheduleControl`, `VolumesControl`, `ShotsControl`, `TrackedPanel`, `CheckedFrom`, `columns.tsx`), `src/lib/rank/*`
(`schedule.ts`, `mapsSchedule.ts`, `finderSchedule.ts`), the server scheduler that runs the map and Local Finder checks, the grid
(`server/gridScanner.mjs`, `src/views/local/MapGrid.tsx`, `project.mapGrid.weekly`), and the MCP tools for each switch.

## 1. Layout: three tabs
**Keywords | Compare around a date | Tracking setup.** Remove the separate "Tracking settings" header button, or make it open the
Tracking setup tab. The opened tab is kept on reload, through `useScreenTab` like other pages.

**Keywords tab** (the daily screen):
- **Three cards:**
  - **Tracked keywords:** "9", with "8 ready · 1 needs a location".
  - **Latest Google check:** "9 days ago", with the date.
  - **Automatic checks:** "Daily" / "Off", with "Set up tracking →" that opens the Tracking setup tab.
- **Location banner** when keywords have no location: "1 keyword needs a location. It will be skipped by automatic checks." with a
  **Review keyword** button that opens that keyword's panel on its new location editor (part 3).
- **The table:**
  - **Default columns:**
    - Keyword / target page (with the money tag, place, device, priority and tags as today).
    - **Google check:** position, move and trend line as today, with the check date under it.
    - **Maps** (part 4).
    - **GSC avg · 7d**.
    - **Attention:** today's Flags column, plus "Missing location".
  - **Keep everything else:**
    - the **Columns** menu: Searches/worth, Competitors, Local Finder, Worth/mo, 28-day avg, Clicks, Ranking now, Source;
    - **Export**, the search box, All / By Claude, and Check now;
    - a row click opens the keyword panel;
    - cards on a phone.
  - Add a **Needs attention** filter button (only rows with an Attention flag).
- Under the table: "Google check = a position at one moment. GSC avg = Search Console's average over 7 days."

**Compare around a date:** today's tab, unchanged.

**Tracking setup tab:** one form, "Automatic tracking: choose what to collect and how often", with a "Saved · Daily/Off" badge.
- **Google rankings:**
  - **Check frequency:** Off / Daily / Weekly / Every 2 weeks / Monthly / Custom (every N days). Add "Every 2 weeks" to the
    cadences in `schedule.ts`.
  - **Search depth:** 10–100, as today.
  - The line under them: "8 keywords ready · 1 missing a location".
- **Local visibility:**
  - **Map pack top 10 (Google Maps)** and **Local Finder rank**, each with **Include** and a **Frequency** select:
    "Same as Google checks" (the default, today's behaviour) / Daily / Weekly / Every 2 weeks / Monthly.
  - This needs an optional `cadence` on `MapsSchedule` and `FinderSchedule`, plus the server's due logic and the cost functions.
    Without a cadence they follow the Google schedule, exactly as now. An own cadence still needs the keyword to have a location.
- **Map grid:**
  - Pick which tracked keywords are scanned (checkboxes), and a frequency: **One time now** / Weekly / Every 2 weeks / Monthly.
  - Today `project.mapGrid.weekly` is a list of keywords scanned weekly. Extend it so each keyword carries its own cadence, and
    keep reading old `weekly` lists as weekly.
  - Show the grid size and the cost per scan (7×7 = $0.029 a keyword).
  - It needs the confirmed shop pin: say so and link to Client → Location when it's missing.
  - "One time now" starts the scans through the existing scanner (cost first, second click).
  - The Local → Map grid page keeps working and shows the same settings.
- **Monthly extras:** **Keyword volumes** and **Report screenshots** (with "up to N keywords"), each with **Include**.
- **Footer:**
  - "Unsaved changes", the monthly total **before → after** for THIS client (the real cost functions, never "example" figures),
    and **Save settings**.
  - A save that raises spend asks a second click: "This adds about $X a month. Save?"
  - Lowering spend or switching off saves at once.
- Each row has an ⓘ that explains it in one or two plain sentences:
  - Map pack top 10 reads Google Maps 100 deep from the keyword's city or the shop.
  - Local Finder is the "More places" list, read 20 deep.
  - Volumes are Google Ads monthly searches for the keyword's city, at $0.06 a city a month.
  - Screenshots are a picture of the Google results for the top keywords every 28 days, at $0.004 each.

## 2. Costs
Every figure comes from the existing functions: `monthlyCost` (`schedule.ts`), `mapsMonthlyCost`,
`finderMonthlyCost`, `volumesCost`, `monthlyShotsCost`, and `scanCost` (`src/lib/grid/geometry.ts`), all computed for this client's keywords and
the chosen cadences. Keep the server's daily DataForSEO spend guard as it is.

## 3. Where keywords are checked: local by default, state or nationwide only when chosen
Kalraj: service keywords (window tinting, PPF, ceramic coating) bring leads only from local searches, so they are checked in the
client's city. Some keywords (blogs, other strategy keywords) may be checked statewide or nationwide; that is a choice, never a
default. Today there is no UI for a keyword's location at all (only the MCP `update_tracked_keyword`), and a keyword without
one is skipped by every scheduled check.

- **The client's keyword location (Client → Location):** a **Keyword location** setting.
  - It is pre-filled from the business address (`business.addressLocality`, `addressRegion` → "Wilmington, NC").
  - Its scope is **Local (city)**, with **State** and **Nationwide** as options.
  - It is the default for every tracked keyword that has no location of its own.
  - Show which city it resolves to (`toSerpLocation`) and an error when it can't be read.
- **New keywords:** added from SERP Tracker, Keywords (the $ star), Services or anywhere else, they take the client's keyword
  location unless one is given.
- **Keywords with no location today:** the SERP Tracker banner offers one click, "Use Wilmington, NC for 1 keyword". **Review
  keyword** still opens the keyword itself.
- **Per keyword (the keyword panel, Overview tab, next to "Checked from"):** **Location**.
  - The choices: "Client default (Wilmington, NC)" / another city / the state / Nationwide.
  - Saving starts a new baseline, the same rule as Checked from.
  - The table shows the scope on the row ("Wilmington, NC", "NC statewide", "Nationwide").
- **Several at once:** a **Set location…** action for the selected rows in the SERP Tracker table, with the same choices.
- **Per service (optional, Client → Services):** a service can carry its own location ("PPF: Wilmington, NC"). Its keywords use
  it before the client default. Build it only if it stays small; otherwise leave a note.
- **Cost:** nationwide or statewide checks cost the same per check, but say on screen that a city keyword gives the local
  result people see.
- Leave the MCP as it is (`update_tracked_keyword` already sets the location); only the screens are new.

## 4. Maps column: the client's own Google Maps position
- **What's missing:** the map check (Map pack top 10) reads Google Maps 100 deep, but the table only shows the 3-pack position
  from the Google check.
- **Show it:** the client's Maps position, "#14" (1–100), or "Not in top 100", from the latest map check. Use
  `latestMapsChecks` / `mapsPositionOf` in `src/lib/market/client.ts` and `competitorsView.ts`, matched by domain, GBP name and
  CID as What it takes does.
- **3-pack label:** a small label under it, "3-pack #2" / "Not in 3-pack", from the Google check, as today.
- **Without map checks:** show today's 3-pack value.
- **Movement:** add a move arrow, as the Google column has.
- **MCP:** `rank_history` (or the tracked keywords read) returns `mapsPosition` too.

## 5. MCP parity
Every new setting gets an MCP write (dry run first, as the others):
- the map and Local Finder cadences: `set_maps_schedule` and `set_local_finder` gain `cadence`;
- the grid cadence per keyword: `set_grid_schedule`;
- "Every 2 weeks" in `set_rank_schedule`;
- `update_tracked_keyword` already sets the location.

Update `docs/MCP-TOOLS.md` if your tooling regenerates it. Update the SERP Tracker and Local → Map grid sections of
`docs/RANKLENS-BLUEPRINT.md`.

## 6. Screenshots: a first picture of every new keyword
When **Report screenshots** is on and a keyword is added to the tracker, take one picture of its Google results after its first
check lands. That is the "before" picture for the report.
- **How:** the same server path the MCP `save_serp_screenshot` uses, at $0.004 each. The picture must be taken within 29 days of the check
  (TASK_KEPT_DAYS).
- **Cost:** say it on the switch: "plus $0.004 for each new keyword's first picture".
- **The guard:** count it through the spend guard like the monthly set.
- **The existing set:** it stays as is (the top N every 28 days).
- **Not now:** extra pictures for chosen keywords come later; they are in `docs/UX-NOTES.md`.

## Rules
- Keep the visual language of the current app (shadcn/Tailwind tokens, light and dark). The concept screenshots are dark-mode
  mockups: use them for the layout, not the colours.
- Nothing paid starts without the cost shown and a second click. Nothing is deleted.
- Write tests for the pure parts:
  - the cadence due logic for maps, the Local Finder and the grid, including old `weekly` lists;
  - the cost totals;
  - the Maps position read.
- **Do not run** the full test suite, tsc, a dev server or a browser; the PM does that.
- Commit to branch `claude/st-redesign` and push it (never to `main` or `claude/github-repo-push-84767e`).
- When done, SendMessage to "RankLens General Builder": the branch, what changed per part, anything left out and why.
