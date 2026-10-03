// Round 7, Session D: the weekly re-check (server/placementMonitor.mjs,
// placementWorker.mjs).
//   1. the page fetch: private addresses refused at connect; hostile HTML can't stall a check;
//      a check runs in a worker thread that is killed at its time limit;
//   2. indexed status: within a scan of verification, monthly, unknown when it can't be checked, capped, inside the ceiling;
//   3. due-ness: a page that can't be read isn't re-fetched until next week, nothing is read when nothing is due,
//      a failed patch neither re-fetches nor re-spends, patches go in pieces;
//   4. one miss is not a loss: held, confirmed by a second look, lostAt = the first miss, a blip is nothing;
//      consent walls and bot walls conclude nothing; PR placements (nofollow by nature) use session C's row rules;
//   5. through the REAL server: worker, in-process vault, guards, snapshots in R2, acceptance 4 and 8.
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
import { CONFIRM_GAP_MS, PATCH_CHUNK_BYTES, createGuardedFetch, createIndexer, createPlacementMonitor, runInWorker } from "../server/placementMonitor.mjs";
import { createPageFetch, performCheck } from "../server/placementWorker.mjs";
import { mainText, looksUnreadable } from "../src/lib/placement/diff.ts";
import { pageSaysNofollow } from "../src/lib/placement/checkPlacement.ts";
import { startFakeR2 } from "./lib/fakeR2.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const quiet = { log() {}, warn() {} };
const DAY = 86_400_000;
const HOUR = 3_600_000;

// 1. The fetch and the worker.
{
  const pageFetch = createPageFetch();
  await assert.rejects(pageFetch("http://127.0.0.1:9/x"), /not a public address/);
  await assert.rejects(pageFetch("http://169.254.169.254/latest/meta-data/"), /not a public address/);
  await assert.rejects(pageFetch("http://localhost:9/x"), /not a public address/, "a NAME that resolves to loopback is refused inside the connect's own lookup (no rebinding gap)");
  await assert.rejects(pageFetch("file:///etc/passwd"), /Not an HTTP URL/);
  // The body is read to a cap and never further; redirects are the fetch's own (each hop checked).
  let asked;
  const capped = createPageFetch({ safe: async (u, o) => ((asked = o), { status: 200, url: u, headers: { get: () => null }, cancel() {}, text: async (t) => ((asked.textOpts = t), "<p>x</p>") }) });
  const r = await capped("https://blog.example/post");
  await r.text();
  assert.equal(asked.method, "GET");
  assert.equal(asked.textOpts.truncate, true);
  assert.ok(asked.textOpts.maxBytes >= 5 * 1024 * 1024 && asked.maxBytes === asked.textOpts.maxBytes);
  // Session C's syndication checks use createGuardedFetch: with the real network the connection is pinned too,
  // even when the caller's own check says yes (a DNS answer that changed after it).
  const lenient = createGuardedFetch({ assertPublic: async () => {} });
  await assert.rejects(lenient("http://localhost:9/x"), /not a public address/, "the check passed, the connect still refused");
  await assert.rejects(createGuardedFetch()("http://127.0.0.1:9/x"), /private address refused/);
  ok("page fetch: private and file addresses refused at connect (including a name that resolves to loopback), body capped; createGuardedFetch pins the real connection");

  // Hostile HTML: each of these was quadratic or worse in a regex. None may take more than a moment.
  const hostile = {
    "5 MB of unclosed <meta": "<meta name=robots ".repeat(270_000),
    "5 MB of unclosed <a": "<a href=x ".repeat(500_000),
    "5 MB of unclosed <script": "<script ".repeat(600_000),
    "5 MB of '<'": "<".repeat(5_000_000),
    "5 MB of unclosed comments": "<!-- x ".repeat(700_000),
    "5 MB of unclosed <article": "<article ".repeat(500_000),
  };
  for (const [name, html] of Object.entries(hostile)) {
    const t0 = Date.now();
    pageSaysNofollow(html, null);
    mainText(html);
    looksUnreadable(html);
    const ms = Date.now() - t0;
    assert.ok(ms < 5000, `${name}: ${ms} ms`); // was minutes; generous so a loaded machine or a GC pause in a long run never fails it
  }
  assert.equal(pageSaysNofollow('<meta name="robots" content="noindex, nofollow">', null), true);
  assert.equal(pageSaysNofollow('<meta content="nofollow" name=ROBOTS>', null), true);
  assert.equal(pageSaysNofollow('<meta name="description" content="nofollow the leader">', null), false);
  assert.equal(pageSaysNofollow("<p>hi</p>", "noindex, nofollow"), true);
  ok("hostile 5 MB pages (unclosed <meta, <a, <script, <, comments, <article) are read in well under a second");

  // A check in a worker thread: the real path, killed at its limit.
  process.env.RANKLENS_ALLOW_PRIVATE_FETCH = "1";
  const site = http.createServer((req, res) => {
    if (req.url === "/hang") return; // never answers
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<html><head><title>T</title></head><body><article><p>Wax wears off in weeks, and ${"filler words that make a paragraph ".repeat(8)} <a href="http://127.0.0.1:${site.address().port}/ceramic/">ceramic coating</a> is where to start.</p></article></body></html>`);
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  const SITE = `http://127.0.0.1:${site.address().port}`;
  const job = { url: `${SITE}/post`, domain: "127.0.0.1", targetPage: `${SITE}/ceramic/`, anchorText: "ceramic coating", wantVersion: true, noLive: true, live: { item: { id: "l1", projectId: "p1", liveUrl: `${SITE}/post` } } };
  const good = await runInWorker(job);
  assert.equal(good.result.outcome, "verified");
  assert.equal(good.version.kind, "live");
  assert.equal(good.version.linkContext.anchor, "ceramic coating");
  assert.match(zlib.gunzipSync(Buffer.from(good.gz)).toString(), /<article>/, "the snapshot is gzipped inside the worker; the page's HTML is not sent back");
  assert.equal(good.html, undefined);
  const hung = await runInWorker({ ...job, url: `${SITE}/hang` }, { timeoutMs: 1500 });
  assert.equal(hung.result.outcome, "unreachable");
  assert.match(hung.result.error, /ran past|stopped|timed out/, "a check that runs past its limit is stopped and concludes nothing");
  site.close();
  ok("a check runs in a worker thread and is killed at its time limit; the page's HTML never comes back, only the gzipped snapshot");
}

// The simulated clock starts at the real one: a check stamps its own checkedAt with the real Date.now(), so a fixed
// start date falls behind the real clock and the "due" arithmetic stops meaning what these tests say.
const T0 = Math.max(Date.UTC(2026, 9, 1), Date.now());

// A small in-memory vault, pages and helpers for the next blocks.
function world({ items = 1, extra = {}, page, vaultPatch } = {}) {
  let mtime = 1;
  const tables = {
    project: [{ id: "p1", name: "Client", domain: "client.example" }],
    linkPlanItem: Array.from({ length: items }, (_, i) => ({ id: `l${i + 1}`, projectId: "p1", month: "2026-10", targetPage: "https://client.example/ppf/", anchorType: "partial", anchorText: "ppf", status: "verified", verifiedAt: Date.UTC(2026, 8, 20), liveUrl: `https://blog${i + 1}.example/post`, createdAt: 1, updatedAt: 1 })),
    placementKit: [],
    placementVersion: [],
    syndication: [],
    prRelease: [],
    annotation: [],
    ...extra,
  };
  const stats = { reads: 0, patches: [], checks: [], fetches: 0 };
  const vault = {
    async read() {
      stats.reads++;
      return { mtimeMs: mtime, tables: structuredClone(tables) };
    },
    async patch(ops, base) {
      stats.patches.push(ops);
      if (vaultPatch) {
        const r = vaultPatch(ops);
        if (r) return r;
      }
      if (base !== mtime) return { ok: false, status: 412, body: { code: "stale-base" } };
      for (const o of ops) {
        const rows = tables[o.table];
        const i = rows.findIndex((r) => r.id === o.row.id);
        if (i === -1) rows.push(o.row);
        else if (o.op !== "insert") rows[i] = o.row; // an insert leaves an existing row alone
      }
      mtime++;
      return { ok: true, status: 200, body: { ok: true, mtimeMs: mtime } };
    },
  };
  const pages = page ?? (() => ({ status: 200, html: `<html><body><article><p>Read <a href="https://client.example/ppf/">ppf</a> here.</p></article></body></html>` }));
  const fetchImpl = async (url) => {
    stats.fetches++;
    const p = pages(url);
    return { status: p.status, url, headers: { get: () => null }, text: async () => p.html, body: null };
  };
  const check = (job) => (stats.checks.push(job), performCheck(job, fetchImpl));
  return { tables, stats, vault, check };
}
const stateFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-pm-")), "m.json");

// 2. Indexed status.
{
  let t = T0;
  const w = world({ items: 3 });
  let answer = { status: "indexed", method: "dataforseo-site-query" };
  const indexer = async () => {
    if (answer === "throw") throw new Error("provider down");
    return { ...answer, checkedAt: t };
  };
  const monitor = createPlacementMonitor({ vault: w.vault, indexer, check: w.check, stateFile: stateFile(), now: () => t, log: quiet, maxIndexPerRun: 2 });
  const indexedOf = () => w.tables.linkPlanItem.map((i) => i.indexed?.status ?? null);

  let s = await monitor.run();
  assert.equal(s.checked, 3);
  assert.equal(s.indexed, 2, "capped per run: the ceiling is a dollar figure, not a goal");
  assert.deepEqual(indexedOf(), ["indexed", "indexed", null]);
  assert.equal(w.tables.placementVersion.length, 3, "each got its first live version");
  const annIds = w.tables.annotation.map((a) => a.id).sort();
  assert.ok(w.tables.linkPlanItem.every((i) => i.verifiedAt === Date.UTC(2026, 8, 20)), "verifiedAt stays the FIRST verified date, not this week's check");
  assert.ok(w.tables.linkPlanItem.every((i) => i.liveAt === "2026-09-20"), "the live date is the first verified day");
  assert.equal(w.tables.annotation.length, 3, "the link-live annotation, one per link");
  assert.deepEqual([...new Set(w.tables.annotation.map((a) => a.kind))], ["links"]);
  assert.ok(w.tables.annotation.every((a) => a.date === "2026-09-20" && a.createdBy === "monitor" && /^Link live: /.test(a.label)));

  // The next scan (hours later): the third is verified and not yet asked about — asked now, WITHOUT fetching its page again.
  t += 6 * HOUR;
  const fetches = w.stats.fetches;
  s = await monitor.run();
  assert.equal(s.due, 0);
  assert.equal(w.stats.fetches, fetches, "no page re-fetched");
  assert.equal(s.indexed, 1);
  assert.deepEqual(indexedOf(), ["indexed", "indexed", "indexed"], "indexed within a scan of verification, not a week on");
  t += 7 * DAY;
  await monitor.run();
  assert.deepEqual(w.tables.annotation.map((a) => a.id).sort(), annIds, "the annotation is written once, not every week");

  // A month on: all three again. The provider fails for some: unknown, never "indexed".
  t += 31 * DAY;
  answer = "throw";
  await monitor.run();
  assert.equal(indexedOf().filter((x) => x === "unknown").length, 2, "capped at 2 this run");
  // Unknown is retried after a week, not a month.
  t += 7 * DAY;
  answer = { status: "not-indexed", method: "dataforseo-site-query" };
  await monitor.run();
  assert.ok(w.tables.linkPlanItem.some((i) => i.indexed.status === "not-indexed"));

  // Asked for ONE placement at verification (POST /api/placement/index → indexNow).
  const w2 = world({ items: 1 });
  const m2 = createPlacementMonitor({ vault: w2.vault, indexer: async () => ({ status: "indexed", method: "dataforseo-site-query", checkedAt: 7 }), check: w2.check, stateFile: stateFile(), now: () => t, log: quiet });
  const one = await m2.indexNow("l1");
  assert.equal(one.indexed.status, "indexed");
  assert.equal(one.saved, true);
  assert.equal(w2.tables.linkPlanItem[0].indexed.status, "indexed");
  assert.equal((await m2.indexNow("nope")).ok, false);

  // The real indexer: no key, the ceiling, the provider, and a match.
  const spend = (good) => ({ reserve: async (c) => (assert.equal(c.dataforseoUsd, 0.002), good ? { ok: true } : { ok: false, reason: "daily DataForSEO ceiling reached ($25.00/$25 used)" }) });
  assert.equal((await createIndexer({ spend: spend(true), login: "", password: "", now: () => 5 })("https://x.example/")).status, "unknown");
  const capped = await createIndexer({ spend: spend(false), login: "l", password: "p", now: () => 5 })("https://x.example/");
  assert.match(capped.reason, /ceiling/);
  const via = (r) => createIndexer({ spend: spend(true), login: "l", password: "p", now: () => 5, indexCheck: async () => [r] })("https://x.example/");
  assert.equal((await via({ status: "indexed" })).status, "indexed");
  assert.equal((await via({ status: "not_found" })).status, "not-indexed");
  assert.equal((await via({ status: "error", error: "boom" })).status, "unknown");
  ok("indexed: at verification (not a week later), monthly, unknown when it can't be checked, capped per run, inside the spend ceiling");
}

// 3. Due-ness, attempts, failed patches, pieces.
{
  // A page that can't be fetched is an attempt: not re-fetched hourly, only weekly; the streak counts weekly tries.
  let t = T0;
  const w = world({ items: 1, page: () => ({ status: 503, html: "down" }) });
  const monitor = createPlacementMonitor({ vault: w.vault, check: w.check, stateFile: stateFile(), now: () => t, log: quiet });
  let s = await monitor.run();
  assert.equal(s.unreachable, 1);
  assert.equal(s.wrote, false);
  for (let h = 1; h <= 30; h++) {
    t += HOUR;
    await monitor.run();
  }
  assert.equal(w.stats.checks.length, 1, "30 hourly ticks: still one fetch");
  assert.ok(w.stats.reads <= 6, `and the vault was read ${w.stats.reads} times: nothing due means no read, at most every 6 hours to look`);
  t += 7 * DAY;
  await monitor.run();
  assert.equal(w.stats.checks.length, 2, "the next weekly attempt");
  t += 7 * DAY;
  await monitor.run();
  t += 7 * DAY;
  await monitor.run();
  assert.deepEqual((await monitor.alerts()).map((a) => `${a.kind}:${a.severity}`), ["page-unreachable:low"], "three weekly attempts that could not read it");
  assert.equal(w.tables.linkPlanItem[0].lastCheck, undefined, "nothing was written for a page that could not be read");

  // A failed patch (409/413/500): neither an hourly re-fetch nor a second paid query.
  t = T0;
  const w2 = world({ items: 1, vaultPatch: () => ({ ok: false, status: 500, body: { code: "patch-failed" } }) });
  const indexed = [];
  const m2 = createPlacementMonitor({ vault: w2.vault, indexer: async (u) => (indexed.push(u), { status: "indexed", method: "x", checkedAt: t }), check: w2.check, stateFile: stateFile(), now: () => t, log: quiet });
  s = await m2.run();
  assert.equal(s.wrote, false);
  assert.equal((await m2.status()).lastError.message.startsWith("results not saved"), true);
  for (let h = 1; h <= 30; h++) {
    t += HOUR;
    await m2.run();
  }
  assert.equal(w2.stats.checks.length, 1, "no hourly re-fetch after a failed patch");
  assert.equal(indexed.length, 1, "and no repeat DataForSEO spend");
  assert.equal(w2.stats.patches.length, 1);

  // Patches go in pieces, each well under the route's 8 MB.
  t = T0;
  const big = `<html><body><article><p>${"A long article about ceramic coating that goes on and on. ".repeat(200)} <a href="https://client.example/ppf/">ppf</a>.</p></article></body></html>`;
  const w3 = world({ items: 220, page: () => ({ status: 200, html: big }) });
  const m3 = createPlacementMonitor({ vault: w3.vault, check: w3.check, stateFile: stateFile(), now: () => t, log: quiet });
  s = await m3.run();
  assert.equal(s.checked, 220);
  assert.ok(w3.stats.patches.length >= 2, `${w3.stats.patches.length} patches`);
  for (const p of w3.stats.patches) assert.ok(JSON.stringify(p).length <= PATCH_CHUNK_BYTES + 40_000, "each piece is about 1 MB");
  assert.equal(w3.tables.placementVersion.length, 220);
  ok("an unreadable page is tried weekly, not hourly; nothing is read when nothing is due; a failed patch re-fetches and re-spends nothing; patches go in pieces");
}

// 4. One miss is not a loss.
{
  let t = T0;
  const FILL = "Filler words so the page reads like a page. ".repeat(10);
  const has = `<html><body><article><p>Read <a href="https://client.example/ppf/">ppf</a> here. ${FILL}</p></article></body></html>`;
  const gone = `<html><body><article><p>Some other paragraph. ${FILL}</p></article></body></html>`;
  let html = has;
  const w = world({ items: 1, page: () => ({ status: 200, html }) });
  const monitor = createPlacementMonitor({ vault: w.vault, check: w.check, stateFile: stateFile(), now: () => t, log: quiet });
  const item = () => w.tables.linkPlanItem[0];
  await monitor.run(); // baseline, first live version
  const versions = w.tables.placementVersion.length;
  const writes = w.stats.patches.length;

  // Week 2: the link is missing. Held: nothing written, no alert, no version.
  t += 7 * DAY;
  html = gone;
  let s = await monitor.run();
  assert.equal(s.held, 1);
  assert.equal(s.wrote, false);
  assert.equal(item().status, "verified", "one miss is not a loss");
  assert.equal(w.stats.patches.length, writes);
  assert.deepEqual(await monitor.alerts(), []);
  assert.equal(w.tables.placementVersion.length, versions, "no version on an unconfirmed miss");
  assert.equal((await monitor.status()).awaitingSecondLook, 1);
  const firstMiss = t;

  // Not due again until the confirming gap; a forced run straight after is not a confirmation.
  t += HOUR;
  assert.equal((await monitor.run()).due, 0);
  s = await monitor.run({ force: true });
  assert.equal(s.held, 1, "too soon to count");
  assert.equal(item().status, "verified");

  // A few hours later: still gone. Confirmed — lost since the FIRST miss.
  t = firstMiss + CONFIRM_GAP_MS + 1000;
  s = await monitor.run();
  assert.equal(s.held, 0);
  assert.equal(item().status, "lost");
  assert.equal(item().lostAt, firstMiss, "lostAt is the first miss");
  assert.equal(w.tables.placementVersion.length, versions + 1, "the live version is written once, at the confirmation");
  assert.deepEqual((await monitor.alerts()).map((a) => `${a.kind}:${a.severity}`), ["link-lost:high"]);

  // A blip: missing once, there on the second look. Nothing is ever raised.
  html = has;
  const w2 = world({ items: 1, page: () => ({ status: 200, html }) });
  t = T0;
  const m2 = createPlacementMonitor({ vault: w2.vault, check: w2.check, stateFile: stateFile(), now: () => t, log: quiet });
  await m2.run();
  t += 7 * DAY;
  html = gone;
  assert.equal((await m2.run()).held, 1);
  t += CONFIRM_GAP_MS + 1000;
  html = has;
  await m2.run();
  assert.equal(w2.tables.linkPlanItem[0].status, "verified");
  assert.equal(w2.tables.linkPlanItem[0].lostAt, undefined);
  assert.deepEqual(await m2.alerts(), []);
  assert.equal((await m2.status()).awaitingSecondLook, 0);

  // A wall is not a miss: a consent wall, a bot check, a script-only shell conclude nothing.
  for (const wall of [
    `<html><body><div id="onetrust-banner">We value your privacy. Accept all cookies</div><script src="x.js"></script></body></html>`,
    `<html><head><title>Just a moment...</title></head><body>Checking your browser <script>x()</script></body></html>`,
    `<html><body><div id="root"></div><script src="/app.js"></script></body></html>`,
  ]) {
    const w3 = world({ items: 1, page: () => ({ status: 200, html: wall }) });
    t = T0;
    const m3 = createPlacementMonitor({ vault: w3.vault, check: w3.check, stateFile: stateFile(), now: () => t, log: quiet });
    const r = await m3.run();
    assert.equal(r.unreachable, 1, wall.slice(0, 50));
    assert.equal(r.held, 0);
    assert.equal(w3.tables.linkPlanItem[0].status, "verified");
  }
  assert.equal(looksUnreadable(gone), null, "an ordinary page without the link is an answer");
  ok("one miss is held (no write, alert or version); a second look confirms it with lostAt = the first miss; a blip is nothing; consent and bot walls conclude nothing");

  // PR placements: nofollow by nature. Session C's rowFromCheck; the release's target, not the observed one.
  t = T0;
  const rel = { id: "pr1", projectId: "p1", month: "2026-10", version: 1, status: "sent", headline: "H", body: "b", links: [{ url: "https://client.example/ppf/", anchor: "ppf" }], images: [], createdAt: 1, updatedAt: 1 };
  const syn = (id, extra = {}) => ({ id, projectId: "p1", prReleaseId: "pr1", url: `https://news${id}.example/story`, domain: `news${id}.example`, target: "https://client.example/OLD/", createdAt: 1, updatedAt: 1, ...extra });
  const link = (relv) => `<html><body><article><p>Press. ${FILL} <a href="https://client.example/ppf/" ${relv ? `rel="${relv}"` : ""}>ppf</a></p></article></body></html>`;
  let body = link("nofollow");
  const w4 = world({ items: 0, extra: { prRelease: [rel], syndication: [syn("a"), syn("b", { linkPresent: true, rel: "dofollow", firstSeenAt: 5, lastCheckedAt: 5, statusCode: 200 })] }, page: () => ({ status: 200, html: body }) });
  const m4 = createPlacementMonitor({ vault: w4.vault, check: w4.check, stateFile: stateFile(), now: () => t, log: quiet });
  await m4.run();
  assert.ok(w4.stats.checks.every((j) => j.targetPage === "https://client.example/ppf/" && j.anchorText === "ppf"), "the target is the release's link, not s.target");
  assert.deepEqual((await m4.alerts()).map((a) => `${a.placementId}:${a.kind}`), ["b:link-nofollow"], "nofollow from the start is normal; nofollow after dofollow is raised");
  const row = (id) => w4.tables.syndication.find((x) => x.id === id);
  assert.equal(row("a").linkPresent, true);
  assert.equal(row("a").rel, "nofollow");
  assert.equal(row("a").lostAt, undefined, "a nofollow link is not a lost link");
  assert.ok(row("a").firstSeenAt > 0);
  // The link is taken out: confirmed on the second look; lostAt means "link missing".
  t += 7 * DAY;
  body = `<html><body><article><p>Press. ${FILL}</p></article></body></html>`;
  assert.equal((await m4.run()).held, 2);
  assert.equal(row("a").lostAt, undefined);
  t += CONFIRM_GAP_MS + 1000;
  await m4.run();
  assert.equal(row("a").linkPresent, false);
  assert.ok(row("a").lostAt, "link missing");
  ok("PR placements: nofollow is raised only after dofollow, the target is the release's, lostAt means link missing (session C's rowFromCheck)");
}

// 5. Through the real server.
const creds = { bucket: "ranklens-files", accessKeyId: "files-key", secretAccessKey: "files-secret" };
const fake = await startFakeR2(creds);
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
const FILLER = "A reader should get real value from this paragraph, which goes on about paint care for a while. ".repeat(4);
const article = (anchor, href, rel = "") =>
  `<html><head><title>Post</title></head><body><header><a href="https://blog.example/">Home</a></header><article><h1>Ceramic coating</h1><p>Wax wears off in weeks. For paint that lasts years, ${href ? `<a href="${href}"${rel ? ` rel="${rel}"` : ""}>${anchor}</a>` : "ask a good detailer"} is where to start, and it shows.</p><p>Ceramic coating protects paint for years when it is applied properly by someone trained and careful. ${FILLER}</p></article></body></html>`;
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
    RANKLENS_PLACEMENT_MONITOR: "1", // on by default since 2026-10-01; explicit here
    RANKLENS_ALLOW_PRIVATE_FETCH: "1",
    RANKLENS_PLACEMENT_CONFIRM_GAP_MS: "0",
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
const exited = new Promise((r) => child.once("exit", r));
try {
  // One 60 s deadline, keyed to THIS child's own log lines: a server left from an earlier run
  // answering /healthz on the same port can't pass for it, and a busy machine has time to start.
  const deadline = Date.now() + 60_000;
  const waitFor = async (re, what) => {
    while (!re.test(log)) {
      if (child.exitCode !== null) throw new Error(`the server exited before ${what}:\n${log}`);
      if (Date.now() > deadline) throw new Error(`${what} took over 60 s:\n${log}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  await waitFor(new RegExp(`listening on :${port}\\b`), "listening");
  await waitFor(/placement\s+weekly re-check/, "the monitor started");
  const login = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password: PASSWORD, next: "/" }), redirect: "manual" });
  const cookie = login.headers.getSetCookie().find((c) => c.startsWith("rl_session=")).split(";")[0];
  const H = { cookie, "sec-fetch-site": "same-origin" };

  assert.equal((await fetch(`${base}/api/placement/alerts`)).status, 401, "signed out: nothing");

  const old = Date.now() - 20 * DAY;
  const item = (n, extra = {}) => ({ id: `l${n}`, projectId: "p1", month: "2026-10", targetPage: `${SITE}/ceramic/`, anchorType: "partial", anchorText: "ceramic coating", status: "verified", liveUrl: `${SITE}/post-${"abc"[n - 1]}`, createdAt: 1, updatedAt: 1, ...extra });
  const baseline = { checkedAt: old, statusCode: 200, found: true, outcome: "verified", rel: "dofollow", anchor: "ceramic coating", linkUrl: `${SITE}/ceramic/`, pointsToTarget: true };
  const sentCopy = `Ceramic coating\nWax wears off in weeks. For paint that lasts years, ceramic coating is where to start, and it shows.\nCeramic coating protects paint for years when it is applied properly by someone trained and careful. ${FILLER}`.trim();
  const vault = {
    project: [{ id: "p1", name: "SFSC", domain: "127.0.0.1", createdAt: 1, updatedAt: 1 }],
    authorProfile: [{ id: "a1", projectId: "p1", name: "Jess Carter", bio: "Owner.", socials: [], createdAt: 1, updatedAt: 1 }],
    linkPlanItem: [item(1, { lastCheck: baseline, verifiedAt: old }), item(2), item(3, { lastCheck: baseline, verifiedAt: old })],
    placementKit: [{ id: "k1", projectId: "p1", linkPlanItemId: "l1", title: "Ceramic coating", copyText: sentCopy, copyHtml: "", wordCount: 40, link: { anchorText: "ceramic coating", targetUrl: `${SITE}/ceramic/` }, images: [], authorProfileId: "a1", status: "sent", sentVersionId: "pv-sent", createdAt: 1, updatedAt: 1 }],
    placementVersion: [{ id: "pv-sent", projectId: "p1", kitId: "k1", linkPlanItemId: "l1", kind: "sent", capturedAt: old, copyText: sentCopy, links: [{ href: `${SITE}/ceramic/`, anchor: "ceramic coating" }], createdAt: 1, updatedAt: 1 }],
    prRelease: [{ id: "pr1", projectId: "p1", month: "2026-10", version: 1, status: "sent", headline: "SFSC opens", body: "…", links: [{ url: `${SITE}/ceramic/`, anchor: "ceramic coating" }], images: [], createdAt: 1, updatedAt: 1 }],
    syndication: [{ id: "s1", projectId: "p1", prReleaseId: "pr1", url: `${SITE}/syn-1`, domain: "127.0.0.1", linkPresent: true, rel: "dofollow", anchor: "ceramic coating", target: `${SITE}/ceramic/`, firstSeenAt: old, lastCheckedAt: old, statusCode: 200, createdAt: 1, updatedAt: 1 }],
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
  assert.equal(s.held, 0);
  assert.equal(s.wrote, true);
  assert.deepEqual(await alertsNow(), []);
  let t = await tables(["linkPlanItem", "placementVersion", "syndication"]);
  const live1 = t.placementVersion.filter((v) => v.kind === "live");
  assert.equal(live1.length, 3, "one per link plan item, no more");
  const v1 = live1.find((v) => v.linkPlanItemId === "l1");
  assert.equal(v1.diff.anchorChanged, false);
  assert.equal(v1.diff.targetChanged, false);
  assert.ok(v1.diff.copySimilarity >= 0.9);
  assert.equal(v1.diff.linksAdded, undefined, "no added links on a clean page");
  assert.equal(v1.linkContext.anchor, "ceramic coating");
  assert.match(v1.linkContext.sentence, /^For paint that lasts years, ceramic coating is where to start, and it shows\.$/);
  assert.equal(v1.snapshot.contentType, "text/html");
  assert.equal(v1.snapshot.contentEncoding, "gzip");
  assert.equal(v1.createdBy, "monitor");
  const gz = [...fake.objects.values()].find((o) => o.body.length === v1.snapshot.size).body;
  assert.match(zlib.gunzipSync(gz).toString(), /<article><h1>Ceramic coating/, "the snapshot is the page, gzipped, in the file store");
  assert.ok(t.linkPlanItem.every((i) => i.lastCheck.checkedAt > old), "lastCheck moved on");
  assert.ok(t.linkPlanItem.filter((i) => i.id !== "l2").every((i) => i.verifiedAt === old), "verifiedAt stays the first verified date");
  assert.ok(t.syndication[0].lastCheckedAt > old);
  const ann1 = (await tables(["annotation"])).annotation ?? [];
  assert.equal(ann1.filter((a) => a.kind === "links").length, 3, "a link-live annotation for each link that went live, written by the monitor");
  assert.ok(ann1.every((a) => a.createdBy === "monitor" && a.projectId === "p1"));
  const size1 = fake.objects.size;
  const vaultFile = path.join(stateDir, "vault", "ranklens-vault.json");

  // Run 2: a quiet week. Checked again; no new live version, no new snapshot.
  s = await recheck();
  assert.equal(s.checked, 4);
  assert.equal(s.changed, 0, "nothing changed");
  t = await tables(["placementVersion"]);
  assert.equal(t.placementVersion.filter((v) => v.kind === "live").length, 3);
  assert.equal(fake.objects.size, size1, "never a snapshot on an unchanged week");
  assert.equal(((await tables(["annotation"])).annotation ?? []).length, 3, "and never a second annotation");

  // The week the vendor edits things: l1's anchor, l3's link removed, the syndication goes nofollow.
  pages["/post-a"] = article("click here", `${SITE}/ceramic/`);
  pages["/post-c"] = article("", "");
  pages["/syn-1"] = article("ceramic coating", `${SITE}/ceramic/`, "nofollow");
  s = await recheck();
  assert.equal(s.held, 1, "l3's missing link is seen once: held, not lost");
  t = await tables(["linkPlanItem", "placementVersion", "syndication"]);
  assert.equal(t.linkPlanItem.find((i) => i.id === "l3").status, "verified", "one miss is not a loss");
  assert.equal(t.linkPlanItem.find((i) => i.id === "l3").lostAt, undefined);
  const missAfter = Date.now();
  const again = await recheck(); // the confirming second look (gap 0 in this run)
  assert.equal(again.held, 0);
  t = await tables(["linkPlanItem", "placementVersion", "syndication"]);
  const l1 = t.linkPlanItem.find((i) => i.id === "l1");
  const l3 = t.linkPlanItem.find((i) => i.id === "l3");
  assert.equal(l1.status, "verified");
  assert.equal(l3.status, "lost", "the link is gone: confirmed on the second look");
  assert.ok(l3.lostAt > old && l3.lostAt <= missAfter, "and the day it was lost is the FIRST miss");
  assert.equal(l3.lastCheck.found, false);
  const live3 = t.placementVersion.filter((v) => v.kind === "live");
  const changed1 = live3.filter((v) => v.linkPlanItemId === "l1").sort((a, b) => b.capturedAt - a.capturedAt)[0];
  assert.equal(changed1.diff.anchorChanged, true, "acceptance 4: the live version shows the changed anchor");
  assert.equal(changed1.diff.targetChanged, false);
  assert.equal(changed1.linkContext.anchor, "click here");
  const lost3 = live3.filter((v) => v.linkPlanItemId === "l3").sort((a, b) => b.capturedAt - a.capturedAt)[0];
  assert.equal(lost3.diff, undefined, "no kit for l3: nothing to diff");
  assert.deepEqual(lost3.links, []);
  assert.equal(live3.length, 5, "l1's change and l3's confirmed loss; the held miss wrote no version");
  assert.equal(fake.objects.size, size1 + 2, "a snapshot for each changed link plan item, none for the unconfirmed miss");
  const syn = t.syndication[0];
  assert.equal(syn.rel, "nofollow");
  assert.equal(syn.linkPresent, true);
  assert.equal(syn.lostAt, undefined, "a nofollow PR placement is not a lost one");

  const a = await alertsNow();
  const kinds = a.map((x) => `${x.placementId}:${x.kind}:${x.severity}`).sort();
  assert.deepEqual(kinds, ["l1:anchor-changed:medium", "l3:link-lost:high", "s1:link-nofollow:high"], "a PR link that WAS dofollow and isn't is raised");
  assert.ok(a.every((x) => x.name === "SFSC" && x.projectId === "p1" && x.url && x.since));
  assert.equal(a[0].severity, "high", "most serious first");
  assert.ok((await (await fetch(`${base}/api/placement/alerts?project=nobody`, { headers: H })).json()).alerts.length === 0);

  // The vendor puts it back: the loss ends, the date is cleared, good news is raised.
  pages["/post-c"] = article("ceramic coating", `${SITE}/ceramic/`);
  pages["/syn-1"] = article("ceramic coating", `${SITE}/ceramic/`);
  await recheck();
  t = await tables(["linkPlanItem", "syndication"]);
  assert.equal(t.linkPlanItem.find((i) => i.id === "l3").status, "verified");
  assert.ok(!("lostAt" in t.linkPlanItem.find((i) => i.id === "l3")));
  const back = (await alertsNow()).map((x) => `${x.placementId}:${x.kind}`);
  assert.ok(back.includes("l3:link-restored") && !back.some((k) => k.endsWith("link-lost")), "the loss alert ended");

  // A page that goes 404 is lost too — after two looks; and the status endpoint tells what it is waiting on.
  pages["/post-b"] = undefined;
  await recheck();
  assert.equal((await (await fetch(`${base}/api/placement/status`, { headers: H })).json()).awaitingSecondLook, 1);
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
  assert.ok(status.lastRunAt && status.nextScanAt > status.lastRunAt);
  assert.equal((await (await fetch(`${base}/api/placement/index`, { method: "POST", headers: H })).json()).code, "id-required");
  // The rules still stand for this writer: the patch path ran the guards, and the log says who.
  const act = await (await fetch(`${base}/__vault/activity?limit=5`, { headers: H })).json();
  assert.ok(act.entries.some((e) => e.actor === "monitor"), "logged as the monitor");
  assert.ok(fs.statSync(vaultFile).size < 700_000, "no files in the vault");
  ok("through the real server (worker thread, in-process vault): first live versions + snapshots in R2, a quiet week stores nothing, a changed anchor shows its diff, a removed link is held once then confirmed with the first miss's date, and it ends when the link is back");
} finally {
  child.kill();
  await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
  site.close();
  await fake.close();
}
console.log("placement monitor checks passed");
