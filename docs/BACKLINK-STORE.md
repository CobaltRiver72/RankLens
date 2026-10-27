# The backlink store (2026-10-27)

The raw backlink rows (`backlinkRow`) no longer live in the vault. They are in their own SQLite file on the server, `STATE_DIR/backlinks/backlinks.sqlite`, the way Search Console's rows are in `gsc.sqlite`.

## Why

On 2026-10-27 the vault held 193 imports and 338,218 rows (~1.6 KB each, ~540 MB as JSON). That broke two things at once:

- every browser save was refused as too large (the upload cap; the PM raised it to 192 MB, which only postponed it);
- every reader that built the backlink tables as one string failed: V8 cannot make a string over ~512 MB, so the MCP's table read (`backlink_overview`, `list_backlinks`, `anchor_report`, `link_gap`, …) and the LinkMap v1 reads (`expFor`, competitor gap, what-it-takes) threw `Cannot create a string longer than 0x1fffffe8 characters`.

## What is where now

| | where | notes |
|---|---|---|
| `backlinkRow` (the rows) | **backlink store** | one row per parsed link, the app's `BacklinkRow` whole in `json`, indexed by client, import, tool, source domain, source URL key, target URL key |
| `backlinkImport` (193 small records) | vault + Dexie, and a copy in the store | the "pointer" per import: tool, report, as-of, content hash, `rowCount`. The vault keeps these. |
| `linkEntity` (304 MB, 262k rows), `domainEntity` (86 MB, 164k) | **out of the vault**: each browser's own Dexie only | DERIVED from the rows (reconcile). Dropped from the vault by the move (the pre-move copy keeps them); nothing is stored on the server (every server reader reconciles per client from the store, cached by the client's `rev`). Each browser rebuilds its own: see below. |
| `backlinkMeta`, `verificationResult`, `linkVerdict` | vault + Dexie, unchanged | spam marks, verdicts and quarantine work as before |

Nothing is ever deleted: a replaced or removed import is **retired** in the store (its rows stay stored; reads skip it). A row is keyed by its id, so storing it twice (a retried chunk, a second browser) replaces it.

Files: `server/backlinkStore.mjs` (the store), `server/backlinkApi.mjs` (`/api/backlinks/*`, the contract is its header comment), `server/vaultScan.mjs` (streaming pass over the vault file), `server/backlinkMigrate.mjs` (the one-time move), `mcp/linkRows.mjs` (readers ask for ONE client's rows), `src/lib/backlinks/rowStore.ts` (the browser's one door: server backend, with Dexie as the local backend for `vite dev` and tests).

### The derived tables (`src/lib/backlinks/entitySync.ts`)

`linkEntity` / `domainEntity` are written only by the importer's recompute and read only by the app's screens, so they are no longer synced (`UNSYNCED_TABLES`). In the background, after the vault's first sync and the row upload, one client at a time: a client with imports but no entities here (a new device) is rebuilt from the store's rows; a client whose signature (the store's `rev` for it, its current imports, how many link checks exist) differs from the one recorded when this browser last built them is rebuilt; entities already here that were built after the newest import and never recorded (this browser's own, from before the move) are trusted once. Every import still recomputes at once, as before. A device that rebuilds shows a client's Backlinks screens empty until its turn comes (a client with 8k rows is seconds).

## The one-time move (server)

Runs by itself **60 seconds after the server starts**, once, when the vault still holds the rows (`RANKLENS_BACKLINK_MIGRATE=0` turns the automatic start off; `POST /api/backlinks/migrate?confirm=1` runs it by hand; `?dry=1` copies and compares and leaves the vault alone; `GET /api/backlinks/migrate` says where it is; `?plan=1` lists what the vault holds per table, rows and bytes).

With the vault locked against every other writer (saves wait; ~1–2 minutes on the real vault), in ONE streaming pass over the file in 1 MB chunks, a row at a time (never one string, never the table in memory):

1. a full gzip copy of the vault is taken first: the usual checkpoint `backups/ranklens-vault.<stamp>.pre-move.json.gz`, and a hard link to it in `pre-backlink-move/` that no pruning rule ever touches;
2. every row goes into the store while the vault is rewritten to a staged file without those rows (`"backlinkRow":[]`); every other table passes through byte for byte;
3. verified: per import, the rows stored must equal the rows the vault held (count AND a fingerprint of the ids), every 997th row is compared whole, and the staged file is scanned again — every other table's row count must equal the live file's;
4. only then is the staged file renamed over the live vault, the count sidecar rewritten, and the move recorded (`vault_rows_moved_at` in the store).

Any failure before step 4 leaves the vault exactly as it was (rows already copied stay in the store; a re-run replaces them by id). Run twice, the second is a no-op. Rows whose import record is missing from the vault are kept (an import named "orphan", report `orphan`) and reported.

Measured on a synthetic vault shaped like the real one (632 MB: 262k `linkEntity`, 338k `backlinkRow` over 193 imports) under `--max-old-space-size=765`: 52 s, 0 mismatches, peak RSS ~330 MB, the longest event-loop stall 1.8 s, vault 632 MB → 98 MB, store 746 MB.

### The gate while rows are / are not moved

`vaultCore.mjs` (opts `backlinkMove`):

- not moved yet and a save **without** `backlinkRow` arrives while the live vault holds rows → **409 `backlinks-not-moved`** (the new build deployed before the move finished; the browser keeps retrying and the sidebar hover says why);
- moved and a save **with** `backlinkRow` rows arrives (a tab still running the old build) → **409 `backlinks-moved`** ("reload this tab").

### After the emergency split (server/vaultSplit.mjs, main 6a2f719)

On the live server the vault was already split at boot: `backlinkRow`, `linkEntity` and `domainEntity` are `[]` in the vault, their arrays are in `<STATE_DIR>/vault-split/<table>.json` with a `manifest.json` (rows, bytes), and the full original is `vault-split/ranklens-vault.before-split-<stamp>.json`. The move reads the rows from `vault-split/backlinkRow.json` (the table's array, streamed a row at a time through the same scan, never one string), takes the import records from the vault's `backlinkImport`, and checks the split file against its manifest (row count AND byte count) as well as the per-import counts and id fingerprints in the store. A manifest that does not match its file stops the move with the vault untouched. The split files and the full copy are never deleted. `GET /api/backlinks/migrate?plan=1` shows the split file and its manifest counts.

A browser of the new build reads rows from the store, so its Backlinks screens work as soon as the move has run; until then they show nothing for a client whose rows are not in the store yet (and the entity rebuild waits for them instead of building empty ones).

### Rolling back

1. `POST /__vault/backups/restore {"name":"ranklens-vault.<stamp>.pre-move.json.gz"}` (the name is in `GET /api/backlinks/migrate` → `report.backup`, and in `pre-backlink-move/`): the vault has its rows again;
2. `POST /api/backlinks/migrate/rollback?confirm=1`: clears the "moved" record so the vault accepts rows again (the store keeps its copy; moving again later replaces by id);
3. set `RANKLENS_BACKLINK_MIGRATE=0` and deploy the previous build.

## Readers

All read ONE client's rows from the store, only when needed, and keep rows for the last 3 clients:

- MCP / `/api/v1` / reports / onboarding: `linksWithQuarantine(exp)` (every backlink tool goes through it) calls `ensureBacklinkRows(exp)` (`mcp/linkRows.mjs`): the client's current imports' rows over `/api/backlinks/stream` (NDJSON, never one string); inside the server straight from the store. `vaultSource.splitByProject` no longer fetches `backlinkRow` from the vault at all. Triage tools that need every import (`backlink_overview`'s change since the previous import) ask for all; "which clients is this site in" (`set_domain_flag`) asks `/api/backlinks/domain-lookup` without reading any rows.
- Shapes are unchanged (fields only). LinkMap's frozen reads are the same functions.
- Browser: `rowStore.ts`. Imports send the record and the rows in chunks of 2,000 (`begin → addRows → commit`), replaced imports are retired only after the new one commits. This browser's own Dexie rows are uploaded once for any import the store lacks or holds partly (`syncLocalRowsToServer`, run in the background after the first vault sync; local rows are never deleted).

## The read API's per-client cache (server/v1Read.mjs)

LinkMap pulls a client's links, competitor gap and what-it-takes one after another. Each read used to read the vault file again and rebuild the client's links. Now, for as long as nothing changed:

- `tablesOf` keeps the small tables it read, keyed by the vault's version (one stat of the file);
- `expFor` / `linksFor` (the reconciled links with the quarantine marked) / `classifierFor` are kept per client, keyed by the vault's version **and** the backlink store's counter for that client (`rev`: every import, retirement or row write bumps it; a spam mark, verdict or metric check moves the vault's version). The classifier also expires after 10 minutes (it reads Search Console);
- bounded: the last 3 clients, 6 table sets; an entry is only stored if neither version moved while it was computed; an exp whose rows were released is rebuilt;
- `mcp/vaultWrite.mjs` `clearTableCache()` now drops only the big tables (> 5,000 rows); the small ones stay and are still checked against the vault's version on every read.

Frozen shapes are untouched (`test/v1_read_cache_check.mjs` compares warm and cold answers). Timing on a fixture (60k backlink rows of one client, 60k metrics, 20k vendors, 262k + 164k entities in the vault), cold → warm: `/links` 1,820 → 26 ms, `/competitors/links?gap=1` 59 → 21 ms, `/what-it-takes` 789 → 260 ms.

## Memory (Hostinger's 4.1 GB limit was hit three times on 2026-10-27)

Nothing new parses the vault whole:

- the move (`backlinkMigrate.mjs`) and the vault's own row counts (`liveCounts`, when the sidecar is stale) stream the file through `vaultScan.mjs` in 1 MB chunks (measured: +20–50 MB RSS for a 632 MB vault; the old whole-file counting held it all and stalled the loop for seconds);
- `GET /__vault/tables` (the MCP, the read API, every in-process reader) now streams the named tables out of one open handle instead of reading the whole file into a Buffer and walking it; `hashes=1` fingerprints are streamed too (`vaultHashes.mjs`, identical values to the old whole-file walk, asserted in `test/backlink_store_check.mjs`);
- every backlink read is one client's rows from the store (paged or NDJSON).

Still whole-file, for the architecture plan (not part 1): a browser PUT (`putSnapshot` reads the body into a Buffer, `carryFileImports`, the guard slices), `POST /__vault/patch` (`applyPatch`) and the daily backup's counts.

**Browser save retries** (`src/lib/vault.ts`): after any refusal the next attempt waits — exponential with ±20% jitter, from 5 s for a plain failure and from 30 s for a 413 or `backlinks-not-moved`, capped at 5 minutes, never faster than the server's Retry-After. Nothing else re-sends the snapshot inside that wait (a hidden tab's flush, a bulk import's end: `retryNotBefore`); only the retry's own timer or the owner (`retrySyncNow`, "allow shrink") does. `backlinks-moved` (an older tab) stops saving and asks for a reload instead of retrying.

## Backups

- Daily local copy: `backlinks/backups/backlinks-YYYY-MM-DD.sqlite` (paced, integrity-checked, last two kept).
- The R2 offsite set includes `backlinks.sqlite.gz` (same paced online backup as `market.sqlite`), and `liveStoreFiles` (restore drill, size check) knows it.
- Nothing is trimmed.

## What the vault is after the move

828 MB raw on 2026-10-27: `backlinkRow` 414 MB, `linkEntity` 304 MB, `domainEntity` 86 MB, `linkVendor` 10.6 MB, everything else ~30,000 rows. The move takes out the first three (804 MB); what is left is `linkVendor` and the small tables, a few tens of MB at most (the move's report lists every table's rows and bytes: `GET /api/backlinks/migrate`, `report.tables`). `linkVendor` (25.7k rows) is the next biggest.

## Offsite size

`backlinks.sqlite` is ~750 MB raw for 338k rows; gzipped it is a fraction of that, and the vault's own copy shrinks by about the same rows' worth. The R2 cap is 5 GB by default (retention 7 daily + 5 weekly + 13 monthly + yearly/start-day sets): check `offsite_backup_status` after the first set that includes it and raise the cap (`/api/backup/offsite/cap`, max 20 GB) if the size check warns.
