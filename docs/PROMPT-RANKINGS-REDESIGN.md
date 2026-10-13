# Prompt: RankLens session: the SERP Tracker and SERP Explorer redesign

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder (use a worktree). Name it **RD-RL**.

---

You are redesigning two RankLens pages and renaming them, from `docs/RANKINGS-REDESIGN.md`:
- Rank Tracker becomes **SERP Tracker**;
- the old SERP Tracker becomes **SERP Explorer**.

- **Read first:**
  - `docs/PROMPT-NEW-LAPTOP-2026-10-06.md`;
  - `docs/memory/*.md`;
  - `docs/RANKINGS-REDESIGN.md` (the brief);
  - then the code as it is today.
- **Your files:**
  - `src/views/RankTracker.tsx` and `src/views/rank/*`;
  - `src/views/SerpTracker.tsx` and `src/views/serp/*`;
  - the labels in `src/components/layout/Sidebar.tsx` and the command menu;
  - new files under those folders.
- **Reuse, don't rewrite:**
  - `CheckAgain` (`src/views/serp/CheckAgain.tsx`, built 2026-10-13);
  - the balance and cost helpers (`src/lib/serp/balance.ts`);
  - the detail sheet with its position history (`SerpDetailSheet.tsx`);
  - `CompetitorsSheet`, `WhatItTakes`, `BacklinkGap`, `MapCompetitors`;
  - `TrackedSerpPanel` / `RunPanel` logic (merge their UI into one "Check now" form; keep their estimate → confirm → run code
    paths);
  - `LinkmapChecks`.
- **Keep:**
  - the view keys `ranktracker` and `serp`, deep links, MCP tools and API routes (labels change, not keys);
  - every number and control (moved is fine);
  - every paid action behind its estimate and second click.
- **This machine is shared:** don't run the test suite, tsc, a dev server or a browser.
  - Keep the existing tests passing in your head: read the tests that touch these views (grep `test/` for the component names)
    and update their text expectations where labels change.
  - Commit, `git fetch` + merge `origin/main`, and push the branch **`claude/rankings-redesign`**.
  - The PM checks it in a browser at 1280, 800 and 375 px, then deploys.
- End by sending a short report with SendMessage to "RankLens General Builder":
  - what moved where;
  - anything you changed from the brief;
  - the commit.
