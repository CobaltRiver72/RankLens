// Round 7, Session D: the weekly re-check (server/placementMonitor.mjs).
//   1. the guarded fetch refuses private addresses, on every redirect hop;
//   2. indexed status: at verification, monthly, "unknown" when it can't be checked, inside the ceiling;
//   3. through the REAL server: the timer's own path (loopback vault, guards, snapshots in R2),
//      a removed link raises an alert and records the day it was lost (acceptance 8),
//      a changed anchor shows its diff (acceptance 4), and an unchanged week stores nothing new.
// Run: node test/placement_monitor_check.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { hashPassword } from "../server/auth.mjs";
import { createGuardedFetch, createIndexer, createPlacementMonitor } from "../server/placementMonitor.mjs";
import { startFakeR2 } from "./lib/fakeR2.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const quiet = { log() {}, warn() {} };
const DAY = 86_400_000;

// 1. The guarded fetch.
{
  const guarded = createGuardedFetch();
  await assert.rejects(guarded("http://127.0.0.1:9/x"), /private address refused/);
  await assert.rejects(guarded("http://169.254.169.254/latest/meta-data/"), /private address refused/);
  await assert.rejects(guarded("file:///etc/passwd"), /only http and https/);
  // A public page that redirects into the LAN is refused at the hop, not fetched.
  const seen = [];
  const hopping = createGuardedFetch({
    assertPublic: async (u) => {
      seen.push(u);
      if (u.includes("10.0.0.5")) throw new Error("private address refused");
    },
    fetchImpl: async (u) => ({ status: 302, headers: new Map([["location", "http://10.0.0.5/admin"]]), body: null }),
  });
  await assert.rejects(hopping("https://blog.example/post"), /private address refused/);
  assert.deepEqual(seen, ["https://blog.example/post", "http://10.0.0.5/admin"]);
  // Redirects are followed by hand to the final page; the body is what comes back.
  const hops = createGuardedFetch({
    assertPublic: async () => {},
    fetchImpl: async (u) =>
      u.endsWith("/a")
        ? { status: 301, headers: new Map([["location", "/b"]]), body: null }
        : { status: 200, headers: new Map(), body: null, text: async () => "<p>hi</p>" },
  });
  const r = await hops("https://blog.example/a");
  assert.equal(r.status, 200);
  assert.equal(r.url, "https://blog.example/b", "the URL it ended on");
  assert.equal(await r.text(), "<p>hi</p>");
  ok("guarded fetch: private and file addresses refused on the first request and on every redirect hop");
}

// 2. Indexed status, in process: a fake vault, fake pages, a fake indexer.
{
  let t = Date.UTC(2026, 9, 1);
  const mk = (n) => ({ id: `l${n}`, projectId: "p1", month: "2026-10", targetPage: "https://client.example/ppf/", anchorType: "partial", anchorText: "ppf", status: "verified", liveUrl: `https://blog${n}.example/post`, createdAt: 1, updatedAt: 1 });
  const tables = { project: [{ id: "p1", name: "Client", domain: "client.example" }], linkPlanItem: [mk(1), mk(2), mk(3)], placementKit: [], placementVersion: [], syndication: [], prRelease: [] };
  let mtime = 1;
  const vault = {
    async read() {
      return { mtimeMs: mtime, tables: structuredClone(tables) };
    },
    async patch(ops, base) {
      if (base !== mtime) return { ok: false, status: 412, body: { code: "stale-base" } };
      for (const o of ops) {
        const rows = tables[o.table];
        const i = rows.findIndex((r) => r.id === o.row.id);
        if (i === -1) rows.push(o.row);
        else rows[i] = o.row;
      }
      mtime++;
      return { ok: true, status: 200, body: { ok: true, mtimeMs: mtime } };
    },
  };
  const pageFetch = async (url) => ({
    status: 200,
    url,
    headers: { get: () => null },
    text: async () => `<html><body><article><p>Read <a href="https://client.example/ppf/">ppf</a> here.</p></article></body></html>`,
    body: null,
  });
  const asked = [];
  let answer = { status: "indexed", method: "dataforseo-site-query" };
  const indexer = async (url) => {
    asked.push(url);
    if (answer === "throw") throw new Error("provider down");
    return { ...answer, checkedAt: t };
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-pm-"));
  const monitor = createPlacementMonitor({ vault, indexer, fetchImpl: pageFetch, stateFile: path.join(dir, "m.json"), now: () => t, log: quiet, maxIndexPerRun: 2 });
  const indexedOf = () => tables.linkPlanItem.map((i) => i.indexed?.status ?? null);

  let s = await monitor.run();
  assert.equal(s.checked, 3);
  assert.equal(s.indexed, 2, "capped per run: the ceiling is a dollar figure, not a goal");
  assert.deepEqual(indexedOf(), ["indexed", "indexed", null]);
  assert.equal(tables.linkPlanItem[0].status, "verified");
  assert.equal(tables.placementVersion.length, 3, "each got its first live version");

  // Weekly later: checked again, but indexed is monthly. The third one, never checked, goes now.
  t += 7 * DAY;
  s = await monitor.run();
  assert.equal(s.checked, 3);
  assert.deepEqual(asked.length, 3, "only the one never checked");
  assert.deepEqual(indexedOf(), ["indexed", "indexed", "indexed"]);
  assert.equal(tables.placementVersion.length, 3, "nothing changed: no new live version");

  // A month on: all three again. The provider fails for one: unknown, never "indexed".
  t += 31 * DAY;
  answer = "throw";
  await monitor.run();
  assert.equal(asked.length, 5, "capped at 2 this run");
  assert.deepEqual(indexedOf().filter((x) => x === "unknown").length, 2);
  assert.equal(tables.linkPlanItem.find((i) => i.indexed.status === "unknown").indexed.checkedAt, t);

  // Unknown is retried after a week, not a month.
  t += 7 * DAY;
  answer = { status: "not-indexed", method: "dataforseo-site-query" };
  await monitor.run();
  assert.ok(tables.linkPlanItem.some((i) => i.indexed.status === "not-indexed"));

  // The real indexer: no key, the ceiling, the provider, and a match.
  const spend = (ok) => ({ reserve: async (c) => (assert.equal(c.dataforseoUsd, 0.002), ok ? { ok: true } : { ok: false, reason: "daily DataForSEO ceiling reached ($25.00/$25 used)" }) });
  const noKey = await createIndexer({ spend: spend(true), login: "", password: "", now: () => 5 })("https://x.example/");
  assert.equal(noKey.status, "unknown");
  const capped = await createIndexer({ spend: spend(false), login: "l", password: "p", now: () => 5 })("https://x.example/");
  assert.equal(capped.status, "unknown");
  assert.match(capped.reason, /ceiling/);
  const via = (r) => createIndexer({ spend: spend(true), login: "l", password: "p", now: () => 5, indexCheck: async () => [r] })("https://x.example/");
  assert.equal((await via({ status: "indexed" })).status, "indexed");
  assert.equal((await via({ status: "not_found" })).status, "not-indexed");
  assert.equal((await via({ status: "error", error: "boom" })).status, "unknown");
  ok("indexed: at verification, monthly, unknown when it can't be checked, capped per run, inside the spend ceiling");
}

// 2b. A page that turns the server away proves nothing: not "lost", no alert, nothing written.
{
  const item = { id: "l1", projectId: "p1", month: "2026-10", targetPage: "https://client.example/ppf/", anchorType: "partial", status: "verified", liveUrl: "https://blog.example/post", lastCheck: { checkedAt: 1, statusCode: 200, found: true, outcome: "verified", rel: "dofollow", anchor: "ppf" }, createdAt: 1, updatedAt: 1 };
  const tables = { project: [{ id: "p1", name: "Client", domain: "client.example" }], linkPlanItem: [item], placementKit: [], placementVersion: [], syndication: [], prRelease: [] };
  let wrote = 0;
  const vault = { read: async () => ({ mtimeMs: 1, tables: structuredClone(tables) }), patch: async () => (wrote++, { ok: true, status: 200, body: { ok: true, mtimeMs: 2 } }) };
  let code = 403;
  const fetchImpl = async (url) => ({ status: code, url, headers: { get: () => null }, text: async () => "<html>blocked</html>", body: null });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-pm2-"));
  const monitor = createPlacementMonitor({ vault, fetchImpl, stateFile: path.join(dir, "m.json"), now: () => Date.now(), log: quiet });
  for (code of [403, 429, 503]) {
    const s = await monitor.run();
    assert.equal(s.unreachable, 1, `HTTP ${code} is inconclusive`);
    assert.equal(s.wrote, false);
  }
  assert.equal(wrote, 0);
  assert.deepEqual((await monitor.alerts()).map((a) => `${a.kind}:${a.severity}`), ["page-unreachable:low"], "three blocked weeks running: a low nudge, never \"lost\"");
  code = 404;
  const s = await monitor.run();
  assert.equal(s.unreachable, 0, "404 is an answer: the page is gone");
  assert.equal(wrote, 1);
  assert.deepEqual((await monitor.alerts()).map((a) => a.kind), ["link-lost"], "the nudge ends with a real answer");
  ok("a 403/429/5xx page is inconclusive (nothing written, no alert); a 404 is a lost link");
}

// 3. Through the real server.
const creds = { bucket: "ranklens-files", accessKeyId: "files-key", secretAccessKey: "files-secret" };
const fake = await startFakeR2(creds);

// The client's site stands in at 127.0.0.1; its blog partners are pages on the same fixture server.
const pages = {};
const site = http.createServer((req, res) => {
  const p = pages[req.url.split("?")[0]];
  if (p === undefined) {
    res.writeHead(404, { "content-type": "text/html" });
    return res.end("<h1>Not found</h1>");
  }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(p);
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const SITE = `http://127.0.0.1:${site.address().port}`;
const article = (anchor, href, rel = "") =>
  `<html><head><title>Post</title></head><body><header><a href="https://blog.example/">Home</a></header><article><h1>Ceramic coating</h1><p>Wax wears off in weeks. For paint that lasts years, ${href ? `<a href="${href}"${rel ? ` rel="${rel}"` : ""}>${anchor}</a>` : "ask a good detailer"} is where to start, and it shows.</p><p>Ceramic coating protects paint for years when it is applied properly by someone trained and careful.</p></article></body></html>`;
pages["/post-a"] = article("ceramic coating", `${SITE}/ceramic/`);
pages["/post-b"] = article("ceramic coating", `${SITE}/ceramic/`);
pages["/post-c"] = article("ceramic coating", `${SITE}/ceramic/`);
pages["/syn-1"] = article("ceramic coating", `${SITE}/ceramic/`);
pages["/ceramic/"] = "<h1>Ceramic</h1>";

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-pm-e2e-"));
const PASSWORD = "round seven";
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, [path.resolve("server/index.mjs")], {
  env: {
    ...process.env,
    PORT: String(port),
    RANKLENS_PASSWORD_HASH: hashPassword(PASSWORD),
    RANKLENS_SESSION_SECRET: crypto.randomBytes(32).toString("hex"),
    RANKLENS_STATE_DIR: stateDir,
    RANKLENS_VAULT_DIR: path.join(stateDir, "vault"),
    RANKLENS_DATA_DIR: path.join(stateDir, "companion"),
    PUBLIC_BASE_URL: "",
    RANKLENS_TRUSTED_PROXIES: "0",
    RANKLENS_GSC_INGEST: "0",
    RANKLENS_PLACEMENT_MONITOR: "1", // off by default on production until signed off
    RANKLENS_ALLOW_PRIVATE_FETCH: "1",
    DATAFORSEO_LOGIN: "",
    DATAFORSEO_PASSWORD: "",
    RANKLENS_R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    RANKLENS_R2_ACCESS_KEY_ID: creds.accessKeyId,
    RANKLENS_R2_SECRET_ACCESS_KEY: creds.secretAccessKey,
    RANKLENS_R2_BUCKET: "ranklens-backups",
    RANKLENS_R2_ENDPOINT: fake.endpoint,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let log = "";
child.stdout.on("data", (c) => (log += c));
child.stderr.on("data", (c) => (log += c));
try {
  for (let i = 0; ; i++) {
    if (i > 150) throw new Error(`server did not start:\n${log}`);
    if (await fetch(`${base}/healthz`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  for (let i = 0; !/placement\s+weekly re-check/.test(log); i++) {
    if (i > 100) throw new Error(`the monitor did not start:\n${log}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  const login = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password: PASSWORD, next: "/" }), redirect: "manual" });
  const cookie = login.headers.getSetCookie().find((c) => c.startsWith("rl_session=")).split(";")[0];
  const H = { cookie, "sec-fetch-site": "same-origin" };

  assert.equal((await fetch(`${base}/api/placement/alerts`)).status, 401, "signed out: nothing");

  // A vault: one client (its domain is the fixture's host), three live links, a kit with a Sent version, one syndication.
  const old = Date.now() - 20 * DAY;
  const item = (n, extra = {}) => ({ id: `l${n}`, projectId: "p1", month: "2026-10", targetPage: `${SITE}/ceramic/`, anchorType: "partial", anchorText: "ceramic coating", status: "verified", liveUrl: `${SITE}/post-${"abc"[n - 1]}`, createdAt: 1, updatedAt: 1, ...extra });
  const baseline = { checkedAt: old, statusCode: 200, found: true, outcome: "verified", rel: "dofollow", anchor: "ceramic coating", linkUrl: `${SITE}/ceramic/`, pointsToTarget: true };
  const sentCopy = "Ceramic coating\nWax wears off in weeks. For paint that lasts years, ceramic coating is where to start, and it shows.\nCeramic coating protects paint for years when it is applied properly by someone trained and careful.";
  const vault = {
    project: [{ id: "p1", name: "SFSC", domain: "127.0.0.1", createdAt: 1, updatedAt: 1 }],
    authorProfile: [{ id: "a1", projectId: "p1", name: "Jess Carter", bio: "Owner.", socials: [], createdAt: 1, updatedAt: 1 }],
    linkPlanItem: [item(1, { lastCheck: baseline, verifiedAt: old }), item(2), item(3, { lastCheck: baseline, verifiedAt: old })],
    placementKit: [{ id: "k1", projectId: "p1", linkPlanItemId: "l1", title: "Ceramic coating", copyText: sentCopy, copyHtml: "", wordCount: 40, link: { anchorText: "ceramic coating", targetUrl: `${SITE}/ceramic/` }, images: [], authorProfileId: "a1", status: "sent", sentVersionId: "pv-sent", createdAt: 1, updatedAt: 1 }],
    placementVersion: [{ id: "pv-sent", projectId: "p1", kitId: "k1", linkPlanItemId: "l1", kind: "sent", capturedAt: old, copyText: sentCopy, links: [{ href: `${SITE}/ceramic/`, anchor: "ceramic coating" }], createdAt: 1, updatedAt: 1 }],
    prRelease: [{ id: "pr1", projectId: "p1", month: "2026-10", version: 1, status: "sent", headline: "SFSC opens", body: "…", links: [{ url: `${SITE}/ceramic/`, anchor: "ceramic coating" }], images: [], createdAt: 1, updatedAt: 1 }],
    syndication: [{ id: "s1", projectId: "p1", prReleaseId: "pr1", url: `${SITE}/syn-1`, domain: "127.0.0.1", linkPresent: true, rel: "dofollow", anchor: "ceramic coating", target: `${SITE}/ceramic/`, firstSeenAt: old, lastCheckedAt: old, createdAt: 1, updatedAt: 1 }],
    "~tombstones": [],
  };
  const counts = (v) => Object.fromEntries(Object.entries(v).map(([k, rows]) => [k, rows.length]));
  let r = await fetch(`${base}/__vault/snapshot`, { method: "PUT", headers: { ...H, "content-type": "application/json", "x-vault-counts": JSON.stringify(counts(vault)) }, body: JSON.stringify(vault) });
  assert.equal(r.status, 200, await r.clone().text());
  const tables = async (names) => (await (await fetch(`${base}/__vault/tables?names=${names.join(",")}`, { headers: H })).json()).tables;
  const recheck = async () => {
    const res = await fetch(`${base}/api/placement/recheck?all=1`, { method: "POST", headers: H });
    assert.equal(res.status, 200, await res.clone().text());
    return res.json();
  };
  const alertsNow = async () => (await (await fetch(`${base}/api/placement/alerts`, { headers: H })).json()).alerts;

  // Run 1: everything as it was. Each link gets its first live version and snapshot; nothing is raised.
  let s = await recheck();
  assert.equal(s.checked, 4);
  assert.equal(s.unreachable, 0);
  assert.equal(s.wrote, true);
  assert.deepEqual(await alertsNow(), []);
  let t = await tables(["linkPlanItem", "placementVersion", "syndication"]);
  const live1 = t.placementVersion.filter((v) => v.kind === "live");
  assert.equal(live1.length, 3, "one per link plan item, no more");
  const v1 = live1.find((v) => v.linkPlanItemId === "l1");
  assert.equal(v1.diff.anchorChanged, false);
  assert.equal(v1.diff.targetChanged, false);
  assert.ok(v1.diff.copySimilarity >= 0.9);
  assert.equal(v1.linkContext.anchor, "ceramic coating");
  assert.match(v1.linkContext.sentence, /^For paint that lasts years, ceramic coating is where to start, and it shows\.$/);
  assert.equal(v1.snapshot.contentType, "text/html");
  assert.equal(v1.snapshot.contentEncoding, "gzip");
  assert.equal(v1.createdBy, "monitor");
  const gz = [...fake.objects.values()].find((o) => o.body.length === v1.snapshot.size).body;
  assert.match(zlib.gunzipSync(gz).toString(), /<article><h1>Ceramic coating/, "the snapshot is the page, gzipped, in the file store");
  assert.ok(t.linkPlanItem.every((i) => i.lastCheck.checkedAt > old), "lastCheck moved on");
  assert.equal(t.syndication[0].lastCheckedAt > old, true);
  const size1 = fake.objects.size;
  const vaultFile = path.join(stateDir, "vault", "ranklens-vault.json");

  // Run 2: a quiet week. Checked again; no new live version, no new snapshot.
  s = await recheck();
  assert.equal(s.checked, 4);
  assert.equal(s.changed, 0, "nothing changed");
  t = await tables(["placementVersion"]);
  assert.equal(t.placementVersion.filter((v) => v.kind === "live").length, 3);
  assert.equal(fake.objects.size, size1, "never a snapshot on an unchanged week");

  // The week the vendor edits things: l1's anchor, l3's link removed (acceptance 8), the syndication goes nofollow.
  pages["/post-a"] = article("click here", `${SITE}/ceramic/`);
  pages["/post-c"] = article("", "");
  pages["/syn-1"] = article("ceramic coating", `${SITE}/ceramic/`, "nofollow");
  s = await recheck();
  assert.equal(s.changed, 3, "l1, l3 and the syndication row changed");
  t = await tables(["linkPlanItem", "placementVersion", "syndication"]);
  const l1 = t.linkPlanItem.find((i) => i.id === "l1");
  const l3 = t.linkPlanItem.find((i) => i.id === "l3");
  assert.equal(l1.status, "verified");
  assert.equal(l3.status, "lost", "the link is gone");
  assert.ok(l3.lostAt > old && l3.lostAt <= Date.now(), "and the day it was lost is recorded");
  assert.equal(l3.lastCheck.found, false);
  const live3 = t.placementVersion.filter((v) => v.kind === "live");
  assert.equal(live3.length, 5);
  const changed1 = live3.filter((v) => v.linkPlanItemId === "l1").sort((a, b) => b.capturedAt - a.capturedAt)[0];
  assert.equal(changed1.diff.anchorChanged, true, "acceptance 4: the live version shows the changed anchor");
  assert.equal(changed1.diff.targetChanged, false);
  assert.equal(changed1.linkContext.anchor, "click here");
  const lost3 = live3.filter((v) => v.linkPlanItemId === "l3").sort((a, b) => b.capturedAt - a.capturedAt)[0];
  assert.equal(lost3.diff, undefined, "no kit for l3: nothing to diff");
  assert.deepEqual(lost3.links, []);
  assert.equal(fake.objects.size, size1 + 2, "a snapshot for each changed link plan item, nothing else");
  const syn = t.syndication[0];
  assert.equal(syn.rel, "nofollow");
  assert.ok(syn.lostAt > old, "a nofollow PR placement is lost too, with its date");

  const a = await alertsNow();
  const kinds = a.map((x) => `${x.placementId}:${x.kind}:${x.severity}`).sort();
  assert.deepEqual(kinds, ["l1:anchor-changed:medium", "l3:link-lost:high", "s1:link-nofollow:high"]);
  assert.ok(a.every((x) => x.name === "SFSC" && x.projectId === "p1" && x.url && x.since));
  assert.equal(a[0].severity, "high", "most serious first");
  assert.ok((await (await fetch(`${base}/api/placement/alerts?project=nobody`, { headers: H })).json()).alerts.length === 0);

  // The vendor puts it back: the loss ends, the date is cleared, good news is raised.
  pages["/post-c"] = article("ceramic coating", `${SITE}/ceramic/`);
  pages["/syn-1"] = article("ceramic coating", `${SITE}/ceramic/`);
  s = await recheck();
  t = await tables(["linkPlanItem", "syndication"]);
  assert.equal(t.linkPlanItem.find((i) => i.id === "l3").status, "verified");
  assert.ok(!("lostAt" in t.linkPlanItem.find((i) => i.id === "l3")));
  assert.ok(!("lostAt" in t.syndication[0]));
  const back = (await alertsNow()).map((x) => `${x.placementId}:${x.kind}`).sort();
  assert.ok(back.includes("l3:link-restored") && !back.some((k) => k.endsWith("link-lost")), "the loss alert ended");

  // A page that goes 404 is lost too, and "unreachable" (nothing to fetch) changes nothing.
  pages["/post-b"] = undefined;
  await recheck();
  t = await tables(["linkPlanItem"]);
  const l2 = t.linkPlanItem.find((i) => i.id === "l2");
  assert.equal(l2.status, "lost");
  assert.ok(l2.lostAt);
  assert.equal(l2.lastCheck.statusCode, 404);
  const one = await fetch(`${base}/api/placement/recheck?id=l1`, { method: "POST", headers: H });
  assert.equal((await one.json()).due, 1, "one placement on demand");

  const status = await (await fetch(`${base}/api/placement/status`, { headers: H })).json();
  assert.equal(status.snapshots, true);
  assert.equal(status.indexer, true);
  assert.ok(status.lastRunAt);
  // The rules still stand for this writer: the patch path ran the guards, and the log says who.
  const act = await (await fetch(`${base}/__vault/activity?limit=5`, { headers: H })).json();
  assert.ok(act.entries.some((e) => e.actor === "monitor"), "logged as the monitor");
  assert.ok(fs.statSync(vaultFile).size < 600_000, "no files in the vault");
  ok("through the real server: first live versions + snapshots in R2, a quiet week stores nothing, a changed anchor shows its diff, a removed link raises an alert and records the day it was lost, and it ends when the link is back");
} finally {
  child.kill();
  site.close();
  await fake.close();
}
console.log("placement monitor checks passed");
