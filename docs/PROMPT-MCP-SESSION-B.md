# Prompt: MCP session B (RankLens repo): backlinks, Marketplace, Link Plan, rankings, citations

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder.

---

You are giving Claude (through the RankLens MCP) the link and ranking work it can't do yet: backlink triage, the Marketplace, the
Link Plan's money side, every keyword's positions in one call, competitor choice, citations, the Action Queue, and server-side
imports. Three other sessions work in this repo at the same time:
- **MCP session A:** clients, Search Console, health, run now, services, reports.
- **Data sessions 1 and 2:** backups, the change timeline, baselines, reports (with their own MCP tools).

Rules for sharing the repo:
- `git fetch` and merge `origin/main` before every push.
- Stay in your own files (list below). If you must change a shared file, keep the change small and say so in your report.
- Every push goes to `main` and `claude/github-repo-push-84767e` (the live site builds from the second).

## Read first, in order
1. `docs/PROMPT-NEW-LAPTOP-2026-10-06.md`: what RankLens is, my rules, how to test and deploy. Binding.
2. `docs/memory/*.md`: my standing rules (Hostinger gotchas, deploys, no disavow ever, no unasked follow-ups).
3. **`docs/MCP-PARITY-PLAN.md`: the plan and my decisions.** You build **§6, §7, §8, §9, then §12** (§12 last: it is the
   largest and the least urgent). §0 is done. If the plan must change, change the file and tell me. Never change only the code.
4. How the MCP is built: `mcp/server.mjs` (registration), `mcp/toolkit.mjs` (`guarded`, `PROJECT`, `DRY_RUN`, `EVIDENCE`,
   `writeReport`), `mcp/vaultWrite.mjs` (`readTables` / `writeTables`: read → compute → patch, 412 retry, dry runs),
   `mcp/vaultSource.mjs` (`authedFetch` for server routes), `mcp/anchors.mjs`, `mcp/engine.mjs` (backlink reconcile). Copy the
   patterns of `mcp/tools/marketplace.mjs` (vault writes, dry runs) and its tests in `test/mcp_write_check.mjs`.
5. The app code for each feature you expose, so the MCP does exactly what the app does: `src/views/Backlinks.tsx`,
   `src/views/backlinks/*` (Domains, Spam, AllLinks filters `filterFields.ts`, Compare, Sources, `SourceGapRow.tsx`,
   `ActionQueue.tsx`), `src/components/VerdictButton.tsx`, `src/views/LinkMarketplace.tsx`, `src/views/marketplace/*`,
   `src/views/LinkPlan.tsx`, `src/views/linkplan/*`, `src/views/LinkSpend.tsx`, `src/views/RankTracker.tsx`,
   `src/views/rank/TrackedPanel.tsx`, `src/views/competitors/CompetitorList.tsx`.

## Your files
- New MCP tool files only: `mcp/tools/backlinkTriage.mjs`, `vendors.mjs`, `linkSpend.mjs`, `rankTable.mjs`, `citations.mjs`,
  `actionQueue.mjs`, `imports.mjs`. One line each in `mcp/server.mjs` to register them.
- Small, compatible extensions to existing tools are yours when the plan asks for them: new optional filters on
  `list_backlinks` / `refdomain_summary` (in `mcp/server.mjs`), positions on `list_tracked_keywords` and the extras on
  `rank_movers` / `set_rank_schedule` (in `mcp/tools/rank.mjs`), fields on `list_vendors` / `link_plan` (in
  `mcp/tools/marketplace.mjs`). Never remove or rename a field: Claude Desktop and LinkMap read them.
- Their tests: `test/mcp_backlink_triage_check.mjs`, `test/mcp_vendors_check.mjs`, `test/mcp_rank_table_check.mjs`,
  `test/mcp_citations_check.mjs`, `test/mcp_imports_check.mjs`.
- A server route only where the plan needs one that doesn't exist. Say which in your report.
- **Not yours:** `src/views/*` (no UI work in this job), the report and backup files, and anything session A lists.

## The rules every new tool follows
- **Reads** say where each number comes from and its date. Large lists are paged (`cursor`, `limit`).
- **Writes:**
  - `dryRun` (the exact before → after, nothing written);
  - `createdBy` / `updatedBy: "claude"`;
  - `evidence` where it makes sense;
  - `dedupeKey` for anything that creates a row;
  - writes go through `writeTables` (412 retry) or the server's own route;
  - each write shows in `list_activity`.
- **Never a hard delete.** Archive, cancel or "remove from the list" only.
- **Domain spam / clean marks** (my decision, in the plan):
  - a dry run first;
  - `confirm: true` to apply;
  - the result lists every client the domain appears in (a mark applies to all of them);
  - `evidence` required;
  - an undo.
- **No disavow, in any form:** no disavow kinds in the Action Queue tools, no disavow file, no disavow wording.
- **Rank table** (§8): one call returns every tracked keyword of a client with its positions, from the stored checks. It never
  runs a check.
- **Imports** (§12): only free routes. A pull from a paid API keeps its existing preview + `confirm`.

## Order and proof
1. §6, §7, §8, §9, then §12.
2. Each tool gets a test on throwaway data (never the live vault): a dry run writes nothing, a write lands with createdBy
   "claude", a bad input is refused, a spam mark without confirm writes nothing and lists the clients.
3. After each section:
   - run the full test suite (`node test/*.mjs` and the `tsx` .ts tests) and `node_modules/.bin/tsc -p tsconfig.app.json --noEmit`;
   - regenerate `docs/MCP-TOOLS.md` (`node mcp/list-tools.mjs > docs/MCP-TOOLS.md`; if session A pushed first, regenerate after
     the merge, never hand-merge that file);
   - push both branches and confirm `/healthz`;
   - mark the section BUILT in `docs/MCP-PARITY-PLAN.md`.
4. **Live testing is the PM's job, not yours.** Don't call the live MCP on real clients. After each push, end with a short report
   I can paste to the PM: the tools added (name + one line), the commit, and anything you weren't sure about.
5. Tell me in a few plain lines what Claude can now do. No "still open" lists.
