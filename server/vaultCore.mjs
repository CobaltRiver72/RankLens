// ---------------------------------------------------------------------------
// The vault's durability rules — ONE implementation, shared by dev and hosting.
//
// This is the body of what used to be vite-vault.ts's plugin, extracted so the
// Vite dev middleware and the hosted Node server cannot drift apart. That
// mattering is not hypothetical: every rule in here exists because data was
// actually lost once, and a second hand-written copy on the server would
// re-derive the subtle ones (which side of a shrink to snapshot, why the tmp
// path is per-write) wrong.
//
// Endpoints (all under /__vault, JSON):
//   GET  /__vault/meta              → { ok, exists, mtimeMs }         (cheap poll)
//   GET  /__vault/snapshot          → { ok, mtimeMs, data }  | 404
//   PUT  /__vault/snapshot          → atomic write → { ok, mtimeMs }
//   GET  /__vault/backups           → { ok, backups: [{name, mtimeMs, bytes}] }
//   POST /__vault/backups/restore   → body { name } → copies that backup over
//                                      the live file → { ok, mtimeMs }
//   GET  /__vault/tables?names=a,b  → { ok, mtimeMs, tables: { a: […], b: […] } }
//                                      a few tables' raw bytes, nothing parsed
//   POST /__vault/patch             → body { ops } → upsert rows into a few
//                                      tables → { ok, mtimeMs, results }
//                                      (vaultPatch.mjs; for non-browser writers).
//                                      With X-Vault-Actor, each change is logged.
//   POST /__vault/activity             {entries:[...]}: the owner's edits in the app, logged as actor "person" (activityLog.mjs appendPerson)
//   GET  /__vault/activity?project=&limit=&before=&since=&table=   (before: a page's `next`)
//                                    → { ok, entries } — what patches changed,
//                                      newest first (activityLog.mjs)
//
// Everything hosting needs beyond dev is an OPTION, defaulted OFF, so that
// `npm run dev` behaves exactly as it did before the extraction.
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs/promises";
import { once } from "node:events";
import { createReadStream, createWriteStream } from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { applyPatch, isTableName, tableSpans, tablesBody, validateOps } from "./vaultPatch.mjs";
import { hashesOffThread } from "./vaultHashes.mjs";
import { createVaultTableCache } from "./vaultTableCache.mjs";
import { scanVault } from "./vaultScan.mjs";
import { actorOf, createActivityLog, cursorOf } from "./activityLog.mjs";
import { checkGuards, guardSlices, guardSlicesOfFile, refusal } from "./vaultGuards.mjs";
import { overrideViolation } from "./onboardingGuard.mjs";

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

const BACKUP_MIN_INTERVAL_MS = 5 * 60 * 1000; // at most one routine snapshot every 5 minutes...
const BACKUP_KEEP_RECENT = 30; // ...but always keep the most recent 30 regardless of age
const BACKUP_KEEP_DAILY_DAYS = 90; // and one per calendar day beyond that, for 90 days
// Tagged (pre-shrink / pre-restore) checkpoints used to be kept forever, by
// count AND by bytes. Every ordinary delete is a shrink of some table, so a
// cleanup session of fifty single deletes wrote fifty of them — each a full
// copy of the vault — and nothing could ever remove one: the disk fills, and
// on this host a full disk is a failed save. They are still the most
// protected files here, just no longer unbounded.
const BACKUP_KEEP_TAGGED = 40; // the most recent tagged checkpoints, whatever their age
const BACKUP_KEEP_TAGGED_DAYS = 30; // plus every tagged one younger than this
const BACKUP_KEEP_TAGGED_UNDER_PRESSURE = 10; // the byte ceiling never evicts these newest ones
// Stamp format matches new Date().toISOString().replace(/[:.]/g, "-") exactly,
// e.g. 2026-08-11T14-48-00-123Z — so date-reconstruction in pruneBackups()
// never has to guess where the timestamp ends and an optional tag begins.
//
// Capture groups 1 and 2 are UNCHANGED from the dev-only version, so the date
// reconstruction below is untouched and every existing local backup filename
// still matches. `.gz` is a new third group, for hosted (compressed) backups.
const BACKUP_NAME_RE =
  /^ranklens-vault\.(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)(?:\.(pre-shrink|pre-restore|pre-move))?\.json(\.gz)?$/;

/** Total bytes allowed under backups/ before the oldest untagged ones are evicted. */
const BACKUPS_MAX_BYTES = 5 * 1024 * 1024 * 1024;

/**
 * The tables whose row count must never go DOWN without a snapshot being
 * taken first.
 *
 * linkVendor is the 25,688-row directory whose loss started all of this.
 * domainMetricsResult is append-only by contract — it is the record of which
 * Ahrefs checks were paid for and when, and a row missing from it is quota
 * that can be spent twice — so a shrink there is a bug by definition, and it
 * is now also the fastest-growing table in the vault (CSV imports mirror
 * DR/traffic into it). (domainEntity, the reconciled referring-domain set, was
 * guarded too until 2026-10-27, when it left the vault: see MOVED_TABLES.)
 */
export const SHRINK_GUARDED_TABLES = ["linkVendor", "domainMetricsResult"];

/**
 * Tables a browser keeps to itself and never uploads (see UNSYNCED_TABLES in
 * src/lib/vault.ts): per-browser UI state, run checkpoints, the local rank
 * history, and the sync log. A vault file that ever held one — an older
 * client once uploaded some of these — must not make every later save look
 * like a writer that "does not know the table", or no save could ever land.
 */
const LOCAL_ONLY_TABLES = new Set(["viewState", "marketplaceImportRun", "rankFact", "vaultLog"]);

/**
 * A Search Console FILE import's rows. Since 2026-10 a browser keeps them to
 * itself too (UNSYNCED_TABLES in src/lib/vault.ts) — a 100k-row query×page CSV
 * rode in every whole-vault save — so its save leaves these tables out. Unlike
 * the tables above they are not dropped: the rows the stored vault already
 * holds (every import from before, which the MCP still reads) are carried into
 * each new version from the live file, minus the rows of a client or snapshot
 * the save deletes (carryFileImports). They still count as rows, so losing
 * some takes a pre-shrink backup like any other table.
 */
const FILE_IMPORT_TABLES = ["queryRow", "pageRow", "queryPageRow", "dateRow", "deviceRow", "countryRow"];

/**
 * Tables that are no longer in the vault. Once the move has run (opts.backlinkMove().moved) a browser's save no longer carries them, and a
 * save that still does is from a build that predates the move.
 *   backlinkRow    the raw backlink rows: they live in the server's backlink store (backlinkStore.mjs)
 *   linkEntity     the reconciled links and referring domains: DERIVED from those rows (src/lib/backlinks/reconcile.ts), so not stored anywhere on the
 *   domainEntity   server; each browser keeps its own in Dexie and rebuilds them from the rows (src/lib/backlinks/entitySync.ts), and every server-side
 *                  reader reconciles from the store. The pre-move backup of the vault holds the old copies.
 * 828 MB on 2026-10-27: 414 MB, 304 MB and 86 MB of it.
 */
export const MOVED_TABLES = ["backlinkRow", "linkEntity", "domainEntity"];

/**
 * Top-level keys that are sync bookkeeping, not tables — today only
 * "~tombstones", the deletes every device must apply. Its size falls whenever
 * expired tombstones are pruned, which is not a lost row and must not trigger
 * a pre-shrink backup or count toward a "big drop".
 */
const isBookkeeping = (key) => key.startsWith("~");
const countsRows = (key) => !isBookkeeping(key) && !LOCAL_ONLY_TABLES.has(key);

/**
 * Per-table row counts of a whole snapshot, WITHOUT parsing it. Returns null
 * when the payload isn't a well-formed `{ "table": [ … ], … }` object.
 *
 * This used to be JSON.parse + .length. At 184 MB that parse builds a ~1 GB
 * object graph, and a save ran it up to three times (incoming payload,
 * outgoing file, backup sidecar) while also holding both 184 MB copies as
 * strings. Measured locally against the real 184 MB vault, one save peaked at
 * 1.9 GB RSS. With the heap capped at 1 GB it killed the process with an
 * out-of-memory crash, which no handler can catch, and the browser saw only a
 * dropped socket and retried. The hosted vault has not been written since
 * Aug 20, 2026, which is what that loop would look like.
 *
 * So this walks the bytes instead: strings (escapes included), bracket nesting
 * with type matching, commas between elements. It allocates nothing per row.
 * It is a structural check, not a full grammar check (a bad number literal
 * would pass). That is enough here because the parse was never the real
 * integrity gate. A gzipped body, which is every browser save, has its CRC and
 * length checked by gunzip. A truncated body leaves brackets unbalanced. And
 * the client's X-Vault-Counts header must match these counts exactly.
 *
 * @param {Buffer|string} data
 * @returns {Record<string, number> | null}
 */
export function countsOf(data) {
  const b = typeof data === "string" ? Buffer.from(data, "utf8") : data;
  const n = b.length;
  let i = 0;
  const QUOTE = 0x22, BSLASH = 0x5c, COMMA = 0x2c, COLON = 0x3a;
  const LBRACE = 0x7b, RBRACE = 0x7d, LBRACK = 0x5b, RBRACK = 0x5d;
  const skipWs = () => {
    while (i < n) {
      const c = b[i];
      if (c !== 0x20 && c !== 0x0a && c !== 0x0d && c !== 0x09) return;
      i++;
    }
  };
  // b[i] is the opening quote; leaves i just past the closing one.
  const skipString = () => {
    i++;
    while (i < n) {
      const c = b[i++];
      if (c === BSLASH) i++;
      else if (c === QUOTE) return true;
    }
    return false;
  };
  const skipValue = () => {
    const c = b[i];
    if (c === QUOTE) return skipString();
    if (c === LBRACE || c === LBRACK) {
      const stack = [];
      while (i < n) {
        const d = b[i];
        if (d === QUOTE) {
          if (!skipString()) return false;
          continue;
        }
        if (d === LBRACE || d === LBRACK) stack.push(d);
        else if (d === RBRACE || d === RBRACK) {
          if (stack.pop() !== (d === RBRACE ? LBRACE : LBRACK)) return false;
          if (stack.length === 0) {
            i++;
            return true;
          }
        }
        i++;
      }
      return false;
    }
    const start = i;
    while (i < n) {
      const d = b[i];
      if (d === COMMA || d === RBRACE || d === RBRACK || d === 0x20 || d === 0x0a || d === 0x0d || d === 0x09) break;
      i++;
    }
    return i > start;
  };

  skipWs();
  if (b[i] !== LBRACE) return null;
  i++;
  skipWs();
  const out = {};
  if (b[i] === RBRACE) i++;
  else
    for (;;) {
      skipWs();
      if (b[i] !== QUOTE) return null;
      const keyStart = i;
      if (!skipString()) return null;
      let key;
      try {
        key = JSON.parse(b.toString("utf8", keyStart, i));
      } catch {
        return null;
      }
      skipWs();
      if (b[i] !== COLON) return null;
      i++;
      skipWs();
      if (b[i] === LBRACK) {
        i++;
        let count = 0;
        skipWs();
        if (b[i] === RBRACK) i++;
        else
          for (;;) {
            skipWs();
            if (!skipValue()) return null;
            count++;
            skipWs();
            if (b[i] === COMMA) {
              i++;
              continue;
            }
            if (b[i] === RBRACK) {
              i++;
              break;
            }
            return null;
          }
        out[key] = count;
      } else {
        if (!skipValue()) return null;
        out[key] = 0;
      }
      skipWs();
      if (b[i] === COMMA) {
        i++;
        continue;
      }
      if (b[i] === RBRACE) {
        i++;
        break;
      }
      return null;
    }
  skipWs();
  return i === n ? out : null;
}

/**
 * Build the vault route handler.
 *
 * @param {object} opts
 * @param {string}  opts.dataDir            where ranklens-vault.json lives
 * @param {boolean} [opts.gzipBackups]      store backups as .json.gz
 * @param {boolean} [opts.requirePrecondition] demand X-Vault-Base-Mtime on PUT
 * @param {boolean} [opts.refuseShrink]     409 on a catastrophic row-count drop
 * @param {boolean} [opts.sentinelGate]     only report exists:false when the
 *                                          virgin sentinel is present, so a
 *                                          wiped disk fails loudly instead of
 *                                          accepting an empty seed
 * @param {() => boolean} [opts.readOnly]   503 every write while true
 * @param {number}  [opts.maxPutBytes]      hard cap on the bytes RECEIVED; socket destroyed above it
 * @param {number}  [opts.maxInflatedBytes] hard cap on the bytes a gzipped body INFLATES to
 * @param {() => ({ moved: boolean, running?: boolean } | null)} [opts.backlinkMove] where the backlink rows are (MOVED_TABLES): not moved yet, being moved, or in their own store.
 *                                          Unset (dev, tests): the vault is judged as before.
 * @param {(change: object) => void} [opts.onIssueRows] called after a save lands that may have changed issues: { source: "app", prev, next } (the
 *                                          issue table's bytes before and after a whole-vault save) or { source: "mcp", results, actor } (a
 *                                          patch's per-row results). The issue history is written from it (historyStore.mjs). Never throws.
 */
export function createVaultRoutes(opts) {
  const dataDir = opts.dataDir;
  const file = path.join(dataDir, "ranklens-vault.json");
  const backupsDir = path.join(dataDir, "backups");
  const countsSidecar = path.join(dataDir, "vault-counts.json");
  const activity = createActivityLog(dataDir);
  const virginSentinel = path.join(dataDir, "vault-virgin");
  // A report may reuse only these small tables after its evidence writes finish.
  // The scope belongs to this vault instance and expires with the caller; it is never a global cache.
  const readSnapshots = new AsyncLocalStorage();
  const snapshotTables = new Set(["project", "workItem", "linkPlanItem", "prRelease", "syndication", "issue", "annotation", "googleUpdate", "trackedKeyword", "servicePage", "profileEntry", "reportAgency", "sitePage"]);
  const tableCache = createVaultTableCache({file, allowed:snapshotTables});
  function withReadSnapshot(snapshot, fn) {
    const names = Object.keys(snapshot?.tables ?? {});
    if (!Number.isFinite(snapshot?.mtimeMs) || names.length > 13 || !names.every(name => snapshotTables.has(name) && Array.isArray(snapshot.tables[name]))) {
      throw new Error("A report read scope needs a dated snapshot of at most thirteen small reporting tables.");
    }
    return readSnapshots.run(snapshot, fn);
  }

  const gzipBackups = !!opts.gzipBackups;
  const requirePrecondition = !!opts.requirePrecondition;
  const refuseShrink = !!opts.refuseShrink;
  const sentinelGate = !!opts.sentinelGate;
  const isReadOnly = opts.readOnly || (() => false);
  const maxPutBytes = opts.maxPutBytes ?? Infinity;
  // maxPutBytes bounds what arrives, and every browser save arrives gzipped —
  // so on its own it bounded nothing that mattered. A few MB of gzipped zeroes
  // inflates to tens of GB of tmp file on the vault's own disk, and then the
  // readFile below tries to hold it. The inflated size needs its own ceiling.
  const maxInflatedBytes =
    opts.maxInflatedBytes ?? (Number.isFinite(maxPutBytes) ? Math.max(1024 ** 3, maxPutBytes * 16) : Infinity);

  // Per-write, not module-level: two PUTs (or a PUT racing a restore) landing
  // close together must never share one tmp path. A shared path meant the
  // loser's rename(tmp, file) could throw ENOENT after the winner's rename
  // already consumed it — a spurious 500 even though data was actually saved.
  function tmpPath(dir, base) {
    return path.join(dir, `.${base}.${crypto.randomUUID()}.tmp`);
  }

  /**
   * ONE writer at a time: PUT, restore and the daily checkpoint.
   *
   * The precondition used to be checked BEFORE the body was streamed, which on
   * a 25 MB upload is seconds. Two tabs saving on the same base both passed it,
   * both streamed, and both published — the second silently replacing the
   * first, which is precisely the concurrent-writer wipe the precondition
   * exists to stop. Everything from "is the base still current" to "renamed
   * into place" now happens inside this lock, so it is one step as far as any
   * other writer can tell.
   */
  let writeChain = Promise.resolve();
  function withWriteLock(fn) {
    const run = writeChain.then(fn, fn);
    writeChain = run.catch(() => {});
    return run;
  }

  /**
   * null when a write on this request's base may proceed, else the refusal.
   *
   * A base that is not a finite number is STALE, not absent: Math.abs(NaN - x)
   * > 1 is false, so "X-Vault-Base-Mtime: abc" used to pass as current.
   */
  function preconditionFailure(req, live) {
    if (!requirePrecondition || live === null) return null;
    const base = req.headers["x-vault-base-mtime"];
    if (base === undefined) return { status: 428, body: { ok: false, code: "precondition-required", mtimeMs: live } };
    const b = Number(base);
    if (!Number.isFinite(b) || Math.abs(b - live) > 1) {
      return { status: 412, body: { ok: false, code: "stale-base", mtimeMs: live } };
    }
    return null;
  }

  let lastBackupAt = 0;
  let lastPreShrinkAt = 0;

  /** The issue history's hook (opts.onIssueRows). The save it describes has already landed: nothing here may fail it. */
  function callOnIssueRows(change) {
    try {
      opts.onIssueRows?.(change);
    } catch (e) {
      console.warn(`[vault] the issue history hook failed: ${e?.message || e}`);
    }
  }

  async function mtime() {
    try {
      return (await fs.stat(file)).mtimeMs;
    } catch {
      return null;
    }
  }

  function sendJson(res, code, obj) {
    const body = JSON.stringify(obj);
    res.statusCode = code;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    res.end(body);
  }

  // --- counts bookkeeping ---------------------------------------------------
  //
  // Replaces the process-local `lastGuardedCounts`. On a platform that restarts
  // the process for you, a process-local baseline is `null` on the FIRST write
  // after every restart — and a null baseline silently disarms the shrink
  // guard exactly when a fresh deploy is most likely to be publishing something
  // wrong. Persisting it closes that blind spot across restarts.

  /** @returns {Promise<{mtimeMs:number, total:number, tables:Record<string,number>}|null>} */
  async function readSidecar() {
    try {
      const raw = await fs.readFile(countsSidecar, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.mtimeMs === "number" && parsed.tables) return parsed;
      return null;
    } catch {
      return null;
    }
  }

  async function writeSidecar(mtimeMs, tables) {
    let total = 0;
    for (const n of Object.values(tables)) total += n;
    const tmp = tmpPath(dataDir, "vault-counts");
    await fs.writeFile(tmp, JSON.stringify({ mtimeMs, total, tables }), "utf8");
    await fs.rename(tmp, countsSidecar);
  }

  /**
   * The row counts of what is LIVE on disk right now — the baseline the shrink
   * refusal judges against.
   *
   * Trusts the sidecar only when its mtime matches the live file's. Otherwise it
   * parses the file once (~300 ms on 24 MB) and rewrites the sidecar. Without
   * this fallback the refusal is disarmed on the first write after every
   * process restart — and on a platform that restarts the process for you, that
   * is precisely the moment a bad deploy would be publishing something wrong.
   */
  /**
   * The live file's bytes, read once per version and shared (2026-10-27): the vault reached ~830 MB, and every
   * /__vault/tables read, patch and count loaded the whole file afresh; a few at once ran the 4 GB Hostinger plan out of
   * memory (a restart loop). Concurrent askers share one read; a version that moved on during the read is read again.
   * Released when the file changes. The real fix is moving the link tables out (docs/ARCHITECTURE-PLAN.md).
   */
  const TABLE_READ_MAX_BYTES = Number(process.env.RANKLENS_TABLE_READ_MAX_BYTES) || 64 * 1024 * 1024;
  let liveBuf = null; // { mtimeMs, buf }
  let liveBufInflight = null;
  async function liveBuffer() {
    for (let i = 0; i < 3; i++) {
      const m = await mtime();
      if (m === null) return null;
      if (liveBuf && liveBuf.mtimeMs === m) return liveBuf;
      if (!liveBufInflight) {
        liveBuf = null; // let the old version go before reading the new one
        liveBufInflight = (async () => {
          const before = await mtime();
          const buf = await fs.readFile(file).catch(() => null);
          const after = await mtime();
          return buf && before === after ? { mtimeMs: after, buf } : null;
        })().finally(() => {
          liveBufInflight = null;
        });
      }
      const got = await liveBufInflight;
      // Not kept between requests (2026-10-27): a resident ~830 MB copy on top of the other work ran the plan out of
      // memory faster. Concurrent askers still share one read.
      if (got && got.mtimeMs === (await mtime())) return got;
    }
    return null;
  }

  async function liveCounts() {
    const live = await mtime();
    if (live === null) return null;
    const sc = await readSidecar();
    if (sc && Math.abs(sc.mtimeMs - live) <= 1) return sc.tables;
    // Streamed, not read whole: at 450 MB+ the file as one Buffer is most of a small host's memory, and counting it in one go held the event loop for seconds.
    let counts = null;
    try {
      const scanned = await scanVault(file);
      counts = Object.fromEntries(Object.entries(scanned.tables).map(([name, t]) => [name, t.rows]));
    } catch {
      counts = null;
    }
    if (counts) await writeSidecar(live, counts).catch(() => {});
    return counts;
  }

  /**
   * The tables that lost rows between two snapshots, as "name 25688→25100".
   *
   * Widened from the three guarded tables to EVERY table present: the guarded
   * three are the ones worth refusing over, but a silent shrink in any of the
   * other 19 is still worth a snapshot and a log line.
   */
  function shrunkTables(prev, next) {
    if (!prev || !next) return [];
    const names = new Set([...Object.keys(prev), ...Object.keys(next)].filter(countsRows));
    const out = [];
    for (const t of names) {
      const a = prev[t] ?? 0;
      const b = next[t] ?? 0;
      if (b < a) out.push({ table: t, from: a, to: b });
    }
    return out.sort((x, y) => x.table.localeCompare(y.table));
  }

  /**
   * Write one immutable timestamped snapshot into backups/ and prune old ones.
   *
   * `source` is the bytes, or `{ path }` to a file holding them — the outgoing
   * vault is snapshotted from disk now, streamed through gzip, rather than
   * read whole into memory first. `counts` saves a second pass over the data
   * when the caller already has them.
   */
  async function writeBackup(source, tag, counts) {
    await fs.mkdir(backupsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const name = `ranklens-vault.${stamp}${tag ? `.${tag}` : ""}.json${gzipBackups ? ".gz" : ""}`;
    const backupTmp = tmpPath(backupsDir, "backup");
    const fromFile = source && typeof source === "object" && !Buffer.isBuffer(source) && typeof source.path === "string";
    try {
      if (fromFile) {
        if (gzipBackups) await pipeline(createReadStream(source.path), zlib.createGzip(), createWriteStream(backupTmp));
        else await fs.copyFile(source.path, backupTmp);
      } else if (gzipBackups) {
        await fs.writeFile(backupTmp, await gzip(source)); // async: off the event loop for 184 MB
      } else {
        await fs.writeFile(backupTmp, source);
      }
      await fs.rename(backupTmp, path.join(backupsDir, name));
    } catch (e) {
      await fs.unlink(backupTmp).catch(() => {});
      throw e;
    }
    // A counts sidecar beside each backup, so "did we lose rows" is answerable
    // without parsing 23 MB back out of it.
    const c = counts ?? (fromFile ? null : countsOf(source));
    if (c) {
      await fs.writeFile(path.join(backupsDir, `${name}.counts.json`), JSON.stringify(c), "utf8").catch(() => {});
    }
    await pruneBackups();
  }

  /**
   * Best-effort — a backup hiccup must never block or fail the actual save.
   *
   * `outgoingPath` is a hard link (or copy) of the content that was just
   * overwritten — null on the very first write, when there's nothing to
   * snapshot yet — and `prevCounts` its row counts. `next` is the payload
   * being published. By the time this runs, `file` on disk already holds
   * `next` (the rename happens first), so the ONLY way to capture the actual
   * last-known-good state — the larger content that just got replaced — is to
   * snapshot the outgoing copy, not `next`. Backing up `next` under a
   * ".pre-shrink" name would just be re-saving the same shrunk data that
   * caused the alarm.
   *
   * The outgoing content is no longer read into memory on every save to find
   * this out: its counts come from the sidecar, and its bytes are only touched
   * when a shrink actually needs them — that was a second full 184 MB copy
   * resident on a heap that has already died of exactly this once.
   */
  async function maybeBackup(outgoingPath, prevCounts, next, nextCountsHint) {
    try {
      const nextCounts = nextCountsHint ?? countsOf(next);
      const shrank = shrunkTables(prevCounts, nextCounts);
      const guardedShrank = shrank.some((s) => SHRINK_GUARDED_TABLES.includes(s.table));
      const now = Date.now();

      if (shrank.length > 0) {
        // Named, not just counted: "which table lost rows" is the first thing
        // anyone needs when this fires, and it is the only place the answer
        // exists at the moment it happens.
        console.warn(
          `[vault] row-count shrink detected — ${shrank.map((s) => `${s.table} ${s.from}→${s.to}`).join(", ")}; snapshotting the outgoing state first`,
        );
      }
      // Always for a guarded table. For the others, at most one per interval:
      // an ordinary delete-by-delete cleanup otherwise wrote two full copies of
      // the vault per click, and the first one of a burst already holds the
      // state from before all of it.
      if (shrank.length > 0 && outgoingPath && (guardedShrank || now - lastPreShrinkAt >= BACKUP_MIN_INTERVAL_MS)) {
        lastPreShrinkAt = now;
        await writeBackup({ path: outgoingPath }, "pre-shrink", prevCounts);
      }

      if (guardedShrank || now - lastBackupAt >= BACKUP_MIN_INTERVAL_MS) {
        lastBackupAt = now;
        await writeBackup(next, undefined, nextCounts);
      }
      if (nextCounts) await writeSidecar((await mtime()) ?? 0, nextCounts);
    } catch {
      // never let backup bookkeeping take down the live save path
    }
  }

  async function pruneBackups() {
    let entries;
    try {
      entries = (await fs.readdir(backupsDir)).filter((f) => BACKUP_NAME_RE.test(f));
    } catch {
      return;
    }
    entries.sort(); // ISO-ish timestamps in the filename sort chronologically

    const unlink = async (name) => {
      await fs.unlink(path.join(backupsDir, name)).catch(() => {});
      await fs.unlink(path.join(backupsDir, `${name}.counts.json`)).catch(() => {});
    };

    const stampMs = (name) => {
      const stamp = BACKUP_NAME_RE.exec(name)?.[1]; // e.g. 2026-08-11T14-48-00-123Z
      const isoish = stamp?.replace(/^(.{10})T(\d\d)-(\d\d)-(\d\d)-(\d\d\d)Z$/, "$1T$2:$3:$4.$5Z");
      return isoish ? Date.parse(isoish) : NaN;
    };
    const isTagged = (name) => !!BACKUP_NAME_RE.exec(name)?.[2];

    const untagged = entries.filter((n) => !isTagged(n));
    if (untagged.length > BACKUP_KEEP_RECENT) {
      const cutoff = Date.now() - BACKUP_KEEP_DAILY_DAYS * 24 * 60 * 60 * 1000;
      const seenDay = new Set();
      const candidates = untagged.slice(0, untagged.length - BACKUP_KEEP_RECENT);
      for (const name of candidates) {
        const day = BACKUP_NAME_RE.exec(name)?.[1]?.slice(0, 10);
        const t = stampMs(name);
        if (day && !Number.isNaN(t) && t >= cutoff) {
          if (seenDay.has(day)) {
            await unlink(name);
          } else {
            seenDay.add(day); // keep the first (oldest) snapshot seen per day inside the window
          }
          continue;
        }
        await unlink(name);
      }
    }

    // Shrink/restore checkpoints are the ones most worth keeping, so they get
    // the most generous rule — but a rule. The newest BACKUP_KEEP_TAGGED always
    // stay, and so does anything younger than BACKUP_KEEP_TAGGED_DAYS.
    const tagged = entries.filter(isTagged);
    if (tagged.length > BACKUP_KEEP_TAGGED) {
      const cutoff = Date.now() - BACKUP_KEEP_TAGGED_DAYS * 24 * 60 * 60 * 1000;
      for (const name of tagged.slice(0, tagged.length - BACKUP_KEEP_TAGGED)) {
        const t = stampMs(name);
        if (!Number.isNaN(t) && t < cutoff) await unlink(name);
      }
    }

    // Byte ceiling, evicting oldest UNTAGGED first, then — only if that was not
    // enough — the oldest tagged beyond the newest few. Retention above is
    // count-and-age based, which says nothing about disk — and on a hosting
    // plan a full disk is a failed write, i.e. a lost save.
    try {
      const names = (await fs.readdir(backupsDir)).filter((f) => BACKUP_NAME_RE.test(f)).sort();
      const stats = [];
      for (const name of names) {
        const st = await fs.stat(path.join(backupsDir, name)).catch(() => null);
        if (st) stats.push({ name, bytes: st.size, tagged: isTagged(name) });
      }
      let total = stats.reduce((a, s) => a + s.bytes, 0);
      if (total <= BACKUPS_MAX_BYTES) return;
      for (const s of stats.filter((x) => !x.tagged)) {
        if (total <= BACKUPS_MAX_BYTES) break;
        await unlink(s.name);
        total -= s.bytes;
      }
      const taggedStats = stats.filter((x) => x.tagged);
      for (const s of taggedStats.slice(0, Math.max(0, taggedStats.length - BACKUP_KEEP_TAGGED_UNDER_PRESSURE))) {
        if (total <= BACKUPS_MAX_BYTES) break;
        console.warn(`[vault] backups over ${BACKUPS_MAX_BYTES} bytes — evicting old checkpoint ${s.name}`);
        await unlink(s.name);
        total -= s.bytes;
      }
    } catch {
      /* best effort */
    }
  }

  // --- body reading --------------------------------------------------------

  /**
   * Stream the request body to a tmp file, gunzipping when the client said so,
   * with a hard byte cap.
   *
   * Streaming rather than buffering because the old readBody() did
   * Buffer.concat().toString(), then JSON.parse, then JSON.stringify — three
   * live copies of a 24 MB payload plus the parsed object graph, which peaks
   * several hundred MB. On a plan where the heap is capped and not ours to
   * raise, that is the difference between a save and an OOM.
   *
   * @returns {Promise<{tmp:string, bytes:number}>}
   */
  async function streamBodyToTmp(req, dir) {
    await fs.mkdir(dir, { recursive: true });
    const tmp = tmpPath(dir, "ranklens-vault");
    const { Transform } = await import("node:stream");
    let bytes = 0;
    const cap = new Transform({
      transform(chunk, _enc, cb) {
        bytes += chunk.length;
        if (bytes > maxPutBytes) {
          cb(new Error(`vault: body exceeds ${maxPutBytes} bytes`));
          return;
        }
        cb(null, chunk);
      },
    });
    let inflated = 0;
    const inflatedCap = new Transform({
      transform(chunk, _enc, cb) {
        inflated += chunk.length;
        if (inflated > maxInflatedBytes) {
          cb(new Error(`vault: body inflates past ${maxInflatedBytes} bytes`));
          return;
        }
        cb(null, chunk);
      },
    });
    const gz = (req.headers["content-encoding"] || "").toLowerCase().includes("gzip");
    const stages = gz
      ? [req, cap, zlib.createGunzip(), inflatedCap, createWriteStream(tmp)]
      : [req, cap, createWriteStream(tmp)];
    try {
      await pipeline(...stages);
    } catch (e) {
      await fs.unlink(tmp).catch(() => {});
      throw e;
    }
    return { tmp, bytes };
  }

  /** Small bodies only (restore's {name}, a patch's ops) — never the snapshot. */
  function readSmallBody(req, cap = 1024 * 1024) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let n = 0;
      req.on("data", (c) => {
        n += c.length;
        if (n > cap) {
          reject(Object.assign(new Error("body too large"), { code: "too-large" }));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      req.on("error", reject);
    });
  }

  /** Sweep tmp files orphaned by a killed request or a restart mid-write. */
  async function sweepTmp() {
    for (const dir of [dataDir, backupsDir]) {
      try {
        for (const f of await fs.readdir(dir)) {
          if (f.startsWith(".") && f.endsWith(".tmp")) {
            await fs.unlink(path.join(dir, f)).catch(() => {});
          }
        }
      } catch {
        /* dir may not exist yet */
      }
    }
  }

  // --- the write path, shared by PUT and restore ---------------------------

  /**
   * Flush a file's bytes to the disk before it is renamed over the live vault: the rename can reach the disk before the data
   * does, and a power cut in between leaves an empty or partial file under the live name.
   */
  async function syncFile(p) {
    const fh = await fs.open(p, "r+");
    try {
      await fh.sync();
    } catch (e) {
      // A filesystem that cannot flush on request: the write goes on as it did before.
      if (e?.code !== "EINVAL" && e?.code !== "ENOTSUP" && e?.code !== "EPERM") throw e;
    } finally {
      await fh.close();
    }
  }

  /**
   * Swap `data` in as the live vault. Caller holds the write lock.
   *
   * `stagedPath`, when given, is a file in dataDir already holding exactly
   * `data`; it is renamed into place instead of writing the same bytes again.
   */
  async function publish(data, nextCounts, { stagedPath = null, prevCounts: prevCountsHint } = {}) {
    await fs.mkdir(dataDir, { recursive: true });
    // Keep the outgoing state reachable BEFORE it is overwritten — the only
    // way maybeBackup() can snapshot it on a shrink. A hard link costs nothing
    // and never reads a byte; a copy is the fallback on a filesystem without
    // links.
    let outgoing = null;
    const liveBefore = await mtime();
    if (liveBefore !== null) {
      const hold = tmpPath(dataDir, "outgoing");
      outgoing = await fs
        .link(file, hold)
        .then(() => hold)
        .catch(() =>
          fs
            .copyFile(file, hold)
            .then(() => hold)
            .catch(() => null),
        );
    }
    try {
      const prevCounts =
        prevCountsHint !== undefined
          ? prevCountsHint
          : liveBefore !== null
            ? await liveCounts()
            : ((await readSidecar())?.tables ?? null);
      if (stagedPath) {
        await syncFile(stagedPath);
        await fs.rename(stagedPath, file); tableCache.clear(); // atomic swap
      } else {
        const tmp = tmpPath(dataDir, "ranklens-vault"); // unique per write — no shared-path rename race
        await fs.writeFile(tmp, data);
        await syncFile(tmp);
        await fs.rename(tmp, file); tableCache.clear(); // atomic swap
      }
      await maybeBackup(outgoing, prevCounts, data, nextCounts);
    } finally {
      if (outgoing) await fs.unlink(outgoing).catch(() => {});
    }
    return mtime();
  }

  /**
   * One checkpoint a day even when nothing else takes one — a quiet day still
   * leaves a restore point, and a restart-happy host that never let a 24-hour
   * setInterval fire still gets its daily copy. Streams from disk; the vault is
   * never read into memory for this. Returns true when one was written.
   */
  async function checkpoint(maxAgeMs = 24 * 60 * 60 * 1000) {
    const live = await mtime();
    if (live === null) return false;
    let newest = 0;
    try {
      for (const f of await fs.readdir(backupsDir)) {
        if (!BACKUP_NAME_RE.test(f)) continue;
        const st = await fs.stat(path.join(backupsDir, f)).catch(() => null);
        if (st && st.mtimeMs > newest) newest = st.mtimeMs;
      }
    } catch {
      /* no backups yet */
    }
    // Nothing written since the newest backup: it already holds this state.
    if (newest >= live || Date.now() - newest < maxAgeMs) return false;
    return withWriteLock(async () => {
      if ((await mtime()) === null) return false;
      await writeBackup({ path: file }, undefined, await liveCounts());
      return true;
    });
  }

  async function handle(req, res, url) {
    const method = req.method || "GET";

    if (method === "GET" && url.startsWith("/__vault/meta")) {
      const m = await mtime();
      if (m === null && sentinelGate) {
        // A missing file is only "this vault has never been written" when the
        // sentinel says so. Otherwise the disk lost it, and answering
        // exists:false would invite a browser to seed an empty snapshot over
        // a vault that used to hold everything.
        const virgin = await fs
          .stat(virginSentinel)
          .then(() => true)
          .catch(() => false);
        if (!virgin) return sendJson(res, 503, { ok: false, code: "vault-missing" });
      }
      const body = { ok: true, exists: m !== null, mtimeMs: m };
      if (url.includes("counts=1")) body.counts = await liveCounts();
      // Per-table fingerprints, so a browser that sees a new version downloads
      // only the tables that changed (vault.ts pullChanged). Computed once per
      // version and cached. mtimeMs is then the version they describe.
      if (url.includes("tables=1") && m !== null) {
        const h = await hashesNow();
        if (h) {
          body.mtimeMs = h.mtimeMs;
          body.tableHashes = h.hashes;
          // What each table holds, from the same scan: the sidebar's sync hover shows rows and size already on the server.
          if (h.sizes) body.tableSizes = h.sizes;
        }
      }
      return sendJson(res, 200, body);
    }

    if (method === "GET" && url.startsWith("/__vault/snapshot")) {
      // Open FIRST, then stat the open file. Stat-then-open let a save land
      // between the two: the body was the new content under the old mtime, so
      // the client's next save carried a base that no longer matched what it
      // held. One handle means the mtime is the mtime of these exact bytes.
      let fh;
      try {
        fh = await fs.open(file, "r");
      } catch {
        return sendJson(res, 404, { ok: false, exists: false });
      }
      let handedOff = false;
      try {
        const st = await fh.stat();
        const m = st.mtimeMs;
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-store");
        // Embed the stored data object verbatim (avoids parse+stringify of MBs),
        // now streamed and optionally gzipped. fetch() decodes Content-Encoding
        // transparently, so the client read path is unchanged.
        const wantsGzip = (req.headers["accept-encoding"] || "").toLowerCase().includes("gzip");
        const prefix = `{"ok":true,"mtimeMs":${m},"data":`;
        const suffix = `}`;
        if (st.size === 0) {
          if (wantsGzip) res.setHeader("Content-Encoding", "gzip");
          const flat = `${prefix}{}${suffix}`;
          return void res.end(wantsGzip ? zlib.gzipSync(Buffer.from(flat, "utf8")) : flat);
        }
        const source = fh.createReadStream(); // closes the handle itself when done
        handedOff = true;
        return void (await streamSnapshot(res, source, prefix, suffix, wantsGzip));
      } finally {
        if (!handedOff) await fh.close().catch(() => {});
      }
    }

    if (method === "PUT" && url.startsWith("/__vault/snapshot")) {
      return putSnapshot(req, res);
    }

    if (method === "GET" && url.startsWith("/__vault/backups") && !url.includes("/restore")) {
      let names = [];
      try {
        names = (await fs.readdir(backupsDir)).filter((f) => BACKUP_NAME_RE.test(f));
      } catch {
        // no backups directory yet
      }
      // A file pruned between readdir and stat is dropped, not a 500 for the
      // whole listing.
      const withStats = (
        await Promise.all(
          names.map(async (name) => {
            const st = await fs.stat(path.join(backupsDir, name)).catch(() => null);
            if (!st) return null;
            const counts = await fs
              .readFile(path.join(backupsDir, `${name}.counts.json`), "utf8")
              .then((s) => JSON.parse(s))
              .catch(() => null);
            return { name, mtimeMs: st.mtimeMs, bytes: st.size, counts };
          }),
        )
      ).filter(Boolean);
      withStats.sort((a, b) => b.mtimeMs - a.mtimeMs);
      return sendJson(res, 200, { ok: true, backups: withStats });
    }

    if (method === "POST" && url.startsWith("/__vault/backups/restore")) {
      return restoreBackup(req, res);
    }

    if (method === "GET" && url.startsWith("/__vault/tables")) {
      return readTables(req, res, url);
    }

    if (method === "POST" && url.startsWith("/__vault/patch")) {
      return patchRows(req, res);
    }

    // A deleted project's activity entries. confirm must repeat the project id.
    if (method === "DELETE" && url.startsWith("/__vault/activity")) {
      if (isReadOnly()) return sendJson(res, 503, { ok: false, code: "readonly" });
      const q = new URLSearchParams(url.includes("?") ? url.slice(url.indexOf("?") + 1) : "");
      const project = q.get("project");
      if (!project || q.get("confirm") !== project) return sendJson(res, 400, { ok: false, code: "confirm-required" });
      return sendJson(res, 200, { ok: true, project, removed: await activity.purgeProject(project) });
    }

    // The owner's own edits in the app (src/lib/changelog/personEdit.ts), posted by the browser a few seconds after the edit: appended to the same log as
    // Claude's, as actor "person". Small bodies only; nothing here changes the vault.
    if (method === "POST" && url.startsWith("/__vault/activity")) {
      if (isReadOnly()) return sendJson(res, 503, { ok: false, code: "readonly" });
      let body;
      try {
        body = JSON.parse(await readSmallBody(req, 1024 * 1024));
      } catch {
        return sendJson(res, 400, { ok: false, code: "unparseable" });
      }
      const entries = Array.isArray(body?.entries) ? body.entries : null;
      if (!entries || entries.length > 200) return sendJson(res, 400, { ok: false, code: "bad-entries", error: "entries is a list of at most 200" });
      return sendJson(res, 200, { ok: true, ...(await activity.appendPerson(entries)) });
    }

    if (method === "GET" && url.startsWith("/__vault/activity")) {
      const q = new URLSearchParams(url.includes("?") ? url.slice(url.indexOf("?") + 1) : "");
      const num = (k) => (q.get(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : undefined);
      const limit = num("limit");
      const entries = await activity.read({
        project: q.get("project") || undefined,
        table: isTableName(q.get("table")) ? q.get("table") : undefined,
        limit,
        before: q.get("before") || undefined,
        since: num("since"),
      });
      // `next` continues exactly after the last entry, even inside one patch
      // (they share a time); absent when this page was not full.
      const full = entries.length === Math.min(Math.max(1, limit ?? 200), 2000);
      return sendJson(res, 200, { ok: true, entries, ...(full ? { next: cursorOf(entries[entries.length - 1]) } : {}) });
    }

    return sendJson(res, 404, { ok: false, error: "unknown vault route" });
  }

  /**
   * Stream `{"ok":true,"mtimeMs":…,"data":` + the stored bytes + `}`.
   *
   * Buffer mode throughout, and the prefix/suffix written directly to the sink
   * rather than yielded from an async generator.
   *
   * The generator version fed an OBJECT-MODE stream of utf8 strings into
   * createGzip(), and at 152 MB that silently truncated the response at ~10 MB
   * — the uncompressed path through the same generator was fine, so it
   * presented as "large snapshots are corrupt only in browsers", since browsers
   * always send Accept-Encoding: gzip. A truncated snapshot fails JSON.parse
   * client-side, so no partial data was ever written, but every hydrate failed
   * and each browser kept pushing its own copy — which looks exactly like the
   * app inventing different numbers on different days.
   */
  async function streamSnapshot(res, source, prefix, suffix, wantsGzip) {
    if (wantsGzip) {
      res.setHeader("Content-Encoding", "gzip");
      const gz = zlib.createGzip();
      const toClient = pipeline(gz, res);
      // Given a handler the moment it exists, not only at the await below.
      // The read-and-gzip step between the two throws whenever a browser
      // abandons a large download, and that skips the await — leaving this
      // promise rejected with nobody listening, which Node answers by
      // terminating the process. One cancelled snapshot download therefore
      // took down the entire app: every route 503s, including the job polls
      // holding results Ahrefs has already been paid for.
      toClient.catch(() => {});
      gz.write(prefix);
      await pipeline(source, gz, { end: false });
      gz.end(suffix);
      return void (await toClient);
    }
    res.write(prefix);
    await pipeline(source, res, { end: false });
    res.end(suffix);
  }

  // The live file's placement-rule tables (vaultGuards.mjs), from the last
  // write, so a save compares against them without re-reading the file.
  let guardCache = null; // { mtimeMs, slices }
  async function liveGuardSlices() {
    const m = await mtime();
    if (m === null) return null;
    if (guardCache?.mtimeMs === m) return guardCache.slices;
    const slices = await guardSlicesOfFile(file);
    guardCache = { mtimeMs: m, slices };
    return slices;
  }

  /**
   * The file-import tables (FILE_IMPORT_TABLES) a save leaves out while the
   * live file holds rows in them, spliced into the payload from the live file.
   * Caller holds the write lock, so the live file is the version the save was
   * based on. A client or snapshot tombstoned in the payload takes its rows
   * with it, as it does in every browser (childrenOf in src/lib/vault.ts); the
   * table is parsed only when one of those keys appears in its bytes at all.
   *
   * @param {Buffer|string} payload
   * @param {Record<string, number>} counts  the payload's
   * @returns {Promise<{ payload: Buffer, counts: Record<string, number>, carried: string[] } | null>} null when nothing is carried
   */
  async function carryFileImports(payload, counts) {
    const prev = await liveCounts();
    const names = FILE_IMPORT_TABLES.filter((t) => counts[t] === undefined && (prev?.[t] ?? 0) > 0);
    if (!names.length) return null;
    const live = (await liveBuffer())?.buf;
    if (!live) return null;
    const ls = tableSpans(live);
    const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, "utf8");
    const ps = tableSpans(buf);
    if (!ls || !ps) return null;

    const deadProjects = new Set();
    const deadSnapshots = new Set();
    const ts = ps.spans.get("~tombstones");
    const tombs = ts ? JSON.parse(buf.toString("utf8", ts.start, ts.end)) : [];
    for (const tb of Array.isArray(tombs) ? tombs : []) {
      if (!tb || typeof tb !== "object" || tb.k == null) continue;
      if (tb.t === "project") deadProjects.add(String(tb.k));
      else if (tb.t === "snapshot") deadSnapshots.add(String(tb.k));
    }
    const deadKeys = [...deadProjects, ...deadSnapshots].map((k) => JSON.stringify(k));

    const out = { ...counts };
    const parts = [buf.subarray(0, ps.close)];
    let sep = ps.spans.size > 0 ? "," : "";
    const carried = [];
    for (const name of names) {
      const s = ls.spans.get(name);
      if (!s || live[s.start] !== 0x5b) continue;
      let bytes = live.subarray(s.start, s.end);
      let n = prev[name];
      if (deadKeys.some((k) => bytes.includes(k))) {
        const rows = JSON.parse(bytes.toString("utf8"));
        const kept = rows.filter(
          (r) => !(r && typeof r === "object" && (deadProjects.has(String(r.projectId)) || deadSnapshots.has(String(r.snapshotId)))),
        );
        if (kept.length !== rows.length) {
          bytes = Buffer.from(JSON.stringify(kept), "utf8");
          n = kept.length;
        }
      }
      parts.push(Buffer.from(`${sep}${JSON.stringify(name)}:`, "utf8"), bytes);
      sep = ",";
      out[name] = n;
      carried.push(name);
    }
    if (!carried.length) return null;
    parts.push(buf.subarray(ps.close));
    return { payload: Buffer.concat(parts), counts: out, carried };
  }

  async function putSnapshot(req, res) {
    // GATE 1 — read-only. The migration-window shield.
    if (isReadOnly()) return sendJson(res, 503, { ok: false, code: "readonly" });

    // GATE 2 — precondition. Closes the concurrent-writer wipe AND the
    // seed-over-real-data hole: initVault()'s seed branch sends no
    // precondition, so it can only ever create a vault that does not exist.
    //
    // Checked here only to refuse EARLY, before accepting an upload that would
    // be thrown away. The binding check is the second one, inside the lock.
    const early = preconditionFailure(req, await mtime());
    if (early) return sendJson(res, early.status, early.body);

    // The body is EITHER the bare snapshot object (when the client sends
    // per-table counts in a header — the streaming path, no parse at all) or
    // the legacy {data,counts} envelope. Distinguished by the header, never
    // guessed: a body-shape sniff would have to parse 24 MB to find out.
    const countsHeader = req.headers["x-vault-counts"];
    let payload = null;
    let nextCounts = null;
    let stagedTmp = null;

    try {
      try {
        const staged = await streamBodyToTmp(req, dataDir);
        stagedTmp = staged.tmp;
        if (countsHeader !== undefined) {
          try {
            nextCounts = JSON.parse(String(countsHeader));
          } catch {
            nextCounts = null;
          }
        }
        payload = await fs.readFile(stagedTmp); // a Buffer: off-heap, and never widened to UTF-16
      } catch (e) {
        console.warn(`[vault] refused an upload: ${e?.message || e}`);
        return sendJson(res, 413, { ok: false, code: "too-large", error: String(e?.message || e) });
      }

      if (countsHeader === undefined) {
        // Legacy envelope. Kept so a client older than this server still saves.
        let parsed;
        try {
          parsed = JSON.parse(payload.toString("utf8"));
        } catch {
          return sendJson(res, 400, { ok: false, code: "unparseable" });
        }
        // GATE 3 — shape. `parsed.data ?? {}` used to mean a parseable body
        // MISSING `data` wrote `{}` over 23 MB and answered 200 {ok:true}.
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !parsed.data) {
          return sendJson(res, 400, { ok: false, code: "missing-data" });
        }
        payload = JSON.stringify(parsed.data);
        nextCounts = countsOf(payload);
        // The staged bytes are the envelope, not the snapshot — never publish them.
        await fs.unlink(stagedTmp).catch(() => {});
        stagedTmp = null;
      }

      // GATE 3 — shape, for the streaming path too: top level must be a plain
      // object of arrays, and any counts header must match the payload.
      let actual = countsOf(payload);
      if (!actual) return sendJson(res, 400, { ok: false, code: "unparseable" });
      if (nextCounts && typeof nextCounts === "object") {
        for (const [t, n] of Object.entries(nextCounts)) {
          if (actual[t] !== n) {
            return sendJson(res, 400, { ok: false, code: "counts-mismatch", table: t, claimed: n, actual: actual[t] });
          }
        }
      }
      nextCounts = actual;

      return await withWriteLock(async () => {
        // GATE 2, binding: the base must still be current NOW, with no other
        // writer able to land between this check and the rename below.
        const late = preconditionFailure(req, await mtime());
        if (late) return sendJson(res, late.status, late.body);

        // The Search Console file-import rows this browser never uploads (#37):
        // the stored ones go into the new version, so the gates below judge
        // the vault as it will be. If this fails they stay missing, and the
        // tables-missing gate refuses the save rather than drop them.
        let carry = null;
        try {
          carry = await carryFileImports(payload, actual);
        } catch (e) {
          console.warn(`[vault] could not carry the stored file-import rows: ${e?.message || e}`);
        }
        if (carry) {
          const tmp = tmpPath(dataDir, "ranklens-vault");
          try {
            await fs.writeFile(tmp, carry.payload);
          } catch (e) {
            await fs.unlink(tmp).catch(() => {});
            throw e;
          }
          if (stagedTmp) await fs.unlink(stagedTmp).catch(() => {});
          stagedTmp = tmp;
          payload = carry.payload;
          actual = nextCounts = carry.counts;
        }

        // GATE 4a — where the backlink rows live (MOVED_TABLES). They moved out of the vault into backlinkStore.mjs; a browser of the new build
        // leaves them out of its save. Not moved yet (or being moved right now): a save without them would erase them from the vault, so it waits
        // until they are in the store. Moved: a save that still carries rows is from a build that predates the move, and would put them back.
        const move = opts.backlinkMove?.();
        if (move) {
          const live = (await liveCounts()) ?? {};
          for (const t of MOVED_TABLES) {
            if (!move.moved && actual[t] === undefined && (live[t] ?? 0) > 0) {
              console.warn(`[vault] REFUSED a write without ${t}: its ${live[t]} rows are not in the backlink store yet`);
              return sendJson(res, 409, { ok: false, code: "backlinks-not-moved", table: t, rows: live[t], running: !!move.running });
            }
            if (move.moved && (actual[t] ?? 0) > 0) {
              console.warn(`[vault] REFUSED a write carrying ${actual[t]} ${t} rows: they live in the backlink store now`);
              return sendJson(res, 409, { ok: false, code: "backlinks-moved", table: t, rows: actual[t] });
            }
          }
        }

        // GATE 4 — shrink refusal. Only the three unambiguous catastrophes; an
        // ordinary delete must still be able to persist, or the client's retry
        // loop spins forever and (per vault.ts) that browser also stops
        // hydrating.
        let prev;
        if (refuseShrink && req.headers["x-vault-allow-shrink"] !== "1") {
          prev = await liveCounts();
          // A table the payload does not carry AT ALL, while the live vault
          // holds rows in it, is a writer that does not know the table exists:
          // a tab still running the build from before a deploy added it. Its
          // dump simply leaves the table out, and a 200 here would erase the
          // table for every device. Only the three guarded tables used to be
          // checked for this; any table can be the new one.
          // "~tombstones" is NOT exempt here, deliberately: a writer that does
          // not send it is a build that does not know about deletes, and its
          // save would resurrect every row another device deleted.
          const absent = prev
            ? Object.keys(prev).filter((t) => !LOCAL_ONLY_TABLES.has(t) && prev[t] > 0 && actual[t] === undefined)
            : [];
          if (absent.length) {
            console.warn(`[vault] REFUSED a write missing tables the vault has rows in: ${absent.join(", ")}`);
            return sendJson(res, 409, { ok: false, code: "tables-missing", missing: absent.sort(), counts: actual });
          }
          if (prev) {
            const wiped = SHRINK_GUARDED_TABLES.filter((t) => (prev[t] ?? 0) > 0 && (actual[t] ?? 0) === 0);
            const missing = SHRINK_GUARDED_TABLES.filter((t) => (prev[t] ?? 0) > 0 && actual[t] === undefined);
            const total = (c) => Object.entries(c).reduce((a, [t, n]) => a + (countsRows(t) ? n : 0), 0);
            const prevTotal = total(prev);
            const nextTotal = total(actual);
            const bigDrop = prevTotal > 0 && nextTotal < prevTotal * 0.75;
            if (wiped.length || missing.length || bigDrop) {
              console.warn(
                `[vault] REFUSED a shrinking write — wiped=[${wiped}] missing=[${missing}] total ${prevTotal}→${nextTotal}`,
              );
              return sendJson(res, 409, {
                ok: false,
                code: "shrink-refused",
                wiped,
                missing,
                prevTotal,
                nextTotal,
                counts: actual,
              });
            }
          }
        }

        // GATE 5 — round 7's hard rules (vaultGuards.mjs): the agency's name,
        // an unsaved author, disavow, an approved release's locked copy.
        // Off the event loop when the upload is staged on disk (the usual path).
        // (The legacy envelope's payload is a string: judged as bytes too, never skipped.)
        const payloadBuf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, "utf8");
        const nextSlices = (stagedTmp ? await guardSlicesOfFile(stagedTmp) : null) ?? guardSlices(payloadBuf);
        // The issue table's bytes before this save, for the issue history (kept now: publish() below replaces the file).
        const liveSlices = nextSlices ? await liveGuardSlices() : null;
        if (nextSlices) {
          const violations = await checkGuards(liveSlices, nextSlices);
          if (violations.length) {
            console.warn(`[vault] REFUSED a write breaking a placement rule: ${violations.map((v) => `${v.table}/${v.id} ${v.code}`).join(", ")}`);
            return sendJson(res, 409, refusal(violations));
          }
        }

        const staged = stagedTmp;
        stagedTmp = null; // publish owns it from here: renamed into place, not unlinked
        const m = await publish(payload, nextCounts, { stagedPath: staged, prevCounts: prev });
        if (nextSlices) guardCache = { mtimeMs: m, slices: nextSlices };
        if (liveSlices && nextSlices) callOnIssueRows({ source: "app", prev: liveSlices.issue ?? null, next: nextSlices.issue ?? null });
        // Once a real snapshot exists the vault is no longer virgin.
        await fs.unlink(virginSentinel).catch(() => {});
        return sendJson(res, 200, { ok: true, mtimeMs: m });
      });
    } finally {
      if (stagedTmp) await fs.unlink(stagedTmp).catch(() => {});
    }
  }

  /**
   * GET /__vault/tables?names=workItem,issue — a few tables, byte-sliced out
   * of the file. For a writer that needs the current rows of what it is about
   * to change (and the mtime to send back as its base) without downloading the
   * whole database. Read from one open handle, so the mtime is the mtime of
   * these exact bytes, as for /snapshot.
   */
  /**
   * The live file's per-table fingerprints, cached for the version they were
   * read from. Computed on a worker thread (vaultHashes.mjs), once per
   * version; concurrent askers share one computation.
   */
  let hashCache = null; // { mtimeMs, hashes }
  let hashInflight = null;
  async function hashesNow() {
    const m = await mtime();
    if (m === null) return null;
    if (hashCache && hashCache.mtimeMs === m) return hashCache;
    if (!hashInflight) {
      hashInflight = hashesOffThread(file).finally(() => {
        hashInflight = null;
      });
    }
    const h = await hashInflight;
    if (h) hashCache = h;
    return h;
  }

  async function readTables(req, res, url) {
    const q = new URLSearchParams(url.includes("?") ? url.slice(url.indexOf("?") + 1) : "");
    const names = [...new Set((q.get("names") || "").split(",").map((s) => s.trim()).filter(Boolean))];
    // "~tombstones" too: a browser pulling only changed tables takes every
    // tombstone with them, the way a full snapshot carries them.
    if (!names.length || names.length > 32 || !names.every((n) => isTableName(n) || n === "~tombstones")) {
      return sendJson(res, 400, { ok: false, code: "bad-names", error: "names must be 1–32 comma-separated table names" });
    }
    const scoped = readSnapshots.getStore();
    // A concurrent owner write invalidates this optimization immediately. Unknown tables and hash requests use the normal reader.
    if (scoped && q.get("hashes") !== "1" && names.every(name => Object.hasOwn(scoped.tables, name)) && await mtime() === scoped.mtimeMs) {
      return sendJson(res, 200, { ok: true, mtimeMs: scoped.mtimeMs, tables: Object.fromEntries(names.map(name => [name, scoped.tables[name]])) });
    }
    if (q.get("hashes") !== "1") {
      const cached = await tableCache.read(names).catch(() => null);
      if (cached !== null) {
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-store");
        if (/\bgzip\b/.test(String(req.headers["accept-encoding"] || ""))) {
          res.setHeader("Content-Encoding", "gzip");
          const zipped = await new Promise((resolve,reject)=>zlib.gzip(cached,(error,body)=>error?reject(error):resolve(body)));
          res.end(zipped);
        } else res.end(cached);
        return;
      }
    }
    let fh;
    try {
      fh = await fs.open(file, "r");
    } catch {
      return sendJson(res, 404, { ok: false, exists: false });
    }
    try {
      const st = await fh.stat();
      // The named tables, streamed out of the file as they are read: the file is never held whole (a 500 MB Buffer per request is what a small host
      // runs out of), and a big table is written out as it arrives rather than built as one string.
      let extra = null;
      if (q.get("hashes") === "1") {
        // Off the main thread, like /meta. If the file moved on meanwhile the fingerprints no longer describe these bytes: sent without them, and the
        // browser falls back to a full pull.
        const h = hashCache?.mtimeMs === st.mtimeMs ? hashCache : await hashesNow();
        if (h?.mtimeMs === st.mtimeMs) extra = { tableHashes: h.hashes };
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Cache-Control", "no-store");
      const gzipOut = /\bgzip\b/.test(String(req.headers["accept-encoding"] || ""));
      let sink = res;
      let finished = Promise.resolve();
      if (gzipOut) {
        res.setHeader("Content-Encoding", "gzip");
        sink = zlib.createGzip();
        finished = once(res, "finish");
        sink.pipe(res);
        sink.on("error", () => res.destroy());
      }
      const head = extra ? `{"ok":true,"mtimeMs":${st.mtimeMs},${JSON.stringify(extra).slice(1, -1)},"tables":{` : `{"ok":true,"mtimeMs":${st.mtimeMs},"tables":{`;
      sink.write(head);
      // Tables come out in file order; each is opened when its first row arrives and every name asked for appears once (an absent or empty one is []).
      const wanted = new Set(names.filter((n) => n !== undefined));
      const opened = new Set();
      let first = true;
      let pending = [];
      let pendingBytes = 0;
      let current = null;
      const emit = (piece) => {
        pending.push(piece);
        pendingBytes += piece.length;
      };
      const open = (name) => {
        emit(`${first ? "" : ","}${JSON.stringify(name)}:[`);
        first = false;
        opened.add(name);
      };
      const flush = async () => {
        if (!pending.length) return;
        const chunk = pending.join("");
        pending = [];
        pendingBytes = 0;
        if (!sink.write(chunk)) await once(sink, "drain");
      };
      const result = await scanVault("", {
        source: fh.createReadStream({ autoClose: false }),
        extract: wanted,
        strip: [],
        onRow: (table, json) => {
          if (current !== table) {
            if (current !== null) emit("]");
            open(table);
            current = table;
            emit(json);
          } else emit(`,${json}`);
        },
        afterChunk: async () => {
          if (pendingBytes > 1 << 20) await flush();
        },
      }).catch((e) => e);
      if (result instanceof Error) {
        console.warn(`[vault] could not read tables ${names.join(",")}: ${result.message}`);
        sink.destroy?.();
        res.destroy();
        return;
      }
      if (current !== null) emit("]");
      // A table asked for with no rows, or not in the file: an empty list, as before.
      for (const name of names) if (!opened.has(name)) (open(name), emit("]"));
      emit("}}");
      await flush();
      sink.end();
      await finished;
      return;
    } finally {
      await fh.close().catch(() => {});
    }
  }

  /**
   * POST /__vault/patch — upsert rows into a few tables, leaving every other
   * byte of the vault as it was (see vaultPatch.mjs).
   *
   * The same gates as a PUT where they apply: read-only, and the
   * X-Vault-Base-Mtime precondition checked again inside the write lock, so a
   * patch computed from rows that have since changed is refused (412) and the
   * caller re-reads. There is no shrink gate because a patch cannot remove a
   * row; and it never creates a vault, because a vault seeded from a patch
   * would hold a handful of tables and read as "every other table deleted" to
   * the first browser that pulled it.
   */
  async function patchRows(req, res) {
    if (isReadOnly()) return sendJson(res, 503, { ok: false, code: "readonly" });
    const early = preconditionFailure(req, await mtime());
    if (early) return sendJson(res, early.status, early.body);
    let ops;
    try {
      ops = validateOps(JSON.parse(await readSmallBody(req, 8 * 1024 * 1024)));
    } catch (e) {
      if (e?.code === "too-large") return sendJson(res, 413, { ok: false, code: "too-large" });
      return sendJson(res, 400, { ok: false, code: e?.code || "unparseable", error: String(e?.message || e) });
    }
    return withWriteLock(async () => {
      const live = await mtime();
      if (live === null) return sendJson(res, 409, { ok: false, code: "no-vault", error: "nothing has been saved to this vault yet" });
      const late = preconditionFailure(req, live);
      if (late) return sendJson(res, late.status, late.body);
      const current = (await liveBuffer())?.buf ?? (await fs.readFile(file));
      // "Unlock anyway" is Kalraj's, in the app: a patch (the MCP's route) never changes a client's tracking-first override.
      const locked = overrideViolation(current, ops);
      if (locked) return sendJson(res, 409, { ok: false, code: "onboarding-override", error: locked.message, projectId: locked.projectId });
      let out;
      try {
        out = applyPatch(current, ops);
      } catch (e) {
        return sendJson(res, 500, { ok: false, code: e?.code || "patch-failed" });
      }
      if (!out.buf) return sendJson(res, 200, { ok: true, mtimeMs: live, changed: 0, results: out.results });
      // Round 7's hard rules, for the MCP's writes too.
      const nextSlices = guardSlices(out.buf);
      if (nextSlices) {
        const violations = await checkGuards(guardSlices(current), nextSlices);
        if (violations.length) return sendJson(res, 409, refusal(violations));
      }
      const counts = countsOf(out.buf);
      if (!counts) return sendJson(res, 500, { ok: false, code: "patch-produced-unreadable-vault" });
      const m = await publish(out.buf, counts);
      if (nextSlices) guardCache = { mtimeMs: m, slices: nextSlices };
      const actor = actorOf(req.headers["x-vault-actor"]);
      if (actor) void activity.append(actor, out.results);
      if (out.results.some((r) => r.table === "issue")) callOnIssueRows({ source: "mcp", results: out.results, actor });
      const changed = out.results.filter((r) => r.status === "inserted" || r.status === "updated").length;
      return sendJson(res, 200, { ok: true, mtimeMs: m, changed, results: out.results });
    });
  }

  async function restoreBackup(req, res) {
    if (isReadOnly()) return sendJson(res, 503, { ok: false, code: "readonly" });
    // A body that is not JSON, or not an object, is the caller's mistake — a
    // 400, not an exception bubbling up as a 500.
    let name;
    try {
      const parsed = JSON.parse(await readSmallBody(req));
      name = parsed && typeof parsed === "object" ? parsed.name : undefined;
    } catch {
      return sendJson(res, 400, { ok: false, error: "invalid request body" });
    }
    if (typeof name !== "string" || !BACKUP_NAME_RE.test(name) || name.includes("/") || name.includes("..")) {
      return sendJson(res, 400, { ok: false, error: "invalid backup name" });
    }
    const full = path.join(backupsDir, name);
    let content;
    try {
      const raw = await fs.readFile(full);
      // Async and capped: gunzipSync held the event loop for the whole inflate
      // of a 184 MB vault, and an uncapped inflate has no ceiling at all.
      content = name.endsWith(".gz") ? await gunzip(raw, { maxOutputLength: maxInflatedBytes }) : raw;
    } catch (e) {
      if (e?.code === "ENOENT") return sendJson(res, 404, { ok: false, error: "no such backup" });
      return sendJson(res, 422, { ok: false, code: "backup-unreadable", error: String(e?.message || e) });
    }
    // A restore overwrites everything, so what it writes must at least be a
    // well-formed snapshot. A truncated or corrupt backup used to be copied
    // over the live vault unchecked.
    const counts = countsOf(content);
    if (!counts) return sendJson(res, 422, { ok: false, code: "backup-corrupt", error: "that backup is not a readable snapshot" });

    return withWriteLock(async () => {
      await fs.mkdir(dataDir, { recursive: true });
      // Snapshot whatever is live right before this explicit restore
      // overwrites it. Without this, restoring the wrong/older backup by
      // mistake discards the current state with no automatic undo point.
      if ((await mtime()) !== null) {
        await writeBackup({ path: file }, "pre-restore", await liveCounts()).catch(() => {});
      }
      const tmp = tmpPath(dataDir, "ranklens-vault"); // unique per write — no shared-path rename race
      await fs.writeFile(tmp, content);
      await syncFile(tmp);
      await fs.rename(tmp, file); tableCache.clear();
      await writeSidecar((await mtime()) ?? 0, counts).catch(() => {});
      await fs.unlink(virginSentinel).catch(() => {});
      return sendJson(res, 200, { ok: true, mtimeMs: await mtime() });
    });
  }

  /**
   * Run `fn` with the vault locked against every other writer (a PUT, a patch, a restore, the daily copy), for work that rewrites the live file
   * from the file itself: the backlink rows' move out of it. `fn` gets what it needs and nothing of the lock's internals:
   *   file, dataDir, mtime(), liveCounts(), backupOutgoing(tag) (a gzip copy of the live file, streamed), tmpPath(dir, base), swapIn(staged, counts)
   * swapIn renames a staged file (written by `fn` into dataDir) over the live vault, after flushing it, and refreshes the counts the shrink gate reads.
   */
  function exclusive(fn) {
    return withWriteLock(() =>
      fn({
        file,
        dataDir,
        mtime,
        liveCounts,
        tmpPath,
        backupOutgoing: async (tag) => {
          const counts = await liveCounts();
          await writeBackup({ path: file }, tag, counts);
          return counts;
        },
        swapIn: async (staged, counts) => {
          await syncFile(staged);
          await fs.rename(staged, file); tableCache.clear();
          const m = (await mtime()) ?? 0;
          await writeSidecar(m, counts);
          guardCache = null;
          return m;
        },
      }),
    );
  }

  return { handle, sweepTmp, sendJson, checkpoint, activity, exclusive, withReadSnapshot, paths: { dataDir, file, backupsDir } };
}
