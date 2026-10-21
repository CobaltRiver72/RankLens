# Bringing RankLens back from a backup set

For the day the Hostinger disk, the app folder or the whole account is gone. Written 2026-10-09 (docs/DATA-PLAN.md §3). Every step
here has been tried on a copy by the monthly restore test (`server/restoreDrill.mjs`), which brings the newest monthly set back into a
scratch folder, opens every database and compares its row counts with the manifest. **Run it by hand first** (Imports → Backups →
"Run the restore test now") to be sure the set you are about to use is good.

## What a set holds, and what it does not

A set is one folder in R2, `sets/<YYYY-MM-DD>/` in the bucket `ranklens-backups`, made nightly. Each file is gzipped.

| File | What it is | Goes back to |
|---|---|---|
| `gsc.sqlite.gz` | Search Console history (the only copy of days Google deleted) | `<STATE_DIR>/gsc/gsc.sqlite` |
| `ga4.sqlite.gz` | Google Analytics history: visits, key events and cities per day, per client (daily copy kept 7 days on the server too, in `ga4/backups`) | `<STATE_DIR>/ga4/ga4.sqlite` |
| `market.sqlite.gz` | Rank checks, map pack, map grid scans, GBP profiles, reviews, competitor links, volumes, SERP changes | `<STATE_DIR>/market/market.sqlite` |
| `ai.sqlite.gz` | AI Visibility runs and answers | `<STATE_DIR>/ai/ai.sqlite` |
| `reports.sqlite.gz` | Stored client reports | `<STATE_DIR>/reports/reports.sqlite` |
| `watch.sqlite.gz` | The page watch: every weekly read of each client's tracked pages, and the changes found | `<STATE_DIR>/watch/watch.sqlite` |
| `costs.sqlite.gz` | The cost ledger, the daily spend log and the comparison prices | `<STATE_DIR>/costs/costs.sqlite` |
| `places.sqlite.gz` | Shops in the area (also in git: `server/data/places.sqlite`) | `server/data/places.sqlite` (comes back with the code) |
| `vault.json.gz` | The vault: clients, keywords, Work Plan, Link Plan, notes, issues, decisions | `<VAULT_DIR>/ranklens-vault.json` |
| `activity.jsonl.gz` | What Claude and the sessions did | `<VAULT_DIR>/activity.jsonl` |
| `clients.json.gz` | The client registry | `<STATE_DIR>/companion/clients.json` |
| `files-keys.json.gz` | The list of what is in the `ranklens-files` bucket (the files themselves are still in R2) | nothing: a reference |
| `manifest.json` | sha256 and size of each file; for databases, the integrity result and the row count of every table | nothing: for checking |

`<STATE_DIR>` is `RANKLENS_STATE_DIR` (default `~/ranklens-data`); `<VAULT_DIR>` is `RANKLENS_VAULT_DIR` (default `<STATE_DIR>/vault`).

**Not in a set, on purpose (secrets never leave the server):** the Google sign-in token, the API keys saved in the app, the LinkMap
integration tokens, and the environment variables. After a restore you re-enter those (steps 6–7). The files in `ranklens-files`
(placed-link HTML copies, screenshots) are not in the set because they already live in R2.

## Which set

- The newest one, unless it is the thing that went wrong: `sets/<latest date>/`.
- To go back to an earlier day, use that day's set. Kept: the last 7 days, 5 Sundays, 13 months (the 1st of each), every January 1st
  and the day each client's work started, for good. The Backups card lists them all.
- A third copy of the newest sets is on the Mac that runs the LinkMap worker, in `~/RankLens-backups/sets/<date>/`
  (`tools/backup-pull/README.md`). Use it if R2 or the Cloudflare account is lost too: skip step 2, the files are already gzipped there.

## Steps

### 1. A server to restore onto

A Node 22 host with the repo deployed from the branch `claude/github-repo-push-84767e` (docs/memory/ranklens-hostinger-deploy.md): build
command `npm run build`, entry `server/index.mjs`, Output directory **empty**. Set the environment variables in hPanel:
`RANKLENS_PASSWORD_HASH`, `RANKLENS_SESSION_SECRET` (32+ characters), `PUBLIC_BASE_URL`, and, so the new server can reach R2,
`RANKLENS_R2_ACCOUNT_ID`, `RANKLENS_R2_ACCESS_KEY_ID`, `RANKLENS_R2_SECRET_ACCESS_KEY`. Keep `RANKLENS_STATE_DIR` **outside** the
deploy folder (a deploy replaces the app folder). **Stop the app** while the files are put back (hPanel → stop), so nothing writes
into the folder you are filling.

### 2. Bring the set down

On any computer with the repo (`npm install` once). The read-only token from the backup-pull install works; so does the app's own.

```bash
export RANKLENS_R2_ACCOUNT_ID=... RANKLENS_R2_ACCESS_KEY_ID=... RANKLENS_R2_SECRET_ACCESS_KEY=...
node tools/backup-pull/pull.mjs --dir ./restore
ls restore/sets            # the newest set is the last one; each file is checked against its manifest as it lands
```

`pull.mjs` fetches the newest set (and the first set of each month). For a different day, download that day's files by hand from the
Cloudflare dashboard (R2 → ranklens-backups → `sets/<date>/`) into `restore/sets/<date>/`, with `manifest.json`.

### 3. Unpack

```bash
D=restore/sets/<date>
mkdir -p out && for f in $D/*.gz; do gunzip -c "$f" > "out/$(basename "$f" .gz)"; done
ls -la out
```

### 4. Check before you trust it

The manifest holds each file's sha256 and, for databases, the row count of every table:

```bash
for f in out/*.sqlite; do echo "$f: $(sqlite3 "$f" 'PRAGMA integrity_check')"; done      # each must say: ok
sqlite3 out/market.sqlite 'SELECT count(*) FROM serp_check; SELECT count(*) FROM grid_scan;'
grep -A3 '"market.sqlite"' $D/manifest.json | head   # the counts it should match are in "tables"
```

If a database does not say `ok` or its counts differ from the manifest, use the previous set for that file (the sets are
independent). Do not put a damaged file in place.

### 5. Put the files in place

With the app stopped, on the host (SSH or the file manager), replacing any file that is there. Keep the file names exactly:

```bash
S=~/ranklens-data     # your RANKLENS_STATE_DIR
mkdir -p $S/gsc $S/ga4 $S/market $S/ai $S/reports $S/costs $S/watch $S/vault $S/companion
cp out/gsc.sqlite     $S/gsc/gsc.sqlite
cp out/ga4.sqlite     $S/ga4/ga4.sqlite
cp out/market.sqlite  $S/market/market.sqlite
cp out/ai.sqlite      $S/ai/ai.sqlite
cp out/reports.sqlite $S/reports/reports.sqlite
cp out/watch.sqlite   $S/watch/watch.sqlite
cp out/costs.sqlite   $S/costs/costs.sqlite
cp out/vault.json     $S/vault/ranklens-vault.json
cp out/activity.jsonl $S/vault/activity.jsonl
cp out/clients.json   $S/companion/clients.json
# remove stale write-ahead files left from a lost database, if any:
rm -f $S/*/*.sqlite-wal $S/*/*.sqlite-shm
```

A new, empty server has a marker `vault-virgin` in the vault folder that lets a browser seed it once. **Delete it**
(`rm -f $S/vault/vault-virgin`) so a browser can never seed an empty vault over the restored one.

### 6. Start it and look

Start the app (hPanel → start/restart). Then:

1. `GET /healthz` must say `"market":"on"` and every `up` flag `true`.
2. Sign in. The sidebar should show the clients; open one: its Search Console chart, Rank Tracker history and Local → Map grid scans
   should be there, back to the first day.
3. Imports → Backups: the last set is whatever the *old* server last wrote (the state file is not restored); the next nightly run
   (or "Back up now") makes a new one. If the card shows R2 is not set up, the three `RANKLENS_R2_*` variables are missing.

### 7. Re-enter what a set does not hold

- **Google / Search Console:** Imports → Connect Search Console (only you do this). Nothing syncs until you do. The stored history is
  already back; the connection only brings in new days.
- **API keys:** Imports → API connections (DataForSEO, Ahrefs, Semrush). Free to re-enter; "Test connection" is free.
- **LinkMap:** Imports → Integration tokens: make a new token, give it to the LinkMap worker.
- **Rank schedules:** they live in the vault, so they are back exactly as they were (on or off). Check Imports / Rank Tracker before
  you assume a schedule is off.

### 8. Make the next backup prove it

Imports → Backups → "Back up now", then `POST /api/backup/offsite/verify?date=latest` (the card does this check on every set), then
"Run the restore test now". Both should be green. Write the date of the restore in `docs/START-HERE-NEW-LAPTOP.md`.

## If only one store is damaged

Only that file needs to go back (step 3, 4, then 5 for that one file; stop the app while you do it). The others are independent.
`gsc.sqlite` is the one that cannot be rebuilt: Google only returns the last 16 months, so the sets are the only copy of anything
older.

## If a client was deleted by mistake

Deleting a client for good first writes `archive/<client>/<date>.tar.gz` to R2 (kept 13 months). It holds the client's rows from every
store as JSON (`vault/`, `gsc/`, `market/`, `ai/`, `reports/`), with a `README.txt` and a `manifest.json`. To bring the client back:
`tar -xzf <file>`, then write the rows back into the same tables (vault rows through `/__vault/patch`; the databases by `INSERT` from
the JSON lines). Ask for a session to do it: the files are plain JSON, but the vault rows must go in through the patch route.
