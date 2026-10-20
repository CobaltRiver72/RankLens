# Prompt: session C, the Keyword page (RankLens)

Written by the PM session ("RankLens General Builder") on 2026-10-20. It starts after session A (computer and phone rankings) and session B
(notes on every chart, "What changed after") are merged, because it shows what they built.

## What Kalraj asked
"If I click on a keyword, how can I see the AI Visibility for that keyword, mobile and desktop rankings, map rankings, Google Map rankings,
and Search Console rankings and impressions and everything else? How do I see everything per keyword on a single page instead of going back
and forth?"

Today a keyword's facts are spread out:
- the Search Console drawer (`src/components/DetailDrawer.tsx`);
- the SERP Tracker keyword sheet (`src/views/rank/CompetitorsSheet.tsx`: position chart, competitors, map competitors, what it takes,
  backlink gap, page changes, checks, location, depth);
- Local (`src/views/Locations.tsx`, `src/views/local/*`);
- AI Visibility → Keywords (`src/views/ai/Keywords.tsx`, `aiKeywords()` in `src/lib/ai/client.ts`);
- the Map grid (`src/views/local/MapGrid.tsx`, `src/lib/grid/client.ts` `gridScans`, `gridScan`);
- Notes and "What changed after" (session B: `src/components/charts/NoteMarkers.tsx`, `src/views/timeline/WhatChangedAfter.tsx`,
  `/api/learn/keyword-outcome`).

## Build: one Keyword page, reachable from every keyword
1. **A screen of its own** (ViewKey `keyword`). The keyword lives in the address
   (`?client=…&screen=keyword&kw=ceramic%20coating%20alpharetta`), so it can open in a new tab like every other screen (`src/lib/navHistory.ts`:
   add the key to `VIEWS` and to `urlFor`/`entryFromUrl`, the way `focusedPage` works for `pagekeywords`). Back and forward work.
2. **The page, top to bottom.** Every part reads what is stored, and nothing on the page spends; a paid action (check now, grid scan) is a
   link to the screen that already shows its price and asks twice.
   - **Header:**
     - the keyword, its service and target page (link), tier (Money), Tracked or not (the same Track switch as Services), its location;
     - a one-line summary: "Google #4 on computer, #11 on phone · Maps #3 · Search Console 34.7 · 120 impressions this month · named by
       2 of 4 AI tools".
   - **Position over time:** one chart with
     - Search Console average;
     - Google on computer and on phone (session A's two lines);
     - the Maps position;
     - notes (session B's layer, clicking one opens "What changed after").
     The period follows the report period picker.
   - **Search Console:**
     - clicks, impressions, CTR, average position for the period and the period before;
     - the pages that show for it (impressions, clicks, position each: the drawer's list);
     - devices and countries if stored.
   - **Google results now:** the latest check per device: position, the URL that ranks, the top 10 (with "show all"), the 3-pack and
     ads, when checked. Link: SERP Explorer → Check now with this keyword ticked.
   - **Google Maps:** Maps position (1–100) per device and its history; Local Finder if on; the map competitors.
   - **Map grid:** the latest scan of this keyword (the grid picture, the four numbers, the change since the last scan, who owns the
     map), with older scans to pick. None: "Not scanned yet", with a link to Map grid.
   - **AI Visibility:**
     - for this keyword, which AI tools named the client (named in X of Y, never a bare %), cited or not;
     - which competitors they named;
     - the answers (open the AnswerDrawer);
     - the AI Overview from the SERP check.
     None: say how it gets measured (AI · keyword switch).
   - **Competitors:** the chosen competitors' positions in the latest checks; "What it takes"; the backlink gap (the sheet's parts).
   - **Notes and changes:** the notes for this keyword, its page and the site, newest first, each with "What changed after".
   - **Settings:** location, device, depth, cadence, the note field (the same note as everywhere: `ItemNoteField`).
3. **Every keyword opens it:**
   - a click on a keyword in SERP Tracker (the row's open button; the sheet stays as the quick view, with "Open the full page");
   - the Search Console drawer ("Open the keyword page");
   - Search Console keywords;
   - Local's sample searches;
   - AI Visibility → Keywords;
   - the Map grid keyword picker;
   - Client → Services and Service areas keyword rows;
   - the command bar search.
   A keyword that is not tracked still opens (Search Console, AI and grid parts show what exists).
4. **Reuse, don't copy:** lift the sheet's parts into components the page and the sheet both render (`CompetitorsSheet.tsx` keeps working);
   one read per part, no N+1 calls; the page loads its parts in parallel and each part has its own loading/empty/error state.
5. **Claude:** a new MCP tool `keyword_overview` (new file `mcp/tools/keywordOverview.mjs`, one register line): the same parts as JSON for
   one keyword. Read-only, local times. The 14 LinkMap-frozen tools are untouched.
6. **Docs:** a "Keyword page" section in `docs/RANKLENS-BLUEPRINT.md`; the standing instructions (`mcp/instructions.mjs`) name
   `keyword_overview` for "tell me everything about this keyword".

## Rules
- Use Sonnet-sized steps; keep each part a component under `src/views/keyword/` (new). Shared changes outside it: `src/store/appState.tsx`
  and `src/lib/navHistory.ts` (the new view), `src/App.tsx` (the route), and the one-line "open the keyword page" entry points listed
  above. Say in your report every file outside `src/views/keyword/` you touched.
- Design system: `docs/DESIGN-SYSTEM.md`, `test/ui_consistency_check.mjs` with no new allowlist entry; no sideways scroll at 1280, 800 and
  390 px; phone cards under 1100 px.
- No paid call, no new npm package, no delete feature; numbers read the same as on the screens they come from (one read function each).
- You may run your own tests and `node_modules/.bin/tsc -p tsconfig.app.json --noEmit`; the PM runs the full suite, the browser, merges and
  deploys. Push to `claude/keyword-page`, never `main` or `claude/github-repo-push-84767e`; `git fetch` + merge `origin/main` before every push.

## Done means
Report to the PM session "RankLens General Builder" with SendMessage: branch and commits; each part and the test that proves it; every entry
point wired; files touched outside `src/views/keyword/`; what you couldn't check.
