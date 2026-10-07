// ---------------------------------------------------------------------------
// A fetch-like call into the server's own request handler, inside the process.
//
// The read API (v1Read.mjs) reuses the MCP tools' functions, which reach the
// server through `authedFetch` (vault, market and Search Console routes). It
// used to do that with a real HTTP request to http://127.0.0.1:PORT — which
// works on a laptop and is REFUSED on Hostinger, where the app's port belongs
// to the platform's proxy (2026-10-08: every /api/v1 read that needed the
// vault — links, what-it-takes, gsc/page — answered 500 live). The placement
// monitor hit the same wall earlier (createInProcessVault).
//
// This hands the request straight to the handler with an in-memory request and
// response, so no socket is involved, and turns the answer into a standard
// `Response`. The caller's headers (the session cookie and the per-boot
// internal secret) ride along as if they came from 127.0.0.1, which is true:
// nothing outside the process can reach this path.
// ---------------------------------------------------------------------------

import { Readable, Writable } from "node:stream";
import zlib from "node:zlib";

const NO_BODY = new Set([101, 204, 205, 304]);

function headerObject(h) {
  if (!h) return {};
  if (typeof h.forEach === "function" && !Array.isArray(h)) {
    const o = {};
    h.forEach((v, k) => (o[String(k).toLowerCase()] = String(v)));
    return o;
  }
  const entries = Array.isArray(h) ? h : Object.entries(h);
  return Object.fromEntries(entries.map(([k, v]) => [String(k).toLowerCase(), String(v)]));
}

function bodyChunks(body) {
  if (body == null) return [];
  if (typeof body === "string" || Buffer.isBuffer(body)) return [Buffer.from(body)];
  if (body instanceof Uint8Array || body instanceof ArrayBuffer) return [Buffer.from(body)];
  return [Buffer.from(JSON.stringify(body))];
}

function decode(buf, encoding) {
  const e = String(encoding ?? "").toLowerCase();
  if (e === "gzip") return zlib.gunzipSync(buf);
  if (e === "br") return zlib.brotliDecompressSync(buf);
  if (e === "deflate") return zlib.inflateSync(buf);
  return buf;
}

/**
 * @param {(req: any, res: any) => unknown} handler  the server's request listener
 * @param {() => Record<string, string>} [extraHeaders]  headers added to every call (cookie, internal secret); read per call
 * @returns {(pathAndQuery: string, init?: { method?: string, headers?: any, body?: any }) => Promise<Response>}
 */
export function createInProcessFetch(handler, extraHeaders = () => ({})) {
  return (pathAndQuery, init = {}) =>
    new Promise((resolve, reject) => {
      const req = Readable.from(bodyChunks(init.body));
      req.method = String(init.method || "GET").toUpperCase();
      req.url = pathAndQuery;
      req.headers = { host: "localhost", ...headerObject(init.headers), ...headerObject(extraHeaders()) };
      const socket = { remoteAddress: "127.0.0.1", remotePort: 0, encrypted: false, destroy() {} };
      req.socket = socket;
      req.connection = socket;
      req.httpVersion = "1.1";

      const chunks = [];
      const headers = {};
      let statusCode = 200;
      let headersSent = false;
      let settled = false;
      // A real Writable, so routes that pipe a stream into the response (the vault snapshot) work too.
      const res = new Writable({
        write(c, enc, cb) {
          headersSent = true;
          chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c, enc));
          cb();
        },
      });
      Object.defineProperty(res, "statusCode", { get: () => statusCode, set: (v) => (statusCode = v) });
      Object.defineProperty(res, "headersSent", { get: () => headersSent });
      res.statusMessage = "";
      res.socket = socket;
      res.setHeader = (k, v) => ((headers[String(k).toLowerCase()] = v), res);
      res.getHeader = (k) => headers[String(k).toLowerCase()];
      res.getHeaders = () => ({ ...headers });
      res.hasHeader = (k) => String(k).toLowerCase() in headers;
      res.removeHeader = (k) => void delete headers[String(k).toLowerCase()];
      res.writeHead = (code, a, b) => {
        statusCode = code;
        const h = typeof a === "string" ? b : a;
        for (const [k, v] of Object.entries(h ?? {})) headers[k.toLowerCase()] = v;
        headersSent = true;
        return res;
      };
      res.flushHeaders = () => void (headersSent = true);
      res.on("finish", () => {
        if (settled) return;
        settled = true;
        try {
          const buf = decode(Buffer.concat(chunks), headers["content-encoding"]);
          const out = new Headers();
          for (const [k, v] of Object.entries(headers)) {
            if (k === "content-encoding" || k === "content-length" || k === "transfer-encoding") continue;
            for (const one of Array.isArray(v) ? v : [v]) out.append(k, String(one));
          }
          resolve(new Response(NO_BODY.has(statusCode) ? null : buf, { status: statusCode, headers: out }));
        } catch (e) {
          reject(e);
        }
      });
      res.on("error", (e) => !settled && ((settled = true), reject(e)));
      // Never wait forever on a route that doesn't answer.
      const timer = setTimeout(() => !settled && ((settled = true), reject(new Error(`in-process ${req.method} ${pathAndQuery}: no answer in 120 s`))), 120_000);
      timer.unref?.();
      Promise.resolve()
        .then(() => handler(req, res))
        .catch((e) => !settled && ((settled = true), reject(e)));
    });
}
