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
//
// Everything hosting needs beyond dev is an OPTION, defaulted OFF, so that
// `npm run dev` behaves exactly as it did before the extraction.
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import fs from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

const gzip = promisify(zlib.gzip);

const BACKUP_MIN_INTERVAL_MS = 5 * 60 * 1000; // at most one routine snapshot every 5 minutes...
const BACKUP_KEEP_RECENT = 30; // ...but always keep the most recent 30 regardless of age
const BACKUP_KEEP_DAILY_DAYS = 90; // and one per calendar day beyond that, for 90 days
// Stamp format matches new Date().toISOString().replace(/[:.]/g, "-") exactly,
// e.g. 2026-08-11T14-48-00-123Z — so date-reconstruction in pruneBackups()
// never has to guess where the timestamp ends and an optional tag begins.
//
// Capture groups 1 and 2 are UNCHANGED from the dev-only version, so the date
// reconstruction below is untouched and every existing local backup filename
// still matches. `.gz` is a new third group, for hosted (compressed) backups.
const BACKUP_NAME_RE =
  /^ranklens-vault\.(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)(?:\.(pre-shrink|pre-restore))?\.json(\.gz)?$/;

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
 * DR/traffic into it). domainEntity is the reconciled referring-domain set
 * each of those checks hangs off.
 */
export const SHRINK_GUARDED_TABLES = ["linkVendor", "domainMetricsResult", "domainEntity"];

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
 * @param {number}  [opts.maxPutBytes]      hard cap; socket destroyed above it
 */
export function createVaultRoutes(opts) {
  const dataDir = opts.dataDir;
  const file = path.join(dataDir, "ranklens-vault.json");
  const backupsDir = path.join(dataDir, "backups");
  const countsSidecar = path.join(dataDir, "vault-counts.json");
  const virginSentinel = path.join(dataDir, "vault-virgin");

  const gzipBackups = !!opts.gzipBackups;
  const requirePrecondition = !!opts.requirePrecondition;
  const refuseShrink = !!opts.refuseShrink;
  const sentinelGate = !!opts.sentinelGate;
  const isReadOnly = opts.readOnly || (() => false);
  const maxPutBytes = opts.maxPutBytes ?? Infinity;

  // Per-write, not module-level: two PUTs (or a PUT racing a restore) landing
  // close together must never share one tmp path. A shared path meant the
  // loser's rename(tmp, file) could throw ENOENT after the winner's rename
  // already consumed it — a spurious 500 even though data was actually saved.
  function tmpPath(dir, base) {
    return path.join(dir, `.${base}.${crypto.randomUUID()}.tmp`);
  }

  let lastBackupAt = 0;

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
  async function liveCounts() {
    const live = await mtime();
    if (live === null) return null;
    const sc = await readSidecar();
    if (sc && Math.abs(sc.mtimeMs - live) <= 1) return sc.tables;
    const buf = await fs.readFile(file).catch(() => null);
    if (buf === null) return null;
    const counts = countsOf(buf);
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
    const names = new Set([...Object.keys(prev), ...Object.keys(next)]);
    const out = [];
    for (const t of names) {
      const a = prev[t] ?? 0;
      const b = next[t] ?? 0;
      if (b < a) out.push(`${t} ${a}→${b}`);
    }
    return out.sort();
  }

  /** Write one immutable timestamped snapshot into backups/ and prune old ones. */
  async function writeBackup(data, tag) {
    await fs.mkdir(backupsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const name = `ranklens-vault.${stamp}${tag ? `.${tag}` : ""}.json${gzipBackups ? ".gz" : ""}`;
    const backupTmp = tmpPath(backupsDir, "backup");
    if (gzipBackups) {
      await fs.writeFile(backupTmp, await gzip(data)); // async: off the event loop for 184 MB
    } else {
      await fs.writeFile(backupTmp, data);
    }
    await fs.rename(backupTmp, path.join(backupsDir, name));
    // A counts sidecar beside each backup, so "did we lose rows" is answerable
    // without parsing 23 MB back out of it.
    const counts = countsOf(data);
    if (counts) {
      await fs.writeFile(path.join(backupsDir, `${name}.counts.json`), JSON.stringify(counts), "utf8").catch(() => {});
    }
    await pruneBackups();
  }

  /**
   * Best-effort — a backup hiccup must never block or fail the actual save.
   *
   * `previous` is the content that's about to be (or was just) overwritten
   * — null on the very first write, when there's nothing to snapshot yet.
   * `next` is the payload being published. Shrink detection compares the
   * two directly: by the time this runs, `file` on disk already holds
   * `next` (the rename happens first), so the ONLY way to capture the
   * actual last-known-good state — the larger content that just got replaced
   * — is to snapshot `previous`, not `next`. Backing up `next` under
   * a ".pre-shrink" name would just be re-saving the same shrunk data that
   * caused the alarm.
   */
  async function maybeBackup(previous, next, nextCountsHint) {
    try {
      const sidecar = await readSidecar();
      const prevCounts = previous !== null ? countsOf(previous) : (sidecar?.tables ?? null);
      const nextCounts = nextCountsHint ?? countsOf(next);
      const shrank = shrunkTables(prevCounts, nextCounts);

      if (shrank.length > 0) {
        // Named, not just counted: "which table lost rows" is the first thing
        // anyone needs when this fires, and it is the only place the answer
        // exists at the moment it happens.
        console.warn(`[vault] row-count shrink detected — ${shrank.join(", ")}; snapshotting the outgoing state first`);
      }
      if (shrank.length > 0 && previous !== null) {
        // The outgoing, larger, still-good content — snapshotted before it's gone for good.
        await writeBackup(previous, "pre-shrink");
      }

      const now = Date.now();
      if (shrank.length > 0 || now - lastBackupAt >= BACKUP_MIN_INTERVAL_MS) {
        lastBackupAt = now;
        await writeBackup(next);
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

    if (entries.length > BACKUP_KEEP_RECENT) {
      const cutoff = Date.now() - BACKUP_KEEP_DAILY_DAYS * 24 * 60 * 60 * 1000;
      const seenDay = new Set();
      const candidates = entries.slice(0, entries.length - BACKUP_KEEP_RECENT);
      for (const name of candidates) {
        const m = BACKUP_NAME_RE.exec(name);
        const tag = m?.[2];
        // Shrink/restore checkpoints are exactly the ones most worth keeping — never prune them.
        if (tag === "pre-shrink" || tag === "pre-restore") continue;
        const stamp = m?.[1]; // e.g. 2026-08-11T14-48-00-123Z
        const day = stamp?.slice(0, 10);
        const isoish = stamp?.replace(/^(.{10})T(\d\d)-(\d\d)-(\d\d)-(\d\d\d)Z$/, "$1T$2:$3:$4.$5Z");
        const t = isoish ? Date.parse(isoish) : NaN;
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

    // Byte ceiling, evicting oldest UNTAGGED first. Retention above is
    // count-and-age based, which says nothing about disk — and on a hosting
    // plan a full disk is a failed write, i.e. a lost save.
    try {
      let names = (await fs.readdir(backupsDir)).filter((f) => BACKUP_NAME_RE.test(f));
      const stats = [];
      for (const name of names) {
        const st = await fs.stat(path.join(backupsDir, name)).catch(() => null);
        if (st) stats.push({ name, bytes: st.size, tag: BACKUP_NAME_RE.exec(name)?.[2] });
      }
      let total = stats.reduce((a, s) => a + s.bytes, 0);
      if (total <= BACKUPS_MAX_BYTES) return;
      for (const s of stats.filter((x) => !x.tag).sort((a, b) => a.name.localeCompare(b.name))) {
        if (total <= BACKUPS_MAX_BYTES) break;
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
    let bytes = 0;
    const cap = new (await import("node:stream")).Transform({
      transform(chunk, _enc, cb) {
        bytes += chunk.length;
        if (bytes > maxPutBytes) {
          cb(new Error(`vault: body exceeds ${maxPutBytes} bytes`));
          return;
        }
        cb(null, chunk);
      },
    });
    const gz = (req.headers["content-encoding"] || "").toLowerCase().includes("gzip");
    const stages = gz ? [req, cap, zlib.createGunzip(), createWriteStream(tmp)] : [req, cap, createWriteStream(tmp)];
    try {
      await pipeline(...stages);
    } catch (e) {
      await fs.unlink(tmp).catch(() => {});
      throw e;
    }
    return { tmp, bytes };
  }

  /** Small bodies only (restore's {name}) — never the snapshot. */
  function readSmallBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let n = 0;
      req.on("data", (c) => {
        n += c.length;
        if (n > 1024 * 1024) {
          reject(new Error("body too large"));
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

  async function publish(data, nextCounts) {
    await fs.mkdir(dataDir, { recursive: true });
    // Read what's live BEFORE it's overwritten — this is the only way
    // maybeBackup() can snapshot the actual outgoing state on a shrink.
    const previous = await fs.readFile(file).catch(() => null);
    const tmp = tmpPath(dataDir, "ranklens-vault"); // unique per write — no shared-path rename race
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, file); // atomic swap
    await maybeBackup(previous, data, nextCounts);
    return mtime();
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
      return sendJson(res, 200, body);
    }

    if (method === "GET" && url.startsWith("/__vault/snapshot")) {
      const m = await mtime();
      if (m === null) return sendJson(res, 404, { ok: false, exists: false });
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Cache-Control", "no-store");
      // Embed the stored data object verbatim (avoids parse+stringify of MBs),
      // now streamed and optionally gzipped. fetch() decodes Content-Encoding
      // transparently, so the client read path is unchanged.
      const wantsGzip = (req.headers["accept-encoding"] || "").toLowerCase().includes("gzip");
      const st = await fs.stat(file);
      const prefix = `{"ok":true,"mtimeMs":${m},"data":`;
      const suffix = `}`;
      if (st.size === 0) {
        if (wantsGzip) res.setHeader("Content-Encoding", "gzip");
        const flat = `${prefix}{}${suffix}`;
        return void res.end(wantsGzip ? zlib.gzipSync(Buffer.from(flat, "utf8")) : flat);
      }
      // Buffer mode throughout, and the prefix/suffix written directly to the
      // sink rather than yielded from an async generator.
      //
      // The generator version fed an OBJECT-MODE stream of utf8 strings into
      // createGzip(), and at 152 MB that silently truncated the response at
      // ~10 MB — the uncompressed path through the same generator was fine, so
      // it presented as "large snapshots are corrupt only in browsers", since
      // browsers always send Accept-Encoding: gzip. A truncated snapshot fails
      // JSON.parse client-side, so no partial data was ever written, but every
      // hydrate failed and each browser kept pushing its own copy — which looks
      // exactly like the app inventing different numbers on different days.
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
        await pipeline(createReadStream(file), gz, { end: false });
        gz.end(suffix);
        return void (await toClient);
      }
      res.write(prefix);
      await pipeline(createReadStream(file), res, { end: false });
      return void res.end(suffix);
    }

    if (method === "PUT" && url.startsWith("/__vault/snapshot")) {
      // GATE 1 — read-only. The migration-window shield.
      if (isReadOnly()) return sendJson(res, 503, { ok: false, code: "readonly" });

      const live = await mtime();

      // GATE 2 — precondition. Closes the concurrent-writer wipe AND the
      // seed-over-real-data hole: initVault()'s seed branch sends no
      // precondition, so it can only ever create a vault that does not exist.
      if (requirePrecondition && live !== null) {
        const base = req.headers["x-vault-base-mtime"];
        if (base === undefined) return sendJson(res, 428, { ok: false, code: "precondition-required", mtimeMs: live });
        if (Math.abs(Number(base) - live) > 1) {
          return sendJson(res, 412, { ok: false, code: "stale-base", mtimeMs: live });
        }
      }

      // The body is EITHER the bare snapshot object (when the client sends
      // per-table counts in a header — the streaming path, no parse at all) or
      // the legacy {data,counts} envelope. Distinguished by the header, never
      // guessed: a body-shape sniff would have to parse 24 MB to find out.
      const countsHeader = req.headers["x-vault-counts"];
      let payload = null;
      let nextCounts = null;
      let stagedTmp = null;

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
        if (stagedTmp) await fs.unlink(stagedTmp).catch(() => {});
        return sendJson(res, 413, { ok: false, code: "too-large", error: String(e?.message || e) });
      }
      await fs.unlink(stagedTmp).catch(() => {});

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
      }

      // GATE 3 — shape, for the streaming path too: top level must be a plain
      // object of arrays, and any counts header must match the payload.
      const actual = countsOf(payload);
      if (!actual) return sendJson(res, 400, { ok: false, code: "unparseable" });
      if (nextCounts) {
        for (const [t, n] of Object.entries(nextCounts)) {
          if (actual[t] !== n) {
            return sendJson(res, 400, { ok: false, code: "counts-mismatch", table: t, claimed: n, actual: actual[t] });
          }
        }
      }
      nextCounts = actual;

      // GATE 4 — shrink refusal. Only the three unambiguous catastrophes; an
      // ordinary delete must still be able to persist, or the client's retry
      // loop spins forever and (per vault.ts) that browser also stops
      // hydrating.
      if (refuseShrink && req.headers["x-vault-allow-shrink"] !== "1") {
        const prev = await liveCounts();
        if (prev) {
          const wiped = SHRINK_GUARDED_TABLES.filter((t) => (prev[t] ?? 0) > 0 && (actual[t] ?? 0) === 0);
          const missing = SHRINK_GUARDED_TABLES.filter((t) => (prev[t] ?? 0) > 0 && actual[t] === undefined);
          const prevTotal = Object.values(prev).reduce((a, b) => a + b, 0);
          const nextTotal = Object.values(actual).reduce((a, b) => a + b, 0);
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

      const m = await publish(payload, nextCounts);
      // Once a real snapshot exists the vault is no longer virgin.
      await fs.unlink(virginSentinel).catch(() => {});
      return sendJson(res, 200, { ok: true, mtimeMs: m });
    }

    if (method === "GET" && url.startsWith("/__vault/backups") && !url.includes("/restore")) {
      let names = [];
      try {
        names = (await fs.readdir(backupsDir)).filter((f) => BACKUP_NAME_RE.test(f));
      } catch {
        // no backups directory yet
      }
      const withStats = await Promise.all(
        names.map(async (name) => {
          const st = await fs.stat(path.join(backupsDir, name));
          const counts = await fs
            .readFile(path.join(backupsDir, `${name}.counts.json`), "utf8")
            .then((s) => JSON.parse(s))
            .catch(() => null);
          return { name, mtimeMs: st.mtimeMs, bytes: st.size, counts };
        }),
      );
      withStats.sort((a, b) => b.mtimeMs - a.mtimeMs);
      return sendJson(res, 200, { ok: true, backups: withStats });
    }

    if (method === "POST" && url.startsWith("/__vault/backups/restore")) {
      if (isReadOnly()) return sendJson(res, 503, { ok: false, code: "readonly" });
      const raw = await readSmallBody(req);
      const { name } = JSON.parse(raw);
      if (!name || !BACKUP_NAME_RE.test(name) || name.includes("/") || name.includes("..")) {
        return sendJson(res, 400, { ok: false, error: "invalid backup name" });
      }
      const full = path.join(backupsDir, name);
      const content = name.endsWith(".gz")
        ? zlib.gunzipSync(await fs.readFile(full))
        : await fs.readFile(full);
      await fs.mkdir(dataDir, { recursive: true });
      // Snapshot whatever is live right before this explicit restore
      // overwrites it. Without this, restoring the wrong/older backup by
      // mistake discards the current state with no automatic undo point.
      const previous = await fs.readFile(file).catch(() => null);
      if (previous !== null) {
        await writeBackup(previous, "pre-restore").catch(() => {});
      }
      const tmp = tmpPath(dataDir, "ranklens-vault"); // unique per write — no shared-path rename race
      await fs.writeFile(tmp, content);
      await fs.rename(tmp, file);
      const counts = countsOf(content);
      if (counts) await writeSidecar((await mtime()) ?? 0, counts).catch(() => {});
      return sendJson(res, 200, { ok: true, mtimeMs: await mtime() });
    }

    return sendJson(res, 404, { ok: false, error: "unknown vault route" });
  }

  return { handle, sweepTmp, sendJson, paths: { dataDir, file, backupsDir } };
}
