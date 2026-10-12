# Prompt: audit fix session A — server, data safety, spend, GSC core

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder.

---

You are fixing findings from the 2026-10-09 code audit of RankLens. Your area is the server, data safety, paid-API spend and the
Search Console core. Three other sessions fix the rest at the same time: **B** (search, local, rank and import pages),
**C** (reports, work, links, money pages), **D** (the MCP).

**Branch:** `claude/audit-fix-a-server`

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
`server/*` (except `reportService.mjs`, `reportStore.mjs`, `reportData.mjs`, which are C's), `companion/*`, `src/lib/gsc/*`
(except `clientSearchData.ts`, which is B's), `src/lib/vault.ts`, `src/lib/projects.ts`, `src/lib/projectPurge.ts`,
`src/store/appState.tsx`, `docs/SWITCHES.md`.

## Findings to fix, in this order
1. **Wrong numbers every day:** **#9** ("last N days" ends at today: end it at the last settled day and anchor the compare period to it,
   then make the 3- vs 4-day lag agree, from #16), **#1** (`useRows` errors shown as "no data": return an error state and retry once.
   The page side of the message is B's, so expose `error` and keep the current return shape working), **#10** (GSC ingest
   de-dupe; the finalising day is fetched on its own).
2. **Money:** **#17**, **#18**, **#19**, **#20**, **#21** (also count paid-but-cancelled links in `costMeasured.mjs:130`, from #58,
   and fix the SWITCHES.md line), **#22**.
3. **Data loss:** **#23** (trash sweep only after a fresh vault pull; the server refuses to archive unless its own copy is past purge),
   **#24**, **#25**, **#26**, **#27** (use the same `projectChildren()` scan), **#29**, **#37** (keep file-import GSC rows out of the
   vault, like `rankFact`; make sure an existing vault that already holds them still loads), **#30**.
   **#28** (unsaved local row overwrites Claude's change): at minimum, log "overwrote Claude's change". Only merge field by field if
   it's small and safe; say which you did.
4. **Server reliability:** **#31**, **#32**, **#33**, **#7** (count uncaught exceptions, show the count on `/healthz`, exit after 5 in
   10 minutes).
5. **Security lows:** **#34**, **#35**.
6. **Server halves of B's findings** (B does the page side):
   - **#55:** in `gridScanner.mjs`, a point with zero Maps items becomes `suspect`. In `marketApi.mjs`, "previous scan" only matches a
     scan with the same center, size, spacing and device.
   - **#56:** in `aiProviders.mjs`/`aiScheduler.mjs`, an empty or unreadable answer is stored as "no answer" and left out of the rates.
7. **#60, one part:** Keywords/Pages search and preset carry over to the next client (`appState.tsx:100`). Store them per client.

**Leave alone:** #5, #6 and #8 (known trade-offs).
