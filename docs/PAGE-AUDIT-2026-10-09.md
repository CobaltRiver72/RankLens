# Page-by-page audit — started 2026-10-09

Read-only review: nothing here has been changed in the code. One section per
page, in the order they were reviewed. Each finding says how sure I am:
**confirmed** (traced in the code) or **likely** (needs a live check).

## Page 1 — Today's Focus

**What it is connected to**

| Piece | Reads from | Notes |
|---|---|---|
| KPI cards, chart, action cards, devices, countries | `useData.ts` hooks → `gsc/live.ts` `useRows` → `GET /api/gsc/*` (live range) or Dexie (stored snapshot) | The same hooks feed Keywords, Pages, Cannibalisation, Page Keywords |
| Site integrity card | Dexie (`lib/integrity/check.ts`), client record vocabulary | Local only, no server call |
| Placement alerts card | `GET /api/placement/alerts` → `placementMonitor.mjs` | Weekly re-check of paid links / PR placements |
| AI alerts card | `GET /api/ai/overview` → `aiApi.mjs` | Last two AI cycles |
| Sync GSC button | `gsc/live.ts` `syncClient`, or the companion for non-live clients | Remounts on client switch (keyed in `App.tsx`) |

### Findings

1. **A failed server read is shown as "no data" (confirmed, medium).**
   `useRows` in [live.ts:406](src/lib/gsc/live.ts:406) turns any failed fetch
   (503 while the GSC store is starting, a network blip, a worker timeout) into
   an empty list, and never retries until the range changes. On this page that
   means:
   - the whole page says **"No data yet — import a Search Console export"** for
     a client with years of data;
   - if only the *compare* period fails, the Decaying card says **"Nothing is
     decaying — nice."** and the KPI "was …" lines vanish. That is false
     reassurance, the worst kind;
   - the same hook feeds Keywords, Pages, Cannibalisation and Page Keywords, so
     every one of them can show a blank list as if it were real.
   Fix: have `useRows` return an error state, show "Couldn't load — Retry"
   instead of the empty text, and retry once automatically.

2. **KPI trend hidden when the previous value was 0 (confirmed, low).**
   [KpiCard.tsx:24](src/components/KpiCard.tsx:24) needs `prev !== 0`, so
   clicks going 0 → 100 show no change badge at all. For position, 0 means "no
   data" and hiding is right; for clicks/impressions it should read "new".

3. **Empty state promises a sample that has no button (confirmed, low).**
   [TodaysFocus.tsx:115](src/views/TodaysFocus.tsx:115) says "or load the
   sample"; there is no such control on the page.

4. **Red "site compromised" banner can fire on a thin client record (likely,
   low).** `check.ts` raises the unnamed-cluster alarm at 500 impressions / 20
   queries / 50% share. A new client with few services filled in has a small
   vocabulary, so ordinary traffic counts as "foreign". The wording says "not
   proof" and a note appears at the bottom, but the card is red and
   destructive-styled on the page that is opened first. Consider requiring a
   minimum vocabulary (say 40 terms) before the alarm is allowed, and showing
   the "fill in the Client page" note as a grey hint instead.

### Checked and fine

- Spam/placement/AI cards tag results with the client they belong to, so a
  client switch never paints another client's alarm.
- Page URLs from imported CSVs go through `safeHref`; external links carry
  `noopener`.
- Exclusions apply to the shortlist as well as the Keywords list.
- Averages ignore days with no impressions; `fmtPos`/`positionBand` treat
  position < 1 as missing.

---

## Shared server layer (every page depends on it)

Reviewed `server/index.mjs` request pipeline, `auth.mjs`, `clientIp.mjs`,
`csp.mjs`, report share links, and SQL construction.

### Findings

5. **Shared rate-limit buckets behind the proxy (confirmed, low–medium).**
   `RANKLENS_TRUSTED_PROXIES` is 0, so every visitor shares the proxy's address.
   Consequences: (a) anyone hitting `/r/<anything>` more than 60 times a minute
   makes **real clients' shared report links return 429**; (b) five wrong
   passwords lock the operator out from any browser that has no device cookie
   (new phone, private window) for 15 minutes. Already noted in the Sept audit
   as a known trade-off. Fix when the hop count is known: set
   `RANKLENS_TRUSTED_PROXIES=1` (compare a real request's `X-Forwarded-For`
   first), and count only *misses* against the `/r/` limit.

6. **Logout and stolen cookies (confirmed, low).** The session cookie is a
   stateless signed token valid 30 days. Logging out only clears the browser's
   copy; a copied cookie keeps working until `RANKLENS_SESSION_EPOCH` is bumped.
   Acceptable for one operator; shorter life plus renewal on use would shrink
   the window.

7. **Process keeps running after an uncaught exception (confirmed, low).**
   `index.mjs` logs and continues. The reasoning is written down and is fair,
   but a process in an unknown state can then misbehave quietly. Cheap
   safeguard: count them, expose the count on `/healthz`, and exit after e.g. 5
   in 10 minutes so the host restarts it clean.

8. **`/healthz` is public (confirmed, info).** Shows start time, uptime and
   which optional parts are up. No secrets; just note it tells a stranger when
   you deployed.

### Checked and fine

- Password hashing (async scrypt, timing-safe compare), login attempts counted
  before awaiting, `safeNext` open-redirect guard, signed device cookie.
- Cross-site writes refused via Fetch Metadata / Origin; 401 JSON for API
  routes, never a redirect.
- Shared report page: every value is escaped (`esc()` in
  `report/monthly.ts`), the page is served with the strict CSP (no inline
  script), `noindex`, `no-referrer`, token length-checked.
- SQL: every user value is a bound parameter; the few interpolations are
  table or column names from fixed lists (`costStore.mjs` edit fields are
  whitelisted).
- 500 responses are generic; detail goes to the log.

### Not verified

- Hostinger's real proxy hop count (needs one live request's headers).
- Anything that needs the running app (visual, timing, real GSC failures);
  finding 1 is from reading the code, a quick way to see it is to stop the GSC
  store and open Today's Focus.

---

## Page 2 — Keywords (and Pages, the detail drawer, the data table)

**Connected to:** `useScoredQueries` / `useAllProjectQueries` → `gsc/live.ts`
`rowsFor` → `GET /api/gsc/queries` (live) or Dexie (stored); exclusions
(`exclude.ts`); the detail drawer (`DetailDrawer.tsx`) opened from any row;
`DataTable` (search, regex worker, CSV export); Game Plan / Log-a-change
buttons; saved search/preset in `appState` → Dexie.

### Findings

9. **Every list mount and every drawer open re-classifies all keywords
   (confirmed, medium for big clients).** In `rowsFor` the cache holds the raw
   server rows; `enrich()` (brand / intent / geo matching) then runs over the
   **whole** list on every call ([live.ts:350](src/lib/gsc/live.ts:350)). That
   includes the compare period (never needs intent) and the drawer's
   single-keyword lookup, which loads the full list, enriches it all, then
   filters to one row. At 100k+ keywords each click is a pause on the main
   thread. Fix: cache the enriched list per range + rules fingerprint, and skip
   enrich for the compare list.

10. **Exclusions use the active range only, and fail open (confirmed, low).**
    `useExclusion(projectId, activeSnapshotId)` works out hidden keywords from
    the active range's keyword×page rows. In "All snapshots" scope, a keyword
    that appears only in older data and ranks only through an excluded spam page
    is not hidden. Also, while those rows are loading — or after a failed read
    (finding 1) — the hidden set is empty, so spam keywords appear in the list.

11. **Silent truncation at 500,000 rows (confirmed, low).** The page asks the
    server for `limit=500000` queries/pages and shows no notice if that cuts the
    list; the amber "capped" banner exists only for stored snapshots. Unlikely
    for one shop, but the totals would quietly disagree with Google.

12. **Dead deep-link code (confirmed, low).** Keywords and Pages both handle
    `focusValue` (open the drawer on arrival), but nothing in the app sends it to
    them, and if it did, `scored` is still empty when that effect runs once on
    mount, so the drawer would never open.

13. **"0 unique keywords across all stored history" flashes while loading
    (confirmed, info).** `useAllProjectQueries` returns `[]` until the server
    answers, and the subtitle prints that as a real count.

14. **Drawer's "All keywords for this page" ignores live mode (likely, low).**
    It looks up `db.snapshot.get(activeSnapshotId)` for the "consolidated URLs"
    flag; for a live client the id is a date range, not a snapshot, so the flag
    is always false and URL variants (trailing slash, utm) may be missed.

### Checked and fine

- CSV export neutralises formula cells (`= + - @`), quotes CR/LF, adds a BOM.
- User regex search runs in a worker with a time budget and an error message,
  so a bad pattern can't freeze the tab.
- Saved view state is read field by field; a corrupt value can't crash load.
- Tag/note writes are one transaction with a deterministic id (no duplicates).
- The integrity alarm ignores exclusions, so excluding a spam page can't silence
  the compromise warning.
- A wide exclusion pattern ("/", the domain) is guarded in `ExclusionManager`.

---

## Page 3 — Rank Tracker

**Connected to:** `rankFact` table in this browser's IndexedDB (filled by
`lib/rank/backfill.ts` straight from Search Console via the companion); the
Tracked panel (`GET /api/gsc/*` server store); `trackedKeyword` / `annotation`
tables (vault-synced); the scheduled Google checks in `server/rankScheduler.mjs`
(DataForSEO, paid) which feed SERP Tracker, Competitors and Timeline; the
spend guard in `server/companionMount.mjs`.

### Findings

15. **The "every keyword, before and after" history lives in one browser only
    (confirmed, medium: data durability).** `rankFact` is deliberately left out
    of the vault ([vault.ts:127](src/lib/vault.ts:127)) and the server's backups
    don't see it. A second laptop, a cleared browser or a new machine shows "No
    rank history yet", and the only way back is another Google pull, which only
    reaches 124–500 days. Meanwhile the server's lifetime store already holds
    the same day × keyword data (`d_query` in `gscStore.mjs`), is backed up to
    R2, and keeps everything. The page itself admits two sources ("tracked from
    the store, comparison from this browser"). Fix: read the comparison from the
    server store and retire the browser cache. This is the one that matters for
    your "keep everything 1 year plus" plan.

16. **The daily spend ceiling fails open (confirmed, medium: money).** In
    `createSpendGuard` ([companionMount.mjs:62](server/companionMount.mjs:62)),
    `read()` answers "0 spent today" on *any* error (an unreadable or empty
    file, a permissions problem, not just "no file yet"), and `write()` errors
    are swallowed (`.catch(() => {})`), after which `reserve` still says OK. If
    the disk is full or the file can't be written, every paid call (rank checks,
    AI runs, Ahrefs, DataForSEO) is approved and none is counted, with no
    error anywhere. The ceiling is what stands between a bug and a bill, so it
    should refuse when it can't count. Fix: treat only "file doesn't exist" as
    zero; on any other read or write failure return `{ok:false}` and log it.

17. **"Update history" re-downloads the whole window each time (confirmed,
    low).** It always starts from today minus the chosen days (default 365)
    instead of from the newest day already stored, so a daily refresh is a full
    re-pull: many requests, minutes of waiting.

18. **A running backfill belongs to the page, not the app (confirmed, low).**
    Its progress, Stop button and "busy" flag are component state. Leave the
    page or switch client and the pull keeps going unseen for up to 30 minutes
    with no Stop, and during that time saving to the vault is held back
    (`suspendSync`, [backfill.ts:155](src/lib/rank/backfill.ts:155)); anything
    you edit elsewhere in that tab isn't saved to the server until it ends.

19. **A one-off data fix is baked into server code (confirmed, info).**
    `KNOWN_SUSPECT_RUNS` in `rankScheduler.mjs` names one client's project id and
    a time window. Harmless, but it belongs in data (a flag on the run), not in
    the code, so it doesn't survive as a mystery constant.

### Checked and fine

- Per-client tagging of backfill progress, pivot date and launch marker, so a
  client switch can't show another client's state.
- The server scheduler only spends for clients with the schedule switched on,
  routes every paid call through the ceiling first, and stops the run when the
  ceiling says no. Check-and-record is one serialised step (no ten-at-once
  overshoot). A typo in the env var falls back to the default instead of
  switching the ceiling off.
- Backfill ids are deterministic, so re-running corrects rows instead of
  duplicating them; the oldest window is fetched first so an interrupted run
  keeps the part that expires.

---

## Page 4 — SERP Tracker

**Connected to:** the paid manual run (`views/SerpTracker.tsx` →
`lib/serp/serpCheck.ts` → companion `/v1/jobs` → DataForSEO); results written to
`serpCheck` in this browser's database, which the vault syncs; the server's
scheduled checks (`rankScheduler.mjs` → `marketStore.mjs`), SERP change events
(`serpChanges.mjs`), screenshots (`shots.mjs`, R2 file store); the spend guard.
Feeds Rank Tracker, Competitors, Timeline, reports and the MCP.

### Findings

20. **Manual SERP checks are copied into the whole-vault and never trimmed
    (confirmed code, impact likely: long-run size).** `serpCheck` isn't in the
    vault's local-only list ([vault.ts:127](src/lib/vault.ts:127)); every manual
    run adds permanent rows holding the top-10 results, and the server also
    copies the same checks into its market store hourly. So each check is stored
    twice, and the vault copy rides inside the whole-database save. DATA-PLAN
    puts the vault at 79 MB; it once crashed the server at 184 MB. Fix: keep
    manual checks only in the market store (they are already copied there) and
    have the page read them from it, or at least trim vault copies older than N
    days once the store holds them. Ask the server which table is biggest
    (`sizeWatch` already measures it) before deciding.

21. **A manual paid check isn't durable (confirmed, medium-low: money).** The
    job's results wait in the companion's memory for 30 minutes. A deploy or
    restart (Hostinger does both on its own), or leaving them uncollected, loses
    results that were already bought (`SerpJobLostError` says exactly that). The
    "in flight" list is in this browser's localStorage, so another device can't
    pick it up. The scheduled path doesn't have this problem because it writes
    straight to the server store. Fix: run manual checks through the same server
    path, or have the server save finished results itself.

22. **A bought screenshot that can't be stored is bought again (confirmed,
    low).** In `shots.mjs`, if saving to R2 fails after the picture is
    downloaded, nothing is recorded, so the next attempt buys it again; and a
    failed DataForSEO call keeps its reserved dollars on the day's total.
    Cents, but it repeats on every retry.

23. **Screenshot download isn't tightly fenced (confirmed, low).**
    [dataforseo.mjs:866](companion/providers/dataforseo.mjs:866) refuses only
    "not https *and* not the API host", so any https host is followed (including
    redirects), and the 10 MB cap trusts the `Content-Length` header: with a
    chunked reply the whole body is read into memory before the size check.
    It would take DataForSEO (or something in front of it) misbehaving, so this
    is hardening, not a hole. Fix: require the link's host to be DataForSEO's,
    don't follow redirects, and stop reading at 10 MB.

### Checked and fine

- A run needs an estimate and a confirm first; keywords checked in the last 12
  hours are left out unless asked for; a deeper check isn't answered by a
  shallower one.
- Collecting a job twice (two tabs) writes the same row ids, so history isn't
  doubled; polling rides out a 5-minute outage and keeps the job written down.
- If a later place fails (ceiling hit), the earlier, already-paid place is still
  reported as done instead of being re-run.
- Hosted, the DataForSEO login stays on the server; the browser sends none.
- Market API caps its list sizes and limits (`Math.min(..., 100)` and similar);
  screenshots are refused for another client's check.

---

## Deeper sweep — whole codebase (2026-10-09, second pass)

Five read-only reviews in parallel: GSC pipeline, data safety/backups,
schedulers/spend, security surface, and the numbers the pages show. The top
items were re-checked by hand against the code. Nothing was changed, run or
tested. Ranked most serious first.

### A. Wrong numbers

9. **"Last N days" includes days Google hasn't reported, so every live client
   looks like it is falling (confirmed, high).** `resolveRange`
   ([live.ts:78](src/lib/gsc/live.ts:78)) ends the range at *today* (browser
   local date); the server only trims to stored data when no end is passed
   ([gscApi.mjs:143](server/gscApi.mjs:143)) and the app always passes one.
   The compare period is fully settled. Steady 100 clicks/day reads 2,500 vs
   2,800 (−10.7%) on "Last 28 days" and about −40% on "Last 7 days"; Decaying
   and Δ columns lean down the same way. Reports end at today−3, so dashboard
   and report disagree for the same client. Fix: end "last"/"all" at
   `min(today−3, stored lastDay)` (use `gscToday()`, Pacific), and anchor the
   compare period to that end.

10. **Server sums repeated GSC rows and freezes them as final (confirmed path,
    high on large clients).** `fetchAll` ([gscIngest.mjs:137](server/gscIngest.mjs:137))
    has no de-dupe; the insert does `clicks = clicks + excluded.clicks`
    ([gscStore.mjs:218](server/gscStore.mjs:218)). With `dataState:"all"`,
    Google's order shifts while paging, so a row near a 25k page boundary can
    come back twice (doubled) and its neighbour not at all. The day turning
    final is fetched in the same request as today, so the bad numbers get
    `final=1` and are never re-fetched. The browser copy already guards this
    ([api.ts:93](src/lib/gsc/api.ts:93)). Fix: first-sighting-wins de-dupe in
    `fetchAll`, overwrite on conflict, fetch the finalising day on its own.

11. **Totals ignore exclusions; lists apply them (confirmed, medium).**
    `useSnapshotTotals` ([useData.ts:646](src/lib/useData.ts:646)) and the
    report summaries (`clientSearchData.ts:36`, `mcp/tools/clientReport.mjs:75`)
    sum unfiltered rows. On a hacked site with spam pages excluded, the
    Impressions KPI and report headline still count the spam ("impressions
    +300%") while the tables beside them show nothing behind it.

12. **Cannibalisation share is diluted by the Business Profile link
    (confirmed, medium).** [cannibalisation.ts:182](src/lib/rank/cannibalisation.ts:182)
    computes share against all impressions including `gbp:` rows, then filters
    `gbp:` out of the competitors. 900 profile / 80 page A / 20 page B → A is
    8%, under the 10% bar, never flagged. For local shops this undercounts
    badly. Fix: share against organic impressions when the profile is excluded.

13. **"Did it work?" files 0 → many clicks as "too few clicks" (confirmed,
    medium).** `pct` returns null when before is 0
    ([placement/results.ts:141](src/lib/placement/results.ts:141)) →
    `work/results.ts` verdict "too-little-data". A new page going 0 → 150
    clicks is filed as unreadable — the biggest wins vanish from What Worked.

14. **Portfolio / "Since" page-1 and top-3 counts compare different keyword
    lists (confirmed, medium).** `report/portfolio.ts:95`, `report/year.ts:50`,
    `report/since.ts:107`. Adding 30 keywords (12 already on page 1) shows
    "page 1: 3 → 15" when the original 10 didn't move. Map-grid already matches
    keyword-by-keyword; these should too.

15. **Costs "Against last month" compares a partial month to a full one
    (confirmed, low–medium).** `costs/report.ts:231`. On the 9th it reads
    "−78% on September".

16. **Smaller:** What Worked keeps the previous client's table while the next
    loads, or forever if it fails (`WhatWorked.tsx:29`); Avg. position change
    shown as % of rank instead of "2 places" and sparkline plots no-data days
    as position 0 (`KpiCard.tsx:22`, `TodaysFocus.tsx:58`); monthly page
    winners/losers not scaled per day (`report/monthly.ts:266`); settled lag
    is 3 days in the app but 4 in the store (`coverage.ts:26` vs
    `gscIngest.mjs:38`); GSC "gone" alerts can fire for low-impression
    keywords outside the recent top-3,000 (`gscAlerts.mjs:177`).

### B. Money

17. **Failed organic rank checks are re-bought every pass (confirmed,
    medium–high).** `lastChecked` ([marketStore.mjs:647](server/marketStore.mjs:647))
    only sees `error IS NULL` rows, and the organic due check
    ([rankScheduler.mjs:201](server/rankScheduler.mjs:201)) never looks at
    failures (map pack / Local Finder do: wait a day, then a week). A
    45-minute timeout is already billed, the task id is kept but never
    collected, and the next pass pays again — up to the $25/day DataForSEO
    ceiling, which then blocks everything else that day. Fix: same failure
    back-off as map checks, and collect timed-out tasks by id.

18. **"All shops nearby" retries a failed pull every 15 minutes (confirmed,
    medium).** [areaShops.mjs:80](server/areaShops.mjs:80): a failed search
    stores nothing, so it stays due; each try reserves $0.066 (~$6/day per
    client). Three or four stuck clients eat the shared daily ceiling. Fix:
    record the failed attempt, wait a day, stop after two.

19. **Two AI "run now" requests can buy the same runs twice (confirmed,
    medium).** `aiScheduler.mjs:353` — after waiting for the current tick, a
    forced run sets `running` without re-checking; rows are marked posted only
    after the network call. Double-clicking "Run all now" buys two cycles.

20. **If the spend files can't be written, every daily ceiling turns off
    silently (confirmed, medium, unlikely).** `companionMount.mjs:126,140`
    swallow write errors; an unreadable file counts as $0 spent (`:63`). Disk
    full on Hostinger = no caps, no warning. Fix: refuse the reservation and
    log loudly.

21. **Measured monthly cost undercounts (confirmed, low–medium).**
    `costMeasured.mjs:56` skips paid-but-failed checks; GBP reads, scheduled
    backlink pulls and placement index checks aren't counted at all. The daily
    spend log uses reservations (estimates). Neither view is the real bill.
    Also `docs/SWITCHES.md:32` says the placement monitor is free; it pays
    ~$0.002 per live link per month for index checks.

22. **Smaller:** manual GBP / volumes / area pulls have no in-progress guard
    against the scheduler (`marketApi.mjs:212,274,295`); "Check now" during a
    scheduled run silently drops the client/force options
    (`rankScheduler.mjs:810`); the AI ceiling counts estimates, real
    Claude/Perplexity charges can exceed them.

### C. Data that can be lost

23. **A restored client can be permanently deleted by another device
    (confirmed path, high).** The trash expiry sweep
    ([appState.tsx:540](src/store/appState.tsx:540)) runs on `ready`, which
    can be set from the local copy before the vault is pulled. Laptop B,
    opened after the purge date with a stale copy where X is still trashed,
    archives X, deletes its server GSC history/backlinks/activity, then
    deletes locally — and its own unsaved delete wins on the next sync
    (`vault.ts:974`). Fix: sweep only after a fresh pull settles, and have
    `/api/backup/archive` refuse unless the *server's* copy is trashed and past
    purge.

24. **Off-server backup can stop silently (confirmed, medium–high).** It waits
    for today's local GSC copy (`index.mjs:238`); if that copy fails (e.g.
    the free-disk check, `gscBackup.mjs:40`) it only logs, and the R2 run
    returns `ok:true, skipped` (`offsiteBackup.mjs:385`). The Backups card keeps
    showing the last success in green whatever its age. If the GSC store
    failed to open, `gsc.sqlite` is left out of the set with no problem entry.
    Fix: raise `backup-failed` when the newest set is >36 h old.

25. **Activity log deletes history (confirmed, medium).**
    [activityLog.mjs:61](server/activityLog.mjs:61) renames over
    `activity.1.jsonl` at 16 MB, so everything older than the last two files is
    gone, and only `activity.jsonl` is in the daily set. DATA-PLAN says
    "Never". Fix: dated rotation files, all included in backups and reads.

26. **Today's R2 set is deleted before the new one is uploaded (confirmed,
    medium).** [offsiteBackup.mjs:419](server/offsiteBackup.mjs:419): if the
    upload then fails, today has no set. Cap-making also removes sets that
    retention would keep (`:444`), against DATA-PLAN §2.6 ("nothing deleted to
    make room without the user's yes"). Fix: replace today's set only after
    the new one is verified; raise `cap-blocked` instead of deleting
    non-retention sets.

27. **Permanent delete leaves six tables behind; they come back after 90 days
    (confirmed, medium).** `deleteProjectData` (`projects.ts:39`) skips
    `placementKit`, `placementVersion`, `authorProfile`, `prRelease`,
    `syndication`, `lmDecision`. The delete marker expires after 90 days
    (`vault.ts:99`), then the orphans spread to every device. Fix: use the same
    `projectChildren()` schema scan the vault uses.

28. **Claude's MCP edits can be silently undone (confirmed, medium).** An
    unsaved local row wins whole (`vault.ts:1060`); an MCP patch replaces the
    whole row (`vaultPatch.mjs:338`). Claude marks an issue fixed, the operator
    has an unsaved note edit on it, the next browser save reverts the status.

29. **A purged client's GSC data gets re-downloaded (likely, medium).** If a
    later purge step throws after the GSC delete, the project stays in the
    client list and `gscAutoSync.mjs:33` re-tracks it within 2 minutes, pulling
    16 months back. Fix: remember deliberate deletes; auto-sync skips them.

30. **Smaller:** restore is a merge, so it can't undo a bad import
    (`vault.ts:1518`); any restart with the vault file missing re-arms the
    "empty vault" sentinel and disables the shrink guard (`index.mjs:1305`);
    permanent delete proceeds without an archive on a 404/503 from the archive
    call (`projectPurge.ts:46`); no fsync before rename, and the off-site state
    file uses one shared `.tmp` path (`offsiteBackup.mjs:305`); the monthly
    restore drill checks bytes and counts but never does a real restore, and
    client archives have no re-import tool.

### D. Server reliability

31. **A GSC read that times out is re-run on the main thread (confirmed,
    medium).** `gscReader.mjs:122` treats "timed out" as a reason to fall back,
    so a 60 s+ all-history query then runs synchronously and sign-in and the
    vault stop answering. Terminating the worker also fails every other read in
    flight, and they all fall back too. Fix: 503 on timeout; fall back only
    when the worker never started.

32. **Online GSC backup can restart forever during a backfill (likely,
    medium).** The paced SQLite backup (`gscBackup.mjs:93`) restarts whenever
    the write worker commits. A pre-delete backup during a first backfill hits
    the 30-minute timeout and the delete is refused. Fix: `VACUUM INTO` on the
    worker, or pause ingest during backup.

33. **Smaller:** main-thread `setTracked` can block up to 15 s behind a big
    write transaction (`gscStore.mjs:137`); a Sync click while the 6-hourly
    timer fires makes the full sweep skip, so every other client waits 12 h
    (`gscIngest.mjs:200`).

### E. Security (beyond what's above)

No critical/high/medium issues. Two lows:

34. SERP screenshot download takes any https URL from DataForSEO's reply and
    uses plain `fetch`, not `safeFetch`
    (`companion/providers/dataforseo.mjs:866`).
35. Saved placement-page HTML snapshots open as live pages on R2 (other
    origin, so no session access, but spam-page scripts run under a link from
    your tool). Serve with `Content-Disposition: attachment`.

Design notes: "browser-only" key/token routes trust `Sec-Fetch-Site`, which a
non-browser client can set; MCP `dryRun`/`confirm` are prompts, not server
guards — the daily spend ceiling is the real limit; stale comment in
`integrationTokens.mjs:9` ("no scope writes the vault" — `results` writes
Issues).

**Held up:** every route except the known public ones is behind the session;
integration tokens hashed and constant-time compared; uploads sniffed by
bytes, SVG/HTML refused, served from R2; `static.mjs` traversal closed;
`safeFetch` blocks private addresses per hop; companion bound to 127.0.0.1
with Host check; no secrets tracked in git; no `innerHTML` sinks. Position is
impression-weighted and CTR is clicks/impressions everywhere; CSV export
escapes formulas; client-switch races are guarded in the main hooks; spend
ceilings are locked check-and-record and survive restarts; vault writes are
temp+rename with one writer and a re-checked base version.

---

## Third pass — every page + MCP parity (2026-10-09)

Six read-only reviews: four split the 28 pages, two compared every MCP tool
with the page that computes the same thing. Top items re-checked by hand.
Nothing changed, run or tested. Numbering continues from above.

### F. Data that can be wiped or doubled by a normal click

36. **One "outside area" chip on Local can wipe a client's city list
    (confirmed, high).** [Locations.tsx:117](src/views/Locations.tsx:117)
    saves `[...localPlaces, new]`, but the grid reads the older `cities` list
    whenever `localPlaces` is empty ([useLocalGrid.ts:68](src/lib/local/useLocalGrid.ts:68)).
    A client whose places are only in `cities`: one click replaces 10 cities
    with 1. Double-click adds it twice. `LocalPlacesDialog.tsx:48` has the same
    starting point. Fix: seed from `cities` when `localPlaces` is empty; dedupe;
    busy state.

37. **File imports are synced into the vault with no row cap (confirmed,
    medium–high).** `queryRow`, `pageRow`, `queryPageRow`, `dateRow` are not in
    `UNSYNCED_TABLES` ([vault.ts:127](src/lib/vault.ts:127)). A 100k-row
    query×page CSV goes straight into the vault — the thing that once took the
    server down at 184 MB. Fix: keep file-import rows local-only like
    `rankFact`, or cap per import.

38. **Imports double numbers silently (confirmed, medium).** Picking the same
    table twice (e.g. `Queries.csv` plus the ZIP it came from) sums clicks
    (`parse.worker.ts:177`); re-importing the same export creates another full
    snapshot and makes it active (`importer.ts:111` never passes
    `replaceExisting`). No check that the file's URLs are on the client's
    domain. No size / unzip cap and no Cancel, so an OOM leaves "Importing…"
    stuck.

39. **Spanish/Italian/Portuguese exports lose the Devices table (confirmed,
    low–medium).** "dispositivo" contains `pos` and position is tested first
    ([normalize.ts:36](src/lib/import/normalize.ts:36)). Dutch "Apparaat" isn't
    matched at all; localised "search type" filter lines are ignored, so an
    Image/Discover export looks like web data; Windows-1252 CSVs are decoded as
    UTF-8.

40. **Picking a GSC property saves it at once, no confirm, no domain check
    (likely, medium).** `GscConnect.tsx:494`. A mis-click on another client's
    property is vault-synced and auto-sync may pull 16 months of the wrong site.

41. **Client website edit doesn't change the matched domain (confirmed,
    medium).** `projectDomain` reads `domain` first (`projectDomain.ts:37`); the
    Client page only edits `business.website`, and nothing in the UI sets
    `domain`. A client that moves domain keeps being matched on the old one by
    SERP, Rank, AI, grid and backlinks. Website field has no validation; a
    failed Save shows nothing.

42. **"Project started" box on Competitors → What changed rewrites the
    baseline with no confirm (confirmed, medium).** `ChangeLog.tsx:188`. The
    Client page's version asks first and caps at today. Clearing the box wipes
    the baseline that drives Since, Year, Portfolio and Timeline.

43. **Marketplace star/reject clicks are lost during an import (confirmed,
    medium–high).** Table frozen during a run (`useVendorRows.ts:122`), buttons
    still flip the saved status; you see no change, click again, undo yourself.
    Un-reject always returns to "Available", losing Contacted/Purchased.
    "Force re-check" overwrites hand-typed prices.

44. **Un-starring a backlink queue item deletes it, notes and disavow mark
    included, no confirm (confirmed by review, medium).** `QueueButton.tsx:28`,
    `actions.ts:23`; keyed by page, so other targets' items go too.
    Compare → "Mark all N as spam" writes a global spam flag with no confirm.

45. **Duplicates on repeat clicks:** Local cell "Add to Work Plan" every time
    the cell is reopened (`LocalCellDrawer.tsx:64`); Link Plan "Add"
    (`LinkPlan.tsx:524`); Work Plan "Add work" (`AddWork.tsx:27`); Compare →
    "Plan a link" (no `dedupeKey`); "Log as a Google update" after a failed
    server save; "Load sample data" makes a new sample client every click;
    "New playbook" double-click.

### G. What reaches a client

46. **Headline saved during a rebuild is lost (confirmed, medium).**
    [reportService.mjs:281](server/reportService.mjs:281) reads `headlineEdit`
    before awaiting the evidence run and build, then writes that old value back.
    Save stays clickable during Rebuild. Approve then locks the wrong text.
    **Approve also ignores unsaved headline edits** (`Reports.tsx:257`) — they
    live only in the editor.

47. **Work-line edit + immediate rebuild uses old data (likely, medium).**
    `saveWork` writes locally and rebuilds at once (`Reports.tsx:344`); the
    server builds from the vault, which gets the change after a background
    save. Fix: `await flushSync()` first.

48. **A first month (or a half-stored previous month) reads as a month of wins
    (confirmed, medium).** With no usable previous month the earlier lists are
    empty (`report/gather.ts:84`), so every page with 10+ clicks is "gained"
    and every non-brand page-1 keyword "reached page 1 (before: not ranking)",
    and the headline says so. Keyword lists capped at 1,000 make low-click
    page-1 keywords look new too.

49. **"Did it work?" wording overclaims (confirmed, medium).** The "Read
    after" column says 56 or 90 days by item age but the verdict is the
    shortest ready window (28) (`workGroups.ts:106`, `work/results.ts:215`);
    "other changes in the window (listed)" — nothing is listed, Google updates
    and annotations are read but never passed to the report; site-wide work has
    no control group, so a seasonal rise reads "Up after the work".

50. **Reopened issues still reported as fixed; a re-fix never counted
    (confirmed, medium).** `fixedOn` is set once (`issues/model.ts:142`);
    `issues/month.ts:146` counts it whatever the month-end status. Issue dates
    are UTC (`issues/store.ts:9`) while work dates are local, so 6 pm Pacific on
    Sept 30 lands in different months.

51. **Share links outlive the client and older approved Since/Year links
    can't be seen or revoked (confirmed, low–medium).** `byToken`
    ([reportStore.mjs:252](server/reportStore.mjs:252)) never checks the client
    exists; permanent delete doesn't touch the report store; the panel only
    shows the newest Since/Year page.

52. **Portfolio shows a false rise for a client still downloading history
    (confirmed, medium).** Queued/syncing clients get numbers
    (`Portfolio.tsx:442`); half-stored previous 28 days → "+300%" and counted
    in "Clients up 10%+". The server already returns `days`; unused.

53. **Smaller:** a client-facing line can't be cleared back to standard
    wording (`evidence.ts:50`); Year in review shows agency-wide "what works"
    counts to the client (`year.ts:248` — confirm intended); the auto-build on
    the 4th can freeze an unfinalised last day; "Reopen" on a work item wipes
    done date and proof with no confirm (`model.ts:124`); restoring a dropped
    item lands it in Overdue; Game Plan re-add brings back old "done" status;
    Issues "Google after" shows "reading…" forever on failure; all-clients
    Issues includes trashed clients.

### H. Wrong numbers on pages

54. **Rank Tracker Clicks card compares windows of different lengths
    (confirmed, medium).** After-window cut at the pivot
    (`RankTracker.tsx:142`), card sums raw clicks (`:461`): pivot 10 days ago,
    28-day window → "2,800 → 1,000". New/lost counts skewed the same way.

55. **Map grid "change since last scan" and "Compare with" mix grid shapes
    (confirmed, medium).** Points matched by row/column (`grid/metrics.ts:86`)
    across any size, spacing, pin or device (`marketApi.mjs:337`,
    `MapGrid.tsx:338`); a newer compare scan flips the arrows. An empty Maps
    reply with no error counts as "not ranking here" (`gridScanner.mjs:113`). A
    sister branch with the same website counts as the client even when the
    client's listing id is known (`gbp/compare.ts:110`).

56. **AI Visibility: no answer counts as "not mentioned" (confirmed,
    medium).** Empty/unreadable replies are analysed as answers
    ([aiScheduler.mjs:111](server/aiScheduler.mjs:111)) and add to the "of N".
    A provider format change would read as zero visibility. Editing a prompt's
    wording keeps its id, so the cycle change compares two different questions.

57. **Backlinks: ugc/sponsored counted as dofollow; lost links in domain
    totals (confirmed, medium).** `reconcile.ts:619` counts anything without
    `nofollow` as followed (`linksToPage.ts:219` gets it right). Lost links feed
    domain totals and bucket. All Links CSV exports the grouped rows, silently
    dropping links. Anchor profile counts no-anchor-data links as "Empty /
    image". Companion sync sends rows from replaced exports. Overview tiles and
    the report include quarantined spam domains.

58. **Money pages disagree (confirmed, medium).** Link spend "This month"
    includes future months (`LinkSpend.tsx:87`, no upper bound); a paid link
    later cancelled drops to $0 (`SPENDING_STATUSES`, `linkplan/model.ts:33`,
    also `costMeasured.mjs:130`); Link Plan budget card uses price only and adds
    currencies together (`model.ts:120`) while Link spend/Costs use price+fees
    per currency; every Link Plan form entry is stored as USD; Costs re-splits
    past months with today's client list (`costApi.mjs:45`) and a failed vault
    read shows "No client is active"; "Money saved" compares a full month's
    tool price to partial spend and shows negatives as savings.

59. **PR: the same pickup on two versions counts twice; `prSpend` sums every
    sent version (confirmed, medium).** Syndication id includes the release id
    (`syndicationRows.ts:28`); [costs.ts:135](src/lib/placement/costs.ts:135)
    adds each sent/published version ($300 × 2 = $600), and
    `report/monthly.ts:365` repeats it. Marketplace € / £ prices shown as $;
    a plain "Price" column is ignored on import.

60. **Smaller page items:** Position sort puts lost keywords (position 0) first
    (`DataTable.tsx:351`); Keywords/Pages search and preset carry over to the
    next client (`appState.tsx:100`); "All snapshots" unreachable for live
    clients; Page Keywords shows a false "no data — file imports don't include
    it" while loading and shows client A's URL after switching to B; Local
    "Open in Keywords" builds a search that never matches
    (`LocalCellDrawer.tsx:180`); Local demand ignores exclusions and a failed
    place lookup reads "No local demand"; "All shops nearby" prints a fixed
    car-detailing category list for every client (`AreaShops.tsx:110`);
    widening the radius marks every shop in the new ring "new"; Tracked
    keywords and SERP CSVs export placeholder numbers (999, 1000, −1, 99);
    Rank Tracker and SERP Tracker match subdomains differently; SERP "No checks
    yet" ignores server-side scheduled checks; Campaigns footer says "all done"
    for steps no client has, and a work item moved month breaks the grid;
    What Worked Links tab keeps the previous client's page.

### I. MCP gives different answers from the app

61. **Opportunity score is an old copy of the app's formula (confirmed,
    high).** [engine.mjs:23](mcp/engine.mjs:23) vs
    `src/lib/engine/opportunities.ts:45`: no per-month scaling (a 90-day range
    reads ~3× the app), no "within half a place of target" rule, no
    no-position guard; presets all sort by score. Position 1.3 / 2,000 impr /
    10% CTR scores 0 in the app, ~370 in the MCP. Affects `top_opportunities`,
    `search_keywords`, `opportunities`. Fix: import the app's module.

62. **Start date written to the wrong field (confirmed, medium–high).**
    `create_project`/`update_project` set `startedAt` only
    ([clients.mjs:229](mcp/tools/clients.mjs:229)); baselines, backups kept for
    good and cost start month read `startedOn`. A client created by Claude
    never gets a baseline; an edit by Claude splits the two dates. Fix:
    `startPatch(day)`.

63. **Five paid switches write during a dry run when switching off
    (confirmed, medium).** `set_gbp_tracking`, `set_area_shops`
    (`area.mjs:66`, `gbp.mjs:151`), `set_local_finder`,
    `set_report_screenshots`, `set_keyword_volumes` — `dryRun` only checked on
    the "on" path; reports `wrote:true`.

64. **`site_integrity` goes quiet once spam pages are excluded (confirmed,
    medium).** MCP applies exclusions (`health.mjs:173`); the app's alarm reads
    raw rows (`integrity/check.ts:270`). Exactly the case it exists for.

65. **Rank history and positions differ (confirmed, medium).**
    `rank_history`/`serp_snapshot` read only the vault's newest scheduled check
    per keyword (`rank.mjs:190`), not the market-store history the page uses —
    90 daily checks show as 1 point. Rank Tracker asks for 20 result rows and
    the MCP for 100 (`rankTable.mjs:85` vs `market/client.ts:49`); local-pack
    rows use up slots first, so the page says ">100" where the MCP says #25.

66. **`campaign_status` answers for the wrong playbook on a typo (confirmed,
    medium).** [server.mjs:962](mcp/server.mjs:962) falls back to `books[0]`.

67. **Smaller MCP drifts:** `set_rank_schedule` resets depth and device to
    defaults when only cadence is passed (`competitors.mjs:224`); empty brand
    terms list re-derived (`gscSource.mjs:119`, also `anchors.mjs:93` and the
    app's own `clientSearchData.ts:33`); excluded-keyword detection and
    `injected_domains` read only 50k rows vs the app's 500k–1M;
    `draft_monthly_plan` can pick an excluded spam URL as the target page;
    `list_activity` shows the placement monitor's writes as Claude's;
    `what_it_takes` turns a 503 into "no check yet — run a paid check";
    `anchor_plan_check` exact-match share differs from the kit check;
    `fleet_overview` ends at today−2 vs Portfolio's today−3 and includes
    trashed clients; most write/spend tools don't refuse trashed clients
    (`toolkit.mjs` `resolveProject`), and `placement_recheck all` pays for them
    on the server; `record_live_version` pays ~$0.002 with no confirm;
    `serp_changes`, `page_changes`, `list_serp_checks` truncate silently (the
    last drops the *newest* rows); `wrote:true` when nothing ran; PR images
    uploaded before the copy is checked; `list_costs` truncation note
    overwritten; `evidence_run_now` dry run counts "cancelled" (no such
    status); `work_results` "which kinds work" is a different measure from What
    Worked. Known #11 (totals ignore exclusions) also reaches `summary` and the
    baseline.

### Checked and fine (third pass)

No path lets client A's report show client B's data; share links serve only
the stored approved HTML; every report write refuses an approved report.
Views remount per client, so most stale-after-switch bugs are closed. Data
table export = rows on screen, formula cells neutralised; regex search runs in
a worker with a time limit. Import parsing handles BOM/UTF-16, delimiters,
decimal commas, day-first dates. SERP Tracker separates "check failed",
"not in top N", "no pack shown". Every other MCP write tool's dry run is truly
dry; spend tools preview without spending; vault writes retry on 412; PR
approval needs the user's yes and refuses `approvedBy: claude`. URL keys
normalise scheme, www, slash, tracking params. Costs ledger never deletes and
never adds currencies together.
