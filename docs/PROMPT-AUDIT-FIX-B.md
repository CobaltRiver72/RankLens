# Prompt: audit fix session B — Today's Focus, search, local, competitors, imports, client, rank/SERP/AI/grid pages

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder.

---

You are fixing findings from the 2026-10-09 code audit of RankLens. Your area is the search, local, competitor, import, client and
tracking pages. Three other sessions fix the rest at the same time: **A** (server, data safety, spend, GSC core), **C** (reports,
work, links, money pages), **D** (the MCP).

**Branch:** `claude/audit-fix-b-pages`

## Already fixed (read first, 2026-10-12)
About 25 findings were fixed on 2026-10-09 by the Bug Fixer session and are live (commit `b9131db`). Among them:
- 1–4, 9, 10, 12, 13, 16–19, 23–26, 36, 38, 41, 42;
- the import duplicates;
- the Costs partial month.

The numbering in the audit doc repeats across its passes, so don't trust the list: **check every finding against the current code
first, and skip it when it's already fixed.** In your report, list what you skipped as already fixed.

## Rules (binding)
- Read `docs/PROMPT-NEW-LAPTOP-2026-10-06.md` and `docs/memory/*.md` first: my standing rules.
- The findings are in **`docs/PAGE-AUDIT-2026-10-09.md`**, numbered 1–67. Each one gives file:line, the failure and a suggested fix.
  Read the finding, then **read the code yourself before changing anything**. Line numbers may have moved.
- **Confirmed** findings: fix them. **Likely** findings: check them first. If one isn't real, don't change anything and say so in your report.
- Make the smallest fix that solves the problem. Don't refactor, rename or restyle. Match the comment style and idiom of the code around it.
- **Laptop rule:** write code (and a small test file where one is cheap to write), commit, and push to **your own branch** (name below).
  Never push to `main` or `claude/github-repo-push-84767e`. **Don't run** the test suite, tsc, a dev server or a browser. I test, merge and deploy.
- Before pushing, `git fetch` and rebase your branch on `origin/main`.
- **Stay in your files** (list below). Three other fix sessions are running in parallel on the other files. If a fix needs a file
  that isn't yours, don't touch it: put it in your report as "needs session X".
- Commit in small groups, with the finding numbers in each message, e.g. `Fix #17 #18: back off after failed paid checks`.
- No hard deletes of user data anywhere. Anything that spends money keeps its confirm and spend guard.
- **GSC:** only I connect Google. Don't add anything that connects, tracks or syncs a property on its own.

## Report when done
A short list, one line per finding: **fixed** (commit), **not real** (why), **needs session X**, or **skipped** (why).
Then a list of behaviour changes I should check when I test. No other suggestions or "still open" lists.

## Your files
`src/views/` TodaysFocus, Keywords, Pages, PageKeywords, Cannibalisation, Locations, Competitors, Imports, Client, Schema,
RankTracker, SerpTracker, AiVisibility, columns.tsx, and the subfolders `competitors/`, `local/`, `client/`, `schema/`, `rank/`,
`serp/`, `ai/`. Also `src/lib/` engine, rank, serp, ai, grid, gbp, local, geo, client, import, worker, schema, volumes, market,
area, filters, plus `useData.ts`, `exclude.ts`, `rules.ts`, `projectDomain.ts`, `gsc/clientSearchData.ts`. And `src/components/`
KpiCard, PerformanceChart, SiteIntegrityCard, GscConnect, PropertyPicker, LocalPlacesDialog, DataTable, PageKeywordsGsc.
`src/lib/integrity/*`.

## Findings to fix, in this order
1. **Data that a click can wipe or double:** **#36** (Local chip wipes the city list), **#38** (import duplicates, no domain check,
   size cap and Cancel), **#40** (property picker saves on Sync, warns on a domain mismatch), **#41** (one editable Domain field that
   writes `project.domain`; validate Website; show save errors), **#42** (What changed start date: read-only with a link to Client,
   or the same confirm and max), **#45** (only the Local cell "Add to Work Plan", "Log as a Google update" and "Load sample data").
2. **Wrong numbers:** **#11** (app side: KPI totals and the report summary in `clientSearchData.ts` subtract excluded pages),
   **#12**, **#54**, **#55** (page side: Compare-with lists only same-shape older scans; `grid/metrics.ts`; sister-branch match uses
   the listing id when known. A does the server side), **#56** (page side: a new prompt id when the wording changes; the
   unsaved-edits guard), **#39**.
3. **Today's Focus:** **#2**, **#3**, **#4**. For **#1**, show "Couldn't load — Retry" when `useRows` returns an error (A adds the
   error state). If A's change isn't on `origin/main` yet, write the page side against the shape described in #1 and say so.
4. **Page items in #16 and #60:**
   - From #16: the Avg. position change shown as a percentage and the sparkline drawing a 0.
   - From #60: position sort; "All snapshots" for live clients; Page Keywords loading and client-switch; Local "Open in Keywords";
     Local demand exclusions and place-lookup failure; fixed car-detailing categories; radius widening marks shops new; CSV
     placeholder numbers; subdomain matching differing between Rank and SERP; SERP "No checks yet".
   - Also the rank items in #13 and #45 that sit in your files, and the brand-terms `[]` handling in `clientSearchData.ts:33` (#67).
   - **Not yours:** search carry-over (#60) is A's; Campaigns and What Worked are C's.
