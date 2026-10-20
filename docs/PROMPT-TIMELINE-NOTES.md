# Prompt: session B, notes on every chart and "What changed after" (RankLens)

Started by the PM session ("RankLens General Builder") on 2026-10-20. Session A (computer and phone rankings) runs at the same time in other
files; session C (the Keyword page) starts after A and B are merged.

## What Kalraj asked
"I want the timeline synced with other pages, and Claude can add stuff. We had an issue to fix on a site, or we built some links: I should
be able to annotate on the timeline per date, 'we did X', and from there track the keywords, positions, rankings, clicks and everything
else, and see and compare the results."

## What exists (read it first)
- **Notes:** the `annotation` table (`src/lib/db.ts` `Annotation`: date, label, kind, url, keywords, note).
  - Kinds are in `src/lib/timeline/changeKinds.ts`.
  - "Log a change" is `src/components/LogChange.tsx` (top bar and drawer).
  - MCP: `add_annotation`, `list_annotations` (`mcp/tools/annotations.mjs`) and `update_annotation` (`mcp/tools/smallGaps.mjs`).
- **The Timeline** (`src/views/timeline/Timeline.tsx`): the Chart tab has event markers (links, page watch, work, GBP, Google updates,
  notes) and "Did it work?". The Log tab (`ChangeLog.tsx`, `server/changeLog.mjs`) has "Result so far".
- **Results:**
  - `src/lib/work/results.ts` (Search Console, 28/56/90 days);
  - `src/lib/work/outcomes.ts`, and `server/learnData.mjs` `outcome()` behind `/api/learn/outcome` (rank, coverage, AI, with a control
    group of tracked keywords with no change of their own). This returns ONE aggregate series per measure;
  - `src/lib/changelog/result.ts` (14 days before vs the latest 7: coarse, and it doesn't match the Timeline's windows);
  - MCP `change_outcome` (`mcp/tools/timeline.mjs`).
- **Markers today:** only the Timeline chart and `src/components/PerformanceChart.tsx` (Today's Focus). The Search Console drawer's chart
  (`DetailDrawer.tsx`), AI Visibility's chart (`src/views/ai/Overview.tsx`), the rank sparklines and the SERP Tracker keyword chart show none.

## Build
1. **One note-marker layer** for every chart (`src/components/charts/NoteMarkers.tsx` or similar): a thin line and a dot per note day.
   Hover shows the label and note; click opens "What changed after". Put it on:
   - `DetailDrawer.tsx` (keyword and page trend);
   - `PerformanceChart.tsx` (move it onto the shared layer);
   - AI Visibility's chart;
   - the Timeline chart (the same layer);
   - and, AFTER the PM tells you session A is merged, `src/views/rank/PositionChart.tsx` (A owns that file until then).
   Each chart shows the notes that concern it: the site's, its page's, its keyword's.
2. **Add a note from any chart:** click a day, then "Log what we did on 14 Oct". This opens `LogChangeDialog` with that date and the
   chart's keyword or page filled in.
3. **Scope:**
   - a note naming several keywords stays scoped to those keywords (today `events.ts` / `asWork` fall back to the whole site);
   - keep url → page and none → site;
   - add an explicit `scope` only if you need one, written so old notes read the same.
4. **"What changed after"** for any note (from a marker, the Timeline, or a Change Log entry):
   - a table, one row per keyword in its scope (a page note: the keywords that page ranks for, from Search Console; a site note: the
     tracked keywords). Columns:
     - Google position before → after (the days' checks; computer and phone separately once A's devices exist: read whatever devices
       the checks have);
     - Maps position;
     - Search Console position, clicks and impressions;
   - windows: 28 days before vs 28 / 56 / 90 days after (or "so far" when younger), with the control group as `outcome()` does;
   - "too soon" and "too few clicks to tell" as `results.ts` says them;
   - a CSV export and phone cards.
   - Add the per-keyword read to `server/learnData.mjs` (a new function, e.g. `outcomeByKeyword`) and a route in `server/learnApi.mjs`.
   - Split the rank series by device in `learnData.mjs` (today `:151` filters by `k.device` only when the keyword has one, otherwise it
     mixes both).
5. **One set of windows:** the Change Log's "Result so far" (`src/lib/changelog/result.ts`, `server/changeLog.mjs`) uses the same windows and
   words as the table.
6. **Claude:**
   - a new MCP tool `change_results` (keyword-by-keyword before/after for a note or change id), registered from a new file
     `mcp/tools/changeResults.mjs`;
   - `add_annotation` keeps its shape (add fields only);
   - the standing instructions (`mcp/instructions.mjs`) say: log a note (`add_annotation`, with the keywords and page) whenever Claude
     does work for a client (links built, a page fixed, a GBP post, schema), and read `change_results` when asked "did it work".
   - `test/mcp_instructions_check.mjs` must pass.
7. **Docs:** `docs/RANKLENS-BLUEPRINT.md` (Timeline, the drawer, AI Visibility, Change Log sections).

## Rules
- Only these files are yours:
  - `src/components/charts/*` (new), `src/components/PerformanceChart.tsx`, `src/components/DetailDrawer.tsx` (the chart part),
    `src/components/LogChange.tsx`;
  - `src/views/timeline/*`, `src/views/ai/Overview.tsx` (the chart part), `src/lib/timeline/*`, `src/lib/changelog/*`, `src/lib/work/*`;
  - `server/learnData.mjs`, `server/learnApi.mjs`, `server/changeLog.mjs`;
  - `mcp/tools/annotations.mjs`, `mcp/tools/timeline.mjs`, `mcp/tools/changeResults.mjs` (new), `mcp/instructions.mjs`, `mcp/server.mjs`
    (one register line);
  - their tests and the blueprint.
- **Not yours:**
  - `src/views/rank/*` (session A's), except `PositionChart.tsx` after the PM says A is merged;
  - `server/rankScheduler.mjs`, `src/lib/rank/*`, `src/lib/market/client.ts`.
- No delete feature. Notes are never deleted.
- No new npm package. Keep `test/ui_consistency_check.mjs` with no new allowlist entry. No sideways scroll at 1280, 800, 390.
- You may run your own tests and `node_modules/.bin/tsc -p tsconfig.app.json --noEmit`. The PM runs the full suite, the browser, merges
  and deploys.
- Push to `claude/timeline-notes` (`git push origin HEAD:claude/timeline-notes`), never `main` or `claude/github-repo-push-84767e`.
  `git fetch` + merge `origin/main` before every push.

## Done means
Report to the PM session "RankLens General Builder" with SendMessage:
- the branch and commits, and each change with the test that proves it;
- which charts carry notes;
- a sample "What changed after" table (from a test fixture);
- anything you couldn't check;
- bugs you found outside your files.
