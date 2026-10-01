// Alerts (server/gscAlerts.mjs, GET /api/gsc/alerts): the thresholds, and the
// fleet build on a real store — including that a half-backfilled client never
// reads as a surge.
// Run: node test/gsc_alerts_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openGscStore, toDay } from "../server/gscStore.mjs";
import { alertsFor, alertWindows, createGscAlerts } from "../server/gscAlerts.mjs";
import { createGscApi } from "../server/gscApi.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const base = (clicks, impressions) => ({ clicks, impressions });

// 1. Thresholds.
{
  const none = { recentQueries: [], baseQueries: [], recentPages: [], basePages: [] };
  const kinds = (d) => alertsFor({ name: "x", ...none, ...d }).map((a) => `${a.kind}:${a.severity}`);
  assert.deepEqual(kinds({ recent: base(100, 5000), base: base(400, 20000) }), [], "flat");
  assert.deepEqual(kinds({ recent: base(65, 5000), base: base(400, 20000) }), ["traffic-drop:medium"], "-35%");
  assert.deepEqual(kinds({ recent: base(40, 5000), base: base(400, 20000) }), ["traffic-drop:high"], "-60%");
  assert.deepEqual(kinds({ recent: base(140, 5000), base: base(400, 20000) }), ["traffic-up:good"], "+40%");
  assert.deepEqual(kinds({ recent: base(3, 50), base: base(40, 400) }), [], "too small to mean anything");
  assert.deepEqual(kinds({ recent: base(100, 2000), base: base(400, 20000) }), ["impressions-drop:medium"]);

  const a = alertsFor({
    name: "x",
    recent: base(100, 5000),
    base: base(400, 20000),
    baseQueries: [
      { query: "ceramic coating", clicks: 60, impressions: 900, position: 3.2 },
      { query: "ppf near me", clicks: 12, impressions: 300, position: 6 },
      { query: "steady", clicks: 30, impressions: 500, position: 4 },
      { query: "deep", clicks: 30, impressions: 500, position: 14 }, // not top 10: ignored
      { query: "rare", clicks: 3, impressions: 40, position: 2 }, // too few clicks: ignored
    ],
    recentQueries: [
      { query: "ppf near me", clicks: 1, impressions: 80, position: 13.4 },
      { query: "steady", clicks: 8, impressions: 120, position: 5 },
    ],
    basePages: [
      { page: "https://x.example/ceramic/", clicks: 160 },
      { page: "https://x.example/ppf/", clicks: 40 },
      { page: "https://x.example/tiny/", clicks: 12 },
    ],
    recentPages: [
      { page: "https://x.example/ceramic/", clicks: 12 },
      { page: "https://x.example/ppf/", clicks: 9 },
    ],
  });
  const kw = a.find((x) => x.kind === "keywords-lost");
  assert.equal(kw.severity, "high", "a 60-click keyword gone is high");
  assert.deepEqual(kw.items.map((k) => [k.query, k.now]), [["ceramic coating", null], ["ppf near me", 13.4]]);
  const pg = a.find((x) => x.kind === "pages-drop");
  assert.deepEqual(pg.items.map((p) => p.page), ["https://x.example/ceramic/"], "the /ppf/ page held above half");
  assert.match(pg.detail, /\/ceramic\/ 40 → 12\/wk/);
  ok("thresholds: drops, a win, too-small ignored, slipped top-10 keywords, pages at half");
}

// 2. The fleet build on a real store.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gsc-alerts-"));
  const { store } = await openGscStore(path.join(dir, "gsc.sqlite"));
  const NOW = Date.parse("2026-09-29T12:00:00Z");
  const w = alertWindows(NOW);
  const end = toDay(w.recent.end);
  const from = end - 60;
  const fill = (site, clicksFor, { firstDay = from, lastDay = end + 3, slip = false } = {}) => {
    const total = [];
    const page = [];
    const query = [];
    for (let d = firstDay; d <= lastDay; d++) {
      const c = clicksFor(d);
      total.push({ day: d, keys: [], clicks: c, impressions: c * 30, position: 5 });
      page.push({ day: d, keys: [`${site}p/`], clicks: c, impressions: c * 30, position: 5 });
      query.push({ day: d, keys: ["main keyword"], clicks: Math.round(c / 2), impressions: c * 10, position: slip && d > end - 7 ? 12 : 3 });
    }
    // As the fetcher stores them: the last FINAL_AFTER_DAYS days are never final.
    const today = Math.floor(NOW / 86_400_000);
    store.replaceDays(site, firstDay, lastDay, { total, page, query }, (d) => d <= today - 4);
    store.setTracked(site, true);
  };
  fill("https://drop.example/", (d) => (d > end - 7 ? 4 : 10), { slip: true });
  fill("https://steady.example/", () => 10);
  fill("https://half.example/", (d) => (d > end - 7 ? 10 : 1), { firstDay: end - 10 }); // baseline not stored yet
  fill("https://stale.example/", () => 10, { lastDay: end - 6 });
  const clients = [
    { clientId: "drop", projectId: "p-drop", name: "Drop Co", gscProperty: "https://drop.example/" },
    { clientId: "steady", projectId: "p-steady", name: "Steady Co", gscProperty: "https://steady.example/" },
    { clientId: "half", projectId: "p-half", name: "Half Co", gscProperty: "https://half.example/" },
    { clientId: "stale", projectId: "p-stale", name: "Stale Co", gscProperty: "https://stale.example/" },
    { clientId: "broken", projectId: "p-broken", name: "Broken Co", gscProperty: "https://broken.example/" },
    { clientId: "none", projectId: "p-none", name: "No Property", gscProperty: null },
  ];
  store.setTracked("https://broken.example/", true);
  const ingest = { status: () => ({ running: false, sites: { "https://broken.example/": { lastError: "User does not have sufficient permission", running: false } } }) };
  const read = async (fn, ...args) => store[fn](...args);
  const al = createGscAlerts({ store, read, getClients: async () => clients, ingest, now: () => NOW });
  const r = await al.all();
  const by = (name) => r.alerts.filter((a) => a.name === name).map((a) => a.kind).sort();
  assert.deepEqual(by("Drop Co"), ["impressions-drop", "keywords-lost", "pages-drop", "traffic-drop"]);
  assert.deepEqual(by("Steady Co"), []);
  assert.deepEqual(by("Half Co"), [], "a half-stored baseline makes no alert (it would read as a surge)");
  assert.ok(by("Stale Co").includes("sync-stale"), "no new data for a week");
  assert.deepEqual(by("Broken Co"), ["sync-failing"]);
  assert.equal(r.alerts[0].severity, "high", "worst first");
  assert.equal(r.alerts.find((a) => a.kind === "traffic-drop").projectId, "p-drop");

  // Cached: a second call makes no reads.
  let reads = 0;
  const counted = createGscAlerts({ store, read: async (...a) => (reads++, read(...a)), getClients: async () => clients, ingest, now: () => NOW });
  await counted.all();
  const first = reads;
  await counted.all();
  assert.equal(reads, first, "cached");
  await counted.all({ fresh: true });
  assert.ok(reads > first, "fresh rebuilds");

  // Over the route, filtered to one client.
  const api = createGscApi({ store, ingest, now: () => NOW, getClients: async () => clients, sendJson: (res, code, body) => Object.assign(res, { code, body }) });
  const res = {};
  await api.handle({ method: "GET" }, res, new URL("http://x/api/gsc/alerts?client=Drop%20Co"));
  assert.equal(res.code, 200);
  assert.ok(res.body.alerts.length >= 3 && res.body.alerts.every((a) => a.clientId === "drop"));
  const res2 = {};
  await api.handle({ method: "GET" }, res2, new URL("http://x/api/gsc/alerts?client=nobody"));
  assert.equal(res2.code, 404);
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
  ok("fleet: the dropped client flagged four ways, steady quiet, half-backfilled skipped, stale and failing syncs flagged; cached; route filters");
}

console.log("gsc_alerts_check: passed");
