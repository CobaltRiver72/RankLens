// ---------------------------------------------------------------------------
// The file store: images, PDFs and HTML snapshots for placement kits and PR
// releases (round 7), in RankLens's own R2 bucket `ranklens-files`.
//
// Files never go into the vault — it is one JSON store saved and patched as a
// whole, and binaries would bloat it until saves fail. The vault keeps only a
// reference (fileRef in src/lib/placement/types.ts): key, content type,
// size, sha256, createdAt.
//
// Content-addressed: a file's key is its sha256, so the same image uploaded
// twice is stored — and counted — once. Nothing here deletes: a file may be
// referenced by a record that is only in trash, and "no hard deletes".
//
// STAYING FREE. R2's free 10 GB is account-wide. This bucket is capped at
// 4 GB (backups 5 GB, offsiteBackup.mjs): an upload that would pass the cap is
// refused before a byte is sent. One file at most 10 MB.
//
// What is accepted is decided by the bytes, not the name or the declared
// type: PNG, JPEG, WebP, GIF, PDF, and gzipped HTML (a page snapshot).
// ---------------------------------------------------------------------------

import { createHash } from "node:crypto";
import { r2ConfigFromEnv } from "./offsiteBackup.mjs";
import { createR2Client } from "./r2Client.mjs";

export const FILES_DEFAULT_CAP = 4e9;
export const FILES_MAX_CAP = 4e9;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const SHA_RE = /^[0-9a-f]{64}$/;
const USAGE_TTL_MS = 10 * 60_000;

export class FileRefused extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** The files bucket's settings: the same R2 account and token as the backups, its own bucket and cap. */
export function filesConfigFromEnv(env = process.env) {
  return r2ConfigFromEnv(env, {
    bucketVar: "RANKLENS_R2_FILES_BUCKET",
    defaultBucket: "ranklens-files",
    capVar: "RANKLENS_R2_FILES_MAX_GB",
    defaultCap: FILES_DEFAULT_CAP,
    maxCap: FILES_MAX_CAP,
  });
}

/**
 * What the bytes are. `declared` only matters for HTML: a snapshot arrives
 * gzipped (it is stored that way and served with Content-Encoding: gzip).
 * @returns {{ contentType: string, contentEncoding?: "gzip" } | null}
 */
export function sniff(buf, declared = "") {
  const b = buf;
  const at = (i, ...bytes) => bytes.every((x, j) => b[i + j] === x);
  if (b.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { contentType: "image/png" };
  if (b.length >= 3 && at(0, 0xff, 0xd8, 0xff)) return { contentType: "image/jpeg" };
  if (b.length >= 6 && (at(0, 0x47, 0x49, 0x46, 0x38, 0x37, 0x61) || at(0, 0x47, 0x49, 0x46, 0x38, 0x39, 0x61))) return { contentType: "image/gif" };
  if (b.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return { contentType: "image/webp" };
  if (b.length >= 5 && at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return { contentType: "application/pdf" };
  if (b.length >= 2 && at(0, 0x1f, 0x8b) && /^text\/html\b/i.test(declared)) return { contentType: "text/html", contentEncoding: "gzip" };
  return null;
}

export const keyOf = (sha256) => `f/${sha256.slice(0, 2)}/${sha256}`;

/**
 * @param {{ config?: ReturnType<typeof filesConfigFromEnv>, client?: any, now?: () => number, log?: Pick<Console,"log"|"warn"> }} o
 */
export function createFilesStore({ config = filesConfigFromEnv(), client, now = Date.now, log = console } = {}) {
  const r2 = config.ok ? (client ?? createR2Client(config)) : null;
  let usage = null; // { at, bytes, count }

  async function used() {
    if (usage && now() - usage.at < USAGE_TTL_MS) return usage;
    const objects = await r2.list("f/");
    usage = { at: now(), bytes: objects.reduce((n, o) => n + o.size, 0), count: objects.length };
    return usage;
  }

  return {
    configured: config.ok,
    reason: config.ok ? undefined : config.reason,
    bucket: config.bucket,
    capBytes: config.capBytes,

    /** Every stored file's key, size and time, for the daily backup set (the files themselves are already in R2). Null when the store is off. */
    async keyList() {
      if (!r2) return null;
      return (await r2.list("f/")).map((o) => ({ key: o.key, size: o.size, lastModified: o.lastModified }));
    },

    async usage() {
      if (!r2) return { configured: false, reason: config.reason, capBytes: config.capBytes };
      const u = await used();
      return { configured: true, bucket: config.bucket, usedBytes: u.bytes, files: u.count, capBytes: config.capBytes };
    },

    /**
     * Store one file. Returns the reference the vault keeps.
     * @param {Buffer} bytes
     * @param {{ declaredType?: string, name?: string }} [o]
     */
    async put(bytes, { declaredType = "", name } = {}) {
      if (!r2) throw new FileRefused("not-configured", `The file store is ${config.reason}.`, 503);
      if (!bytes?.length) throw new FileRefused("empty", "The file is empty.");
      if (bytes.length > MAX_FILE_BYTES) throw new FileRefused("too-large", `A file can be at most ${MAX_FILE_BYTES / 1024 / 1024} MB; this one is ${(bytes.length / 1024 / 1024).toFixed(1)} MB.`, 413);
      const kind = sniff(bytes, declaredType);
      if (!kind) throw new FileRefused("type-not-allowed", "Only PNG, JPEG, WebP, GIF, PDF and gzipped HTML snapshots are stored.", 415);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const key = keyOf(sha256);
      const ref = { key, sha256, contentType: kind.contentType, size: bytes.length, createdAt: now(), ...(kind.contentEncoding ? { contentEncoding: kind.contentEncoding } : {}), ...(name ? { name: String(name).slice(0, 200) } : {}) };
      // Already there: stored and counted once.
      if (await r2.head(key)) return { ...ref, deduped: true };
      const u = await used();
      if (u.bytes + bytes.length > config.capBytes) {
        throw new FileRefused("over-cap", `The file store is full: ${(u.bytes / 1e9).toFixed(2)} of ${(config.capBytes / 1e9).toFixed(0)} GB used. Nothing was stored.`, 507);
      }
      await r2.putObject(key, bytes, { contentType: kind.contentType, contentEncoding: kind.contentEncoding });
      usage = { at: u.at, bytes: u.bytes + bytes.length, count: u.count + 1 };
      log.log(`[files] stored ${key} (${kind.contentType}, ${Math.round(bytes.length / 1024)} KB)`);
      return ref;
    },

    /**
     * The bytes of one picture (for exports: the browser can't read the signed link, its CSP allows only this server). Pictures only, and
     * never more than MAX_FILE_BYTES. null when there is no such file.
     */
    async read(sha256) {
      if (!r2) throw new FileRefused("not-configured", `The file store is ${config.reason}.`, 503);
      if (!SHA_RE.test(String(sha256))) throw new FileRefused("bad-id", "A file id is its sha256: 64 hex characters.");
      const key = keyOf(sha256);
      const head = await r2.head(key);
      if (!head) return null;
      if (head.size > MAX_FILE_BYTES) throw new FileRefused("too-large", "That file is too large to hand over.", 413);
      const bytes = Buffer.from(await new Response(await r2.get(key)).arrayBuffer());
      // What the bytes are, not what the store's header says: a picture goes out as that picture type, anything else is refused.
      const kind = sniff(bytes);
      if (!kind || !/^image\//.test(kind.contentType) || kind.contentEncoding) throw new FileRefused("not-a-picture", "Only pictures are handed over this way.", 415);
      return { bytes, contentType: kind.contentType };
    },

    /** A link to one file, good for `expiresS` seconds; null when there is no such file. */
    async signedUrl(sha256, { expiresS = 300 } = {}) {
      if (!r2) throw new FileRefused("not-configured", `The file store is ${config.reason}.`, 503);
      if (!SHA_RE.test(String(sha256))) throw new FileRefused("bad-id", "A file id is its sha256: 64 hex characters.");
      const key = keyOf(sha256);
      const head = await r2.head(key);
      if (!head) return null;
      // A saved placement page is someone else's HTML (often a spam page): opened from the link it ran as a live page, scripts and
      // all, on R2's origin. It is handed over as a download instead.
      const html = /^text\/html\b/i.test(head.contentType ?? "");
      return { url: r2.presignGet(key, { expiresS, ...(html ? { responseContentDisposition: "attachment" } : {}) }), expiresAt: now() + expiresS * 1000 };
    },
  };
}
