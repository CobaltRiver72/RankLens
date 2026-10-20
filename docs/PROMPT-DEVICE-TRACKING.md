# Prompt: session A, computer and phone rankings (RankLens)

Started by the PM session ("RankLens General Builder") on 2026-10-20. Session B (timeline notes and before/after) runs at the same time in
other files; session C (the Keyword page) starts after A and B are merged.

## What Kalraj asked
"Check the Desktop and Mobile rankings and tracking as well." Today each tracked keyword is checked on ONE device (the keyword's own, else
`project.rankSchedule.device`, else desktop). "Both" exists only in SERP Explorer's one-off Check now, for typed keywords. SERP Tracker
never shows the two side by side, and the keyword chart draws computer and phone points on one line.

## Build
1. **The device choice, Computer / Phone / Both:**
   - client default in SERP Tracker → Tracking setup (today the app has no control for it: `TrackingSetup.tsx` only carries the stored
     value over);
   - per keyword in its Location box (`src/views/rank/KeywordLocation.tsx`).
   - Store "both" as `device: "both"` on `RankSchedule` and `TrackedKeyword` (or an equivalent you document).
   - `effectiveSchedule` (`src/lib/rank/schedule.ts`) returns the list of devices.
   - `monthlyCost` counts each device (Both = twice).
   - The cost before → after is shown before anything is saved, as Tracking setup already does for the depth.
2. **The scheduler** (`server/rankScheduler.mjs` `dueOf`, `dueList`):
   - a keyword on Both is due once per device, each with its own last-checked key (the keys already carry the device);
   - Maps (`mapsSchedule.ts`) and Local Finder (`finderSchedule.ts`) follow the same device list;
   - the spend guard and the run's expected cost count both.
3. **SERP Tracker** (`src/views/rank/TrackedPanel.tsx`): when any keyword is on Both, the Google column becomes **Computer** and **Phone**
   (each with its move, and "not found" as today), with a sort by the gap between them. Keep phone cards and the column picker. A keyword
   on one device shows as today. `checkFor()` (`src/lib/market/client.ts`) gains a per-device read; `latestChecks` already returns one
   newest check per keyword + location + device.
4. **The keyword chart** (`src/views/rank/PositionChart.tsx` + `CompetitorsSheet.tsx`): one line per device (Computer, Phone, with a legend),
   never mixed points. `competitorPositions()` passes the device (`/api/market/positions` already takes one). Search Console's line stays as is.
5. **Bugs to fix on the way** (each mixes devices or ignores the client's device):
   - `src/views/serp/CheckNow.tsx:306` uses `k.device ?? "desktop"` and skips `project.rankSchedule.device`;
   - MCP `run_serp_check` (`mcp/tools/rank.mjs`) does the same;
   - the MCP `rankTable.mjs` copy of `checkFor` must match the app's.
6. **Claude's tools:**
   - `set_rank_schedule` and `update_tracked_keyword` take `"both"`;
   - `run_serp_check` keeps its device override (and accepts "both");
   - `list_tracked_keywords` is FROZEN for LinkMap: add fields only (e.g. `positionByDevice: { desktop, mobile }`), never change `device`'s
     existing values for keywords that aren't on Both. If a keyword on Both would change `device`'s type, keep `device` as the first
     device and add `devices: [...]`.
   - `rank_history` already filters by device.
7. **Docs:** `docs/RANKLENS-BLUEPRINT.md` (SERP Tracker and Tracking setup sections), `docs/SWITCHES.md` (the cost line).

## Rules
- Only these files are yours: `src/lib/rank/schedule.ts`, `mapsSchedule.ts`, `finderSchedule.ts`, `src/lib/rank/types.ts` (the device
  type), `src/lib/market/client.ts`, `server/rankScheduler.mjs`, `src/views/rank/TrackingSetup.tsx`, `KeywordLocation.tsx`, `TrackedPanel.tsx`,
  `PositionChart.tsx`, `CompetitorsSheet.tsx` (the chart part only), `src/views/serp/CheckNow.tsx`, `mcp/tools/rank.mjs`, `mcp/tools/rankTable.mjs`,
  `mcp/tools/competitors.mjs` (`set_rank_schedule`), their tests, and the two docs.
- **Not yours:**
  - `server/learnData.mjs`, the Timeline, the Change Log, annotations and chart note markers belong to session B;
  - B adds note markers to `PositionChart.tsx` only after you are merged.
- Anything that spends: only a dry run or a fake DataForSEO in tests. Never run a paid check.
- No new npm package. Keep `test/ui_consistency_check.mjs` with no new allowlist entry. Phone width: no sideways scroll at 1280, 800, 390.
- You may run your own tests and `node_modules/.bin/tsc -p tsconfig.app.json --noEmit`. The PM runs the full suite, the browser, merges
  and deploys.
- Push to the branch `claude/device-tracking` (`git push origin HEAD:claude/device-tracking`), never `main` or
  `claude/github-repo-push-84767e`. `git fetch` + merge `origin/main` before every push.

## Done means
Report to the PM session "RankLens General Builder" with SendMessage:
- the branch and commits, and each change with the test that proves it;
- Precision's cost before → after with Both (today: $0.37 a month for Google, $0.18 for Maps);
- anything you couldn't check;
- bugs you found outside your files.
