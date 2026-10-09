# Work Plan redesign (2026-10-09)

**BUILT 2026-10-09.** The screens, the due day, the all-clients Work screen and the MCP changes below are in. Tests: `test/work_due_check.mjs`, `test/work_across_mcp_check.mjs`, `test/work_plan_screen_check.mjs`.

Kalraj shared four inspiration screens (an all-clients "Work" page and a per-client "Work Plan"). This is the review of what we
have, what to change, and the build brief. The data model stays; every new field is optional.

## What we have that the examples don't (keep all of it)
- A rolling three-month plan with an "Earlier, still open" group, so nothing silently disappears when a month turns.
- Marking done asks **when** it was done, so the date lines up with rankings (the Rank Tracker pivots on it).
- **Done by evidence:** RankLens marks an item done when it sees the proof (a verified link, a live press copy, a GBP change, a
  tested redirect), and says what it saw. Redirects test themselves.
- The **Log** with "what changed after this", the client's report line (checked against the hard rules) and **Did it work?**
- **Draft a plan** from the data, **LinkMap suggestions**, link building (citations) as its own group, playbook origin, the
  Claude / me filter, and "Drop" instead of delete.

## What's wrong today
1. **Priority** is stored and Claude sets it through the MCP, but the screen never shows or changes it.
2. Every row carries a month menu, four status buttons and Drop: noisy, and the status is hard to see at a glance.
3. **Why** the work matters (the evidence, the source, the numbers) is tiny grey text under the title. The target page or keyword
   is secondary too.
4. Six area cards (On-page 0/3 …) say little. There's no "where are we this month" at a glance.
5. Suggestions are scattered: Draft a plan is a hidden panel, LinkMap suggestions a block at the top, link building mixed in.
6. Only months: no due day, so "what's due this week" can't be answered.
7. No filters (area, status) and no search.
8. **"Disavow / cleanup" is in the Add work menu**, against the no-disavow rule (the MCP already refuses it).
9. No view across all clients: what's due this week for all 18 shops. Campaigns only covers playbooks.

## The new Work Plan (one client)
- **Header:** client name · month picker · "Draft from data" · "Add work".
- **Progress for the month:** Planned · In progress · Done · Overdue, each a count and a %, and one bar ("6 of 12 done").
- **Tabs:** Plan | Log. **Filters:** area, status, by Claude / by me, search.
- **Groups** (open and close, with counts): **Overdue** (red), **This month**, **Next month**, **Month after**, **Link building**
  (citations, as now), **Dropped** (folded).
- **Rows as a table:**

  | Column | What it shows |
  |---|---|
  | Task | Title, with the area as a coloured chip |
  | Target | The page, keyword or domain, with its type |
  | Why / evidence | One line: the reason, the number, the source and its date |
  | Priority | High / Medium / Low chip, click to change |
  | Due | Month, plus the day when set |
  | Status | ONE menu: Planned · In progress · Done (asks the date, as now) · Dropped |
  | › | Opens the row |

- **An opened row:**
  - Details: notes, a link to the page.
  - Evidence & source: why, the numbers, the source and date; LinkMap's competitor pages.
  - After completion: Did it work?, and the client's report line.
  - The rarely used controls live here, not on every row: move to another month, Drop, the redirect test.
- **Right side, "Ready to plan":**
  - What's in it: Draft-from-data suggestions, LinkMap suggestions, and citations not yet queued.
  - Each one shows its reason, its source and date, and an "Add to plan" button (pick the month).
  - It replaces the blocks at the top.
- **Due day (new, optional):** `dueOn: "yyyy-mm-dd"` inside the planned month. When set, overdue counts from that day.
- **Remove Disavow from Add work.** Old items still show their label.
- **Phone:** rows become cards, no sideways scroll. Check at 800 px and 375 px.
- **Not doing:** drag to reorder (no order field; priority and due day do the job). Assignees, comments and time tracking stay
  out, as before.

## New: Work across all clients (All clients group)
- Every client's open work for a month: **Overdue · Today · This week · Later this month**, with a Client column.
- Filters: client, area, status, priority. A **Next up** list: the top 5 by due day, then priority.
- A row opens that client's Work Plan on the item (the existing record deep link).

## MCP (must match the screen)
- `create_work_item`, `bulk_create_work_items` and `update_work_item` take `dueOn`. `update_work_item` can clear it.
- `list_work_items` returns `dueOn`. New filters: `priority`, `dueBefore`.
- New read `work_across_clients`: the all-clients view (month, filters, the overdue / this week groups, next up).
- Status words: the screen says "In progress", the stored value stays `doing` (tools describe it that way).
- Done 2026-10-09:
  - `work_plan`, `work_log` and `campaign_status` read the table itself, so an item added a moment ago shows straight away (they
    read a 5-minute-old copy before).
  - `list_work_items` returns LinkMap's `source`, `keyword`, `reason` and `evidenceUrls`.

## Build brief (for a laptop session)
Paste this into a new Claude Code session opened in the RankLens folder:

> You are building the Work Plan redesign in `docs/WORK-PLAN-REDESIGN.md`. Read first: `docs/PROMPT-NEW-LAPTOP-2026-10-06.md`,
> `docs/memory/*.md`, then that plan. Your files:
> - `src/views/WorkPlan.tsx`;
> - new files under `src/views/workplan/`;
> - a new all-clients screen (`src/views/WorkAcross.tsx`) with its sidebar entry in the "All clients" group of
>   `src/components/layout/Sidebar.tsx`;
> - the MCP work tools (`mcp/tools/work.mjs`) and a new `mcp/tools/workAcross.mjs`.
>
> Shared, keep the change small:
> - `src/lib/work/types.ts` (add the optional `dueOn` only);
> - `src/lib/work/model.ts` (overdue by day when `dueOn` is set).
>
> `src/views/work/*` and `src/lib/work/playbook.ts` / `results.ts` belong to Data session 1: use them (DidItWork, DraftPlan,
> FromLinkmap, SourcePlanSection), don't rewrite them.
>
> No paid calls. Test on throwaway data: `test/work_plan_check.mjs`, `test/work_plan_mcp_check.mjs`, and new tests for the due
> day, the all-clients read and the screen at 800 px and 375 px.
>
> After it works:
> - run the full suite and tsc;
> - regenerate `docs/MCP-TOOLS.md`;
> - `git fetch` and merge `origin/main`;
> - push `main` and `claude/github-repo-push-84767e`, and confirm `/healthz`;
> - mark the plan BUILT.
>
> Live testing on real clients is the PM's job: end with a short report (what changed, the commit, anything you weren't sure
> about). Plain words, no "still open" lists.
