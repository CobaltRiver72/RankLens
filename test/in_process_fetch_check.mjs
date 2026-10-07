// server/inProcessFetch.mjs: the read API's calls into the server's own routes run inside the process. On Hostinger a
// request to 127.0.0.1 from inside the app is refused, so every /api/v1 read that needed the vault answered 500 live
// (2026-10-08). This checks the in-process call behaves like fetch for what the routes do (JSON, a body, gzip, a piped
// stream, 204, a throwing route), and that no server code calls itself over a loopback socket again.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { createInProcessFetch } from "../server/inProcessFetch.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const seen = [];
async function handler(req, res) {
  seen.push({ url: req.url, method: req.method, headers: req.headers, addr: req.socket?.remoteAddress });
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/json") {
    res.writeHead(200, { "content-type": "application/json" });
    return void res.end(JSON.stringify({ ok: true, q: u.searchParams.get("q") }));
  }
  if (u.pathname === "/echo") {
    let body = "";
    for await (const c of req) body += c;
    res.setHeader("content-type", "application/json");
    res.statusCode = 201;
    return void res.end(JSON.stringify({ got: JSON.parse(body) }));
  }
  if (u.pathname === "/gzip") {
    res.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip" });
    return void res.end(zlib.gzipSync(JSON.stringify({ zipped: true })));
  }
  if (u.pathname === "/stream") {
    // Like the vault snapshot: a prefix, a piped stream (end: false), then a suffix.
    res.setHeader("content-type", "application/json");
    res.write('{"ok":true,"data":');
    await pipeline(Readable.from([Buffer.from("[1,"), Buffer.from("2,3]")]), res, { end: false });
    return void res.end("}");
  }
  if (u.pathname === "/empty") {
    res.writeHead(204);
    return void res.end();
  }
  if (u.pathname === "/429") {
    res.writeHead(429, { "retry-after": "7", "content-type": "application/json" });
    return void res.end(JSON.stringify({ ok: false, code: "rate-limited" }));
  }
  throw new Error("boom");
}

const call = createInProcessFetch(handler, () => ({ cookie: "rl_session=abc", "x-ranklens-internal": "secret" }));

let r = await call("/json?q=hi");
assert.equal(r.status, 200);
assert.deepEqual(await r.json(), { ok: true, q: "hi" });
assert.equal(seen.at(-1).headers.cookie, "rl_session=abc", "the session cookie rides along");
assert.equal(seen.at(-1).headers["x-ranklens-internal"], "secret", "the internal secret rides along");
assert.equal(seen.at(-1).addr, "127.0.0.1", "the in-process call is seen as loopback (isInternal needs it)");
console.log("  ✓ JSON, cookie and internal secret, loopback address");

r = await call("/echo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ a: 1 }) });
assert.equal(r.status, 201);
assert.deepEqual(await r.json(), { got: { a: 1 } });
assert.equal(seen.at(-1).method, "POST");
console.log("  ✓ a POST body reaches the route");

r = await call("/gzip", { headers: { "accept-encoding": "gzip" } });
assert.deepEqual(await r.json(), { zipped: true }, "gzip is decoded like fetch does");
assert.equal(r.headers.get("content-encoding"), null);
console.log("  ✓ gzip decoded");

r = await call("/stream");
assert.deepEqual(await r.json(), { ok: true, data: [1, 2, 3] }, "a piped stream with end:false works (the vault snapshot)");
console.log("  ✓ a piped stream into the response");

r = await call("/empty");
assert.equal(r.status, 204);
assert.equal(await r.text(), "");
r = await call("/429");
assert.equal(r.status, 429);
assert.equal(r.headers.get("retry-after"), "7", "Retry-After reaches the caller");
console.log("  ✓ 204 and 429 with Retry-After");

await assert.rejects(() => call("/nope"), /boom/, "a throwing route rejects instead of hanging");
console.log("  ✓ a throwing route rejects");

// Guard: no server code fetches its own port over a socket (refused on Hostinger).
const offenders = [];
for (const f of fs.readdirSync(path.join(root, "server")).filter((n) => n.endsWith(".mjs"))) {
  const src = fs.readFileSync(path.join(root, "server", f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  if (/fetch\(\s*[`'"]https?:\/\/(127\.0\.0\.1|localhost|\[::1\])/.test(src)) offenders.push(f);
}
assert.deepEqual(offenders, [], "server code must not call itself over 127.0.0.1/localhost: use inProcessFetch");
console.log("  ✓ no server code calls its own port over a socket");

console.log("in-process fetch checks passed");
