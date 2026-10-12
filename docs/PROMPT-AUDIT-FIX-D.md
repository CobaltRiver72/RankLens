# Prompt: audit fix session D — MCP gives the same answers as the app

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder.

---

You are fixing findings from the 2026-10-09 code audit of RankLens. Your area is the MCP (`mcp/`): wherever it answers differently
from the app, the app is right and the MCP follows it. Three other sessions fix the rest at the same time: **A** (server, data
safety, spend, GSC core), **B** (search, local, rank and import pages), **C** (reports, work, links, money pages).

**Branch:** `claude/audit-fix-d-mcp`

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
`mcp/*` only. Import app logic from `src/lib/...` the way other tools already do. Don't edit `src/` or `server/`: if the app or
server must change, report it as "needs session A/B/C".

## Findings to fix, in this order
1. **#61:** delete the `computeOpp` copy in `mcp/engine.mjs` and use `src/lib/engine/opportunities.ts` (scaling, reachable rule,
   position guard, preset sorts).
2. **#62:** `create_project`/`update_project`/`get_project` use `startPatch(day)` and `startedDay(p)`.
3. **#63:** `dryRun` is honoured on the "off" path of all five switches, and **#67**'s missing `updatedBy: "claude"` on those
   writes.
4. **#64:** `site_integrity` doesn't apply exclusions; reuse the app's vocabulary and URL-key helpers.
5. **#65**, **#66**.
6. **#11, MCP side:** `summary`, the baseline's search numbers (`reportSnapshot.mjs:71`) and `clientReport.mjs:75` subtract
   excluded pages the same way B does in the app. If B's helper isn't on `origin/main` yet, write the same rule locally and say so.
7. **Everything else in #67.** For trashed clients, add one guard in `toolkit.mjs` `resolveProject` for write and spend tools, and
   filter them out of "all". The server's `placementMonitor.mjs` `targetsOf` is A's: report it.
