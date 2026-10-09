# Issues: a dated history, kept a year and more, in the monthly reports, next to what Google did after (2026-10-09)

Kalraj wants every issue kept, put into the monthly reports, and answerable a year later: what we found, what we changed and
why, when, and what the search results did after.

## What is already true
- Issues live in the vault (`issue` table) and are in the daily off-server backup.
  - Monthly copies are kept 13 months, every January 1st copy for good, and each client's start-day copy for good.
  - A client deleted for good is archived first (13 months).
- An issue is never deleted. "Won't fix" sets it aside, and recording the same finding again changes nothing (dedupe key).
- An issue links to the Work Plan items raised to fix it. Those carry their done date, and "Did it work?" compares rankings
  before and after.

## What is missing
1. **No history:**
   - an issue holds only its current state;
   - changes made in the app aren't logged at all (the activity log records Claude's writes only, and it rotates at 16 MB);
   - there is no "fixed on" date.

   So "when was this fixed, by whom, how was it checked" can't be answered.
2. **The monthly report only counts open issues** ("3 open, 1 high"). It doesn't list what was found, fixed or set aside that
   month, or why.
3. **The frozen monthly summaries don't hold issues,** so a past report can't be rebuilt as it was.
4. **No "what Google did after":** a fixed issue isn't compared with the rankings and clicks of its page and keywords before and
   after.

## The plan
### 1. Issue history (every change, from the app and from Claude)
- A server store (`server/historyStore.mjs`, `history.sqlite`, table `issue_event`) gets one row per change: the issue, the
  client, the day and time, who (you / Claude / LinkMap / a check), what changed (created, status from → to, severity, verified
  and how, linked to a work item, note), and the before / after values.
- **Written by the server when a save lands**, for both the browser's save and the MCP's patch. The vault code already holds the
  before and after rows (`server/vaultCore.mjs`). That way nothing depends on the app remembering to log.
- **The issue gets dates:**
  - `statusChangedOn` (yyyy-mm-dd);
  - `fixedOn` (set the first time it becomes fixed; kept if it's reopened, with the reopening in the history);
  - `setAsideOn` (won't fix).
- **Kept forever.** It's small and goes in the daily off-server set (`server/offsiteBackup.mjs`), checked by the monthly restore
  test.
- **Backfill once:** today's issues get a "created" event from `firstSeen` / `createdAt` and their current status. The daily
  backups (13 months) are read once to recover earlier status changes where they differ. Each backfilled event is marked
  "from backups".

### 2. In the monthly report (client) and the CEO report (internal)
- **"Site issues this month":**
  - found: new, by severity;
  - fixed: each with its date, how it was checked, and one plain line of why it mattered;
  - still open: high and critical;
  - set aside: a count only, in the client report.
  - The client report uses the plain line (`clientLine`-style, through the hard-rule guard). It never shows a tool's name or an
    internal note.
- **The frozen monthly summary stores the month's issue list** (found / fixed / open at month end). Past reports never shift.
- **"Since we started" and Year in review:** issues found and fixed since the start, by category.

### 3. What Google did after (per fixed issue)
- For an issue with a page (`url`) or keywords: position, clicks and impressions for 28 days before vs 28 days after `fixedOn`.
  It uses the same rules as "Did it work?" (`src/lib/work/results.ts`): "too soon" under 28 days, "too few to tell" on thin
  data, and a control of unchanged pages.
- Rankings from the daily checks and Search Console. Map grid coverage for local issues.
- Shown on the opened issue, in the Issues list as a small "after" column, and as a line in the monthly report when there's a
  clear result.
- Patterns, not proof, as everywhere.

### 4. The timeline
Data session 1's change timeline (DATA-PLAN §5.6) gets issue events as markers (found, fixed). Clicking one opens the issue.
Session 1 owns the timeline: add the event source through its documented hook. If the hook isn't there yet, put a note in the plan
for session 1.

### 5. MCP
- `issue_history` (one issue or a client, a date range).
- `issues_month` (found / fixed / open / set aside for a month, with the "after" results).
- `list_issues` returns `fixedOn` and the "after" result.

### 6. Issues screen
- The client name column stays in place when the table scrolls sideways (the all-clients view cut names off).
- **Add issue:** a button on the Issues page (title, category, severity, page, evidence, note).
- The opened issue shows its history (newest first) and the "after" result.

### 7. Phase 2: LinkMap's findings (after §1–§6 are pushed)
`docs/LINKMAP-API-CONTRACT.md` §12 is the contract.
- **The route:**
  - `POST /api/v1/clients/:id/findings`, scope `results`, built in `server/v1Api.mjs` beside observations;
  - idempotent per `snapshotId`;
  - 409 when the client's "Send to LinkMap" is off.
- **One issue per rule per client.** Every change goes through the history store (actor `linkmap`), so counts going 27 → 12 → 0
  are dated events.
- **The safety rules (§12.2), each with its own test:**
  - fixed only on a complete crawl with at least half the previous complete crawl's pages;
  - reopened, never silently;
  - won't fix stays won't fix;
  - a severity the owner changed is kept.
- **`GET /api/v1/clients/:id/findings`** for LinkMap to read back.
- Writes go to the vault's `issue` table through the server's own patch path. They are then backed up, in the reports and on the
  timeline like any issue.
- **Issues screen:**
  - a LinkMap issue shows its pages (up to 200, "and 112 more"), the fix, and the crawl it was last seen in;
  - a filter by source (you / Claude / LinkMap).
- **MCP:** `list_issues` filters by source.

## Rules
Nothing deleted. No paid calls. Every number names its source and date. Plain words. The agency name and the word disavow never
appear in a client report.

---

## Build brief (for a laptop session)
Paste this into a new Claude Code session opened in the RankLens folder:

> You are the Issues history builder. Build everything in `docs/ISSUES-HISTORY-PLAN.md`: §1–§6 first, then §7 (LinkMap's
> findings, contract §12).
> - Read first: `docs/PROMPT-NEW-LAPTOP-2026-10-06.md`, `docs/memory/*.md`, then that plan.
> - Your files:
>   - new `server/historyStore.mjs`;
>   - the save hook in `server/vaultCore.mjs` (small: after a save lands, hand the issue rows' before / after to the store);
>   - the backup line in `server/offsiteBackup.mjs`;
>   - `src/lib/issues/*`;
>   - `src/views/Issues.tsx` (+ new `src/views/issues/*`);
>   - the issues parts of `src/lib/report/monthly.ts`, `src/lib/report/snapshot.ts`, `since.ts` and `year.ts` (keep these
>     changes small: other sessions use these files);
>   - `mcp/tools/issues.mjs`;
>   - for §7, the findings routes in `server/v1Api.mjs` (keep it small, beside observations).
> - Reuse `src/lib/work/results.ts` for the before / after rules, don't copy it. The timeline is data session 1's: only add an
>   event source.
> - **This laptop is overloaded:**
>   - do NOT run the test suite, tsc, a dev server or a browser;
>   - write the code and its test files (copy the patterns of `test/baseline_report_check.mjs` and
>     `test/work_plan_mcp_check.mjs`);
>   - commit, then `git fetch` and merge `origin/main`;
>   - push to the branch **`issues-history`**, never to `main` or `claude/github-repo-push-84767e`.
> - The PM on the other Mac tests, fixes, deploys and checks it live.
> - End with a short report: what you built, the commit, the files, anything you weren't sure about. Plain words.
