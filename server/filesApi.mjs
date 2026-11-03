// ---------------------------------------------------------------------------
// /api/files — the file store's routes (filesStore.mjs). Signed-in only (the
// server's session gate sits in front of every /api/ route), writes same-site.
//
//   POST /api/files                 body = the file's bytes;  Content-Type,
//                                   optional X-File-Name → 201 { ok, ref }
//   GET  /api/files/usage           → { usedBytes, files, capBytes }
//   GET  /api/files/<sha256>        → 302 to a 5-minute signed R2 link
//                                   (so <img src="/api/files/…"> just works)
//   GET  /api/files/<sha256>?json=1 → { url, expiresAt }
//   GET  /api/files/<sha256>?raw=1  → the picture's bytes (exports only; pictures only)
//
// The bytes never pass through the vault, and a read never streams them
// through this server: R2 serves them from the signed link.
// ---------------------------------------------------------------------------

import { FileRefused, MAX_FILE_BYTES } from "./filesStore.mjs";

async function readRaw(req, limit) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > limit) throw new FileRefused("too-large", `A file can be at most ${limit / 1024 / 1024} MB.`, 413);
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

/** @returns {(req, res, url) => Promise<boolean>} true when handled */
export function createFilesApi({ files, sendJson }) {
  return async function handle(req, res, url) {
    const p = url.pathname;
    if (p !== "/api/files" && !p.startsWith("/api/files/")) return false;
    try {
      if (p === "/api/files" && req.method === "POST") {
        const declared = String(req.headers["content-type"] || "");
        const name = req.headers["x-file-name"] ? decodeURIComponent(String(req.headers["x-file-name"])).replace(/[\r\n]/g, " ") : undefined;
        const bytes = await readRaw(req, MAX_FILE_BYTES);
        const ref = await files.put(bytes, { declaredType: declared, name });
        return sendJson(res, ref.deduped ? 200 : 201, { ok: true, ref }), true;
      }
      if (p === "/api/files/usage" && req.method === "GET") {
        return sendJson(res, 200, { ok: true, ...(await files.usage()) }), true;
      }
      const m = /^\/api\/files\/([0-9a-f]{64})$/.exec(p);
      if (m && req.method === "GET" && url.searchParams.get("raw") === "1") {
        const f = await files.read(m[1]);
        if (!f) return sendJson(res, 404, { ok: false, code: "not-found" }), true;
        res.statusCode = 200;
        res.setHeader("Content-Type", f.contentType);
        res.setHeader("Content-Length", String(f.bytes.length));
        res.setHeader("Cache-Control", "private, max-age=240");
        res.setHeader("X-Content-Type-Options", "nosniff");
        return res.end(f.bytes), true;
      }
      if (m && req.method === "GET") {
        const s = await files.signedUrl(m[1]);
        if (!s) return sendJson(res, 404, { ok: false, code: "not-found" }), true;
        if (url.searchParams.get("json") === "1") return sendJson(res, 200, { ok: true, ...s }), true;
        res.statusCode = 302;
        res.setHeader("Location", s.url);
        res.setHeader("Cache-Control", "private, max-age=240");
        return res.end(), true;
      }
      return sendJson(res, 404, { ok: false, code: "not-found" }), true;
    } catch (e) {
      if (e instanceof FileRefused) return sendJson(res, e.status, { ok: false, code: e.code, message: e.message }), true;
      console.warn("[files]", e?.message || e);
      return sendJson(res, 502, { ok: false, code: "store-error", message: "The file store could not be reached. Nothing was stored." }), true;
    }
  };
}
