# Prompt: RankLens session: the reads LinkMap asked for (contract §13)

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder (use a worktree).

---

You are building `docs/LINKMAP-API-CONTRACT.md` §13 in RankLens: seven reads LinkMap asked for.
- **Read first:**
  - `docs/PROMPT-NEW-LAPTOP-2026-10-06.md`;
  - `docs/memory/*.md`;
  - the contract §1–§3 (auth, envelope, read API), §8 (decisions), §9 (AI) and §13.
- **Build in this order:** 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, then 13.7.
  13.7 calls Google's URL Inspection API on the existing Search Console connection (`companion/gsc.mjs`, `server/gscApi.mjs`):
  - read-only;
  - paced;
  - at most 2,000 a day per property;
  - only for clients already connected (never connect anything: only the owner does that);
  - results stored in a new table of the GSC store, kept for good.
- **Reuse:** the routes sit in `server/v1Api.mjs` beside the others (the token, scopes, envelope and paging are there). Reuse the logic
  behind the MCP tools:
  - `mcp/tools/workResults.mjs`;
  - the GBP reviews in `server/marketStore.mjs`;
  - `link_gap` / `competitor_backlinks`;
  - `server/aiApi.mjs` `v1Payload`;
  - `src/lib/linkmap/decisions.ts`.

  Move shared logic into `src/lib/` when a route and a tool need the same thing; never copy it.
- **Rules:**
  - no paid call;
  - every LinkMap-visible text goes through `server/lmGuard.mjs`;
  - nothing deleted.
- **This machine is shared:** don't run the test suite, tsc, a dev server or a browser. Write the code and a test per route (copy
  `test/issues_findings_check.mjs`'s server part), commit, `git fetch` + merge `origin/main`, and push the branch
  **`claude/linkmap-reads`**. The PM tests, deploys and tells LinkMap.
- If something in §13 doesn't fit, change §13 in the contract, mark what changed, and say so in your report.
- End with a short report: each read built (route + one line), the commit, anything you changed in §13.
