// The editor's two server routes (docs/PR-EDITOR-PLAN.md, phase D): GET /api/files/<sha>?raw=1 (a picture's bytes, for exports; the browser
// can't read R2's signed link) and POST /api/links/check (does a link's target answer: a HEAD per URL, a GET when HEAD is refused).
//
// SAFETY: a fake R2 and fake fetches in this process only; nothing goes to the network.
// Run: node test/pr_editor_server_check.mjs
import assert from "node:assert/strict";
import http from "node:http";
import { createFilesStore } from "../server/filesStore.mjs";
import { createFilesApi } from "../server/filesApi.mjs";
import { checkOne, createLinkCheckApi, MAX_URLS } from "../server/linkCheckApi.mjs";
import { startFakeR2 } from "./lib/fakeR2.mjs";

const ok = (m) => console.log("  ✓", m);
const quiet = { log() {}, warn() {} };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from("%PDF-1.4\n%fake\n");

const fake = await startFakeR2({ bucket: "ranklens-files", accessKeyId: "k", secretAccessKey: "s" });
const files = createFilesStore({ config: { ok: true, bucket: "ranklens-files", accessKeyId: "k", secretAccessKey: "s", accountId: "x", endpoint: fake.endpoint, capBytes: 10_000_000 }, log: quiet });
const sendJson = (res, status, body) => {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
};
const fetched = [];
const fakeFetch = async (u, o) => {
  const url = String(u);
  fetched.push(`${o.method} ${url}`);
  const host = new URL(url).hostname;
  if (host === "up.test") return { status: 200, url, redirected: false, body: { cancel: async () => {} } };
  if (host === "moved.test") return { status: 200, url: "https://new.test/page", redirected: true, body: null };
  if (host === "gone.test") return { status: 404, url, redirected: false, body: null };
  if (host === "nohead.test") return o.method === "HEAD" ? { status: 405, url, redirected: false, body: null } : { status: 200, url, redirected: false, body: null };
  if (host === "slow.test") throw Object.assign(new Error("Request timed out"), { name: "AbortError" });
  if (host === "private.test") throw new Error("Blocked address 10.0.0.1 (private)");
  throw new Error("ENOTFOUND");
};
const filesApi = createFilesApi({ files, sendJson });
const linksApi = createLinkCheckApi({ sendJson, fetchImpl: fakeFetch });
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (await filesApi(req, res, url)) return;
  if (await linksApi(req, res, url)) return;
  sendJson(res, 404, {});
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

try {
  // --- picture bytes ------------------------------------------------------------------------------------------
  const png = await files.put(PNG, { declaredType: "image/png", name: "bay.png" });
  const pdf = await files.put(PDF, { declaredType: "application/pdf" });
  let r = await fetch(`${base}/api/files/${png.sha256}?raw=1`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "image/png");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG, "the picture's own bytes");
  r = await fetch(`${base}/api/files/${pdf.sha256}?raw=1`);
  assert.equal(r.status, 415, "only pictures are handed over this way");
  r = await fetch(`${base}/api/files/${"0".repeat(64)}?raw=1`);
  assert.equal(r.status, 404);
  r = await fetch(`${base}/api/files/${png.sha256}`, { redirect: "manual" });
  assert.equal(r.status, 302, "the normal read still redirects to the signed link");
  ok("GET /api/files/<sha>?raw=1 returns a picture's bytes; other types refused; the normal read is unchanged");

  // --- link check -----------------------------------------------------------------------------------------------
  const post = (body) => fetch(`${base}/api/links/check`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (x) => ({ status: x.status, body: await x.json() }));
  const out = await post({ urls: ["https://up.test/a", "https://moved.test/old", "https://gone.test/x", "https://nohead.test/y", "https://slow.test/z", "https://private.test/", "https://unknown.test/", "not a url", "ftp://x.test/f", "https://up.test/a"] });
  assert.equal(out.status, 200);
  const by = Object.fromEntries(out.body.results.map((x) => [x.url, x]));
  assert.deepEqual([by["https://up.test/a"].status, by["https://up.test/a"].ok], [200, true]);
  assert.deepEqual([by["https://moved.test/old"].ok, by["https://moved.test/old"].redirected, by["https://moved.test/old"].finalUrl], [true, true, "https://new.test/page"], "a redirect is followed and reported");
  assert.deepEqual([by["https://gone.test/x"].status, by["https://gone.test/x"].ok], [404, false]);
  assert.equal(by["https://nohead.test/y"].status, 200, "a site that refuses HEAD is asked with GET");
  assert.deepEqual(fetched.filter((f) => f.includes("nohead")), ["HEAD https://nohead.test/y", "GET https://nohead.test/y"]);
  assert.match(by["https://slow.test/z"].error, /did not answer in time/);
  assert.match(by["https://private.test/"].error, /not a public website/, "private addresses are never asked");
  assert.match(by["https://unknown.test/"].error, /could not be reached/);
  assert.equal(by["not a url"].ok, false);
  assert.match(by["ftp://x.test/f"].error, /not a web address/);
  assert.equal(out.body.results.length, 9, "the same URL is asked once");
  assert.equal(fetched.filter((f) => f.includes("up.test")).length, 1);
  const many = await post({ urls: Array.from({ length: 40 }, (_, i) => `https://up.test/${i}`) });
  assert.equal(many.body.results.length, MAX_URLS, "at most MAX_URLS per call");
  assert.equal((await post({ urls: [] })).status, 400);
  assert.equal((await post({})).status, 400);
  assert.equal((await fetch(`${base}/api/links/check`)).status, 405);
  assert.equal((await checkOne("https://gone.test/", fakeFetch)).ok, false);
  ok("POST /api/links/check: status, redirects, HEAD then GET, timeouts, private addresses, bad input, a cap per call");
  console.log("pr_editor_server_check: all passed");
} finally {
  server.close();
  await fake.close();
}
process.exit(0);
