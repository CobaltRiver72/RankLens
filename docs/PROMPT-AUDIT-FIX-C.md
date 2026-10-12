# Prompt: audit fix session C — reports, work, issues, links, money, PR, marketplace, backlinks, portfolio

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder.

---

You are fixing findings from the 2026-10-09 code audit of RankLens. Your area is everything that reaches a client (reports, Did it
work?, issues) and the link and money pages. Three other sessions fix the rest at the same time: **A** (server, data safety, spend,
GSC core), **B** (search, local, rank and import pages), **D** (the MCP).

**Branch:** `claude/audit-fix-c-reports-money`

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
`src/views/` Reports, Portfolio, WhatWorked, WorkPlan, WorkAcross, GamePlan, Issues, Activity, Backlinks, LinkPlan, LinkSpend,
LinkMarketplace, Campaigns, PrReleases, Costs, and the subfolders `reports/`, `work/`, `workplan/`, `issues/`, `timeline/`,
`backlinks/`, `linkplan/`, `marketplace/`, `costs/`. Also `src/lib/` report, reports, work, issues, timeline, placement, pr, links,
linkplan, linkmap, backlinks, marketplace, costs, plus `gameplan.ts`, `annotations.ts`, `activityFormat.ts`, `useBacklinks.ts`.
And `server/reportService.mjs`, `reportStore.mjs`, `reportData.mjs`, `costApi.mjs`.

## Findings to fix, in this order
1. **What reaches a client:**
   - **#46** (re-read the headline at write time, and Approve blocks on unsaved edits), **#47** (`await flushSync()` before a rebuild),
     **#48**, **#49**, **#50**.
   - **#51** (the share link checks the client still exists; earlier Since/Year links can be listed and turned off).
   - **#53**, except Year in review's agency-wide counts: don't change that one. Ask me in your report.
2. **Wrong numbers:** **#13**, **#14**, **#15**, the What Worked and monthly winners items in **#16**, **#52**, **#57**, **#58** (the app
   side; A does `costMeasured.mjs`), **#59**.
3. **Clicks that lose or double data:** **#43**, **#44** (un-star and "Mark all as spam" ask first), and the Link Plan "Add", "Add
   work", "Plan a link" and "New playbook" items in **#45**.
4. **Page items in #60:** Campaigns (footer, and moved work items), and What Worked's Links tab keeping the previous client's page.
