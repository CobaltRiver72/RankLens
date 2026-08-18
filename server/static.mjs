// ---------------------------------------------------------------------------
// Serve the built SPA from dist/.
//
// Two cache policies, and the distinction is load-bearing:
//   /assets/*  content-hashed by Vite → immutable, cache for a year
//   everything else → index.html with no-store, so a deploy is visible on the
//                     next reload instead of on the next cache eviction
// ---------------------------------------------------------------------------

import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

const COMPRESSIBLE = new Set([".html", ".js", ".mjs", ".css", ".json", ".svg", ".map", ".txt"]);

export function createStatic(distDir) {
  const indexFile = path.join(distDir, "index.html");

  async function sendFile(req, res, filePath, { immutable }) {
    const ext = path.extname(filePath).toLowerCase();
    res.setHeader("Content-Type", TYPES[ext] || "application/octet-stream");
    res.setHeader(
      "Cache-Control",
      immutable ? "public, max-age=31536000, immutable" : "no-store",
    );
    const gz = COMPRESSIBLE.has(ext) && (req.headers["accept-encoding"] || "").includes("gzip");
    if (gz) {
      res.setHeader("Content-Encoding", "gzip");
      res.setHeader("Vary", "Accept-Encoding");
      await pipeline(createReadStream(filePath), zlib.createGzip(), res);
      return;
    }
    const st = await fs.stat(filePath);
    res.setHeader("Content-Length", st.size);
    await pipeline(createReadStream(filePath), res);
  }

  /** @returns {Promise<boolean>} true when the request was handled. */
  async function handle(req, res, pathname) {
    if (req.method !== "GET" && req.method !== "HEAD") return false;

    // Resolve inside distDir only. `..` in a URL must never escape the root —
    // path.normalize collapses it before the prefix check.
    const rel = decodeURIComponent(pathname).replace(/^\/+/, "");
    const resolved = path.normalize(path.join(distDir, rel));
    if (!resolved.startsWith(distDir)) {
      res.statusCode = 403;
      res.end("forbidden");
      return true;
    }

    const isAsset = pathname.startsWith("/assets/");
    const st = await fs.stat(resolved).catch(() => null);
    if (st?.isFile()) {
      await sendFile(req, res, resolved, { immutable: isAsset });
      return true;
    }

    // A missing hashed asset is a 404, never the SPA shell: serving HTML for a
    // .js request produces a confusing MIME error in the console instead of an
    // obvious "that build is gone".
    if (isAsset) {
      res.statusCode = 404;
      res.setHeader("Content-Type", "text/plain");
      res.end("not found");
      return true;
    }

    const idx = await fs.stat(indexFile).catch(() => null);
    if (!idx) {
      res.statusCode = 503;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.end("RankLens is not built yet — run `npm run build` (dist/index.html is missing).");
      return true;
    }
    res.statusCode = 200;
    await sendFile(req, res, indexFile, { immutable: false });
    return true;
  }

  return { handle };
}
