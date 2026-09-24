# Handoff — 2026-09-24: rate limits, vault out-of-memory, and the lifetime GSC store

**Session:** `claude/ranklens-rate-limiting-1bffa8` (worktree `ranklens-rate-limiting-1bffa8`)
**Deployed from:** `claude/github-repo-push-84767e` (Hostinger auto-deploys this branch)
**Commits:** `437245b` → `27a11b8`, all pushed and live (listed at the end)
**Read this before touching:** `server/vaultCore.mjs`, `server/gsc*.mjs`, `server/index.mjs` (rate limits, `/api/gsc`), `mcp/*`, `src/lib/gsc/live.ts`, `src/lib/useData.ts`, `src/lib/gsc/prune.ts`, `src/lib/import/importer.ts` (`replaceExisting`), `src/store/appState.tsx`, the date picker, the Sync buttons.

---

## 1. What was wrong (root causes, not symptoms)

| # | Symptom | Root cause | Fixed in |
|---|---|---|---|
| 1 | The MCP got HTTP 429 while reading RankLens | `/__vault/meta` shared the 10/min read bucket with `/__vault/snapshot`. Every open tab polls `/meta` every 4 s (15/min), so one tab was already over the limit, and the MCP on the same IP was blocked for the rest of the minute. | `437245b` |
| 2 | One Claude turn fired 6 logins and 6 × 184 MB downloads | The MCP cache missed on every parallel tool call when cold. No in-flight dedup, and no cookie reuse. | `437245b` |
| 3 | **Nothing reached the hosted vault after 2026-08-20 14:35** | `countsOf()` ran a full `JSON.parse` over the 184 MB payload up to 3× per save, while holding two full copies as strings. Measured locally: 1.9 GB peak, and an out-of-memory crash under a 1 GB heap. The crash can't be caught, so the browser saw only a dropped socket and retried. | `94992d4` |
| 4 | The browser held a month of data that was not on the server, while the sidebar said "Synced" | After reload, `initVault` saw the server mtime equal to the seen mtime and skipped. Local-only rows were never pushed until the next edit. **Not fixed here**; see §7. | — |
| 5 | 1.67M rows, about 515 MB, in one browser | **Snapshots.** Every GSC date range was stored as a full copy (`ensureRangeSnapshot`). The rolling "last 28 days" moved daily, so the daily sweep added a full copy per client per day. That came to 287 overlapping 28-day copies plus 34 × 16-month copies. 88% of all data was GSC snapshot rows. | `227d8db` … `27a11b8` |
| 6 | Whole-database sync can't scale and can't delete | Every save PUTs the entire IndexedDB, and `restoreData` is upsert-only, so deletes never propagate. **The architecture is unchanged for non-GSC tables**, but GSC data no longer goes through it (§3). | partly |

Two things are **not** root causes, although both were suspected:
- The "Local" tab stores **nothing** of its own. It is computed from `queryRow.geo`, so removing it frees 0 bytes. It was left alone.
- Spam backlinks are **not** stored twice. The spam tab is a filter over `linkEntity`. The actual duplication there is that old imports are kept in full. **Backlinks were deliberately not touched, on the user's instruction.**

---

## 2. Server fixes (commits `437245b`, `94992d4`)

**Rate limits**, in `server/index.mjs`, keyed per IP (see §6 for how the IP is now derived):
- `/__vault/meta` has its own bucket at **120/min**, `vget` (snapshot and backups) **10/min**, and `vput` **30/min**.
- Every 429 now sends `Retry-After`. The audit branch additionally adds `error` and `retryAfterMs`, so keep those.
- `/api/gsc/*` GETs have **no** rate limit. POSTs are 10/min.

**The vault save path**, in `server/vaultCore.mjs`:
- `countsOf()` is a **byte scanner**, never `JSON.parse`. It validates structure (strings, escapes, bracket matching, commas) and counts top-level array elements. It gives the same counts as `JSON.parse` on all 22 tables of the real vault, and is faster.
- Payloads stay as **Buffers** end to end, and backups gzip asynchronously.
- Result: a save peaks at 518 MB instead of 1.9 GB, and works with a 384 MB heap cap.
- **Never reintroduce `JSON.parse`, `readFile(..., "utf8")` or `gzipSync` on the whole vault on the server.** Small bodies such as the restore name or sidecars are fine.

**The MCP**, in `mcp/vaultSource.mjs`:
- `authedFetch()` handles one sign-in, reuses the cookie until a 401, and waits out one 429 for its `Retry-After`.
- Concurrent `loadFromVault()` calls share a single fetch.

---

## 3. The lifetime GSC store (commits `227d8db`, `c31ed17`, `27a11b8`)

**Goal, in the user's words:** store GSC once, keep it for the life of the site (5+ years, past Google's 16 months), add new days, update rows rather than creating copies, and serve one client at a time.

### Storage: `server/gscStore.mjs`
- Uses `node:sqlite` (Node 22.13+; Hostinger runs 22.x, confirmed working). The file is `STATE_DIR/gsc/gsc.sqlite`, outside the deploy tree.
- One row per **property per day per dimension value**, in tables `d_total`, `d_query`, `d_page`, `d_qp` (query×page), `d_device` and `d_country`.
  - Query and URL text are stored once, in the `term` and `url` dictionaries.
  - `fetched` records which days are held and whether each is final. `tracked` holds the opt-in sync list.
- **A range is never stored.** It is summed on request: clicks and impressions are summed, and position is weighted as `SUM(pos*impr)/SUM(impr)`.
  - Verified against the live API. Summed days match Google's own window figures **exactly** (counts, clicks, impressions, top-50 positions) for 28 days, 3 months and 16 months, for SFSC and NVS.
- `replaceDays()` writes a day by deleting that property+day's rows and inserting Google's answer, in one transaction. **That is "update, not copy".**
- `deleteSite()` is the only delete path, and it removes a whole property. `compactIfSparse()` runs VACUUM plus `wal_checkpoint(TRUNCATE)` when more than 25% of the file is free pages, at boot and after a delete. It took the file from 121 MB to 16 MB.
- `backupTo()` does `VACUUM INTO`. A daily copy is taken and 7 are kept. **This is the only copy of days Google has deleted, so never drop it.**

### Fetcher: `server/gscIngest.mjs`
- Runs in-process (Hostinger has no cron): 2 minutes after boot, then every 6 hours.
- **Only tracked properties.** Syncing is opt-in, per the user.
- It fetches days never fetched (from 16 months back up to **today**, because dataState "all" serves the day in progress) plus non-final days (the last 4). Final days are never fetched again.
- It is resumable, since progress is the `fetched` table. If a site is untracked mid-backfill, it stops before writing.
- Cost: an SFSC backfill is 294 requests, 76 s and 13.8 MB. After that, a run is about 6 requests per property.

### API: `server/gscApi.mjs`, mounted at `/api/gsc/*`, auth required, gzipped when over 4 KB
- `status`, `clients`
- `summary`, `queries`, `pages`, `query-pages` (`query=` / `page=` substring / `page_exact=`), `series`, `devices`, `countries`
  - These take `client=` (id, project id, or name) and `start`/`end`, defaulting to the last 28 days with data.
- `POST refresh` (which also tracks the client), `POST track?on=0|1`, and `DELETE data?confirm=<clientId>`.

### Client rules for classification
- The browser now pushes `rules` (brand terms, cities, services, excluded pages and patterns) with `/v1/clients/sync`. See `companionSync.ts` and `cleanRules()` in `companion/server.mjs`.

### MCP: `mcp/gscSource.mjs` and `mcp/server.mjs`
- The GSC tools ask `/api/gsc` for **one client and one range** instead of downloading the vault. A summary is about 400 bytes, against 184 MB before.
- Every GSC tool takes optional `start`/`end`. There are new tools `gsc_history` and `top_pages`.
- Keywords are classified with **the app's own `src/lib/engine/enrich.ts`**, imported directly: Node 22.18+ strips the types, and the file has only type imports. Keep it that way. If it grows a runtime import with an `@/` alias, the MCP breaks.
- If the store is unavailable, the tools fall back to the vault snapshot path.
- Backlink, work and campaign tools still read the vault.
- **The MCP runs from the main checkout** (`/Users/kalrajvirk/Claude/RankLens/mcp/server.mjs`). After MCP changes, fast-forward `main` there and start a new Claude session.

---

## 4. The app reads live ranges instead of snapshots (commit `67ff6ec`)

**The rule:** viewing, picking a range, or comparing **must never write**, in the browser or on the server.

- **Range ids.** The app's `activeSnapshotId` / `compareSnapshotId` can be a range id: `range:<projectId>:last:<N>` (relative, so it moves with today), `range:<projectId>:all` (all stored history), or `range:<projectId>:<start>:<end>`. Use `isRangeId`, `resolveRange`, `rangeId`, `previousPeriod`, `sameLastYear` and `rangeLabel` from `src/lib/gsc/live.ts`.
- **The one reader** is `rowsFor(kind, id, filter?)` and the hook `useRows(kind, id, filter?)`. A snapshot id reads Dexie; a range id reads `/api/gsc`. Rows come back **in the same shape** as the snapshot rows, with `snapshotId` set to the range id. Keywords are classified on the way out with the client's current rules.
  - Answers are cached **in memory only**, with a 10-minute TTL and at most 60 entries.
  - `invalidateLive(projectId)` clears them. It is called after a sync and after a rules change.
- **Every GSC data read in the UI must go through `useRows`/`rowsFor`** (or the wrappers in `useData.ts`: `useQueryRows`, `usePageRows`, `useDateRows`, `useDeviceRows`, `useCountryRows`, `useQueryPageRows`). A direct `db.queryRow.where("snapshotId")…` silently shows nothing for a live range.
  - Converted so far: `useData` hooks, Today's Focus, PageKeywords, DetailDrawer, CommandBar, and `integrity/check.ts`.
- **Mode.** `useLiveGsc(projectId)` returns `"live"` when `/api/gsc/clients` answers and the project has a `gscProperty`, and `"legacy"` otherwise (local Vite dev, an older server). Legacy keeps the old snapshot behaviour.
- **Compare.** For a range, `resolveCompareId` returns the previous period of the same length by default. The Topbar `LiveCompare` offers "Same period last year". `setActiveSnapshotId` resets compare when a range is picked.
- **Date picker.** In live mode it selects instantly and saves nothing. It adds "All stored history", limits custom ranges by `stored.firstDay`, and shows "Sync 16 months" for a client that has never been synced.
- **Sync.** `SyncGscButton`, the Imports `GscConnect` "Sync now" and the picker prompt all call `syncClient()`. That is POST `/api/gsc/refresh`, then polling until the server's own `lastRunAt` changes (not the browser clock).
- **Automatic refresh.**
  - In live mode, `App.tsx` no longer runs `silentlyRefreshGsc` or `sweepAllProjectsOncePerDay`, because those created the snapshot copies.
  - Opening a **tracked** client nudges the server only if it has not fetched in the last hour. It never opts a client in.
  - A live client always opens on `last:28`.
- **appState.** A persisted range id for the same project survives reload. The "follow a vanished snapshot" guard **skips range ids**. Before this fix it would have thrown every live range back to a stored snapshot.
- Other screens now say "date range" instead of "snapshot" where that applies, and the sidebar health dot counts server-stored days.

Verified in a local server with the real 16-month SFSC store and an empty vault:
- Every screen rendered, and all history showed 1,939 clicks and 421,907 impressions, matching Google.
- **IndexedDB then held 0 snapshots and 0 GSC rows, and the vault was never written.**

On the live site, a NVS Sync fetched only today (487 → 488 days), with no new snapshots and no vault write.

---

## 5. Snapshot hygiene and cleanup (commits `c31ed17`, `031d78a`, `df841e9`)

- `writeParsedSnapshot` with `replaceExisting` (used by GSC sync only, never by file imports) now **also deletes superseded snapshots**. That means the same property and source, ending earlier, with either the same length (the rolling window) or the same start (a Sync that extends to today). This still matters in legacy mode.
- `src/lib/gsc/prune.ts` and `src/components/GscStorageCard.tsx` add Imports → "Search Console data in this browser":
  - Keep GSC for the ticked clients and delete it for the rest, optionally trimming kept clients to one snapshot (the latest 28-day window).
  - Only the 8 GSC tables are opened for writing, in one transaction: `snapshot`, the 6 row tables and `rankFact`. **Every other table is counted before and after, and the save is refused if any count moved.**
  - The save uses the explicit shrink override. The server writes a pre-shrink backup first.

### Data operations performed on PRODUCTION (user-approved)
| Time (PDT) | What | Result |
|---|---|---|
| 13:54 | Store: tracked SFSC and NVS; `DELETE /api/gsc/data` for the other 17 properties | 116 MB → 2 properties |
| 13:59 | Browser cleanup, keeping SFSC and NVS | 318 snapshots and 1,360,792 GSC rows removed. **First vault save since Aug 20**; the unsaved month of non-GSC work (36 backlink imports, 246 work items, 676 profile entries, …) reached the server. Backup: `ranklens-vault.2026-09-24T20-59-06-764Z.pre-shrink.json.gz` |
| 14:08 | Browser cleanup: one snapshot each | 25 snapshots and 134,615 rows removed; vault at 7.9 MB gzipped. Backup: `…21-08-48-025Z.pre-shrink.json.gz` |
| 14:35 | Store compacted at boot | 121 MB → 16 MB |

Nothing outside the GSC tables changed; this was verified server-side, table by table. Backlinks, links, the marketplace, work items, profiles and intake answers are untouched. The local dev vault (`~/.ranklens/vault`) was **not** touched.

**Current state:** 38 projects. GSC is kept only for **So Fresh So Clean Detailers** and **NVS Customs**: tracked and fully backfilled in the store, and each has one legacy 28-day snapshot in the vault, now unused in live mode. Other clients are synced on demand with Sync, which opts them in.

---

## 6. Interactions with other sessions' work

- **`903266e` (client IP).** `RANKLENS_TRUSTED_PROXIES` defaults to 0, so the socket peer is used. Behind Hostinger's proxy, **every client shares one bucket**, including all tabs, devices, the MCP and the login throttle. With the limits above that's fine for one operator. Note that 5 bad passwords lock everyone out for 15 minutes. Don't lower the `vmeta`/`vget` numbers without accounting for the shared bucket.
- **`8897578` (state-code parser in `enrich.ts`).** The MCP imports `enrich.ts` directly, so parser fixes reach it automatically. Keep `enrich.ts` free of runtime `@/` imports.

### Merging into `claude/app-debug-security-audit-64f4e2` (in progress at 14:40, 10 conflicts)
That branch's fixes are good; **keep both sides**. In each conflicted file, the rule is: keep the audit's behaviour (guards, sorting, perf, messages), but GSC reads must go through `useRows`/`rowsFor`, and the live-mode branches must stay.

| File | Keep from the audit | Must keep from this work |
|---|---|---|
| `src/lib/useData.ts` | `chronological`, `EMPTY_*`, memoised excluder, `useExclusion(…, withQueries)`, `unionSnapshots`, `monthlyFactor`, `useDraft`, and the `useTrend(…, activeSnapshotId)` signature | The `useRows` routing in every hook, `resolveCompareId`'s range branch, `useAllRangeId`, `weekly()`, and the exported `use*Rows` wrappers. The audit's `useExclusion` reads `db.pageRow`/`db.queryPageRow` directly: for a range id it must use `useRows("pages"…)` and `useRows("queryPages"…)`, or exclusions do nothing in live mode. `monthlyFactor(activeSnap)`: for a range id derive the days from `resolveRange()`, since there is no Snapshot row. |
| `DateRangePicker.tsx` | The stale-client ref guard, and the inclusive day count (`+1`) | The live branch (`select`, `syncNow`, "All stored history", `firstDay` min, footnote) |
| `SyncGscButton.tsx` | The stale-client/mounted guards, `needsReconnect`/`sessionExpired` messages, and `syncRefreshPlan` for legacy | The `mode === "live"` branch **first**, calling `syncClient()` with no snapshot |
| `GscConnect.tsx` | `syncing` ownership, `connectSignal`, `gscDaysAgo`, reconnect flows | `if (live) { syncClient(...) }` in `doSync`, and hiding the date/coverage inputs plus the live footnote |
| `Sidebar.tsx` | `useSyncStatus`, `confirmShrink`, the "Synced" label | The `useLiveStatusAll()` health-dot counts |
| `CommandBar.tsx` | The added views (Client, Local, Rank Tracker, Work Plan, Campaigns) | `useQueryRows`/`usePageRows` instead of Dexie reads |
| `DetailDrawer.tsx` | Tag transaction, `monthlyFactor`, and `useExclusion(…, false)` | `activeRow` from `useQueryRows`/`usePageRows` (the audit's `db.queryRow.where("query")` finds nothing for a range id), and the weekly-trend heading |
| `Keywords.tsx` / `Pages.tsx` | Module-level `queryText`/`rowId`, `byOpportunity`, `readCursor`, `unionSnapshots` | The "date range" wording, and `useAllProjectQueries`/`Pages` live behaviour |
| `PageKeywords.tsx` | Anything | `usePageRows` plus `useQueryPageRows(…, { pageExact })` |
| `appState.tsx` | Anything | The `isRangeId` exemptions in the bootstrap and the vanished-snapshot guard, and `setActiveSnapshotId` resetting compare for ranges |

**After merging, verify:**
- `npm run typecheck` and `npm run build`.
- `node test/gsc_store_check.mjs`.
- Open a live client and confirm the range label reads `YYYY-MM-DD → YYYY-MM-DD`, then switch ranges and compare. IndexedDB `snapshot` and `queryRow` counts must not change, and `/__vault/meta` mtime must not move.

---

## 7. Invariants — do not break

1. **Viewing never writes.** No snapshot, row or vault save from picking a range, comparing, opening a client, or opening a drawer.
2. **Never parse the whole vault on the server.** Use `countsOf()` (the byte scanner) and Buffers.
3. **Never put bulk GSC rows back into the vault** or into new snapshot tables in live mode.
4. **GSC data reads in the UI go through `rowsFor`/`useRows`.**
5. **Store days are replaced, never appended alongside.** `replaceDays` is the only writer, and `deleteSite` is the only delete path (whole property).
6. **Syncing is opt-in per client** (`tracked`). Opening a client must not opt it in.
7. **Keep the daily `backupTo` of the store.** It is the only copy of days older than 16 months.
8. **`enrich.ts` keeps only type imports** (the MCP imports it directly).
9. **The prune path only writes GSC tables** and verifies every other table's counts before saving.

---

## 8. Known gaps and follow-ups (not done)

- **Status lie after reload (#4):** a browser whose saves failed, then reloaded, shows "Synced" and never pushes local-only rows until an edit. The audit branch's `confirmShrink` covers the blocked case, but not this one.
- **Whole-DB vault sync** for non-GSC tables is unchanged: saves send the whole database, and deletes don't propagate. It's 7.9 MB now, so it's fine for a while. The long-term fix is a per-table/row sync using the same SQLite approach.
- **The Rank Tracker (`rankFact`)** still backfills its own `[date, query]` copy in each browser. It's local-only and upserted, so it isn't bloating the server, but it duplicates `d_query`. The next cleanup is to read it from `/api/gsc/series`.
- **File (CSV/ZIP) imports** remain snapshots. Those exports are period totals with no daily breakdown.
- **The 2 legacy snapshots** (SFSC and NVS) are unused in live mode and can be deleted.
- **`RANKLENS_TRUSTED_PROXIES`:** Hostinger's proxy hop count is unverified, so it stays at 0 (see §6).
- **Pre-existing test failures, not caused by this work** (identical on `903266e`): `metrics_cache_check`, `metrics_fixes_check` and `metrics_migration_check` depend on an old local DB snapshot or schema, and `real_check` needs `/tmp/gsc_real`. The other 28 checks pass. Run them with `npx tsx --tsconfig tsconfig.app.json test/<file>.ts`. DB tests need `npm i --no-save fake-indexeddb`.
- The user asked to keep the "Local" tab. Backlinks: no changes, per the user.

---

## 9. Commits (all on `claude/github-repo-push-84767e`, live)

| Commit | Time (PDT) | Summary |
|---|---|---|
| `437245b` | 11:47 | Separate `/meta` rate-limit bucket, `Retry-After`; MCP fetch dedup and cookie reuse |
| `94992d4` | 11:55 | Vault save out-of-memory: byte-scanner `countsOf`, Buffers, async gzip |
| `227d8db` | 13:03 | Lifetime GSC store, fetcher, `/api/gsc`, MCP per-client tools, client rules push |
| `c31ed17` | 13:53 | Opt-in tracking, guarded delete, Imports cleanup card |
| `031d78a` | 14:05 | One snapshot per client; superseded snapshots replaced on re-sync; follow vanished snapshots |
| `df841e9` | 14:09 | Cleanup summary wording |
| `67ff6ec` | 14:28 | App reads live ranges: range ids, `rowsFor`/`useRows`, compare, picker, sync, auto-refresh, today included, gzip |
| `27a11b8` | 14:33 | Store compaction (VACUUM + checkpoint) |

Useful checks:
- `GET /api/gsc/status`: store size, tracked properties, days stored, and fetcher state.
- `GET /__vault/meta?counts=1`: vault mtime and per-table counts.
- `node test/gsc_store_check.mjs`: the store contract (replace in place, final days untouched, opt-in, delete, compaction).
