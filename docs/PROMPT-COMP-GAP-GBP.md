# Prompt: RankLens session: the business profile gap (Part G)

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder (use a worktree). Name it **COMP-G-RL**.

---

You are building Part G of `docs/COMP-GAP-PLAN.md` in RankLens: 5 map-pack competitors per main keyword, their business
profiles read, and the gap (categories, services, attributes, reviews, photos, posts) for Jev to decide on.
- **Read first:**
  - `docs/PROMPT-NEW-LAPTOP-2026-10-06.md`;
  - `docs/memory/*.md`;
  - `docs/COMP-GAP-PLAN.md`;
  - `docs/LOCAL-AND-AI-PLAN.md` (phase L1);
  - `docs/LINKMAP-API-CONTRACT.md` §1–§3.
- **Your files:**
  - `mapCompetitors` on the tracked keyword (`src/lib/rank/types.ts`, optional field only);
  - the "Use the top 5 in the map pack" button in `src/views/rank/CompetitorsSheet.tsx`, next to the organic one (keep it
    small: Part B also adds a block to that file, so put yours in its own component);
  - business selection in `server/gbpTracker.mjs` and `src/lib/gbp/compare.ts` / `tracking.ts`;
  - new `src/lib/gbp/gap.ts` (pure);
  - a per-keyword "Gap" view in `src/views/competitors/BusinessProfiles.tsx`;
  - MCP: `topMaps5` in `suggest_competitors`, new `set_keyword_map_competitors` (dryRun first) and `gbp_gap`;
  - the route `GET /api/v1/clients/:id/gbp/gap?keyword=` (in `server/v1MoreReads.mjs`, next to §13.2);
  - the job kind `gbp_decide` (contract §14.3): queued in `server/lmQueue.mjs` when a money keyword's gap changes, with its payload
    check, and its result turned into Decisions cards marked owner only (`src/lib/linkmap/decisions.ts`); a result with
    `decisions: []` and `jev: "not_run"` is accepted and shown as "Jev hasn't decided", with an "Ask Jev again" button that queues it again (§14.3);
  - contract §14.3: mark anything you change as **[RankLens build]**.
- **Rules:**
  - "Main keyword" = `tier: "money"`.
  - The owner picks: RankLens suggests, never chooses.
  - GBP tracking stays off until the owner switches it on.
  - The chosen map competitors of money keywords are read first. Each business is read once.
  - `MAX_BUSINESSES` 25, and the switch shows the new monthly cost before its second click.
  - Every read goes through the spend guard, as now.
  - **Services:** check whether DataForSEO's business info returns them before filling `GbpProfile.services`. If it doesn't,
    say so in your report.
  - Gap lines are evidence (which businesses, read on which day), never decisions: Jev decides, the owner changes the profile.
    RankLens never writes to a profile.
  - LinkMap-visible text goes through `server/lmGuard.mjs`.
  - Phones: cards.
  - Nothing deleted.
- **This machine is shared:** don't run the test suite, tsc, a dev server or a browser. Write the code and tests:
  - a pure test for the gap and the selection;
  - a route test (copy `test/linkmap_reads_check.mjs`'s server part);
  - an MCP test.

  Then:
  - regenerate `docs/MCP-TOOLS.md` with `node mcp/list-tools.mjs > docs/MCP-TOOLS.md`;
  - commit;
  - `git fetch` + merge `origin/main`;
  - push the branch **`claude/comp-gap-gbp`**.

  The PM tests and deploys.
- End with a short report: what was built, the commit, what DataForSEO gives for services, anything you changed from the plan.
