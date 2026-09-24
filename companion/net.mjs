// ---------------------------------------------------------------------------
// Fetching pages the operator does not control — safely.
//
// Every live check, redirect trace, sitemap read and schema scan fetches a URL
// that came from somewhere else: a backlink export, a sitemap, a Location
// header. Backlink pages in particular are frequently spam, i.e. written by
// exactly the people this app is measuring. Global fetch() trusted all of it:
//
//   • WHERE it connects. A page could 302 to http://127.0.0.1:…/ or to the
//     cloud metadata address, and fetch followed — on the hosted box that is a
//     request from inside the server's own network, with the response's status,
//     headers and links reported straight back into the app. On the operator's
//     laptop it is their router and every other service on their LAN.
//   • HOW MUCH it reads. res.text() had no ceiling. A multi-GB (or
//     decompression-bomb) body is an out-of-memory crash, which on the hosted
//     server takes the vault and every in-flight paid job down with it.
//   • HOW LONG it waits. The timeout covered the headers only; the body read
//     afterwards had none, so a page trickling one byte every few seconds held
//     its job at "running" forever.
//
// This is node:http(s) with a guarded DNS lookup, so the check happens on the
// address actually CONNECTED to — resolving first and fetching second would
// leave a DNS-rebinding gap between the two. Zero dependencies, like the rest
// of the companion.
//
// RANKLENS_ALLOW_PRIVATE_FETCH=1 turns the address guard off, for someone
// deliberately checking a staging site on their own network.
// ---------------------------------------------------------------------------

import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import net from "node:net";
import zlib from "node:zlib";

/** Destinations that are never a public web page. */
const BLOCKED = new net.BlockList();
for (const [addr, prefix] of [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, incl. cloud metadata 169.254.169.254
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // TEST-NET-1
  ["192.88.99.0", 24], // 6to4 relay anycast
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // TEST-NET-2
  ["203.0.113.0", 24], // TEST-NET-3
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, incl. broadcast
]) {
  BLOCKED.addSubnet(addr, prefix, "ipv4");
}
for (const [addr, prefix] of [
  ["::", 128], // unspecified
  ["::1", 128], // loopback
  ["64:ff9b::", 96], // NAT64 — embeds an IPv4 address
  ["64:ff9b:1::", 48], // local-use NAT64
  ["100::", 64], // discard
  ["2001::", 23], // IETF protocol assignments, incl. Teredo
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4 — embeds an IPv4 address
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["ff00::", 8], // multicast
]) {
  BLOCKED.addSubnet(addr, prefix, "ipv6");
}

function guardOff() {
  return process.env.RANKLENS_ALLOW_PRIVATE_FETCH === "1";
}

/**
 * True when `address` is not a public unicast address. IPv4-mapped IPv6
 * (::ffff:127.0.0.1) is judged by its IPv4 rules — node's BlockList does that.
 */
export function isBlockedAddress(address) {
  const a = String(address ?? "").replace(/%.*$/, ""); // drop an IPv6 zone id
  const fam = net.isIP(a);
  if (fam === 4) return BLOCKED.check(a, "ipv4");
  if (fam === 6) return BLOCKED.check(a, "ipv6");
  return true; // not an address at all
}

export class BlockedAddressError extends Error {
  constructor(host, address) {
    super(`Refused: ${host} resolves to ${address}, which is not a public address`);
    this.name = "BlockedAddressError";
    this.code = "ERR_BLOCKED_ADDRESS";
  }
}

/**
 * dns.lookup, but no connection is ever made to a non-public address. Called
 * by the socket itself, so what is checked is what is connected to.
 */
function guardedLookup(hostname, options, callback) {
  const opts = typeof options === "object" && options !== null ? options : { family: options };
  dns.lookup(hostname, { ...opts, all: true }, (err, addresses) => {
    if (err) return callback(err);
    const list = Array.isArray(addresses) ? addresses : [];
    if (list.length === 0) return callback(Object.assign(new Error(`No address for ${hostname}`), { code: "ENOTFOUND" }));
    if (!guardOff()) {
      // Refused if ANY answer is private: a mixed answer is how a rebinding
      // attack gets the second connection to land somewhere else.
      const bad = list.find((a) => isBlockedAddress(a.address));
      if (bad) return callback(new BlockedAddressError(hostname, bad.address));
    }
    if (opts.all) return callback(null, list);
    return callback(null, list[0].address, list[0].family);
  });
}

// Keep-alive agents shared across a run: a sitemap walk or a live check hits
// the same host many times, and a fresh TLS handshake per request was most of
// the wall-clock time of both.
const agents = {
  "http:": new http.Agent({ keepAlive: true, maxSockets: 32, lookup: guardedLookup }),
  "https:": new https.Agent({ keepAlive: true, maxSockets: 32, lookup: guardedLookup }),
};

function timeoutError() {
  const e = new Error("Request timed out");
  e.name = "AbortError"; // what every caller already tests for
  return e;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * A fetch()-shaped GET/HEAD for untrusted URLs.
 *
 * @param {string|URL} input
 * @param {object} [opts]
 * @param {"GET"|"HEAD"} [opts.method]
 * @param {Record<string,string>} [opts.headers]
 * @param {"follow"|"manual"} [opts.redirect]
 * @param {number} [opts.maxRedirects]
 * @param {number} [opts.timeoutMs]  ONE deadline for connect, headers AND body
 * @param {number} [opts.maxBytes]   ceiling on the DECODED body
 */
export async function safeFetch(input, opts = {}) {
  const method = opts.method === "HEAD" ? "HEAD" : "GET";
  const redirect = opts.redirect === "manual" ? "manual" : "follow";
  const maxRedirects = Number.isFinite(opts.maxRedirects) ? opts.maxRedirects : 10;
  const timeoutMs = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : 15000;
  const maxBytes = Number.isFinite(opts.maxBytes) && opts.maxBytes > 0 ? opts.maxBytes : 8 * 1024 * 1024;
  const headers = { "accept-encoding": "gzip, deflate, br", ...(opts.headers || {}) };

  const deadline = Date.now() + timeoutMs;
  let current = new URL(String(input));
  let redirected = false;

  for (let hop = 0; ; hop++) {
    const res = await requestOnce(current, method, headers, deadline);
    const location = res.headers.location;
    if (redirect === "follow" && REDIRECT_STATUSES.has(res.statusCode) && location && hop < maxRedirects) {
      res.destroy();
      let next;
      try {
        next = new URL(String(location), current);
      } catch {
        throw new Error(`Redirect to an unparseable Location: ${location}`);
      }
      if (next.protocol !== "http:" && next.protocol !== "https:") {
        throw new Error(`Redirect to a non-HTTP URL: ${next.protocol}`);
      }
      current = next;
      redirected = true;
      continue;
    }
    return wrapResponse(res, current, redirected, method, deadline, maxBytes);
  }
}

function requestOnce(url, method, headers, deadline) {
  return new Promise((resolve, reject) => {
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return reject(new Error(`Not an HTTP URL: ${url.protocol}`));
    }
    const host = url.hostname.replace(/^\[|\]$/g, "");
    // A literal address never goes through the lookup, so it is checked here.
    if (net.isIP(host) && !guardOff() && isBlockedAddress(host)) {
      return reject(new BlockedAddressError(host, host));
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) return reject(timeoutError());

    const mod = url.protocol === "https:" ? https : http;
    const req = mod.request(url, { method, headers, agent: agents[url.protocol], lookup: guardedLookup });
    const timer = setTimeout(() => req.destroy(timeoutError()), remaining);
    timer.unref?.();
    req.on("response", (res) => {
      clearTimeout(timer);
      resolve(res);
    });
    req.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    req.end();
  });
}

function decoderFor(encoding) {
  const enc = String(encoding || "").trim().toLowerCase();
  if (enc === "gzip" || enc === "x-gzip") return zlib.createGunzip();
  if (enc === "deflate") return zlib.createInflate();
  if (enc === "br") return zlib.createBrotliDecompress();
  return null;
}

function wrapResponse(res, url, redirected, method, deadline, defaultMaxBytes) {
  const status = res.statusCode || 0;
  const noBody = method === "HEAD" || status === 204 || status === 304 || (status >= 100 && status < 200);
  let consumed = false;

  // The body is still bound by the request's one deadline.
  const remaining = Math.max(1, deadline - Date.now());
  const timer = setTimeout(() => res.destroy(timeoutError()), remaining);
  timer.unref?.();
  res.once("close", () => clearTimeout(timer));

  /**
   * The decoded body, stopping at `maxBytes`. With `truncate`, what arrived up
   * to the cap is returned (robots.txt is read the way Google reads it: the
   * first 500 KiB); otherwise going over the cap is an error.
   */
  async function buffer({ maxBytes = defaultMaxBytes, truncate = false } = {}) {
    if (consumed) throw new Error("Body already read");
    consumed = true;
    if (noBody) {
      res.resume();
      return Buffer.alloc(0);
    }
    const declared = Number(res.headers["content-length"] || 0);
    const decoder = decoderFor(res.headers["content-encoding"]);
    if (!truncate && !decoder && declared && declared > maxBytes) {
      res.destroy();
      throw new Error(`Body declares ${declared} bytes, over the ${maxBytes} cap`);
    }
    const stream = decoder ? res.pipe(decoder) : res;
    if (decoder) res.on("error", (e) => decoder.destroy(e));
    const chunks = [];
    let total = 0;
    let complete = false;
    try {
      let cut = false;
      for await (const chunk of stream) {
        const room = maxBytes - total;
        if (chunk.length > room) {
          if (truncate) {
            if (room > 0) chunks.push(chunk.subarray(0, room));
            total = maxBytes;
            cut = true;
            break;
          }
          throw new Error(`Body exceeded the ${maxBytes} byte cap`);
        }
        chunks.push(chunk);
        total += chunk.length;
      }
      complete = !cut;
    } finally {
      // A body read to its end leaves the socket to the keep-alive pool; one
      // abandoned part-way must not, or the next request reads its remains.
      if (!complete) {
        res.destroy();
        if (decoder) decoder.destroy();
      }
      clearTimeout(timer);
    }
    return Buffer.concat(chunks, total);
  }

  const get = (name) => {
    const v = res.headers[String(name).toLowerCase()];
    if (v === undefined) return null;
    return Array.isArray(v) ? v.join(", ") : String(v);
  };

  return {
    status,
    ok: status >= 200 && status < 300,
    url: url.href,
    redirected,
    headers: { get },
    buffer,
    async text(opts) {
      return (await buffer(opts)).toString("utf8");
    },
    async arrayBuffer(opts) {
      const b = await buffer(opts);
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    },
    /** Discard the body without reading it — frees the socket now. */
    cancel() {
      consumed = true;
      clearTimeout(timer);
      res.destroy();
    },
  };
}

export const __test = { guardedLookup, isBlockedAddress };
