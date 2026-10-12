# RankLens data plan: keep everything, back it up, prove what worked (plan, 2026-10-09)

The goal, in the user's words: save every client's data for at least a year (from day one), so a client or the CEO can see where
they started and where they are now, and so every change (links, titles, content, GBP) can be compared with what the rankings did
next, to learn what moves rankings and what doesn't.

This plan has three layers:
1. **Keep**: nothing that was measured is ever thrown away (§2).
2. **Protect**: every store is copied off the server daily, a year of copies is kept, and the copies are restored and checked every
   month (§3).
3. **Prove**: one timeline of everything done, measured against everything that moved, turned into reports (§4–§6).

Nothing in this plan spends money except where §8 says so.

---

## 1. Where the data is today (measured 2026-10-09)

| Store (on the Hostinger server) | Holds | Size now | Deleted? | Off-server copy |
|---|---|---|---|---|
| `gsc.sqlite` | Search Console clicks, impressions, position, per day, page and query | 146 MB | Never (keeps days Google deleted) | Yes, daily |
| `reports.sqlite` | Monthly client reports, as approved | 0.3 MB | Never | Yes, daily |
| `costs.sqlite` | The cost ledger, the daily spend log, the comparison prices (docs/COSTS-PLAN.md) | small | Never | Yes, daily |
| Vault (`ranklens-vault.json`) | Clients, keywords, Work Plan, Link Plan, annotations, issues, decisions | 79 MB | Never (trash 30 days, then purged) | Yes, daily |
| `activity.jsonl` | What Claude and the sessions did | 1 MB | Never | Yes, daily |
| `market.sqlite` | Daily rank checks (top 20), map pack, **map grid scans**, GBP profiles, reviews, posts, competitor links, volumes, SERP changes | 7 MB | Never | **No** |
| `ai.sqlite` | AI Visibility runs and answers | small | **Full answer text cut after 4 rounds** | **No** |
| `places.sqlite` | Shops in the area | small | Never | **No** |
| R2 `ranklens-files` | HTML copies of placed links, screenshots | — | Never | It is the copy |

The off-server copy (R2 bucket `ranklens-backups`): one set a day (59 MB compressed today), and it keeps **7 daily, 4 weekly and 6
monthly** sets. So today the oldest copy is 6 months old, and rankings, map grids, profiles and AI results are on one disk only.

---

## 2. Keep: the rules (what is never thrown away)

**BUILT 2026-10-09 (Phase 1, data session 1):** rules 2, 3, 5 and 6 below, as described, and rule 1's backup side. How each is done:
AI text: `server/aiStore.mjs` `trimMarkdown(13)` (13 months; a client's earliest cycle keeps its text for good). Baseline grid scan:
`grid_scan.baseline`, set on the first finished (done/partial) scan of each client's keyword, filled in for old scans when the
store opens. Archive before purge: `server/clientArchive.mjs`, called by the app's delete (`src/lib/projectPurge.ts`) before anything
is removed; if the server has R2 and the archive fails, nothing is deleted. Size check: `server/sizeWatch.mjs`. Rule 4 (frozen
monthly summaries) is session 2's.

1. **Every measurement is kept for good**, raw: each day's Search Console rows, each rank check with its full top 20, every point of
   every map grid scan, every GBP snapshot and review, every AI run, every backlink import, every page snapshot. "At least a year"
   is the floor, not the limit: the server has room (100 GB disk; all of RankLens is under 0.3 GB today).
2. **AI answers keep their full text for 13 months** instead of 4 rounds, and a client's **first round (the baseline) keeps its
   full text forever**. Cost: about 5 KB an answer, a few MB a client a year.
3. **The first map grid scan of each keyword is the baseline**, marked so, and never trimmed.
4. **Numbers as they were reported are frozen.** When the matching rules change (as AI Visibility's did on 2026-10-08/09, v2–v4), the
   stored answers are re-read, which changes old numbers. That is right for analysis, but a report already sent must still say what
   it said. So: a **monthly frozen summary** per client (§5.2) is written once and never recomputed; analysis reads the re-read data,
   reports read the frozen one, and both are kept.
5. **Deleting a client stays possible, but is archived first**: before the permanent purge, the client's data from every store is
   written to R2 as one archive (`archive/<client>/<date>.tar.gz`), kept for 13 months. A client deleted by mistake can be brought
   back.
6. A size check runs monthly and warns at 50 GB on the server or 80% of the R2 cap, with the biggest tables named. Nothing is ever
   deleted to make room without the user's yes.

---

## 3. Protect: backups

**BUILT 2026-10-09 (Phase 1).** What differs from the text below, decided while building:
- **The monthly set is the first set of the month** (the 1st, or the nearest after), not the newest of the month. January 1st and each client's start day (`project.startedOn`, session 2 sets it) are kept for good. Once a set is protected it stays protected.
- **The cap is a setting** (Imports → Backups → "Change the cap", 1–20 GB, default **5 GB**). Nothing in the code or the MCP raises it. The cap guard first removes sets past retention, then the oldest sets not kept for good, never the newest set; if that is not enough it stops, raises an alert and deletes nothing. `RANKLENS_R2_MAX_GB` still sets the default (never above 5.5 GB).
- **A damaged database is left out, not uploaded.** Each database is copied with SQLite's online backup (a worker thread, paced to about 5 MB/s) and must pass `PRAGMA integrity_check`; if one fails, the rest of the set still goes, the manifest says what is missing, and an alert shows on the card until a good set follows.
- **The manifest records each database's row counts.** The restore test compares the restored copy with them exactly (so it proves the copy, not just that a file opens), and sets them beside the live store's where that is cheap (stores over 64 MB are not counted live). Fewer rows now than in the set is a note, not a failure (deleting a client does that).
- **Alerts** (`state.alerts`, shown red on the card, in `GET /api/backup/offsite` and the MCP `backup_status`): backup failed, set incomplete, restore test failed, size warning, cap blocked, archive failed. Each clears on the next success of its kind.
- **The Backups card is on Imports** (the screen that holds the other server settings: API connections, integration tokens).
- **The third copy** (§3.3) is built (`tools/backup-pull/`: script, launchd file, README) and NOT installed: the user installs it on the Mac that runs the LinkMap worker.
- **Restore runbook:** `docs/RESTORE.md`.

### 3.1 What goes into the daily set

Add the missing stores, each copied with SQLite's online backup (paced: the disk's 20 MB/s is shared with 3 websites), checked with
`PRAGMA integrity_check`, then compressed:

`gsc.sqlite`, `reports.sqlite`, **`market.sqlite`**, **`ai.sqlite`**, **`places.sqlite`**, `vault.json`, `activity.jsonl`,
`clients.json`, and a list of the file keys in `ranklens-files` (the files themselves are already in R2).

Expected size: about 65 MB compressed a day now.

### 3.2 How long copies are kept

| Kind | Kept | Now |
|---|---|---|
| Daily | 7 | 7 |
| Weekly (Sunday) | 5 | 4 |
| Monthly (the 1st) | **13** | 6 |
| Yearly (January 1st, and each client's start date) | **forever** | none |

Year one: about 25 sets × 65–100 MB ≈ **2–2.5 GB**, inside the current 5 GB cap. The cap guard never removes a yearly or start-date
set: if those alone would pass the cap, it stops and warns instead.

### 3.3 A third copy (recommended)

Once a week, the newest set is downloaded to the Mac that already runs the LinkMap worker (`~/RankLens-backups/`, the newest 8 weekly
and every monthly kept). Free, and it survives losing both Hostinger and the Cloudflare account. Server + R2 + Mac is the "3-2-1" rule.

### 3.4 Proving the copies work

A backup that was never restored is a hope. On the 2nd of each month the server restores the newest monthly set into a scratch
folder, paced:
- opens every store;
- runs `integrity_check`;
- compares row counts with the live stores;
- deletes the scratch copy.

The result shows on a **Backups card** in Settings: the last set, its size, the last restore test, and what is kept. A failed test
raises an alert. A written runbook (`docs/RESTORE.md`) covers bringing the whole server back from a set, step by step.

### 3.5 Cost

R2 storage is free up to 10 GB across the Cloudflare account (both RankLens buckets share it), then $0.015 per GB a month. Year one
fits in the free part. Decision 1 in §8 is whether RankLens may grow past it later (20 GB in total would be about $0.15 a month).

---

## 4. Record: one timeline of everything done

**BUILT 2026-10-09 (Phase 3, data session 1).** *Page watch:* `server/pageWatch.mjs`, `pageFacts.mjs`, `pageWatchStore.mjs` (`STATE_DIR/watch/watch.sqlite`, in the nightly set, the restore test, the size check and the client archive). A free weekly read of each client's target pages (the page a tracked keyword is meant to win) and top pages (Search Console clicks, last settled 4 weeks), at most 40 a client, 30 a tick; robots.txt obeyed, a browser User-Agent ending in `RankLens-PageWatch/1.0`, a gap between requests to one site, a failed read retried after a day (twice), every read kept. A change (title, meta description, H1, canonical, noindex, schema types, +20%/50 words of content, +10%/3 internal links, a page gone, a new redirect) is a row with before → after. A change is seen within a week of being made, not on the day. `RANKLENS_PAGE_WATCH=0` turns the timer off. API `/api/watch/*`; MCP `page_changes`. *Log a change:* `src/components/LogChange.tsx` (top bar and the keyword/page drawer; the kind remembered, today's date, only the kind needed) writes the existing `annotation` table, with the new optional fields `keywords`, `note`, `source` and the kinds `meta`, `internal-links`, `technical`, `other`; the MCP `add_annotation` takes them too. *Timeline:* §5.6.

Every change becomes a dated event on the client's timeline, tied to a page and/or keywords where it has one. Most of it is
recorded already; this phase fills the gaps and puts it all in one place.

| Event | Where it comes from | Status |
|---|---|---|
| A link went live / was lost | Link Plan + placement monitor (verified, with an HTML copy) | Have |
| A backlink first seen | Backlink imports (Ahrefs, Semrush) and competitor pulls | Have |
| Work done (any kind) | Work Plan / Work Log, marked done by hand or by evidence | Have |
| Title, meta, H1, content, schema change on the client's site | **Page watch (new):** weekly, free, one fetch per tracked page (target pages + top pages) stores title, meta description, H1, word count, schema types, canonical, internal links count; a change becomes an event automatically, with before → after | **New** |
| A change logged by hand | **"Log a change" (new)**: a button on every page, keyword and screen: what changed, the page, the keywords, a note; two clicks. Uses the existing annotation table | **New** (UI) |
| GBP change (name, category, hours, photos), review, owner reply | GBP tracking (when switched on) | Have |
| Redirect / merge / prune | LinkMap site plan + observations | Have |
| Google algorithm update | Fleet-wide Google updates list | Have |
| PR release live | PR releases | Have |

The page watch means a title change made outside RankLens (by the client, a developer, WordPress) is still recorded: the timeline
never depends on someone remembering to write it down.

---

## 5. Measure and compare

### 5.1 The outcome series (what moved)

| Series | How often | Status |
|---|---|---|
| Search Console clicks, impressions, CTR, position (site, page, query) | daily | Have |
| Google rank for tracked keywords (top 20, from the shop's pin) | daily where switched on | Have |
| Map pack top 10 | daily where switched on | Have |
| Map grid (coverage, average rank) | per scan (weekly where switched on) | Have |
| AI Visibility (named in X of Y, position, cited) | per round | Have |
| GBP rating and review count | per pull | Have |
| Referring domains to the site and to each target page | monthly | **New**, see decision 3 |

### 5.2 Baseline and monthly frozen summary: BUILT (2026-10-09)

- **Start date per client** (the day the SEO work began; set in Client → Business as the project field `startedOn`, "yyyy-mm-dd"). The server writes the
  client's **baseline record** within about 10 minutes of the date being saved (or at once with "Write the starting point now"). It is a frozen copy of
  every number above as of that day, and it never changes. A date in the past is fine: each number comes from what was stored **on or nearest after** that
  day (rank checks, map scans, the AI round, the listing's rating), or the last stored day up to 14 days before it when nothing was stored after, and the
  baseline says per number which day it really comes from. Changing the date later writes a **new** baseline; the old one is kept and marked replaced.
  - Holds: Search Console (the 28 days before the start day), each keyword's Google and map-pack position, the map grid scan of each keyword (with every spot's
    rank, so the first scan can be drawn beside the newest), AI Visibility (named in X of Y per platform with brand checks left out, the round's id, and a
    few answers' own words), the shop's rating and review count (from its map listing), referring domains by first-seen date plus Link Plan links live, and
    work finished to date. A part with nothing stored says why (`gaps`), never a silent blank.
  - Code: `src/lib/report/snapshot.ts` (the same builders make a baseline, a month and "now"), `aiSnapshot.ts`, `server/snapshotData.mjs`,
    `mcp/tools/reportSnapshot.mjs`. Tables `baseline`, `monthly_summary`, `since_report` in `reports.sqlite`; SQLite triggers refuse any change to what a
    baseline or a summary holds. Routes `GET/POST /api/reports/baseline`, `/summaries`, `/overview`.
- **Monthly frozen summary:** the same snapshot for the month, written once into `reports.sqlite`. **Changed from the plan: it is written from the 4th, not the
  1st**, in the same pass as the draft reports, because Search Console's last 3 days of a month are not settled on the 1st and a summary is never recomputed.
  Each client with a baseline gets a summary for every completed month from its start month to last month that has none (a month written after the
  month is marked `backfilled`); an existing one is never touched. `POST /api/reports/summaries/run` runs the pass now.

### 5.3 "Did it work?" for every kind of change

**BUILT 2026-10-09 (Phase 4).** `src/lib/work/outcomes.ts` (pure) + `server/learnData.mjs` `outcome()`, `GET /api/learn/outcome`, MCP `change_outcome`; shown in the existing "Did it work?" card (work items, and every event on the Timeline) under "Rankings, map and AI": the daily rank checks of the page's keywords (a page's keywords' mean, 28/56/90 days before vs after; 7 readings a side needed), the map grid (share of points in the top 3 per scan; 2 scans a side) and AI Visibility (share of answers naming the client per cycle; 2 cycles a side). **The control** is the tracked keywords that are not the subject and had no change of their own within 90 days; the verdict is judged on the change minus theirs, so a ranking that rose with the rest did not "work". A change on the whole client has no control and says so; AI has none (it is about the business) and says so. "Too soon" and "too few to tell" are kept, and the other events within 90 days are listed beside it ("indicative, not proof"). The Search Console clicks reading (against the rest of the site) is unchanged.

The existing Did it work? (Search Console, 28/56/90 days before vs after, judged against the whole site, with overlapping events
flagged "indicative, not proof") is extended to:
- daily rank positions of the page's keywords;
- map grid (for GBP work and local pages);
- AI Visibility (for content and citations work).

Each result says how sure it can be. "Too soon" and "too few to tell" are kept, and so is the comparison against pages that had no
change in the same weeks (the control). A ranking that rose with the whole site did not "work".

### 5.4 Links: "what happened when I got X links"

**BUILT 2026-10-09 (Phase 4).** `src/lib/links/dose.ts` (pure), `server/learnData.mjs` `links()`, `GET /api/learn/links`, the "What worked" screen (All clients group) → Links, MCP `what_works`. A unit is a page-month: the links that went live that month (the Link Plan's `liveAt`; free sources only), the page's keywords' median daily rank in the 28 days before the first link, and the median in the 13 days around +30, +60 and +90. The comparison is page-months with no links this month nor in the two before it. Groups 0 / 1–2 / 3–5 / 6+, each with pages, page-months, the median change at 30/60/90 days (negative is up) and the change beyond the no-links group; split by link kind (read from the address: Web 2.0, directory, press release by a note, otherwise paid post) and by anchor type; **under 5 pages in a group shows "too few to say"** and no number. For one client, one page's months are listed with the position 30/60/90 days after each. Needs daily rank checks: a client without them is not in it.

- **Per target page:** links live per month (from the Link Plan and imports) against its keywords' positions, on one chart, 30/60/90
  days after.
- **Across all pages and clients:** pages grouped by links gained in a month (0, 1–2, 3–5, 6+). For each group: the median position
  change 30/60/90 days later, compared with pages that got none. Also split by link type (web 2.0, guest post, local, PR, directory)
  and by anchor type. Under 5 pages in a group shows "too few to say", never a number.

### 5.5 What works: the playbook table

**BUILT 2026-10-09 (Phase 4).** `src/lib/work/playbookTable.ts` (pure, no database; re-exported by `src/lib/work/playbook.ts` for the app), `server/learnData.mjs` `playbook()`, `GET /api/learn/playbook`, the "What worked" screen → What works, MCP `what_works`. **For session 2:** `src/lib/work/playbook.ts` already existed (the recurring-work playbooks, which read the browser's database), so the table lives in `playbookTable.ts`; the server, MCP and reports must import `playbookTable.ts` (or take the rows from `/api/learn/playbook`). `server/index.mjs` now passes `patterns` to `createReportService`: it returns `{label, measured, gains, typical}[]` (only kinds with 5+ measured), which Year in review and the CEO portfolio show as patterns. Each change on record that is about a page or a keyword (work done, logged changes, page-watch changes, links going live; the same change logged and seen by the page watch within a week counts once) is measured on the daily ranks with the control above; a kind with fewer than 5 measured says "too few to say".

Across every client, each kind of change (title rewrite, content refresh, internal links, schema, GBP categories, links, PR …):
- how many were measured;
- how often it was followed by a gain beyond the site's own trend;
- the median size of that gain.

This is the "what changes rankings and what doesn't" answer, and it grows with every month of data. It is labelled as patterns, not
proof.

### 5.6 The timeline chart (the screen to show people)

**BUILT 2026-10-09 (Phase 3).** Timeline, under Plan & deliver (`src/views/timeline/Timeline.tsx`): Position (the daily rank checks, or Search Console's average position where a scope has none), Clicks, Map coverage (share of grid points in the top 3 per scan) or AI named-in, for the whole client, one page or one keyword, over 6/12/24 months, with a dot per day that has events (colour by source) and a dashed line at `project.startedOn`. Click a dot for the day's events with before → after, and "Did it work?". Events and series come from `server/learnData.mjs` (`GET /api/learn/events`, `/series`), events built by `src/lib/timeline/events.ts`; MCP `client_timeline`. A dot on the line is never claimed as the cause.

Per client, page or keyword:
- one chart: position (or clicks, or map coverage, or AI named-in);
- markers for every event in §4: links, title changes, work done, GBP changes, Google updates;
- the baseline line.

Click a marker to see what it was and Did it work? for it.

---

## 6. Reports for the client and the CEO

| Report | What | Status |
|---|---|---|
| Monthly client report | This month vs last month, work done with proof | Have |
| **Since we started** | Baseline vs now, on one page: clicks, impressions, keyword positions, map grid (first scan beside the newest), AI Visibility (first round vs now, with the first answers' text), reviews and rating, links built, work done | **Built 2026-10-09** (Reports → Since we started) |
| **Year in review** | 12 monthly frozen summaries as trends, the biggest wins, what worked best (from §5.5), next year's plan | **Built 2026-10-09** (Reports → Year in review). It says how many months it covers until 12 are stored. *What worked best* now comes from the Learn phase's playbook table (`patterns` in `server/reportService.mjs`, wired in `server/index.mjs`); it shows only kinds of change with 5 or more measured results, and the section is left out when there are none |
| **CEO portfolio** | Every client: start vs now, one line each, with totals (clicks gained, keywords on page 1, map coverage), plus the playbook table | **Built 2026-10-09** (Reports → All clients). Internal, built on demand from each baseline against its newest monthly summary; a client missing either side is listed with what is missing |

Every report:
- reads the frozen numbers;
- names its sources ("Google Search Console", "Google Maps scan from the shop's pin");
- never shows the agency name to a client;
- opens as a page, saves as PDF, and is stored once approved.

---

## 7. Order of work

| Phase | What | Why first | Size |
|---|---|---|---|
| **1. Protect** — **BUILT 2026-10-09** | §2.2–2.6 and §3: every store in the daily set, the new retention, restore test, Backups card, archive-before-purge, AI text kept 13 months, baselines never trimmed, size check | Until this lands, a lost disk loses SFSC's "before" for rankings, grids and AI | 1 session |
| **2. Baseline** | §5.2: start date, baseline record (SFSC back-dated), monthly frozen summary + the **Since we started** report | The comparison the client and CEO will ask for first | 1 session |
| **3. Record** — **BUILT 2026-10-09** | §4: page watch, "Log a change" button, the timeline chart (§5.6) | Every week without it is a week of changes not recorded | 1 session |
| **4. Learn** — **BUILT 2026-10-09** | §5.3–5.5: Did it work? on ranks, grid and AI; links per page and the dose table; the playbook table | Needs a few months of Phase 3 events to say anything | 1 session |
| **5. Show** | §6: Year in review and the CEO portfolio | Needs Phases 2–4 | 1 session |

Phases 1 and 2 can run side by side: they touch different files. Phase 3 can start with them. All the work follows the usual rules:
- tests;
- the server deps check;
- no loopback calls;
- push both branches;
- check `/healthz` after each deploy.

---

## 8. Decisions for the user

1. **R2 past the free 10 GB, later.** Year one fits free. Allow RankLens to grow to 20 GB when it needs to (about $0.15 a month
   more), or stay at the free cap and be warned first? *Recommended: allow 20 GB.*
2. **The third copy on the Mac** (weekly, free). *Recommended: yes.*
3. **Referring domains, monthly** (§5.1). Free from the Link Plan and the backlink imports you upload; or an automatic monthly pull
   per client from DataForSEO (a few cents a client, the exact price shown before it's switched on, off by default). *Recommended:
   free first; switch the pull on per client later if the imports are too irregular.*
4. **Start dates.** The day the SEO work began for each client (SFSC first).
