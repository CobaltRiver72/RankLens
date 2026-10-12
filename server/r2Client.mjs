// ---------------------------------------------------------------------------
// A small client for Cloudflare R2's S3-compatible API: just what the
// off-server backup needs (put, multipart upload, list, head, get, delete),
// signed with AWS Signature Version 4 using node:crypto. No SDK dependency.
//
//   const r2 = createR2Client({ accountId, bucket, accessKeyId, secretAccessKey });
//
// The endpoint is https://<accountId>.r2.cloudflarestorage.com, path-style
// (/<bucket>/<key>), region "auto". Payloads are sent UNSIGNED-PAYLOAD
// (R2 supports it) so a 32 MB part is not hashed twice.
// ---------------------------------------------------------------------------

import { createHash, createHmac } from "node:crypto";

const sha256hex = (data) => createHash("sha256").update(data).digest("hex");
const hmac = (key, data) => createHmac("sha256", key).update(data).digest();
export const EMPTY_SHA256 = sha256hex("");

/** RFC 3986 encoding as S3 wants it: everything but A–Z a–z 0–9 - _ . ~ ; "/" kept in paths. */
function uriEncode(s, keepSlash) {
  let out = "";
  for (const ch of Buffer.from(String(s), "utf8")) {
    const c = String.fromCharCode(ch);
    if (/[A-Za-z0-9\-_.~]/.test(c) || (keepSlash && c === "/")) out += c;
    else out += `%${ch.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return out;
}

/**
 * Sign one request (SigV4). Exported for the test against AWS's published example.
 * @returns {Record<string,string>} the headers to send, Authorization included
 */
export function signRequest({ method, host, path, query = {}, headers = {}, payloadHash, accessKeyId, secretAccessKey, region = "auto", service = "s3", now = new Date() }) {
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const date = amzDate.slice(0, 8);
  const all = { ...headers, host, "x-amz-date": amzDate, "x-amz-content-sha256": payloadHash };
  const lower = Object.fromEntries(Object.entries(all).map(([k, v]) => [k.toLowerCase(), String(v).trim().replace(/\s+/g, " ")]));
  const names = Object.keys(lower).sort();
  const canonicalHeaders = names.map((n) => `${n}:${lower[n]}\n`).join("");
  const signedHeaders = names.join(";");
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${uriEncode(k, false)}=${uriEncode(query[k] ?? "", false)}`)
    .join("&");
  const canonicalRequest = [method, uriEncode(path, true), canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = `${date}/${region}/${service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256hex(canonicalRequest)].join("\n");
  const kSigning = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, date), region), service), "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");
  return {
    ...all,
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

/**
 * The query string of a presigned URL (SigV4, query auth, UNSIGNED-PAYLOAD).
 * Exported for the test against AWS's worked example.
 */
export function presignQuery({ method = "GET", host, path, accessKeyId, secretAccessKey, region = "auto", service = "s3", expiresS = 300, now = new Date(), extra = {} }) {
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const date = amzDate.slice(0, 8);
  const scope = `${date}/${region}/${service}/aws4_request`;
  const query = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${accessKeyId}/${scope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(Math.max(1, Math.min(604800, Math.floor(expiresS)))),
    "X-Amz-SignedHeaders": "host",
    ...extra,
  };
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${uriEncode(k, false)}=${uriEncode(query[k], false)}`)
    .join("&");
  const canonicalRequest = [method, uriEncode(path, true), canonicalQuery, `host:${host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256hex(canonicalRequest)].join("\n");
  const kSigning = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, date), region), service), "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");
  return `${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export class R2Error extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

const xmlAll = (xml, tag) => [...String(xml).matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1]);
const xmlOne = (xml, tag) => xmlAll(xml, tag)[0];
const unescapeXml = (s) => String(s ?? "").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/**
 * @param {{ accountId: string, bucket: string, accessKeyId: string, secretAccessKey: string, endpoint?: string, fetchImpl?: typeof fetch, timeoutMs?: number }} cfg
 *   endpoint overrides https://<accountId>.r2.cloudflarestorage.com (tests use a local fake)
 */
export function createR2Client(cfg) {
  const base = (cfg.endpoint ?? `https://${cfg.accountId}.r2.cloudflarestorage.com`).replace(/\/+$/, "");
  const host = new URL(base).host;
  const doFetch = cfg.fetchImpl ?? fetch;

  async function request(method, key, { query = {}, headers = {}, body = null, signedBody = false } = {}) {
    const path = `/${cfg.bucket}${key ? `/${key}` : ""}`;
    const payloadHash = signedBody ? sha256hex(body ?? "") : body == null ? EMPTY_SHA256 : "UNSIGNED-PAYLOAD";
    const signed = signRequest({ method, host, path, query, headers, payloadHash, accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey });
    delete signed.host; // fetch sets it
    const qs = Object.keys(query).length ? `?${Object.keys(query).sort().map((k) => `${uriEncode(k, false)}=${uriEncode(query[k] ?? "", false)}`).join("&")}` : "";
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs ?? 10 * 60_000);
    try {
      const res = await doFetch(`${base}${uriEncode(path, true)}${qs}`, { method, headers: signed, body: body ?? undefined, signal: ctrl.signal });
      return res;
    } finally {
      clearTimeout(timer);
    }
  }

  async function ok(res, what) {
    if (res.ok) return res;
    const text = await res.text().catch(() => "");
    throw new R2Error(`${what}: HTTP ${res.status} ${xmlOne(text, "Code") ?? ""} ${xmlOne(text, "Message") ?? ""}`.trim(), res.status, text);
  }

  /** A GET URL anyone holding it can use for `expiresS` seconds: how a signed-in page gets a private file without the server streaming it. */
  function presignGet(key, { expiresS = 300, now = new Date(), responseContentType, responseContentDisposition } = {}) {
    const extra = { ...(responseContentType ? { "response-content-type": responseContentType } : {}), ...(responseContentDisposition ? { "response-content-disposition": responseContentDisposition } : {}) };
    const q = presignQuery({ method: "GET", host, path: `/${cfg.bucket}/${key}`, accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey, expiresS, now, extra });
    return `${base}${uriEncode(`/${cfg.bucket}/${key}`, true)}?${q}`;
  }

  return {
    bucket: cfg.bucket,
    presignGet,

    async putObject(key, body, { contentType = "application/octet-stream", contentEncoding, meta = {} } = {}) {
      const headers = { "content-type": contentType, ...(contentEncoding ? { "content-encoding": contentEncoding } : {}), ...Object.fromEntries(Object.entries(meta).map(([k, v]) => [`x-amz-meta-${k}`, String(v)])) };
      await ok(await request("PUT", key, { headers, body }), `put ${key}`);
    },

    async createMultipart(key, { contentType = "application/octet-stream", meta = {} } = {}) {
      const headers = { "content-type": contentType, ...Object.fromEntries(Object.entries(meta).map(([k, v]) => [`x-amz-meta-${k}`, String(v)])) };
      const res = await ok(await request("POST", key, { query: { uploads: "" }, headers }), `start upload ${key}`);
      const id = xmlOne(await res.text(), "UploadId");
      if (!id) throw new R2Error(`start upload ${key}: no UploadId`, 0, "");
      return id;
    },

    async uploadPart(key, uploadId, partNumber, body) {
      const res = await ok(await request("PUT", key, { query: { partNumber: String(partNumber), uploadId }, body }), `upload part ${partNumber} of ${key}`);
      const etag = res.headers.get("etag");
      if (!etag) throw new R2Error(`upload part ${partNumber} of ${key}: no ETag`, res.status, "");
      return etag;
    },

    async completeMultipart(key, uploadId, parts) {
      const xml = `<CompleteMultipartUpload>${parts.map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${p.etag}</ETag></Part>`).join("")}</CompleteMultipartUpload>`;
      const res = await ok(await request("POST", key, { query: { uploadId }, headers: { "content-type": "application/xml" }, body: xml, signedBody: true }), `finish upload ${key}`);
      const text = await res.text();
      // S3 can answer 200 with an error body for a failed complete.
      if (/<Error>/.test(text)) throw new R2Error(`finish upload ${key}: ${xmlOne(text, "Code")} ${xmlOne(text, "Message")}`, 200, text);
    },

    async abortMultipart(key, uploadId) {
      await request("DELETE", key, { query: { uploadId } }).catch(() => {});
    },

    /** Multipart uploads started and never finished: { key, uploadId, initiated (ms) }. */
    async listMultipartUploads() {
      const text = await (await ok(await request("GET", "", { query: { uploads: "" } }), "list unfinished uploads")).text();
      return xmlAll(text, "Upload").map((u) => ({ key: unescapeXml(xmlOne(u, "Key")), uploadId: unescapeXml(xmlOne(u, "UploadId")), initiated: Date.parse(xmlOne(u, "Initiated")) }));
    },

    /** Every object under `prefix`: { key, size, lastModified (ms) }. */
    async list(prefix = "") {
      const out = [];
      let token;
      for (let page = 0; page < 1000; page++) {
        const query = { "list-type": "2", prefix, "max-keys": "1000", ...(token ? { "continuation-token": token } : {}) };
        const text = await (await ok(await request("GET", "", { query }), `list ${prefix}`)).text();
        for (const c of xmlAll(text, "Contents")) {
          out.push({ key: unescapeXml(xmlOne(c, "Key")), size: Number(xmlOne(c, "Size")), lastModified: Date.parse(xmlOne(c, "LastModified")) });
        }
        if (xmlOne(text, "IsTruncated") !== "true") break;
        token = unescapeXml(xmlOne(text, "NextContinuationToken"));
        if (!token) break;
      }
      return out;
    },

    /** { size, meta } or null when there is no such object. */
    async head(key) {
      const res = await request("HEAD", key);
      if (res.status === 404) return null;
      await ok(res, `head ${key}`);
      const meta = {};
      for (const [k, v] of res.headers) if (k.startsWith("x-amz-meta-")) meta[k.slice(11)] = v;
      return { size: Number(res.headers.get("content-length")), contentType: res.headers.get("content-type") || "", meta };
    },

    /** The object's body as a web stream (for restore). */
    async get(key) {
      const res = await ok(await request("GET", key), `get ${key}`);
      return res.body;
    },

    async delete(key) {
      const res = await request("DELETE", key);
      if (res.status !== 404) await ok(res, `delete ${key}`);
    },
  };
}
