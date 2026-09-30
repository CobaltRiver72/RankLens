// ---------------------------------------------------------------------------
// The off-server copy: once a day, RankLens's data goes to its own Cloudflare
// R2 bucket, so a lost Hostinger disk is not lost history. The GSC store keeps
// days Google itself has deleted — nothing else anywhere has them.
//
// One "set" per day, under sets/<YYYY-MM-DD>/:
//   gsc.sqlite.gz      the day's verified local backup of the GSC store
//   vault.json.gz      the vault (every project's records)
//   activity.jsonl.gz  Claude's activity log
//   clients.json.gz    the client registry
//   manifest.json      written LAST: a set without one is unfinished, and is removed
// Secrets stay on the server: the Google token and the companion's token are
// never part of a set.
//
// STAYING FREE. R2's free tier is 10 GB-month of storage, 1M writes and 10M
// reads a month. This keeps under it by construction, not by hope:
//   - the bucket never holds more than `capBytes` (8 GB unless set lower):
//     before a set is uploaded, the oldest sets are removed until the new one
//     fits, and an upload that would pass the cap anyway is stopped part-way
//     and its parts discarded;
//   - retention keeps 7 daily, 4 weekly and 6 monthly sets, and never fewer
//     than the newest one;
//   - a day costs a few dozen writes (16 MiB parts), a month about 2,000.
// Downloads from R2 cost nothing.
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

// R2's free 10 GB is for the whole account, every bucket together. Backups get
// 5 GB and the files bucket (filesStore.mjs) 4 GB: 9 GB in all, and neither
// can be raised past its share by the environment (decided 2026-09-30).
export const DEFAULT_CAP_BYTES = 5e9;
/** Never above this, whatever the environment says: with the files bucket's 4 GB, under the free 10 GB. */
export const MAX_CAP_BYTES = 5.5e9;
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
 * Which set dates to keep: the newest `daily`, the newest of each of the
 * newest `weekly` weeks, and of each of the newest `monthly` months.
 */
export function planRetention(dates, { daily = 7, weekly = 4, monthly = 6 } = {}) {
  const sorted = [...new Set(dates)].filter((d) => DATE_RE.test(d)).sort().reverse();
  const keep = new Set(sorted.slice(0, daily));
  const newestPer = (keyOf, n) => {
    const seen = new Set();
    for (const d of sorted) {
      const k = keyOf(d);
      if (seen.has(k)) continue;
      if (seen.size >= n) break;
      seen.add(k);
      keep.add(d);
    }
  };
  newestPer(weekOf, weekly);
  newestPer((d) => d.slice(0, 7), monthly);
  return keep;
}

/** The bucket's objects grouped into sets: { date, bytes, keys, complete }. */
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
async function uploadFileGz(r2, key, file, { mbps, room, meta = {} }) {
  const hash = createHash("sha256");
  const counter = { raw: 0 };
  const gz = Readable.from(pacedRead(file, mbps, hash, counter)).pipe(zlib.createGzip({ level: 6 }));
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

/** Read an object back, gunzip it, and hash it. */
async function readBackGz(r2, key) {
  const hash = createHash("sha256");
  let bytes = 0;
  const body = Readable.fromWeb(await r2.get(key)).pipe(zlib.createGunzip());
  for await (const chunk of body) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { bytes, sha256: hash.digest("hex") };
}

// --- the job ------------------------------------------------------------------

/**
 * @param {{
 *   config: ReturnType<typeof r2ConfigFromEnv>,
 *   stateFile: string,
 *   sources: () => Promise<{ files: { name: string, path: string }[], waiting?: string }>,
 *   readMBps?: number,
 *   client?: ReturnType<typeof createR2Client>,
 *   now?: () => Date,
 *   log?: Pick<Console, "log" | "warn">,
 * }} o
 */
export function createOffsiteBackup({ config, stateFile, sources, readMBps = 5, client, now = () => new Date(), log = console }) {
  const r2 = config.ok ? (client ?? createR2Client(config)) : null;
  let running = null;
  let state = loadState();

  function loadState() {
    try {
      return JSON.parse(fs.readFileSync(stateFile, "utf8"));
    } catch {
      return { lastSetDate: null, last: null, sets: [], usedBytes: null };
    }
  }
  async function saveState() {
    await fsp.mkdir(path.dirname(stateFile), { recursive: true });
    const tmp = `${stateFile}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(state, null, 1));
    await fsp.rename(tmp, stateFile);
  }

  async function removeSet(set, why) {
    for (const k of set.keys) await r2.delete(k);
    log.log(`[offsite] removed set ${set.date} (${Math.round(set.bytes / 1e6)} MB): ${why}`);
  }

  async function listing() {
    const { sets, otherBytes } = groupSets(await r2.list(""));
    return { sets, otherBytes, used: otherBytes + sets.reduce((n, s) => n + s.bytes, 0) };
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

  async function run({ force = false } = {}) {
    const date = now().toISOString().slice(0, 10);
    const t0 = Date.now();
    if (!force && state.lastSetDate === date) return { ok: true, skipped: "already-done", date };
    const src = await sources();
    // Even a run asked for by hand waits: a set made now would lack the GSC
    // store and still count as today's.
    if (src.waiting) return { ok: true, skipped: "waiting", reason: src.waiting, date };
    const files = [];
    for (const f of src.files) {
      const st = await fsp.stat(f.path).catch(() => null);
      if (st?.isFile()) files.push({ ...f, size: st.size });
    }
    if (!files.length) return { ok: false, code: "nothing-to-back-up", date };

    await abortStale();
    let { sets, used } = await listing();

    // Unfinished sets (no manifest) from an earlier day were interrupted: not backups.
    for (const s of sets.filter((s) => !s.complete)) {
      await removeSet(s, s.date === date ? "an earlier try today, replaced" : "unfinished");
      used -= s.bytes;
    }
    // Re-running today replaces today's set.
    const todays = sets.find((s) => s.complete && s.date === date);
    if (todays) {
      await removeSet(todays, "replaced by today's new copy");
      used -= todays.bytes;
    }
    sets = sets.filter((s) => s.complete && s.date !== date);

    // How much the new set may take. The last set's compression ratio is the
    // guide (with room to spare); with none yet, assume no compression at all.
    const raw = files.reduce((n, f) => n + f.size, 0);
    const ratio = state.last?.ok && state.last.rawBytes > 0 ? Math.min(1, (state.last.gzBytes / state.last.rawBytes) * 1.5) : 1;
    const estimate = Math.ceil(raw * ratio) + 64 * 1024;
    // Oldest first, but the newest set is never removed to make room: if even
    // that does not leave room, the new set is not uploaded at all.
    while (used + estimate > config.capBytes && sets.length > 1) {
      const oldest = sets.shift();
      await removeSet(oldest, `making room under the ${Math.round(config.capBytes / 1e9)} GB cap`);
      used -= oldest.bytes;
    }
    if (used + estimate > config.capBytes) {
      return fail(date, t0, "over-cap", `the new copy (~${Math.round(estimate / 1e6)} MB) would pass the ${Math.round(config.capBytes / 1e9)} GB cap`);
    }

    const uploaded = [];
    try {
      for (const f of files) {
        const key = `sets/${date}/${f.name}.gz`;
        const room = config.capBytes - used - uploaded.reduce((n, u) => n + u.gzBytes, 0);
        uploaded.push({ name: f.name, ...(await uploadFileGz(r2, key, f.path, { mbps: readMBps, room, meta: { date } })) });
      }
      const manifest = { app: "ranklens", date, createdAt: now().toISOString(), files: uploaded };
      await r2.putObject(`sets/${date}/manifest.json`, Buffer.from(JSON.stringify(manifest, null, 1)), { contentType: "application/json" });

      // Read it back: a set only counts once R2 returns exactly what was sent.
      for (const u of uploaded) {
        const back = await readBackGz(r2, u.key);
        if (back.sha256 !== u.sha256 || back.bytes !== u.rawBytes) throw new Error(`${u.key} read back differently from what was uploaded`);
      }
    } catch (e) {
      // Leave no half set behind (and nothing of it counting against the cap).
      for (const u of uploaded) await r2.delete(u.key).catch(() => {});
      await r2.delete(`sets/${date}/manifest.json`).catch(() => {});
      return fail(date, t0, e instanceof OverCap ? "over-cap" : "upload-failed", e?.message || String(e));
    }

    // Retention, now that the new set is safely there.
    const all = [...sets, { date, complete: true }];
    const keep = planRetention(all.map((s) => s.date));
    for (const s of sets) if (!keep.has(s.date)) await removeSet(s, "past retention (7 daily, 4 weekly, 6 monthly)");

    const after = await listing();
    const rawBytes = uploaded.reduce((n, u) => n + u.rawBytes, 0);
    const gzBytes = uploaded.reduce((n, u) => n + u.gzBytes, 0);
    state = {
      lastSetDate: date,
      last: { ok: true, date, at: now().toISOString(), ms: Date.now() - t0, rawBytes, gzBytes, files: uploaded.map(({ name, rawBytes, gzBytes }) => ({ name, rawBytes, gzBytes })) },
      sets: after.sets.filter((s) => s.complete).map((s) => ({ date: s.date, bytes: s.bytes })),
      usedBytes: after.used,
    };
    await saveState();
    log.log(`[offsite] set ${date}: ${Math.round(rawBytes / 1e6)} MB → ${Math.round(gzBytes / 1e6)} MB in R2, checked; bucket ${(after.used / 1e9).toFixed(2)} of ${Math.round(config.capBytes / 1e9)} GB, ${state.sets.length} sets`);
    return { ok: true, date, rawBytes, gzBytes, usedBytes: after.used, sets: state.sets.length };
  }

  async function fail(date, t0, code, message) {
    state = { ...state, last: { ok: false, date, at: now().toISOString(), ms: Date.now() - t0, code, message } };
    await saveState().catch(() => {});
    log.warn(`[offsite] set ${date} not made: ${message}`);
    return { ok: false, code, message, date };
  }

  return {
    configured: config.ok,

    /** Run once, unless one is already running (then wait for that one). */
    async runOnce(opts) {
      if (!r2) return { ok: false, code: "not-configured", message: config.reason };
      running ??= run(opts)
        .catch((e) => fail(now().toISOString().slice(0, 10), Date.now(), "error", e?.message || String(e)))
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
        const chunks = [];
        for await (const c of Readable.fromWeb(await r2.get(`sets/${date}/manifest.json`))) chunks.push(c);
        manifest = JSON.parse(Buffer.concat(chunks).toString("utf8"));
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

    status() {
      return {
        configured: config.ok,
        reason: config.ok ? undefined : config.reason,
        bucket: config.bucket,
        capBytes: config.capBytes,
        running: !!running,
        ...state,
      };
    },
  };
}
