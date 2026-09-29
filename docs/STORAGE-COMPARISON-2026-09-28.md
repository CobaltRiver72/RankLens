# Storage for the lifetime GSC store: Hostinger SQLite or Cloudflare

2026-09-28. Written for Kalraj's decision; nothing has changed yet. Lifetime
Search Console history for every client waits until the chosen storage is
built and tested with no bugs (roadmap step 2).

## 1. What has to be stored

Measured, not estimated:

| | So Fresh So Clean (16 months) | 60 similar sites |
|---|---|---|
| Daily rows (all tables) | ≈ 362,000 | ≈ 22 million |
| File size | ≈ 9 MB (the live store: 21.6 MB for SFSC + NVS) | ≈ 0.6 GB |
| Growth per year | ≈ 270,000 rows, ≈ 7 MB | ≈ 16 million rows, ≈ 0.4 GB |
| New rows written per day (a 6-hourly fetch rewrites the last few days) | ≈ 12,000 | ≈ 0.7 million |

Most rows are keyword × page (51%) and keyword (40%) per day. Local-business
sites are small. A large property is not: the audit's synthetic one was 261 MB
on its own (300,000 keyword × page pairs over 480 days).

Reads on SFSC's store, on the Mac:

| Read | Time |
|---|---|
| Keyword table, all history | 40 ms |
| Every keyword × page pair, all history (the Cannibalisation report) | 71 ms |
| Last 28 days | 2 ms |
| Site series, all history | 1 ms |

On the large synthetic property, the same reads took 1–2.2 s each (audit items 12 and 13).

## 2. The two options

### A. Keep SQLite on the Hostinger server (what runs today)

Built, deployed and tested: `server/gscStore.mjs`, `gscIngest.mjs` and
`gscApi.mjs`, covered by `test/gsc_store_check.mjs`.

**Good:**
- 0.6 GB and 22 million rows is small for SQLite. Per-site reads are milliseconds.
- No second system: one server, one deploy, one login. The MCP and the app already read it.
- Costs nothing extra.

**Weak points, and their fixes** (the audit's parked proposals, items 12 and 13):

| Risk | Fix |
|---|---|
| **One disk.** The store is the only copy of history older than Google's 16 months. The 7 daily backups sit on the same disk, so losing the disk or the account loses everything. | Copy a compressed backup off the server every night. Cloudflare R2's free tier is enough: 7 × ~0.2 GB is well under the free 10 GB. |
| Big reads and whole-file work (compaction, delete, backup) pause the whole server while they run: 1–2 s for a large property. | Answer `/api/gsc/*` from a worker thread with its own read-only connection. Use `sqlite.backup()` for the backup, and incremental vacuum for compaction. |
| Hostinger's shared CPU and disk are slower than the Mac, by an unknown amount. | Measure on Hostinger itself (step 4). |
| Plan limits. | **From hPanel, 2026-09-28: Cloud Startup Hosting**, North America (USA, AZ). The plan's limits are shared by its 3 websites, including nvscustoms.site. <br>• **Disk:** 1.47 GB of **100 GB**; inodes 27,077 of 2,000,000. Not a constraint: 60 sites, 7 local backups and a year's growth stay under 5 GB.<br>• **Memory:** **4,096 MB** limit; 141 MB average over 30 days. Not a constraint.<br>• **CPU:** 4% average over 30 days.<br>• **Disk speed (the one that binds): 20 MB/s throughput and 1,024 IOPS.** The 30-day chart already peaks near 20 MB/s, most likely from deploys (a reinstall and rebuild each time) and vault saves. So:<br>– backups use `sqlite.backup()` in paced steps, never a whole-file burst (a 0.6 GB `VACUUM INTO` would use the full 20 MB/s for about 30 s);<br>– the off-server copy is compressed before upload;<br>– the first load runs in batches;<br>– step 4 watches throughput and IOPS in hPanel while it runs. |
| A deploy replaces the app folder. | Already handled: the store lives in `RANKLENS_STATE_DIR`, outside the deploy tree. |

### B. Cloudflare D1 (the database) and R2 (files)

Figures from Cloudflare's docs, 2026-09-28:

| | Workers Free | Workers Paid ($5/month) |
|---|---|---|
| Max database size | 500 MB | 10 GB (50,000 databases, 1 TB per account) |
| Rows read | 5 M / day | 25 billion / month included, then $0.001 / million |
| Rows written | 100,000 / day | 50 million / month included, then $1.00 / million |
| Storage | 5 GB total | 5 GB included, then $0.75 / GB-month |
| Point-in-time recovery | 7 days | 30 days |
| Per query | 30 s max, 100 bound parameters, 100 KB statement, 2 MB row | same |
| Worker memory | 128 MB per isolate | 128 MB |
| Scheduled jobs | Cron Triggers, 15 min wall clock each | same |

R2: 10 GB-month free, then $0.015/GB-month. Egress is free on both.

**What our volume would cost:**
- Storage: 0.6 GB, inside the included 5 GB.
- Rows written: ~21 M/month from the fetch, plus index updates, which count as extra writes. That's near the 50 M included, so a few dollars at most above it.
- Rows read: full-history screens read ~350,000 rows each, so the 25 billion included covers roughly 70,000 of them a month.
- **Total: about $5/month.**

**The catch: this is a rewrite, not a swap.**
- **D1 isn't really reachable from the Hostinger server.** Its REST API is described as mainly for managing databases; production reads go through a Worker. So the store, its API (`/api/gsc/*`) and the six-hourly Google fetch all move into a Cloudflare Worker.
- **It becomes a second system:** a second deploy, sign-in shared across two hosts, and the Google refresh token moved into Worker secrets.
- **The code changes throughout:**
  - `node:sqlite`'s synchronous calls become D1's asynchronous batches;
  - bulk inserts must be cut to 100 parameters a statement;
  - the MCP and the app point at a new host.
- **Large responses need care** against the 128 MB memory limit. "Every keyword × page pair, all history" is tens of MB for a large property.

**Good:**
- **Durability is Cloudflare's job**, with 30-day point-in-time recovery.
- **No server to fill up.**
- **The load moves off Hostinger:** reads and the fetch no longer run on the Hostinger box.

## 3. Recommendation

**Stay on SQLite on Hostinger, and fix its two real weaknesses before loading anyone.** The plan (100 GB disk, 4 GB memory) removes the capacity question; its 20 MB/s disk throughput decides how backups and the first load are paced.
1. Nightly off-server backups to R2.
2. Reads in a worker thread.

**Why:**
- The data is small: 0.6 GB, growing about 0.4 GB a year, with millisecond reads per site.
- Option A is already built and tested.
- Cloudflare would mean rebuilding the store, API and fetcher on a second platform to solve a scale problem we don't have.
- The one serious risk on Hostinger is losing the only copy, and off-server backups remove it for about $0.

**When B is the better answer:**
- the hPanel check shows the plan's disk or memory is too small;
- Hostinger's own CPU makes even the worker-thread reads too slow in step 4;
- or the whole app moves off Hostinger one day. Then move everything to Cloudflare together (Worker, D1, R2), not the GSC store on its own.

## 4. Test before any lifetime data is loaded (either option)

The "ready and tested without bugs" gate:

1. **Build the fixes.** For A: R2 backups, a restore that has been rehearsed, worker-thread reads, `sqlite.backup()`, incremental vacuum. For B: the Worker, D1 schema, API and fetch.
2. **Load 60 synthetic sites** shaped like SFSC, plus 2–3 large ones like the audit's 261 MB property, into a test store on the real host.
3. **Run the reads the app and MCP make:** keyword tables, all pairs, series, Cannibalisation, Rank Tracker, fleet overview. Record the time and memory of each, and whether the server stays responsive while they run.
4. **Break it on purpose:**
   - kill the process mid-fetch and mid-backup;
   - fill the disk;
   - restore from last night's off-server copy and compare the data row for row.
5. **Run the full test suite** against it.
6. **Only then:** "Track all" and the 16-month backfill, in batches of 5–10 clients.

## 5. What I need from you

1. ~~The Hostinger plan~~: read 2026-09-28 (Cloud Startup: 100 GB disk, 4 GB memory, 20 MB/s disk throughput; see §2A).
2. **Go or no-go on the recommendation (A with R2 backups).** An R2 bucket needs a Cloudflare account, and I'd need an API token scoped to that one bucket. You'd create both; I never handle account credentials.
