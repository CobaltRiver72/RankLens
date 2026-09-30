// A small in-memory S3/R2 server for the off-server backup tests: path-style
// buckets, objects, multipart uploads, list-type=2 with pagination. Every
// request's SigV4 signature is checked by re-signing what arrived.
import http from "node:http";
import { presignQuery, signRequest } from "../../server/r2Client.mjs";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * @param {{ bucket: string, accessKeyId: string, secretAccessKey: string, pageSize?: number }} o
 */
export async function startFakeR2({ bucket, accessKeyId, secretAccessKey, pageSize = 1000 }) {
  const objects = new Map(); // key -> { body, meta, lastModified }
  const uploads = new Map(); // id -> { key, parts: Map<n, Buffer>, initiated }
  let nextId = 1;
  const stats = { requests: 0, classA: 0, classB: 0, maxStoredBytes: 0, badSignatures: 0 };
  /** Set to make one request fail: (method, url) => true. */
  const faults = { failWhen: null };

  const stored = () => {
    let n = 0;
    for (const o of objects.values()) n += o.body.length;
    for (const u of uploads.values()) for (const p of u.parts.values()) n += p.length;
    return n;
  };
  const note = () => {
    stats.maxStoredBytes = Math.max(stats.maxStoredBytes, stored());
  };

  const server = http.createServer(async (req, res) => {
    stats.requests++;
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url, "http://x");
    const q = Object.fromEntries(url.searchParams);
    const send = (code, xml = "", headers = {}) => {
      res.writeHead(code, { "content-type": "application/xml", ...headers });
      res.end(xml);
    };

    // A presigned GET (query auth): re-sign the query, and honour its expiry.
    if (q["X-Amz-Signature"]) {
      const amzQ = q["X-Amz-Date"];
      const when = new Date(`${amzQ.slice(0, 4)}-${amzQ.slice(4, 6)}-${amzQ.slice(6, 8)}T${amzQ.slice(9, 11)}:${amzQ.slice(11, 13)}:${amzQ.slice(13, 15)}Z`);
      const extra = Object.fromEntries(Object.entries(q).filter(([k]) => !k.startsWith("X-Amz-")));
      const expect = presignQuery({ method: req.method, host: req.headers.host, path: decodeURIComponent(url.pathname), accessKeyId, secretAccessKey, expiresS: Number(q["X-Amz-Expires"]), now: when, extra });
      if (!expect.endsWith(`X-Amz-Signature=${q["X-Amz-Signature"]}`) || !String(q["X-Amz-Credential"]).startsWith(`${accessKeyId}/`)) {
        stats.badSignatures++;
        return send(403, "<Error><Code>SignatureDoesNotMatch</Code></Error>");
      }
      if (Date.now() > when.getTime() + Number(q["X-Amz-Expires"]) * 1000) return send(403, "<Error><Code>AccessDenied</Code><Message>Request has expired</Message></Error>");
      const [, b2, ...rest2] = decodeURIComponent(url.pathname).split("/");
      const o = b2 === bucket ? objects.get(rest2.join("/")) : null;
      if (!o) return send(404, "<Error><Code>NoSuchKey</Code></Error>");
      stats.classB++;
      res.writeHead(200, { "content-length": o.body.length, ...(o.contentType ? { "content-type": o.contentType } : {}), ...(o.contentEncoding ? { "content-encoding": o.contentEncoding } : {}) });
      return res.end(o.body);
    }

    // Signature: re-sign with the headers that were signed, compare.
    const auth = String(req.headers.authorization || "");
    const m = /Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]+)/.exec(auth);
    const amz = String(req.headers["x-amz-date"] || "");
    if (!m || m[1] !== accessKeyId) {
      stats.badSignatures++;
      return send(403, "<Error><Code>InvalidAccessKeyId</Code></Error>");
    }
    const signedNames = m[4].split(";");
    const headers = Object.fromEntries(signedNames.filter((n) => n !== "host" && n !== "x-amz-date" && n !== "x-amz-content-sha256").map((n) => [n, req.headers[n]]));
    const now = new Date(`${amz.slice(0, 4)}-${amz.slice(4, 6)}-${amz.slice(6, 8)}T${amz.slice(9, 11)}:${amz.slice(11, 13)}:${amz.slice(13, 15)}Z`);
    const expect = signRequest({
      method: req.method,
      host: req.headers.host,
      path: decodeURIComponent(url.pathname),
      query: q,
      headers,
      payloadHash: req.headers["x-amz-content-sha256"],
      accessKeyId,
      secretAccessKey,
      region: m[3],
      now,
    }).Authorization;
    if (!expect.endsWith(`Signature=${m[5]}`)) {
      stats.badSignatures++;
      return send(403, "<Error><Code>SignatureDoesNotMatch</Code></Error>");
    }

    const [, b, ...rest] = decodeURIComponent(url.pathname).split("/");
    const key = rest.join("/");
    if (b !== bucket) return send(404, "<Error><Code>NoSuchBucket</Code></Error>");
    if (faults.failWhen?.(req.method, url)) {
      faults.failWhen = null;
      return send(500, "<Error><Code>InternalError</Code><Message>injected</Message></Error>");
    }
    const isB = req.method === "GET" && key || req.method === "HEAD";
    if (req.method !== "DELETE") isB ? stats.classB++ : stats.classA++;

    if (!key && req.method === "GET" && "uploads" in q) {
      const xml = [...uploads.entries()].map(([id, u]) => `<Upload><Key>${esc(u.key)}</Key><UploadId>${id}</UploadId><Initiated>${new Date(u.initiated).toISOString()}</Initiated></Upload>`).join("");
      return send(200, `<ListMultipartUploadsResult>${xml}</ListMultipartUploadsResult>`);
    }
    if (!key && req.method === "GET") {
      const prefix = q.prefix ?? "";
      const all = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = q["continuation-token"] ? all.indexOf(q["continuation-token"]) : 0;
      const page = all.slice(start, start + Math.min(pageSize, Number(q["max-keys"] || 1000)));
      const next = all[start + page.length];
      const xml = page.map((k) => `<Contents><Key>${esc(k)}</Key><Size>${objects.get(k).body.length}</Size><LastModified>${new Date(objects.get(k).lastModified).toISOString()}</LastModified></Contents>`).join("");
      return send(200, `<ListBucketResult><IsTruncated>${next ? "true" : "false"}</IsTruncated>${next ? `<NextContinuationToken>${esc(next)}</NextContinuationToken>` : ""}${xml}</ListBucketResult>`);
    }
    if (req.method === "POST" && "uploads" in q) {
      const id = `up${nextId++}`;
      uploads.set(id, { key, parts: new Map(), initiated: Date.now() });
      return send(200, `<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
    }
    if (req.method === "PUT" && q.uploadId) {
      const u = uploads.get(q.uploadId);
      if (!u) return send(404, "<Error><Code>NoSuchUpload</Code></Error>");
      u.parts.set(Number(q.partNumber), body);
      note();
      return send(200, "", { etag: `"p${q.partNumber}-${body.length}"` });
    }
    if (req.method === "POST" && q.uploadId) {
      const u = uploads.get(q.uploadId);
      if (!u) return send(404, "<Error><Code>NoSuchUpload</Code></Error>");
      const nums = [...String(body).matchAll(/<PartNumber>(\d+)<\/PartNumber>/g)].map((x) => Number(x[1]));
      objects.set(u.key, { body: Buffer.concat(nums.map((n) => u.parts.get(n))), meta: {}, lastModified: Date.now() });
      uploads.delete(q.uploadId);
      note();
      return send(200, "<CompleteMultipartUploadResult/>");
    }
    if (req.method === "DELETE" && q.uploadId) {
      uploads.delete(q.uploadId);
      return send(204);
    }
    if (req.method === "PUT") {
      const meta = Object.fromEntries(Object.entries(req.headers).filter(([k]) => k.startsWith("x-amz-meta-")));
      objects.set(key, { body, meta, lastModified: Date.now(), contentType: req.headers["content-type"], contentEncoding: req.headers["content-encoding"] });
      note();
      return send(200, "", { etag: '"x"' });
    }
    if (req.method === "GET" || req.method === "HEAD") {
      const o = objects.get(key);
      if (!o) return send(404, "<Error><Code>NoSuchKey</Code></Error>");
      res.writeHead(200, { "content-length": o.body.length, ...o.meta });
      return res.end(req.method === "HEAD" ? undefined : o.body);
    }
    if (req.method === "DELETE") {
      objects.delete(key);
      return send(204);
    }
    return send(400, "<Error><Code>Unsupported</Code></Error>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    endpoint: `http://127.0.0.1:${server.address().port}`,
    objects,
    uploads,
    stats,
    faults,
    stored,
    close: () => new Promise((r) => server.close(r)),
  };
}
