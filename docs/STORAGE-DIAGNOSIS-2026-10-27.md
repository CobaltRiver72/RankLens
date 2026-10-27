# Storage and sync: what is breaking, why, and the fixes (2026-10-27)

Read for this: the live server (`/healthz`, `storage_usage`, `backup_status`, the vault's table counts and the 193 backlink imports),
`server/vaultCore.mjs`, `vaultPatch.mjs`, `vaultHashes.mjs`, `src/lib/vault.ts`, `src/lib/backlinks/*`, `mcp/vaultSource.mjs`,
`mcp/vaultWrite.mjs`, `server/v1Read.mjs`, `server/marketStore.mjs`, `server/backlinkPull.mjs`, `server/offsiteBackup.mjs`, and the
builder session "backlinks-out-of-vault" (`server/backlinkStore.mjs`, `server/vaultScan.mjs` on branch `claude/backlinks-store-4e678f`).
Nothing was changed.

> **Measured later the same morning (10:00 AM PDT, a full snapshot download scanned per table): the vault is 828 MB raw, not 449 MB.** The 26 Oct backup manifest predates the 27 Oct save, which carried the re-reconciled entities the refused saves of the days before had not. Per-table bytes: `backlinkRow` 414 MB, `linkEntity` 304 MB, `domainEntity` 86 MB, `linkVendor` 10.6 MB, `serpCheck` 7.9 MB; everything else about 2 MB. The exact table is in `docs/ARCHITECTURE-PLAN.md` §0.

---

## 1. The numbers today (2026-10-27, 9:20 AM PDT save)

| What | Value |
|---|---|
| Vault file (one JSON document) | **449 MB raw, 67 → 132 MB gzipped** (the 10-09 restore test read it at 79 MB raw) |
| Rows in the vault | about 820,000 in 48 tables |
| The four big tables | `backlinkRow` 338,218 · `linkEntity` 261,949 · `domainEntity` 164,147 · `linkVendor` 25,691 |
| Everything else | about 30,000 rows (the records that are actually the vault's job: clients, keywords, work, issues, link plan, profiles) |
| Backlink imports | 193 (Semrush 51, Ahrefs 50, Mangools 45, DataForSEO 36, GSC 8, manual 3), about 1,750 rows each; the biggest clients hold 27,000 (SFSC), 24,500 (SoFlo Suds), 18,000 (Buffalo) |
| Server stores (SQLite, fine) | Search Console 228 MB · market 86 MB (competitor links `bl_link` among it) · GA4 26 MB · AI 13 MB |
| Daily off-site set | 164 MB gz, of which the vault is 67 MB; sets went 58 MB (30 Sep) → 71 MB (21 Oct) → 167 MB (24 Oct) |
| Vault backups on the server disk | 79 files, newest 131 MB; the rule keeps the newest 30 plus one a day for 90 days |
| Server | Hostinger Cloud Startup: 4 GB RAM and a 20 MB/s disk shared by three sites; `node server/index.mjs` with no heap flag |

**What the four big tables are.** `backlinkRow` is every parsed line of every export (raw, 0.8–1.6 KB each). `linkEntity` and
`domainEntity` are the *reconciled* outputs rebuilt from those rows (one per link, one per referring domain, across tools): derived data,
not a record of a decision. `linkVendor` is the shared Link Marketplace directory (every Ahrefs referring-domains CSV ever dropped on it).
Together they are 764,000 of the 820,000 rows and nearly all of the 449 MB. The vault's real job, the 30,000 rows people and Claude
write, is about 5 to 10 MB.

## 2. Why it is falling apart: the vault is one document that every writer uploads whole and every reader downloads whole

Every path below worked at 24 MB and 79 MB. At 449 MB each one is at, or past, a hard limit.

### 2.1 The browser cannot save (the stuck "Syncing…")
- **Every save is a full dump.** `buildBody()` reads every synced table with `toArray()` and `JSON.stringify`s each table into a Blob
  (400 ms after the last write). With 338,000 backlink rows that is a 1 to 2 GB tab and a 132 MB gzipped upload, for a one-row edit.
- **A hard wall is next.** `JSON.stringify(rows)` of one table is one JavaScript string. V8 refuses a string over about 512 MB
  (0x1fffffe8 characters). `backlinkRow` alone is roughly 250–350 MB of JSON today. Raising the server's upload cap from 64 to 192 MB
  (commit 97b9758) made the 27 Oct save land, but the next few imports put one table past the string limit and **no save is possible at
  any cap**.
- **The 412 storm.** A PUT carries `X-Vault-Base-Mtime`. The upload takes minutes (the timeout floor is 32 KB/s, so up to 69 minutes
  for 132 MB). Meanwhile the server moves the vault on its own: the rank scheduler patches `sched|…` rows after every pass, MCP writes
  patch rows, LinkMap posts. Each move makes the in-flight PUT a 412, so the browser pulls, merges, rebuilds the 132 MB body and tries
  again, up to 3 rounds, then backs off from 5 s doubling to 5 minutes. The change log stays "pending", the status line stays "Syncing…",
  and an import that looks saved in one browser is not on the server (Huncho's 21 Oct Ahrefs import was missing on the server on 23 Oct for
  exactly this reason).
- **A second device is minutes away.** A new browser or a cleared one pulls 449 MB and `bulkPut`s 820,000 rows into IndexedDB in
  5,000-row chunks. Phones will not finish it.

### 2.2 The server rewrites 449 MB for a one-row change
- **Every browser save:** stream to a temp file (fine) → `fs.readFile` of the whole 449 MB into a Buffer → `countsOf` scan → rename →
  `hashesOffThread` reads the whole file again in a worker → `maybeBackup` gzips the whole file (at most every 5 minutes) → sidecar. On a
  20 MB/s disk shared by three sites that is about 20 s to read, 20 s to write, 20 s or more to gzip, per save.
- **Every MCP or server-side write** (`/__vault/patch`): `applyPatch` reads the whole file, parses the patched table (`JSON.parse` of one
  table's bytes, the same 512 MB string limit as the browser if the patched table is big), `Buffer.concat`s a new 449 MB file, writes it,
  re-hashes, maybe backs up. One row changed costs about 1 GB of disk IO under the write lock, and every browser PUT waits behind it,
  which feeds the 412 storm above.
- **Memory.** The patch path holds the old Buffer, the new Buffer and a parsed table at once: 1.2 GB or more on a 4 GB box that also
  runs two other sites and the Search Console workers. The build already ran out of heap on Hostinger (`tsc` on 22 Oct); the runtime has
  no `--max-old-space-size`, so a spike simply kills the process.
- **Disk.** The vault backup rule keeps 30 recent files plus one a day for 90 days. At 100–130 MB each that is up to 12 GB of backups on the
  server for the vault alone; the server already held 3.2 GB on 9 Oct, before the imports. The size check only warns at 50 GB.

### 2.3 Every reader of a whole table is broken
- **The MCP** (`readTables` in `mcp/vaultWrite.mjs`) asks `/__vault/tables?names=backlinkRow…` and does `res.json()`. The response body
  is one string before it is parsed: past 512 MB of UTF-16 it throws **"Cannot create a string longer than 0x1fffffe8 characters"**. That
  is the live error. Every backlink MCP tool, and every write tool that reads a big table as its base, fails. `mcp/vaultSource.mjs`
  (`loadFromVault`, the per-project split) fetches the whole snapshot the same way.
- **LinkMap's reads** (`server/v1Read.mjs` `expFor`) build a whole project export per request from `readTables(["project", …])`; they took
  13–18 s before and answer 500 now, which is why LinkMap's Wins board says "pull RankLens data first" on 12 clients.
- **The per-table fingerprints** (`tableHashes`, sha1 over bytes) are fine; the problem is only the parses.

### 2.4 The pieces that are already right
The Search Console store, the market store (rank checks, grids, profiles, **competitor** backlinks in `bl_link`), GA4, AI, places, the
reports and costs stores are all server SQLite, paged, with a per-client API. The 24 synced clients' 5.5 million Search Console rows cause
none of this. The fix is to finish the same move for the client's own backlinks, the reconciled entities and the vendor directory, and to
stop any table from ever doing this again.

## 3. What the planned scale does to each store

Your plan: own backlinks from 5 tools for 34 clients, and 5–10 competitors per client from 4–5 tools each.

| Store | Today | After one full cycle | With a monthly refresh (old imports kept, never deleted) |
|---|---|---|---|
| Own backlinks (`backlinkRow`, raw) | 193 imports, 338,000 rows | 170 imports, about 300,000–400,000 rows | plus about 300,000 rows a month → 4 million a year |
| Reconciled entities (`linkEntity` + `domainEntity`) | 426,000 | about 500,000 | grow with the raw rows unless recomputed server-side |
| Competitor links (`bl_link`, market store) | small | 34 × 7.5 × 4.5 ≈ **1,150 imports, about 2 million rows** | plus 2 million a month → 24 million a year, 2–3 GB |
| Off-site daily set | 164 MB gz | about 300–400 MB gz | several hundred MB a day; 25 retained sets pass the 5 GB R2 cap within weeks |

Three facts shape the fix:
1. **Imports are immutable.** A file or a pull, once stored, never changes; only `retired` flips. Back each one up once, not every day.
2. **Monthly refreshes repeat 90% of the rows.** A referring domain that still links is the same row with a later `last_seen`. Stored per
   import, it is written again every month.
3. **Every tool truncates.** DataForSEO pulls stop at 20,000 rows, Semrush exports at 10,000, Ahrefs by plan. Totals "counted once" are
   silently low for big competitors; the own-import record carries a `truncated` flag, the competitor import does not.

## 4. Bugs, specifically

1. **V8 string limit in every whole-table read** (`mcp/vaultWrite.mjs` `readJson`, `mcp/vaultSource.mjs` `fetchVault`, `server/v1Read.mjs`
   `expFor`): live, breaks all backlink MCP tools and LinkMap reads.
2. **The browser's per-table `JSON.stringify` wall** (`src/lib/vault.ts` `buildBody`): not hit yet, a few imports away, no server cap can
   help it.
3. **412 storm on big PUTs**: a long upload races the scheduler's own patches; 3 merge rounds, then exponential back-off; the UI reads
   "Syncing…" with no reason. Also no "stuck for N minutes, because X" on the status line (the builder was asked for a hover).
4. **Patch rewrites the whole file** (`applyPatch`, `Buffer.concat`) and holds three copies in memory: slow, lock-holding, OOM-prone.
5. **Vault backups grow without a byte cap**: 30 + 90 files of 100 MB+; the size warning is at 50 GB.
6. **Raising `RANKLENS_MAX_PUT_BYTES` to 192 MB** treated a symptom; the inflated cap is 1 GB, and nothing refuses a *table* that is too
   big, only a *body*.
7. **Derived data stored as records**: `linkEntity` and `domainEntity` (426,000 rows) are outputs of `reconcile()` over the raw rows; they
   are rebuilt on every import and synced to every browser as if they were decisions.
8. **`linkVendor` (25,691 rows) in the vault**: the shared Marketplace directory, grown by CSV drops, synced to every browser.
9. **Competitor pulls and exports are truncated without a flag** on `bl_import`; "counted once" totals understate big competitors.
10. **Monthly competitor refresh appends instead of updating**: rows per competitor multiply by 12 a year for mostly unchanged links.
11. **Import lag with no signal**: a browser shows an import the server never received (Huncho, 21–23 Oct); nothing on screen says the
    last PUT failed and why.
12. **Costs**: a client's own backlink pull was billed to the agency's shared costs until 23 Oct (fixed, live).
13. **Backlinks screens, from the 23 Oct list, still open**: no bulk "Confirm spam" (Harco: 1,320 suggestions, 1,196 from one anchor);
    the anchor profile counts spam sentences that contain the brand as Branded (84%); `%3F`-encoded UTM targets, trailing commas and `_1`
    make phantom pages; the tool-overlap Venn counts quarantined spam while the cards do not; the Spam badge shows only the to-review
    count; the GSC links CSV import drops the Target URL column; the GA4 connect picker needs search.

## 5. The fixes, in order

### 5.1 Finish moving the backlink pipeline out of the vault (the builder is on the raw rows; two tables are not in its scope)
- **In flight** (branch `claude/backlinks-store-4e678f`): `server/backlinkStore.mjs`, a SQLite file `backlinks/backlinks.sqlite` with
  `backlink_import` (the record whole in `json`, `complete`, `retired_at`, nothing deleted), `backlink_row` (the row whole in `json`, with
  client, import, tool, source domain, source and target keys indexed), `project_rev` per client, paged reads (5,000 a page), 10,000-row
  chunk writes, and `server/vaultScan.mjs`, a streaming 1 MB-chunk pass that lifts the rows out and writes the vault back without them,
  never holding the file whole. That is the right shape and the same move Search Console made.
- **Add to its scope:** `linkEntity` and `domainEntity` must leave the vault too, or the vault stays at about 45% of today's size and grows
  with every import. Two ways: store them in the same SQLite file (keyed by client, with the same `project_rev`), or stop storing them and
  run `reconcile()` on the server from the store, cached per client until `project_rev` moves (the browser worker already runs the same
  pure function; the server can run it in a worker thread). The second is cleaner: derived data is never synced. The small per-link
  decisions (`linkVerdict`, `domainFlag`, `spamReview`, `linkAction`, `backlinkMeta`) stay in the vault: they are the owner's record.
- **Move `linkVendor` as well** (the Marketplace): a server table with a paged read; the Marketplace screen already pages.
- **The browser then holds no backlink rows at all.** Imports still parse in the browser worker (fine, the file is local) and stream
  chunks to the server; the Backlinks screens read paged from the server, as the Competitors group already does.
- **Expected result:** the vault drops from 449 MB to roughly 5–10 MB, a save goes back to a couple of seconds, pulls to under a second,
  the MCP and LinkMap reads work again without touching them.

### 5.2 A rule in code so no table can do this again
- The server refuses a save whose single table exceeds a byte or row cap (say 20 MB or 50,000 rows) with a message naming the table, and
  the app refuses to write such a table to the vault in the first place (a guard in `vault.ts` `syncTables`).
- `storage_usage` and the Imports → Backups card show the vault's biggest tables with their bytes, so growth is visible before it hurts.
- Documented in `docs/memory` and the Blueprint: bulk and derived data go to a server store; the vault is for records people and Claude
  write.

### 5.3 Stop rewriting the whole document (the next structural step)
Even at 10 MB the model is "rewrite everything for anything". Two options, in the order I would take them:
- **Per-table files on the server** (`vault/<table>.json` plus a manifest with each table's mtime and hash). The browser already knows
  which tables changed (the change log) and already pulls changed tables by fingerprint; a save uploads only the changed tables, a patch
  rewrites one small file, the hash is per file, the backup is per changed file. Small change, same record shapes, same MCP tools.
- **A SQLite vault later** (`vault.sqlite`: table, key, json, rev), when per-table files are not enough: row-level patches, `since rev`
  pulls, no JSON rewrites at all.

### 5.4 Backups built for append-only stores
- **Daily** for the small stores (vault, reports, costs, history, activity, clients): unchanged.
- **Per import, once** for the big append-only data: each import archived to R2 as `imports/<client>/<import-id>.ndjson.gz` when it
  completes (immutable; a retire flips a tiny flag). The SQLite files of the big stores (Search Console, market, backlinks, GA4, AI) go
  **weekly** full, not daily, and the restore test rebuilds from "weekly file plus imports since".
- **Vault backups on the server disk**: keep 7 recent plus 30 daily once the vault is small again; add a byte cap on the backups folder to
  the size check.
- **R2 cap**: year one still fits 5 GB with the above. Your decision whether to allow 20 GB ($0.15 a month) so backup retention never has to
  be cut.

### 5.5 A competitor link model that does not multiply monthly
- One row per competitor per link identity (`competitor`, `source_url_key`, `target_url_key`) with per-tool presence (`in_ahrefs`,
  `in_semrush`, …), `first_seen` and `last_seen` per tool, and the import ids that saw it. A refresh updates `last_seen` and adds only new
  links; lost links get a `lost_at`. This is the client-side `reconcile()` applied on the server, and it cuts the yearly growth from 24
  million rows to about 3 million.
- Record `truncated` on `bl_import` (rows asked vs rows the tool returned) and show "tool cap hit" on the Imports grid; totals carry
  "at least" when any import of that competitor is truncated.
- Keep the raw rows too (nothing deleted), but in the append-only archive (5.4), not in the hot table.

### 5.6 Host and runtime guards
- `node --max-old-space-size` set to what the Hostinger runner allows (find the ceiling in Deployments → Logs), so a spike is a clean
  error, not a dead process.
- After 5.1 and 5.3 no code path holds the vault whole: `readTables`, `applyPatch`, `hashesOffThread`, `countsOf` all become per-file
  reads. Until then, no more backlink imports (as agreed on 27 Oct).
- A status line that says why: "Not saved for 14 min: the server refused the last save (too large / version moved 3 times)", with the
  table and size, instead of "Syncing…".

### 5.7 The Backlinks screen bugs (section 4, item 13)
Small, independent of storage, best done after 5.1 lands so each fix reads paged data: bulk spam confirm by reason and by anchor; spam
sentences out of the anchor classes; URL-key normalisation of UTM and stray suffixes; the Venn and the Spam badge counting the same way as
the cards; the GSC links CSV Target URL column.

## 6. What to do right now, before any build lands
- No more backlink imports and no competitor import wave until 5.1 is live (the vault's next big save is likely to fail in the browser
  itself).
- Keep MCP writes to a minimum: each one rewrites 449 MB under the lock.
- The data is safe: the 27 Oct save landed (131 MB backup at 9:20 AM PDT), the daily off-site set of 26 Oct holds every store, and the
  builder's move never deletes a row (`retired`, not removed).

---

## 7. The long run: what grows, by how much, and the architecture for it

### 7.1 Growth at 60 clients, every switch on (estimates from today's row sizes)

| Store | Driver | Rows a year | Bytes a year |
|---|---|---|---|
| Search Console (`gsc.sqlite`) | 24 clients hold 5.5 M rows for 17 months | about 6 M | 0.6 GB |
| Rank and Maps checks (`market.sqlite` `serp_item`) | 20 keywords × daily × (20 organic + 100 Maps items) × 60 clients | about 50 M | 5–8 GB (the biggest line) |
| Map grid scans | 12 KB a scan, 3 keywords, every 2 weeks | small | 0.1 GB |
| Business profiles, reviews, posts | weekly, 15 businesses a client | 2 M | 0.3 GB |
| GA4 (`ga4.sqlite`) | 300 rows a client a day | 6.5 M | 1 GB |
| AI answers (`ai.sqlite`) | weekly cycles, full text 13 months | 0.5 M | 0.5 GB |
| Own backlinks, deduplicated (5.5) | 34–60 clients × 5 tools, monthly refresh | 1 M | 1 GB |
| Competitor backlinks, deduplicated (5.5) | 7.5 competitors × 4.5 tools, monthly refresh | 3 M | 2 GB |
| Same two, stored per import as today | | 28 M | 15–25 GB |
| The vault proper (records people and Claude write) | | 0.1 M | under 0.1 GB |

About **10 GB a year** with the deduplicated link model, 25–35 GB a year without it. A 100 GB NVMe disk and a single Node process
handle either for years. What does not handle it: a 449 MB JSON document, whole-file reads, daily full-copy backups, and a 20 MB/s
shared disk.

### 7.2 What to use and what not to use

- **Redis: no.** Redis is an in-memory cache and queue for many concurrent readers hitting the same hot keys. RankLens has one
  operator, Claude and LinkMap's worker; its slow reads are slow because they recompute over whole tables, not because the disk is
  busy. The speed Redis would give comes cheaper from precomputed summaries keyed by a revision counter (7.3), with no second service to
  run, back up and pay for. Hostinger's Node runner cannot host Redis anyway.
- **A document store (Mongo, Firestore, the vault as it is): no.** The vault *is* a document store, and the document is the problem.
- **SQLite per store: keep it.** One writer per file, WAL mode, indexes, paged reads: it is the right tool for one process and tens of
  gigabytes. Every store that is already SQLite is fine today. The limits that matter are the host's disk and RAM, not SQLite.
- **Postgres: later, when a trigger fires.** Triggers: two processes writing the same data (LinkMap and RankLens on one box, or a second
  worker), a store past about 50 GB, or a need for row-level permissions. It gives concurrent writers, incremental backups, partitioning
  and managed hosting (Neon, Supabase, or Postgres on the same VPS). The schemas move store by store, market store first; the API and MCP
  shapes stay. Do not move earlier: it adds a network hop, a second thing to back up and a monthly bill for no gain today.
- **Cloudflare D1 / Workers: still no** (the 2026-09-28 comparison stands: a 128 MB memory ceiling per request is the wrong fit for big
  reads).

### 7.3 The design that stays smooth as it grows (independent of the engine)

1. **Append-only tables with a revision counter.** Every store gets what `backlinkStore` has: `project_rev` bumped by every write. Every
   reader (screen, MCP, LinkMap) asks "rev since X" and gets only what changed, or "unchanged" in one tiny query. This replaces the
   vault's whole-file mtime and hash.
2. **Summaries written by the writer, not computed by the reader.** Fleet overview, Market overview, backlink overview, the reconciled
   link and domain entities, "What it takes", the anchor profile: each becomes a small per-client table refreshed when its inputs' rev
   moves (in a worker thread, off the request path). Screens and the MCP read the summary; the raw rows stay for drill-down and audit.
   This is the cache Redis would be, kept in SQLite and always consistent.
3. **Hot, warm, cold.** Hot tables hold the last 90–120 days (what the screens and "Did it work?" read daily). Older rows move monthly
   into year files (`market-2026.sqlite`, attached read-only) or Postgres partitions. Raw imports and old checks go cold to R2 as
   `ndjson.gz` once, immutable. Nothing is deleted; the hot indexes stay small, so a query on "last 28 days" never scans a year.
4. **Paged, per-client, per-table APIs everywhere.** No route returns a whole table; the 5,000-row page and cursor the competitor routes
   use become the rule for every store, and the MCP tools page the same way (the frozen LinkMap shapes keep their defaults).
5. **Backups that match append-only data.** Litestream (continuous WAL replication of each SQLite file to R2, point-in-time restore in
   minutes) instead of a daily gzip of every file; plus the per-import archive (5.4). The daily full set stays only for the small stores.
   This is the single biggest operational win: backup cost stops scaling with store size.
6. **Caps and signals in code.** A byte and row cap per vault table; a size line per store on the Backups card; a status line that
   names the failed save; a `truncated` flag on every import.

### 7.4 The server

Hostinger Cloud Startup is the weakest link: a 20 MB/s disk and 4 GB shared with two WordPress sites, a build runner that runs out of
heap, no way to pin the Node heap, no Redis or Litestream, and deploys that replace the app folder. It is fine for the three sites; it is
the wrong box for a database that writes continuously.

Recommended: **one VPS with NVMe for RankLens, the LinkMap worker and Schema Builder together.** Hetzner CX32 (4 vCPU, 8 GB, 80 GB
NVMe) is about €7 a month; CPX41 (8 vCPU, 16 GB, 240 GB) about €25. NVMe reads and writes at 500 MB/s or more, 25 times today's disk.
Node under systemd or pm2 with `--max-old-space-size` set, Caddy for TLS, Litestream to the existing R2 bucket, the SQLite files on the
NVMe, Chrome for LinkMap's Full scans. This also answers LinkMap's open SRV question (one shared LinkMap for every machine and session)
and takes the worker off the laptop. The three WordPress sites stay on Hostinger. Cost: about $10–30 a month more; the laptop stops
being infrastructure.

### 7.5 Order

1. **Now:** the backlink pipeline out of the vault (5.1), the table caps (5.2), the per-import archive and tiered backups (5.4), the
   deduplicated competitor model (5.5), before the competitor import wave.
2. **Next month:** per-table vault files or the SQLite vault (5.3); revision counters and writer-side summaries on the market and
   backlink stores (7.3 items 1–2); the VPS move with Litestream (7.4). The move is a copy of the state folder and a DNS change; the
   app's code does not change.
3. **When the hot tables pass about 10 GB:** the year-file split (7.3 item 3).
4. **When a trigger in 7.2 fires:** Postgres, store by store, same APIs.
