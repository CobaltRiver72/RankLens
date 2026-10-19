# Prompt: GA-2 After the click (Google Analytics in RankLens)

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder. Start it only after the PM says GA-1 is
merged and live. GA-3 runs at the same time in other files.

---

You are putting Google Analytics numbers into the screens that already answer "is the SEO work bringing customers": Pages, the
Search Console drawer, Today's Focus, Portfolio, Reports, Did it work / What worked / Change Log, Cannibalisation, the Plan a link
target picker and Issues. GA-1 built the store, the API and the shared rules; **GA-3** works at the same time on Business Profile, AI,
backlinks, Local and tracking health.

## Read first, in order
1. `docs/PROMPT-NEW-LAPTOP-2026-10-06.md` and `docs/memory/*.md`. Binding.
2. **`docs/GA4-PLAN.md`**, all of it, and **its appendix (the API contract)**. You build F5 (showing the alerts), F6–F14, your part
   of §8 (`mcp/tools/ga4Funnel.mjs`), §9, §12, §13 (your tests).
3. `docs/DESIGN-SYSTEM.md` and `test/ui_consistency_check.mjs`.
4. `src/lib/ga4/*` (the shared rules and `useGa4`), then each screen you change and the hooks it reads (`src/lib/useData.ts`,
   `src/lib/gsc/live.ts`). For reports: `src/lib/report/snapshot.ts`, `src/lib/report/monthly.ts`, `server/reportService.mjs`
   (`baselineTick`), `server/reportStore.mjs` (frozen baselines and monthly summaries), `mcp/tools/clientReport.mjs`,
   `mcp/tools/reportSnapshot.mjs`.

## Rules
- Laptop: write code and tests; run only your own new test files, one at a time. No full suite, no tsc, no vite, no browser.
- Branch **`claude/ga4-screens`**. `git fetch` + merge `origin/main` before every push. Only your files (plan §11).
- **A client without Analytics looks exactly as it does today** (plan §9, §12). Analytics columns and cards are absent, not empty.
- Numbers come only from `src/lib/ga4/numbers.ts` and `leads.ts`, through the API: never a second formula.
- Frozen baselines and monthly summaries are never rewritten: GA4 joins **new** ones (add fields only), and an old one without GA4
  still reads (`src/lib/report/snapshot.ts` versioning).
- If you need a new read route, put it in **`server/ga4ApiScreens.mjs`** (GA-1 created it as a mounted stub; you fill it) and add it to the appendix.
- The 14 LinkMap-frozen MCP tools are not touched.

## Build, in this order (each one finished, with its test, before the next)
1. **Pages (F6):** Visits, Stayed %, Leads, Lead rate columns (Visits and Leads shown; the others behind Columns), phone cards too,
   sorted by any of them. One request for the screen.
2. **Search Console drawer (F7):** for a keyword or page, "After the click": the funnel impressions → clicks → visits → leads, with
   the period and "approx." when flagged. For a keyword, visits and leads come through its ranking pages (say so in a hover).
3. **Today's Focus (F8, F12, F5):** a "Leads from Google" card (this period vs the one before, the top pages), the
   "Clicks but no leads" list, and the Analytics alerts in the existing alert area, worded plainly.
4. **Portfolio (F9, F5):** a Leads column (with the trend) and the alerts, worst first.
5. **Reports (F10):** client report sections for visits and leads from Google; the baseline and the monthly summary carry GA4 when the
   client has it; the "since" view compares start vs now.
6. **Did it work / What worked / Change Log (F11):** before/after visits and leads on the changed page (same windows the rankings use).
7. **Cannibalisation (F13)** and **Plan a link target picker (F14):** leads per page beside each choice.
8. **Issues (F12):** the "Clicks but no leads" issue kind, created only by a button press or Claude after the owner's yes, never by
   itself.
9. **Claude's tools** `mcp/tools/ga4Funnel.mjs` (plan §8), registered with one line in `mcp/server.mjs`.

## Bugs along the way
For every screen you touch, sweep it before and after your change: client switch mid-load (no other client's numbers), every period
in the picker, no data, a client without GSC, phone width, the empty and error states, numbers that disagree between two screens.
Write what you find in plan §15; fix what's in your files; report the rest to me.

## Done means (report to the PM session "RankLens General Builder" with SendMessage, and push the branch)
- Branch and commits; each feature and the test that proves it; what you couldn't check here (the PM checks it in the browser).
- Screens you think need the PM's eye at 1280, 800 and 390 px.
- Bugs found and fixed, and bugs reported.
