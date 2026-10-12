# Prompt: RankLens session: the competitor backlink gap (Part B)

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder (use a worktree). Name it **COMP-B-RL**.

---

You are building Part B of `docs/COMP-GAP-PLAN.md` in RankLens: the competitor backlink gap (anchor ratio, dofollow ratio,
page spread, link weight, the gap per keyword).
- **Read first:**
  - `docs/PROMPT-NEW-LAPTOP-2026-10-06.md`;
  - `docs/memory/*.md`;
  - `docs/COMP-GAP-PLAN.md`;
  - `docs/COMPETITOR-PLAN.md` Phases 2–3 and "What it takes";
  - `docs/LINKMAP-API-CONTRACT.md` §1–§3 and §13.3.
- **Your files:**
  - new `src/lib/market/linkWeight.ts` and `src/lib/market/backlinkGap.ts` (pure);
  - the "Backlink gap" block in `src/views/rank/CompetitorsSheet.tsx`;
  - the page spread and weight columns in `src/views/backlinks/Compare.tsx`;
  - a new MCP read `backlink_gap` (in `mcp/tools/competitorBacklinks.mjs`);
  - the route `GET /api/v1/clients/:id/competitors/compare?keyword=` (next to §13.3 in `server/v1MoreReads.mjs`), with exactly
    the field names of contract §14.1;
  - the receiving route `POST /api/v1/clients/:id/competitors/internal` (§14.2) and its table in `server/marketStore.mjs`;
  - contract §14.1–§14.2: mark anything you change as **[RankLens build]**.
- **Reuse, don't copy:**
  - `store.competitorLinks` / `competitorDomains` (`server/marketStore.mjs`);
  - the spam rules (`spamReasons`, `src/lib/market/spam.ts`);
  - the anchor classes (`src/lib/backlinks/anchors.ts`, `src/lib/market/competitorAnchors.ts`);
  - `linkGap` (`src/lib/market/linkGap.ts`);
  - `whatItTakes.ts` for the ranking page per keyword.

  The client's own links come from the vault, as `anchor_compare` reads them.
- **Rules:**
  - No paid call. Read only what is stored.
  - The weight is External Authority v0 (contract §14.1 and LinkMap's method 6.6), `weightVersion: "ea-v0"`. Its factors are
    constants in one place, and every number can show its inputs.
  - Anchor classes: use RankLens's rule unless the contract §14.1 says LinkMap's rule won.
  - Spam and lost links count 0. `pageRank` / `placement` null = "not judged", never 0.
  - LinkMap-visible text goes through `server/lmGuard.mjs`.
  - Phones: cards, no sideways scroll.
  - Nothing deleted.
- **This machine is shared:** don't run the test suite, tsc, a dev server or a browser. Write the code and tests:
  - a pure test for the weight and the gap;
  - a route test (copy `test/linkmap_reads_check.mjs`'s server part);
  - an MCP test.

  Then:
  - regenerate `docs/MCP-TOOLS.md` with `node mcp/list-tools.mjs > docs/MCP-TOOLS.md`;
  - commit;
  - `git fetch` + merge `origin/main`;
  - push the branch **`claude/comp-gap-backlinks`**.

  The PM tests and deploys.
- End with a short report: what was built, the commit, anything you changed from the plan.
