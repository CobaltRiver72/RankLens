# Prompt: Data session 2 (RankLens repo): Baselines and reports

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder.

---

You are building the second half of RankLens's data plan:
- each client's starting point, locked;
- a frozen summary every month;
- the reports that show a client or the CEO where they started and where they are now.

**Data session 1** works in this repo at the same time, on backups, the change timeline and "what moved rankings".
- `git fetch` and merge `origin/main` before every push.
- Stay in your own files (list below). Tell me if you change behaviour in code session 1 owns.

## Read first, in order
1. `docs/PROMPT-NEW-LAPTOP-2026-10-06.md`: what RankLens is, my rules, how to test and deploy. Binding.
2. `docs/memory/*.md`: my standing rules (Hostinger gotchas, deploys, no unasked follow-ups, the agency name never in client
   content).
3. **`docs/DATA-PLAN.md`: the plan.** You build **Phase 2 (§5.2 and the "Since we started" report in §6), then Phase 5 (Year in
   review and the CEO portfolio, §6)**. If the plan must change, change the file and tell me. Never change only the code.
4. `docs/REPORTS-PLAN.md`, `server/reportStore.mjs`, `server/reportService.mjs`, `server/reportData.mjs`, `src/lib/report/*`
   (how the monthly report is built, approved and stored).

## Decisions already taken (2026-10-09)
- **The start date is the project field `startedOn: "yyyy-mm-dd"`** (vault, set in Client → Business). Session 1 reads it for
  backup retention. Keep exactly that name.
- **Ask me for each client's start date.** SFSC first. Never guess one.
  - A start date in the past is allowed: build the baseline from what was stored on or nearest after that day, and say per
    number which day it really comes from.
  - For SFSC that is Search Console, the rank checks, the 7×7 and 9×9 map grids and the 2026-10-07 AI round.
- Everything you build is free: no paid call.

## Your files (session 1 stays out of them)
`server/reportStore.mjs` (new tables: `baseline`, `monthly_summary`), `server/reportService.mjs`, `server/reportData.mjs`,
`src/lib/report/*`, the report screens, the start-date field in `src/views/Client.tsx`, and the MCP report tools (`mcp/tools/`).
- In `server/index.mjs` you add one timer (the monthly summary): session 1 also wires timers there, so merge carefully.
- `src/lib/work/playbook.ts` is session 1's: import it, never edit it.

## Phase 2: Baseline (first)
- **The start date** in Client → Business, with plain help text ("the day the SEO work began").
- **The baseline record:** written once when the start date is saved, then locked.
  - It holds every number in §5.1 as of that day: Search Console (28 days before), keyword positions, map pack, map grid per
    keyword, AI Visibility (named in X of Y per platform, with brand checks left out as now, plus the round's id so the first
    answers' text can be shown), GBP rating and reviews, and links known.
  - Changing the start date later makes a new baseline. The old one is kept and marked replaced, never overwritten.
- **The monthly frozen summary:** on the 1st, per client, the same numbers for the month before. Written once, never recomputed.
  Reports read these, so they never shift when matching rules change.
- **The "Since we started" report:** baseline vs now on one page, in the monthly report's style.
  - Clicks and impressions.
  - Keywords on page 1 and in the top 3.
  - The map grid: the first scan beside the newest.
  - AI Visibility: first round vs now, with a few lines of what the AIs said then and now.
  - Reviews and rating, links built, work done.
  - Every number names its source and date. Opens as a page, saves as PDF, stored once approved.
  - The hard rules: never the agency name, never disavow, numbers only from stored data.
- Prove it on SFSC with the start date I give you. Show me the report.

## Phase 5: Show (after session 1's playbook module is merged)
- **Year in review:**
  - the 12 monthly summaries as trends;
  - the biggest wins;
  - what worked best for this client (from `playbook.ts`, labelled as patterns, not proof);
  - room for next year's plan.

  It can only be complete after 12 months: until then it says how many months it covers.
- **The CEO portfolio:**
  - every client's start vs now, one line each;
  - totals (clicks gained, keywords on page 1, map coverage);
  - the playbook table across all clients.

  Internal: it may name the agency, but it is never sent to a client.
- MCP: read tools for the baseline, the monthly summaries and each report (drafts only; approving stays mine).

## How to work
- Test on throwaway data (`test/lib/throwawayServer.mjs`), never the live vault.
- Hostinger rules:
  - root `package.json` deps only (`test/server_deps_check.mjs`);
  - no loopback self-calls (`server/inProcessFetch.mjs`);
  - optional parts start inside `optionalStart`.
- UI: plain words; check at 800 px and 375 px; no page-level sideways scroll.
- After each phase:
  - run the full test suite and tsc;
  - push `main` and `claude/github-repo-push-84767e`, and confirm `/healthz`;
  - mark the plan section BUILT and update the START-HERE log;
  - tell me in a few plain lines what's live and what I can now see. No "still open" lists.
