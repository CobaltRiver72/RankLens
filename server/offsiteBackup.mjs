// ---------------------------------------------------------------------------
// The off-server copy: once a day, RankLens's data goes to its own Cloudflare
// R2 bucket, so a lost Hostinger disk is not lost history. The GSC store keeps
// days Google itself has deleted — nothing else anywhere has them.
//
// One "set" per day, under sets/<YYYY-MM-DD>/:
//   gsc.sqlite.gz      the day's verified local backup of the GSC store
//   ga4.sqlite.gz      Google Analytics (GA4) history: visits, events and cities per day (docs/GA4-PLAN.md §5)
//   reports.sqlite.gz  the stored client reports
//   market.sqlite.gz   rank checks, map grids, GBP, competitor links (docs/DATA-PLAN.md §3.1)
//   ai.sqlite.gz       AI Visibility runs and answers
//   places.sqlite.gz   the shops-in-the-area database
//   history.sqlite.gz  the issue history: every change to every issue, kept for good (docs/ISSUES-HISTORY-PLAN.md)
//   vault.json.gz      the vault (every project's records)
//   activity.jsonl.gz  Claude's activity log
//   clients.json.gz    the client registry
//   files-keys.json.gz the key list of the ranklens-files bucket (the files themselves are already in R2)
//   manifest.json      written LAST: a set without one is unfinished, and is removed
//                      (it carries each database's integrity check and row counts: the monthly restore test compares them)
// A database is copied with SQLite's online backup, paced, and `PRAGMA integrity_check` must say "ok" before it is uploaded: a copy
// that fails is left out of the set and raises an alert, never uploaded as if it were good.
// Secrets stay on the server: the Google token and the companion's token are
// never part of a set.
//
// STAYING FREE. R2's free tier is 10 GB-month of storage, 1M writes and 10M
// reads a month. This keeps under it by construction, not by hope:
//   - the bucket never holds more than `capBytes` (5 GB; a setting the owner can change, never raised by the code):
//     before a set is uploaded, sets past retention and then the oldest unprotected sets are removed until the new one
//     fits, and an upload that would pass the cap anyway is stopped part-way
//     and its parts discarded;
//   - retention keeps 7 daily, 5 weekly and 13 monthly sets, never fewer than the newest one, and FOR GOOD every January 1st set
//     and the set of each client's start day (`startedOn`). The cap guard never removes those: it stops and warns;
//   - a day costs a few dozen writes (16 MiB parts), a month about 2,000.
// Downloads from R2 cost nothing.
//
// Also here: the archive a client's data is written to before it is deleted for good (archive/<client>/<date>.tar.gz, kept 13
// months), the monthly restore test's result and the alerts (a failed set, a failed restore test, a size warning).
//
// The bucket must be RankLens's alone (a name starting "ranklens"), so this can
// never be pointed at — and prune — another project's bucket.
//
// Reads from this disk are paced (the plan's disk is 20 MB/s for every site on
// it), and each finished set is read back from R2 and checked against its
// manifest before it counts.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { createR2Client } from "./r2Client.mjs";
import { inspectSqlite } from "./gscBackup.mjs";

// R2's free 10 GB is for the whole account, every bucket together. Backups get
// 5 GB and the files bucket (filesStore.mjs) 4 GB: 9 GB in all, and neither
// can be raised past its share by the environment (decided 2026-09-30).
export const DEFAULT_CAP_BYTES = 5e9;
/** Never above this, whatever the environment says: with the files bucket's 4 GB, under the free 10 GB. */
export const MAX_CAP_BYTES = 5.5e9;
/** The most the owner can set the cap to in the app (docs/DATA-PLAN.md §8, decision 1). Past 10 GB across both buckets R2 charges. */
export const MAX_SETTABLE_CAP_BYTES = 20e9;
export const MIN_SETTABLE_CAP_BYTES = 1e9;
export const RETENTION = { daily: 7, weekly: 5, monthly: 13 };
/** An archive of a deleted client is kept this long. */
export const ARCHIVE_KEEP_MONTHS = 13;
export const PART_BYTES = 16 * 1024 * 1024;
export const BUCKET_RE = /^ranklens[a-z0-9-]{0,55}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** R2 settings from the environment, or why there are none. */
export function r2ConfigFromEnv(env = process.env, { bucketVar = "RANKLENS_R2_BUCKET", defaultBucket = "ranklens-backups", capVar = "RANKLENS_R2_MAX_GB", defaultCap = DEFAULT_CAP_BYTES, maxCap = MAX_CAP_BYTES } = {}) {
  // The id alone, or pasted as the whole endpoint (https://<id>.r2.cloudflarestorage.com),
  // quoted or in capitals: the 32 hex characters are what counts.
  const rawAccount = (env.RANKLENS_R2_ACCOUNT_ID || "").trim();
  const accountId = (/[0-9a-f]{32}/i.exec(rawAccount)?.[0] ?? rawAccount).toLowerCase();
  const accessKeyId = (env.RANKLENS_R2_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = (env.RANKLENS_R2_SECRET_ACCESS_KEY || "").trim();
  const bucket = (env[bucketVar] || defaultBucket).trim();
  const endpoint = (env.RANKLENS_R2_ENDPOINT || "").trim() || undefined;
  const gb = Number(env[capVar]);
  const capBytes = Math.min(maxCap, Number.isFinite(gb) && gb > 0 ? gb * 1e9 : defaultCap);
  const missing = [
    !accountId && "RANKLENS_R2_ACCOUNT_ID",
    !accessKeyId && "RANKLENS_R2_ACCESS_KEY_ID",
    !secretAccessKey && "RANKLENS_R2_SECRET_ACCESS_KEY",
  ].filter(Boolean);
  if (missing.length) return { ok: false, reason: `not set up: ${missing.join(", ")} missing`, bucket, capBytes };
  if (!endpoint && !/^[0-9a-f]{32}$/.test(accountId)) {
    // Its shape only, never the value: enough to see what was pasted wrongly.
    const shape = `${rawAccount.length} characters${/^https?:/i.test(rawAccount) ? ", starts with http" : ""}${/\s/.test(rawAccount) ? ", has spaces" : ""}`;
    return { ok: false, reason: `RANKLENS_R2_ACCOUNT_ID is not a Cloudflare account id (32 hex characters; got ${shape})`, bucket, capBytes };
  }
  if (!BUCKET_RE.test(bucket)) return { ok: false, reason: `bucket "${bucket}" is not RankLens's: its name must start with "ranklens"`, bucket, capBytes };
  return { ok: true, accountId, accessKeyId, secretAccessKey, bucket, endpoint, capBytes };
}

// --- retention --------------------------------------------------------------

/** Monday of the date's ISO week, as YYYY-MM-DD. */
function weekOf(date) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/**
 * Which set dates to keep for a while: the newest `daily`, the newest of each of the newest `weekly` weeks, and the FIRST of each of
 * the newest `monthly` months (the 1st, or the nearest set after it). What is kept for good is planProtected's.
 */
export function planRetention(dates, { daily = RETENTION.daily, weekly = RETENTION.weekly, monthly = RETENTION.monthly } = {}) {
  const sorted = [...new Set(dates)].filter((d) => DATE_RE.test(d)).sort().reverse();
  const keep = new Set(sorted.slice(0, daily));
  const seenWeeks = new Set();
  for (const d of sorted) {
    const k = weekOf(d);
    if (seenWeeks.has(k)) continue;
    if (seenWeeks.size >= weekly) break;
    seenWeeks.add(k);
    keep.add(d);
  }
  const firstOfMonth = new Map();
  for (const d of [...sorted].reverse()) if (!firstOfMonth.has(d.slice(0, 7))) firstOfMonth.set(d.slice(0, 7), d);
  for (const m of [...firstOfMonth.keys()].sort().reverse().slice(0, monthly)) keep.add(firstOfMonth.get(m));
  return keep;
}

/**
 * The sets kept FOR GOOD, with why: each year's January 1st set (the 1st, or the nearest set after it within January) and, for every
 * client with a start day (`startedOn`, set on the project), the set of that day or the nearest one after it. A start day that has
 * no set yet (it is today or later) protects nothing until its set exists.
 * @param {string[]} dates
 * @param {{ startedOn?: Array<{ name?: string, startedOn?: string }> }} [o]
 * @returns {Map<string, string[]>} date → reasons
 */
export function planProtected(dates, { startedOn = [] } = {}) {
  const sorted = [...new Set(dates)].filter((d) => DATE_RE.test(d)).sort();
  const out = new Map();
  const add = (d, why) => out.set(d, [...(out.get(d) ?? []), why]);
  const seenYears = new Set();
  for (const d of sorted) {
    if (d.slice(5, 7) !== "01" || seenYears.has(d.slice(0, 4))) continue;
    seenYears.add(d.slice(0, 4));
    add(d, `January 1st ${d.slice(0, 4)}`);
  }
  for (const c of startedOn) {
    const day = String(c?.startedOn ?? "");
    if (!DATE_RE.test(day)) continue;
    const d = sorted.find((x) => x >= day);
    if (d) add(d, `start of ${c.name || "a client"} (${day})`);
  }
  return out;
}

/** The bucket's objects grouped into sets: { date, bytes, keys, complete }. Anything else (archives) counts as `otherBytes`. */
export function groupSets(objects) {
  const sets = new Map();
  let otherBytes = 0;
  for (const o of objects) {
    const m = /^sets\/(\d{4}-\d{2}-\d{2})\/(.+)$/.exec(o.key);
    if (!m) {
      otherBytes += o.size;
      continue;
    }
    const s = sets.get(m[1]) ?? { date: m[1], bytes: 0, keys: [], complete: false, newest: 0 };
    s.bytes += o.size;
    s.keys.push(o.key);
    s.newest = Math.max(s.newest, o.lastModified || 0);
    if (m[2] === "manifest.json") s.complete = true;
    sets.set(m[1], s);
  }
  return { sets: [...sets.values()].sort((a, b) => a.date.localeCompare(b.date)), otherBytes };
}

/** The archives of deleted clients in a listing: { key, client, date, bytes }. */
export function groupArchives(objects) {
  const out = [];
  for (const o of objects) {
    const m = /^archive\/([^/]+)\/(\d{4}-\d{2}-\d{2})\.tar\.gz$/.exec(o.key);
    if (m) out.push({ key: o.key, client: m[1], date: m[2], bytes: o.size });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.client.localeCompare(b.client));
}

/** The date `months` calendar months before `now`, as YYYY-MM-DD. */
export function monthsAgo(now, months) {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

// --- streaming upload ---------------------------------------------------------

/** A file read at no more than `mbps` MB/s, hashing what it reads. */
async function* pacedRead(file, mbps, hash, counter) {
  const started = Date.now();
  let read = 0;
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 1024 * 1024 })) {
    hash.update(chunk);
    read += chunk.length;
    counter.raw = read;
    yield chunk;
    const due = (read / (mbps * 1e6)) * 1000 - (Date.now() - started);
    if (due > 5) await sleep(due);
  }
}

class OverCap extends Error {}

/**
 * Gzip `file` into `key`, in 16 MiB parts (one PUT when it is smaller).
 * `room` is the bytes it may use before the bucket would pass the cap.
 */
async function uploadFileGz(r2, key, file, { mbps, room, meta = {}, gzip = true }) {
  const hash = createHash("sha256");
  const counter = { raw: 0 };
  // `gzip: false` is for a file that already is a .gz (an archive): sent as it is.
  const source = Readable.from(pacedRead(file, mbps, hash, counter));
  const gz = gzip ? source.pipe(zlib.createGzip({ level: 6 })) : source;
  let pending = [];
  let pendingBytes = 0;
  let sent = 0;
  let uploadId = null;
  const parts = [];
  const flushPart = async () => {
    const body = Buffer.concat(pending);
    pending = [];
    pendingBytes = 0;
    if (sent + body.length > room) throw new OverCap(`${key} would pass the storage cap`);
    uploadId ??= await r2.createMultipart(key, { contentType: "application/gzip", meta });
    const etag = await r2.uploadPart(key, uploadId, parts.length + 1, body);
    parts.push({ partNumber: parts.length + 1, etag });
    sent += body.length;
  };
  try {
    for await (const chunk of gz) {
      pending.push(chunk);
      pendingBytes += chunk.length;
      if (pendingBytes >= PART_BYTES) await flushPart();
    }
    if (!uploadId) {
      const body = Buffer.concat(pending);
      if (body.length > room) throw new OverCap(`${key} would pass the storage cap`);
      await r2.putObject(key, body, { contentType: "application/gzip", meta });
      sent = body.length;
    } else {
      if (pendingBytes) await flushPart();
      await r2.completeMultipart(key, uploadId, parts);
    }
  } catch (e) {
    gz.destroy();
    if (uploadId) await r2.abortMultipart(key, uploadId);
    throw e;
  }
  return { key, rawBytes: counter.raw, gzBytes: sent, sha256: hash.digest("hex") };
}

/** Read an object back, gunzip it (unless it is kept as it is), and hash it. */
async function readBackGz(r2, key, { gunzip = true } = {}) {
  const hash = createHash("sha256");
  let bytes = 0;
  const raw = Readable.fromWeb(await r2.get(key));
  const body = gunzip ? raw.pipe(zlib.createGunzip()) : raw;
  for await (const chunk of body) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { bytes, sha256: hash.digest("hex") };
}

// --- the job ------------------------------------------------------------------

const ALERT_KINDS = new Set(["backup-failed", "backup-incomplete", "restore-test-failed", "size-warning", "cap-blocked", "archive-failed"]);

/**
 * @param {{
 *   config: ReturnType<typeof r2ConfigFromEnv>,
 *   stateFile: string,
 *   sources: () => Promise<{ files: { name: string, path: string, sqlite?: boolean }[], waiting?: string, problems?: string[] }>,
 *   startDays?: () => Promise<Array<{ name?: string, startedOn?: string }>>,   // each client's start day (project.startedOn), read from the vault
 *   inspect?: (file: string) => Promise<{ integrity: string, tables: Record<string, number> }>,
 *   readMBps?: number,
 *   client?: ReturnType<typeof createR2Client>,
 *   now?: () => Date,
 *   log?: Pick<Console, "log" | "warn">,
 * }} o
 */
export function createOffsiteBackup({ config, stateFile, sources, startDays = async () => [], inspect = inspectSqlite, readMBps = 5, client, now = () => new Date(), log = console }) {
  const r2 = config.ok ? (client ?? createR2Client(config)) : null;
  const settingsFile = path.join(path.dirname(stateFile), "settings.json");
  let running = null;
  let state = loadState();
  let settings = loadSettings();

  function loadState() {
    try {
      return { alerts: [], protected: {}, ...JSON.parse(fs.readFileSync(stateFile, "utf8")) };
    } catch {
      return { lastSetDate: null, last: null, sets: [], usedBytes: null, alerts: [], protected: {} };
    }
  }
  async function saveState() {
    await fsp.mkdir(path.dirname(stateFile), { recursive: true });
    // Its own temp file each time: two saves at once (a run finishing while an alert is cleared) shared one path, and the loser's
    // rename failed or moved the other's half-written file into place.
    const tmp = `${stateFile}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    try {
      await fsp.writeFile(tmp, JSON.stringify(state, null, 1));
      await fsp.rename(tmp, stateFile);
    } catch (e) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
  }
  function loadSettings() {
    try {
      const v = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
      return Number.isFinite(v?.capBytes) ? { capBytes: v.capBytes } : {};
    } catch {
      return {};
    }
  }
  /** The cap in force: the owner's setting if there is one, else the environment's (default 5 GB). */
  const capBytes = () => (settings.capBytes != null ? Math.min(MAX_SETTABLE_CAP_BYTES, Math.max(MIN_SETTABLE_CAP_BYTES, settings.capBytes)) : config.capBytes);

  // --- alerts: raised by a failure, cleared by the next success of the same kind --------------------------------------------
  function raise(kind, message) {
    if (!ALERT_KINDS.has(kind)) throw new Error(`unknown alert kind ${kind}`);
    state.alerts = [...(state.alerts ?? []).filter((a) => a.kind !== kind), { kind, message: String(message).slice(0, 600), at: now().toISOString() }];
    log.warn(`[offsite] ALERT ${kind}: ${message}`);
  }
  function clear(kind) {
    if ((state.alerts ?? []).some((a) => a.kind === kind)) state.alerts = state.alerts.filter((a) => a.kind !== kind);
  }

  async function removeSet(set, why) {
    for (const k of set.keys) await r2.delete(k);
    log.log(`[offsite] removed set ${set.date} (${Math.round(set.bytes / 1e6)} MB): ${why}`);
  }

  async function listing() {
    const objects = await r2.list("");
    const { sets, otherBytes } = groupSets(objects);
    return { sets, otherBytes, archives: groupArchives(objects), used: otherBytes + sets.reduce((n, s) => n + s.bytes, 0) };
  }

  /** Parts of uploads that never finished (a restart mid-upload) count as storage: discard them. */
  async function abortStale() {
    const cutoff = now().getTime() - 60 * 60_000;
    for (const u of await r2.listMultipartUploads()) {
      if (!(u.initiated < cutoff)) continue;
      await r2.abortMultipart(u.key, u.uploadId);
      log.log(`[offsite] discarded an unfinished upload of ${u.key}`);
    }
  }

  /** What is kept for good among `dates`, remembered: a set once protected stays so (the state file is a note; the rules rebuild it). */
  async function protectedSets(dates) {
    let days = [];
    try {
      days = await startDays();
    } catch (e) {
      log.warn(`[offsite] could not read the clients' start days: ${e?.message || e}`);
    }
    const planned = planProtected(dates, { startedOn: days });
    const have = new Set(dates);
    const merged = {};
    for (const [d, why] of Object.entries(state.protected ?? {})) if (have.has(d)) merged[d] = why;
    for (const [d, why] of planned) merged[d] = [...new Set([...(merged[d] ?? []), ...why])];
    state.protected = merged;
    return merged;
  }

  /** Archives older than 13 months go. */
  async function pruneArchives(archives) {
    const cutoff = monthsAgo(now().getTime(), ARCHIVE_KEEP_MONTHS);
    for (const a of archives) {
      if (a.date >= cutoff) continue;
      await r2.delete(a.key);
      log.log(`[offsite] removed archive ${a.key}: older than ${ARCHIVE_KEEP_MONTHS} months`);
    }
  }

  async function run({ force = false } = {}) {
    const date = now().toISOString().slice(0, 10);
    const t0 = Date.now();
    if (!force && state.lastSetDate === date) return { ok: true, skipped: "already-done", date };
    const src = await sources();
    // Even a run asked for by hand waits: a set made now would lack the GSC
    // store and still count as today's.
    if (src.waiting) return { ok: true, skipped: "waiting", reason: src.waiting, date };
    const problems = [...(src.problems ?? [])];
    const files = [];
    for (const f of src.files) {
      const st = await fsp.stat(f.path).catch(() => null);
      if (!st?.isFile()) continue;
      const entry = { ...f, size: st.size };
      // A database must pass SQLite's own integrity check before it leaves this disk; its row counts go in the manifest.
      if (f.sqlite) {
        try {
          const found = await inspect(f.path);
          if (found.integrity !== "ok") {
            problems.push(`${f.name} failed its integrity check (${found.integrity}) and was left out of today's set`);
            continue;
          }
          entry.tables = found.tables;
        } catch (e) {
          problems.push(`${f.name} could not be checked (${e?.message || e}) and was left out of today's set`);
          continue;
        }
      }
      files.push(entry);
    }
    if (!files.length) return fail(date, t0, "nothing-to-back-up", problems.join("; ") || "no files to back up");

    await abortStale();
    let { sets, used, archives } = await listing();

    // Unfinished sets (no manifest) from an earlier day were interrupted: not backups.
    for (const s of sets.filter((s) => !s.complete)) {
      await removeSet(s, s.date === date ? "an earlier try today, replaced" : "unfinished");
      used -= s.bytes;
    }
    // Re-running today replaces today's set, but only once the new copy is up and read back: it is uploaded beside the old one (its own
    // file names), the manifest is switched last, and only then are the old files removed. Removing first left the day with no set at
    // all when the upload then failed.
    const todays = sets.find((s) => s.complete && s.date === date);
    const suffix = todays ? `.${now().getTime().toString(36)}` : "";
    // Counted as gone, as before: it is replaced, so no other set is removed to make room for it (the bucket holds both for the
    // length of one upload).
    if (todays) used -= todays.bytes;
    sets = sets.filter((s) => s.complete && s.date !== date);

    // How much the new set may take. The last set's compression ratio is the
    // guide (with room to spare); with none yet, assume no compression at all.
    const raw = files.reduce((n, f) => n + f.size, 0);
    const ratio = state.last?.ok && state.last.rawBytes > 0 ? Math.min(1, (state.last.gzBytes / state.last.rawBytes) * 1.5) : 1;
    const estimate = Math.ceil(raw * ratio) + 64 * 1024;
    const cap = capBytes();
    const capGb = `${+(cap / 1e9).toFixed(1)} GB`;
    // Room first from what retention would drop anyway, then from the oldest sets that are not kept for good. The newest set is
    // never removed to make room, and neither is a protected one: if that is not enough, the new set is not uploaded, and it is said.
    const forever = await protectedSets([...sets.map((s) => s.date), date]);
    if (used + estimate > cap) {
      const planned = planRetention([...sets.map((s) => s.date), date]);
      for (const s of [...sets]) {
        if (used + estimate <= cap) break;
        if (planned.has(s.date) || forever[s.date]) continue;
        await removeSet(s, `past retention, making room under the ${capGb} cap`);
        used -= s.bytes;
        sets = sets.filter((x) => x !== s);
      }
      for (const s of [...sets].slice(0, -1)) {
        if (used + estimate <= cap) break;
        if (forever[s.date]) continue;
        await removeSet(s, `making room under the ${capGb} cap`);
        used -= s.bytes;
        sets = sets.filter((x) => x !== s);
      }
    }
    if (used + estimate > cap) {
      const keptBytes = sets.filter((s) => forever[s.date]).reduce((n, s) => n + s.bytes, 0);
      raise("cap-blocked", `Today's backup (~${Math.round(estimate / 1e6)} MB) would pass the ${capGb} cap and nothing more can be removed: ${Object.keys(forever).length} sets kept for good use ${(keptBytes / 1e9).toFixed(2)} GB. Nothing was deleted. Raise the cap in the Backups card, or say which sets can go.`);
      return fail(date, t0, "over-cap", `the new copy (~${Math.round(estimate / 1e6)} MB) would pass the ${capGb} cap, and every set that could go is kept for good`, { alerted: true });
    }

    const uploaded = [];
    const manifestKey = `sets/${date}/manifest.json`;
    // Today's earlier manifest, put back if the switch to the new one fails part-way (its files are still there until the end).
    const oldManifest = todays ? await readJson(manifestKey).catch(() => null) : null;
    try {
      for (const f of files) {
        const key = `sets/${date}/${f.name}${suffix}.gz`;
        const room = cap - used - uploaded.reduce((n, u) => n + u.gzBytes, 0);
        const up = await uploadFileGz(r2, key, f.path, { mbps: readMBps, room, meta: { date } });
        uploaded.push({ name: f.name, ...up, ...(f.tables ? { integrity: "ok", tables: f.tables } : {}) });
      }

      // Read it back: a set only counts once R2 returns exactly what was sent. Before the manifest, so a re-run that fails here leaves
      // today's earlier set as it was.
      for (const u of uploaded) {
        const back = await readBackGz(r2, u.key);
        if (back.sha256 !== u.sha256 || back.bytes !== u.rawBytes) throw new Error(`${u.key} read back differently from what was uploaded`);
      }
      const manifest = { app: "ranklens", date, createdAt: now().toISOString(), files: uploaded, ...(problems.length ? { problems } : {}) };
      await r2.putObject(manifestKey, Buffer.from(JSON.stringify(manifest, null, 1)), { contentType: "application/json" });
    } catch (e) {
      // Leave no half set behind (and nothing of it counting against the cap). Today's earlier set, if any, is kept as it was.
      for (const u of uploaded) await r2.delete(u.key).catch(() => {});
      if (oldManifest) await r2.putObject(manifestKey, Buffer.from(JSON.stringify(oldManifest, null, 1)), { contentType: "application/json" }).catch(() => {});
      else await r2.delete(manifestKey).catch(() => {});
      return fail(date, t0, e instanceof OverCap ? "over-cap" : "upload-failed", e?.message || String(e));
    }
    // The new set is in place: the earlier one of today goes (its files only; the manifest now names the new ones).
    if (todays) {
      const current = new Set([manifestKey, ...uploaded.map((u) => u.key)]);
      for (const k of todays.keys) if (!current.has(k)) await r2.delete(k).catch((e) => log.warn(`[offsite] an old file of today's set was not removed (${k}): ${e?.message || e}`));
      log.log(`[offsite] replaced set ${date} with a new copy`);
    }

    // Retention, now that the new set is safely there. What is kept for good is never in this list.
    const all = [...sets.map((s) => s.date), date];
    const keep = planRetention(all);
    const kept = await protectedSets(all);
    for (const s of sets) if (!keep.has(s.date) && !kept[s.date]) await removeSet(s, `past retention (${RETENTION.daily} daily, ${RETENTION.weekly} weekly, ${RETENTION.monthly} monthly)`);
    await pruneArchives(archives);

    const after = await listing();
    await protectedSets(after.sets.filter((s) => s.complete).map((s) => s.date));
    const rawBytes = uploaded.reduce((n, u) => n + u.rawBytes, 0);
    const gzBytes = uploaded.reduce((n, u) => n + u.gzBytes, 0);
    clear("backup-failed");
    clear("cap-blocked");
    if (problems.length) raise("backup-incomplete", `Today's set is missing something: ${problems.join("; ")}`);
    else clear("backup-incomplete");
    state = {
      ...state,
      lastSetDate: date,
      last: { ok: true, date, at: now().toISOString(), ms: Date.now() - t0, rawBytes, gzBytes, files: uploaded.map(({ name, rawBytes, gzBytes }) => ({ name, rawBytes, gzBytes })), ...(problems.length ? { problems } : {}) },
      sets: after.sets.filter((s) => s.complete).map((s) => ({ date: s.date, bytes: s.bytes })),
      archives: after.archives.map(({ client, date, bytes }) => ({ client, date, bytes })),
      usedBytes: after.used,
    };
    await saveState();
    log.log(`[offsite] set ${date}: ${Math.round(rawBytes / 1e6)} MB → ${Math.round(gzBytes / 1e6)} MB in R2, checked; bucket ${(after.used / 1e9).toFixed(2)} of ${capGb}, ${state.sets.length} sets`);
    return { ok: true, date, rawBytes, gzBytes, usedBytes: after.used, sets: state.sets.length, ...(problems.length ? { problems } : {}) };
  }

  /**
   * The newest set is more than a day behind. A run that is "waiting" (today's local GSC copy is not made) or "skipped" returns ok, so it never
   * raised anything, and the Backups card kept showing the last success in green whatever its age. Two days without a set (neither
   * yesterday's nor today's) is raised as a failed backup, with the reason the runs gave.
   */
  async function staleCheck(result) {
    const last = state.lastSetDate;
    if (!last || !DATE_RE.test(String(last))) return;
    const yesterday = new Date(now().getTime() - 86_400_000).toISOString().slice(0, 10);
    if (last >= yesterday) return;
    const why = result?.reason || result?.message || result?.skipped || "no reason given";
    raise("backup-failed", `No backup set since ${last}. The last tries said: ${why}.`);
    await saveState().catch(() => {});
  }

  async function fail(date, t0, code, message, { alerted = false } = {}) {
    if (code === "over-cap") {
      if (!alerted) raise("cap-blocked", `The ${date} backup stopped part-way: it would pass the ${+(capBytes() / 1e9).toFixed(1)} GB cap. Nothing was deleted.`);
      clear("backup-failed");
    } else raise("backup-failed", `The ${date} backup was not made: ${message}`);
    state = { ...state, last: { ok: false, date, at: now().toISOString(), ms: Date.now() - t0, code, message } };
    await saveState().catch(() => {});
    log.warn(`[offsite] set ${date} not made: ${message}`);
    return { ok: false, code, message, date };
  }

  /** A JSON object kept in R2 (a set's manifest). */
  async function readJson(key) {
    const chunks = [];
    for await (const c of Readable.fromWeb(await r2.get(key))) chunks.push(c);
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  }

  return {
    configured: config.ok,

    /** Run once, unless one is already running (then wait for that one). */
    async runOnce(opts) {
      if (!r2) return { ok: false, code: "not-configured", message: config.reason };
      running ??= run(opts)
        .catch((e) => fail(now().toISOString().slice(0, 10), Date.now(), "error", e?.message || String(e)))
        .then(async (result) => {
          await staleCheck(result).catch(() => {});
          return result;
        })
        .finally(() => {
          running = null;
        });
      return running;
    },

    /** Download every file of one set, gunzip it and compare with its manifest. Nothing is written to disk. */
    async verify(date) {
      if (!r2) return { ok: false, code: "not-configured", message: config.reason };
      if (date === "latest" || !date) date = state.lastSetDate;
      if (!DATE_RE.test(String(date))) return { ok: false, code: "bad-date" };
      let manifest;
      try {
        manifest = await readJson(`sets/${date}/manifest.json`);
      } catch (e) {
        return { ok: false, code: "no-such-set", message: `no finished set for ${date}: ${e?.message || e}` };
      }
      const files = [];
      for (const f of manifest.files) {
        const back = await readBackGz(r2, f.key).catch((e) => ({ error: e?.message || String(e) }));
        files.push({ name: f.name, bytes: back.bytes ?? null, ok: back.sha256 === f.sha256 && back.bytes === f.rawBytes, error: back.error });
      }
      return { ok: files.every((f) => f.ok), date, files };
    },

    // --- for the restore test (restoreDrill.mjs) and the archive of a deleted client (clientArchive.mjs) --------------------------

    /** Finished sets in R2 now, oldest first: { date, bytes }. */
    async completeSets() {
      if (!r2) return [];
      return (await listing()).sets.filter((s) => s.complete).map((s) => ({ date: s.date, bytes: s.bytes }));
    },
    /** A set's manifest. */
    manifest: (date) => (r2 ? readJson(`sets/${date}/manifest.json`) : Promise.reject(new Error("not configured"))),
    /** An object as a web stream. */
    get: (key) => r2.get(key),

    /** Store a finished .tar.gz as archive/<client>/<date>.tar.gz and read it back. Refuses what would pass the cap. */
    async putArchive(client, file, { mbps = readMBps } = {}) {
      if (!r2) throw Object.assign(new Error(config.reason), { code: "not-configured" });
      const safe = String(client).replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80);
      const key = `archive/${safe}/${now().toISOString().slice(0, 10)}.tar.gz`;
      const { used } = await listing();
      const room = capBytes() - used;
      try {
        const up = await uploadFileGz(r2, key, file, { mbps, room, gzip: false });
        const back = await readBackGz(r2, key, { gunzip: false });
        if (back.sha256 !== up.sha256 || back.bytes !== up.rawBytes) throw new Error("the archive read back differently from what was sent");
        clear("archive-failed");
        state.archives = [...(state.archives ?? []).filter((a) => a.client !== safe || a.date !== key.slice(-17, -7)), { client: safe, date: key.slice(-17, -7), bytes: up.gzBytes }];
        state.usedBytes = (state.usedBytes ?? 0) + up.gzBytes;
        await saveState().catch(() => {});
        log.log(`[offsite] archived ${client} → ${key} (${Math.round(up.gzBytes / 1e6)} MB)`);
        return { ok: true, key, bytes: up.gzBytes, sha256: up.sha256 };
      } catch (e) {
        await r2.delete(key).catch(() => {});
        raise("archive-failed", `The archive of ${client} was not made: ${e?.message || e}`);
        await saveState().catch(() => {});
        throw Object.assign(e instanceof Error ? e : new Error(String(e)), { code: e instanceof OverCap ? "over-cap" : "upload-failed" });
      }
    },

    // --- alerts and what the other jobs record -------------------------------------------------------------------------------
    raise,
    clear,
    /** Remember a job's result (the restore test, the size check) in the state file. */
    async record(key, value) {
      state = { ...state, [key]: value };
      await saveState();
    },
    /** Raise or clear an alert and save. */
    async setAlert(kind, message) {
      if (message) raise(kind, message);
      else clear(kind);
      await saveState();
    },

    /** The owner's cap, from the app. Never called by the code itself. */
    async setCapBytes(bytes) {
      const n = Number(bytes);
      if (!Number.isFinite(n) || n < MIN_SETTABLE_CAP_BYTES || n > MAX_SETTABLE_CAP_BYTES) {
        throw Object.assign(new Error(`the cap must be between ${MIN_SETTABLE_CAP_BYTES / 1e9} and ${MAX_SETTABLE_CAP_BYTES / 1e9} GB`), { code: "bad-cap" });
      }
      settings = { capBytes: Math.round(n) };
      await fsp.mkdir(path.dirname(settingsFile), { recursive: true });
      await fsp.writeFile(settingsFile, JSON.stringify(settings));
      return capBytes();
    },
    capBytes,

    status() {
      return {
        configured: config.ok,
        reason: config.ok ? undefined : config.reason,
        bucket: config.bucket,
        capBytes: capBytes(),
        capLimits: { minBytes: MIN_SETTABLE_CAP_BYTES, maxBytes: MAX_SETTABLE_CAP_BYTES, defaultBytes: DEFAULT_CAP_BYTES, fromEnvironment: config.capBytes },
        retention: RETENTION,
        running: !!running,
        ...state,
        // The sets with why any is kept for good.
        sets: (state.sets ?? []).map((s) => ({ ...s, ...(state.protected?.[s.date] ? { keptForGood: state.protected[s.date] } : {}) })),
      };
    },
  };
}
