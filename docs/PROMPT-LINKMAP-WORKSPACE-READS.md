# Prompt: RankLens session: the Planning workspace routes (contract §15)

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder (use a worktree). Name it **WS-RL**.

---

You are building `docs/LINKMAP-API-CONTRACT.md` §15 in RankLens: what LinkMap's Planning workspace needs.
- **Read first:**
  - `docs/PROMPT-NEW-LAPTOP-2026-10-06.md`;
  - `docs/memory/*.md`;
  - the contract §1–§3, §13 and §14 (as built), and §15.
- **Build in this order:** 15.5, 15.2, 15.4, 15.1, then 15.3.
- **Reuse:**
  - the v1 routes in `server/v1Read.mjs` / `server/v1MoreReads.mjs` (token, scopes, envelope, `pageOf` paging, `lmGuard`);
  - the queue in `server/lmQueue.mjs`;
  - the schedulers' own state (`server/rankScheduler.mjs`, `gbpTracker.mjs`, `aiScheduler.mjs`, `pageWatch`, `urlInspection.mjs`,
    the report and pull schedules);
  - the SERP check in `src/lib/serp/serpCheck.ts`;
  - the change timeline (`src/lib/timeline/events.ts`, `server/learnData.mjs`) and "Did it work?" (`mcp/tools/workResults.mjs`,
    `change_outcome`).
- **15.1:**
  - Keep the People Also Ask questions and the featured snippet's url, title and text in the trimmed SERP items. Old checks stay
    as they are.
  - The requests list lives in the market store.
  - The owner's "Run" goes through the existing estimate → confirm path and the spend guard. LinkMap never triggers a paid call.
  - Add the requests list to SERP Tracker, with the total price and one Run button.
- **15.2:** `plannedPlacement` is an optional field on the Link Plan item. Show it in the Link Plan editor; `update_link_plan_item`
  takes it.
- **15.3:** revisions are a new table or vault table, never overwriting `placementKit.copyText`. "Use LinkMap's edit" sits in the
  kit, and the old text stays.
- **15.4:** patches are kept in a server store that is backed up like the others (`docs/DATA-PLAN.md`). Each becomes a timeline
  event, and "Did it work?" measures it.
- **Rules:**
  - no paid call without the owner;
  - every LinkMap-visible text goes through `server/lmGuard.mjs`;
  - nothing deleted;
  - phones: no sideways scroll.
- **This machine is shared:** don't run the test suite, tsc, a dev server or a browser.
  - Write the code and a test per route (copy `test/competitors_compare_check.mjs`'s server part) and one MCP test.
  - Regenerate `docs/MCP-TOOLS.md` with `node mcp/list-tools.mjs > docs/MCP-TOOLS.md`.
  - Commit, `git fetch` + merge `origin/main`, and push the branch **`claude/linkmap-workspace`**.
- If something in §15 doesn't fit, change §15, mark it **[RankLens build]**, and say so.
- End by sending a short report with SendMessage to "RankLens General Builder": each route (one line), the commit, and what you
  changed in §15.
