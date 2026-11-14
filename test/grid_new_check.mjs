// Map grid → the green "New" light and the per-row "Scanning 23/81" bars: the rule, the server's reads and writes, the MCP's added fields.
// A REAL server on a throwaway state directory (no DataForSEO key: nothing can spend), seeded scans, a real MCP client. No paid call is made.
// Run: node test/grid_new_check.mjs        (mcp/node_modules installed; .ts files load through tsx's loader as in the other grid checks)
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { gridPoints } from "../src/lib/grid/geometry.ts";
import { NEW_WINDOW_MS, isNewScan } from "../src/lib/grid/seen.ts";
import { placeImportedPoints, validateGridImport } from "../src/lib/grid/import.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const HOUR = 3_600_000;
const DAY = 86_400_000;
const HOME = { lat: 26.1421, lng: -81.7948 };
const now = Date.now();
const P = { id: "p-new", name: "So Fresh Test Detailers", client: "https://sofresh.invalid/", domain: "sofresh.invalid", createdAt: 1, updatedAt: 1, homePoint: { ...HOME, source: "gbp", confirmedAt: 1, cid: "42" } };
const CFG = { size: 5, spacingMiles: 1, zoom: 12 };
const BIZ = [{ key: "42", title: "So Fresh Test Detailers", domain: "sofresh.invalid" }, { key: "9", title: "Rival Detailing", domain: "rival.invalid" }];

/** One finished scan of `kw` that ended `endedAgo` ms ago. */
function seed(store, id, kw, endedAgo, over = {}) {
  const startedAt = now - endedAgo - 60_000;
  store.createScan({ id, client: P.id, keyword: kw, center: HOME, size: CFG.size, spacing: CFG.spacingMiles, zoom: CFG.zoom, device: "desktop", startedAt, cost: 0.015, ...over });
  store.addGridPoints(id, gridPoints(HOME, CFG).map((p) => ({ ...p, rank: 1, top: ["42", "9"] })), BIZ);
  store.finishScan(id, { status: "done", finishedAt: startedAt + 60_000 });
}

// ── the rule (one function for the overview, the MCP and these tests) ──
{
  const t = 1_000_000_000_000;
  assert.equal(isNewScan({ finishedAt: t - HOUR, seenAt: null, now: t }), true, "never opened: new");
  assert.equal(isNewScan({ finishedAt: t - HOUR, seenAt: t - 2 * HOUR, now: t }), true, "finished after he opened it: new");
  assert.equal(isNewScan({ finishedAt: t - 2 * HOUR, seenAt: t - HOUR, now: t }), false, "opened after it finished: not new");
  assert.equal(isNewScan({ finishedAt: t - 2 * HOUR, seenAt: t - 2 * HOUR, now: t }), false, "opened the very moment it finished: not new");
  assert.equal(isNewScan({ finishedAt: t - NEW_WINDOW_MS - 1, seenAt: null, now: t }), false, "older than 7 days is never new, even unopened");
  assert.equal(isNewScan({ finishedAt: t - NEW_WINDOW_MS + 1000, seenAt: null, now: t }), true, "just inside 7 days: new");
  assert.equal(isNewScan({ finishedAt: null, seenAt: null, now: t }), false, "no finished scan: not new");
  ok("the rule: finished after seen → new; seen after → not; older than 7 days → never; nothing finished → not");
}

const srv = await startThrowawayServer({
  password: "new check",
  async beforeStart(stateDir) {
    const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    seed(store, "a1", "fresh one", HOUR); // finished an hour ago, never opened: NEW
    seed(store, "b1", "old one", 8 * DAY); // finished 8 days ago, never opened: not new (older than 7 days)
    seed(store, "c1", "seen before", 2 * HOUR); // finished 2 h ago, opened 3 days ago: NEW
    store.markSeen(P.id, ["seen before"], now - 3 * DAY);
    seed(store, "d1", "seen after", 2 * HOUR); // finished 2 h ago, opened an hour ago: not new
    store.markSeen(P.id, ["seen after"], now - HOUR);
    // An import is never new, however recent.
    const v = validateGridImport({ source: "brightlocal", scannedOn: new Date(now - 3600_000).toISOString().slice(0, 10), keyword: "imported one", size: 5, spacingMiles: 1, points: Array.from({ length: 5 }, () => [1, 2, 3, 4, 5]), averageRank: 3, competitors: [{ name: "Rival Detailing", averageRank: 2 }] });
    assert.ok(v.ok, JSON.stringify(v));
    store.importGridScan({ client: P.id, g: v.value, center: HOME, points: placeImportedPoints(v.value, HOME), importedAt: now - 1000 });
    // Another client's keyword with the same name must not be touched.
    store.close();
  },
});

let client;
async function call(name, args = {}) {
  const res = await client.callTool({ name, arguments: { project: P.id, ...args } });
  const text = res.content?.[0]?.text ?? "";
  assert.ok(!res.isError, `${name} failed: ${text.slice(0, 600)}`);
  return JSON.parse(text);
}
const overview = async () => (await srv.app("GET", `/api/market/grid/overview?client=${P.id}`)).body;
const rowOf = async (kw) => (await overview()).keywords.find((r) => r.keyword === kw);
const seenRows = () => {
  const dbf = new (globalThis.__DatabaseSync)(path.join(srv.stateDir, "market", "market.sqlite"), { readOnly: true });
  const rows = dbf.prepare("SELECT client, keyword, seen_at FROM grid_seen ORDER BY keyword").all();
  dbf.close();
  return rows;
};

async function main() {
  globalThis.__DatabaseSync = (await import("node:sqlite")).DatabaseSync;
  const kw = (q) => ({ id: `${P.id}|${q}`, projectId: P.id, query: q, status: "active", addedAt: 1, location: "Naples, FL" });
  assert.equal((await srv.putVault({ project: [P], trackedKeyword: ["fresh one", "old one", "seen before", "seen after", "first scan", "imported one"].map(kw), serpCheck: [], workItem: [], annotation: [], issue: [], "~tombstones": [] })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = "new check";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "new-check", version: "1" });
  await client.connect(b);

  // Running scans are written once the server is up (a server finding a scan "running" at start-up settles it, as it must after a restart).
  {
    const st = (await openMarketStore(path.join(srv.stateDir, "market", "market.sqlite"))).store;
    // A running scan of "fresh one": 7 of 25 points answered, one of them failed.
    st.createScan({ id: "a2", client: P.id, keyword: "fresh one", center: HOME, size: 5, spacing: 1, zoom: 12, device: "desktop", startedAt: now - 30_000, cost: 0.015 });
    st.addGridPoints("a2", gridPoints(HOME, CFG).slice(0, 7).map((p, i) => ({ ...p, rank: 2, top: ["9", "42"], ...(i === 0 ? { suspect: "thin" } : {}) })), BIZ);
    // A keyword whose FIRST scan is running (no finished scan, so no overview row): 3 of 25.
    st.createScan({ id: "e1", client: P.id, keyword: "first scan", center: HOME, size: 5, spacing: 1, zoom: 12, device: "desktop", startedAt: now - 10_000, cost: 0.015 });
    st.addGridPoints("e1", gridPoints(HOME, CFG).slice(0, 3).map((p) => ({ ...p, rank: 1, top: ["42"] })), BIZ);
    st.close();
  }

  // ── the overview says which rows are New ──
  let o = await overview();
  const by = (k) => o.keywords.find((r) => r.keyword === k);
  assert.equal(by("fresh one").isNew, true, "finished an hour ago, never opened");
  assert.equal(by("old one").isNew, false, "finished 8 days ago: older than 7 days is never new");
  assert.equal(by("seen before").isNew, true, "finished after it was last opened");
  assert.equal(by("seen after").isNew, false, "opened after it finished");
  assert.equal(by("imported one").isNew, false, "an imported scan is never new");
  assert.ok(Math.abs(by("fresh one").finishedAt - (now - HOUR)) < 5000, `the row says when the newest scan finished ${JSON.stringify(by("fresh one"), (k, v) => (k === "cells" ? undefined : v))} ${now - HOUR}`);
  assert.equal(by("old one").seenAt, null);
  assert.ok(by("seen before").seenAt < now - 2 * DAY);
  assert.ok(!by("first scan"), "a keyword with only a running scan has no overview row (the app draws one from the running list)");
  ok("overview: New = finished after opened, within 7 days; 8-day-old, opened-after and imported rows are not New; finishedAt and seenAt are there");

  // ── the one read of every running scan ──
  const run = (await srv.app("GET", `/api/market/grid/running?client=${P.id}`)).body;
  assert.equal(run.ok, true);
  assert.deepEqual(run.running.map((r) => r.keyword).sort(), ["first scan", "fresh one"]);
  const r1 = run.running.find((r) => r.keyword === "fresh one");
  assert.deepEqual([r1.answered, r1.failed, r1.total, r1.scanId], [7, 1, 25, "a2"], "points answered (of which failed) of the grid's points");
  assert.ok(Math.abs(r1.startedAt - (now - 30_000)) < 5000);
  assert.equal(run.running.find((r) => r.keyword === "first scan").answered, 3);
  assert.notEqual((await srv.app("GET", `/api/market/grid/running?client=other-client`)).status, 200, "a client that isn't there has no list");
  ok("running read: one request lists every running scan of the client with answered / failed / total / startedAt (no points read)");

  // ── MCP: new fields, and a read never marks anything seen ──
  const before = seenRows();
  const g = await call("grid_results", { keyword: "fresh one" });
  assert.equal(g.isNew, true);
  assert.ok(Math.abs(Date.parse(g.finishedAt) - (now - HOUR)) < 5000, "finishedAt is the newest scan's finish time");
  assert.deepEqual(Object.keys(g.scanning).filter((k) => !k.endsWith("Local")).sort(), ["answered", "startedAt", "total"]); // (the MCP adds a *Local twin beside every time)
  assert.deepEqual([g.scanning.answered, g.scanning.total], [7, 25]);
  assert.ok(Math.abs(Date.parse(g.scanning.startedAt) - (now - 30_000)) < 5000);
  for (const old of ["scannedAt", "status", "grid", "settings", "you", "changeSinceLastScan", "map", "mapKey", "whoOwnsTheMap", "history", "newerScanRunning"]) assert.ok(old in g, `the existing field ${old} is still there`);
  assert.equal(g.newerScanRunning.length, 1, "the existing newerScanRunning list is unchanged");
  const gOld = await call("grid_results", { keyword: "old one" });
  assert.deepEqual([gOld.isNew, gOld.scanning], [false, null], "an 8-day-old scan: not new; nothing running: scanning is null");
  const gSeen = await call("grid_results", { keyword: "seen after" });
  assert.equal(gSeen.isNew, false);
  const gImp = await call("grid_results", { keyword: "imported one" });
  assert.equal(gImp.isNew, false);
  // a date asked for an older scan does not change what is new: it is about the keyword's newest scan
  const gDate = await call("grid_results", { keyword: "seen before", date: new Date(now - 5 * DAY).toISOString().slice(0, 10) });
  assert.equal(gDate.isNew, true);
  // the no-finished-scan branch keeps its `scanning` list (each item now also says answered, total, startedAt)
  const gFirst = await call("grid_results", { keyword: "first scan" });
  assert.equal(gFirst.found, false);
  assert.equal(gFirst.isNew, false);
  assert.equal(gFirst.finishedAt, null);
  assert.ok(Array.isArray(gFirst.scanning) && gFirst.scanning[0].pointsAnswered === 3 && gFirst.scanning[0].answered === 3 && gFirst.scanning[0].total === 25 && gFirst.scanning[0].startedAt, "an existing field kept, three added");
  await call("grid_competitors", { keyword: "fresh one" });
  await call("grid_results", { keyword: "fresh one" });
  assert.deepEqual(seenRows(), before, "reading through the MCP wrote nothing: no keyword was marked seen");
  o = await overview();
  assert.equal(o.keywords.find((r) => r.keyword === "fresh one").isNew, true, "and the light is still on after all those reads");
  const desc = (await client.listTools()).tools.find((t) => t.name === "grid_results").description;
  assert.ok(/isNew/.test(desc) && /never marks anything seen/.test(desc), "the tool description says what isNew means");
  ok("MCP grid_results: isNew, finishedAt, scanning added; existing fields untouched; reads (even repeated, plus grid_competitors) mark nothing seen");

  // ── the app marks seen; the MCP cannot ──
  const viaMcp = await fetch(`${srv.base}/api/market/grid/seen?client=${P.id}&keywords=fresh%20one`, { method: "POST", headers: { cookie: srv.cookie, "sec-fetch-site": "same-origin", "x-ranklens-source": "claude-mcp" } });
  assert.equal(viaMcp.status, 403, "a request labelled as the MCP's is refused");
  assert.deepEqual(seenRows(), before);
  assert.equal((await srv.app("POST", `/api/market/grid/seen?client=${P.id}`)).status, 400, "no keywords and no all=1 is refused");
  const mark = await srv.app("POST", `/api/market/grid/seen?client=${P.id}&keywords=${encodeURIComponent("Fresh  One")}`);
  assert.deepEqual([mark.status, mark.body.marked], [200, 1]);
  assert.equal((await rowOf("fresh one")).isNew, false, "opened: the light goes out (the keyword is matched the way the rest of RankLens matches it)");
  assert.equal((await rowOf("seen before")).isNew, true, "another keyword is untouched");
  assert.equal((await call("grid_results", { keyword: "fresh one" })).isNew, false, "the MCP sees it too");
  const rows = seenRows();
  assert.equal(rows.find((r) => r.keyword === "fresh one").client, P.id, "kept per client and keyword, on the server");
  ok("the app marks a keyword seen (per client + keyword, matched case/space-insensitively); the MCP is refused and sees the change");

  // ── a scan that finishes AFTER he opened it is New again ──
  const st = (await openMarketStore(path.join(srv.stateDir, "market", "market.sqlite"))).store;
  await new Promise((r) => setTimeout(r, 30));
  seed(st, "a3", "fresh one", -1000, {}); // ends a second from now: after the moment he opened it
  st.close();
  const r3 = await rowOf("fresh one");
  assert.equal(r3.isNew, true, "a newer scan finished after he opened the keyword: New again");
  assert.equal(r3.scanId, "a3");
  ok("a scan finishing after the keyword was opened lights it again");

  // ── mark all seen ──
  await new Promise((r) => setTimeout(r, 1200)); // (the seeded scan above "finishes" a second ahead: let that moment pass)
  const all = await srv.app("POST", `/api/market/grid/seen?client=${P.id}&all=1`);
  assert.equal(all.status, 200);
  o = await overview();
  assert.equal(o.keywords.filter((r) => r.isNew).length, 0, "Mark all seen: no row is New");
  // finishing clock: a seen time never moves back
  const stamp = seenRows().find((r) => r.keyword === "seen before").seen_at;
  const st2 = (await openMarketStore(path.join(srv.stateDir, "market", "market.sqlite"))).store;
  st2.markSeen(P.id, ["seen before"], now - 10 * DAY);
  assert.equal(st2.seenOf(P.id)["seen before"], stamp, "a seen time never moves back");
  st2.close();
  ok("Mark all seen puts every light out; a seen time never moves backwards");
}

let failed = false;
try {
  await main();
  console.log("grid_new_check: ok");
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await srv.stop();
  process.exit(failed ? 1 : 0);
}
