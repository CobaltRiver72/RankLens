---
name: ranklens-data-plan
description: Keep all client data 1yr+ (raw forever), back up every store to R2, baselines + frozen monthly summaries, change timeline, what-moved-rankings; docs/DATA-PLAN.md, 2 sessions
metadata:
  type: project
---

On 2026-10-09 the user asked to keep every client's data for at least a year, so clients and the CEO can see where they started vs now, and to compare every change (links, titles, GBP) with ranking moves. The plan is `docs/DATA-PLAN.md`.

It is split across two parallel laptop sessions:
- `docs/PROMPT-DATA-SESSION-1.md`: Protect, then Record, then Learn.
- `docs/PROMPT-DATA-SESSION-2.md`: Baselines, then Reports.

**Decisions:**
- Raw data is never deleted.
- Backup retention: 7 daily, 5 weekly, 13 monthly, and yearly plus each client's start set kept forever.
- The R2 cap stays at 5 GB until the user says otherwise. Raising it costs money, so ask.
- The Mac third copy: scripts get built, and the user installs them.
- Referring domains: free sources only.
- The start date field is `project.startedOn`. Ask the user for each client's date and never guess one.

**Why:** before this, market.sqlite, ai.sqlite and places.sqlite were on one disk only, R2 kept just 6 months, and AI answer text was cut after 4 rounds.

**Status 2026-10-09:** every phase is built and live; the PM review fixes are deployed. No client has started SEO work yet, so there are no start dates; the user sets one on the day a client starts. Don't remind them before that.

**How to apply:** treat any deletion or trimming of measured data as a regression. Reports read the frozen summaries, not recomputed numbers.

Related: [[ranklens-gsc-storage-decision]], [[ranklens-next-phase-ux]].
