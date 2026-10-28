// Map grid scans SET ASIDE (never deleted): the store, the routes, the MCP, the Change Log and every reader that must leave a set-aside scan out.
// A REAL server on a throwaway state directory (no DataForSEO key: nothing can spend), seeded scans, a real MCP client. No paid call is made.
// Run: node test/grid_aside_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { marketSnapshot } from "../server/snapshotData.mjs";
import { gridPoints } from "../src/lib/grid/geometry.ts";
import { placeImportedPoints, validateGridImport } from "../src/lib/grid/import.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const HOME = { lat: 26.1421, lng: -81.7948 };
const now = Date.now();
const P = { id: "p-aside", name: "So Fresh Test Detailers", client: "https://sofresh.invalid/", domain: "sofresh.invalid", createdAt: 1, updatedAt: 1, homePoint: { ...HOME, source: "gbp", confirmedAt: 1, cid: "42" } };
const CFG = { size: 5, spacingMiles: 1, zoom: 12 };

/** One finished scan of "auto detailing": the shop is #1 on the east side when `better`, #3 there when not. */
function seed(store, id, at, better, over = {}) {
  store.createScan({ id, client: P.id, keyword: "auto detailing", center: HOME, size: CFG.size, spacing: CFG.spacingMiles, zoom: CFG.zoom, device: "desktop", startedAt: at, cost: 0.015, ...over });
  const pts = gridPoints(HOME, { ...CFG, size: over.size ?? CFG.size }).map((p) => {
    const east = p.col >= 3;
    const top = [...(east && !better ? ["9", "5", "42"] : east ? ["42", "9", "5"] : ["5", "42", "9"]), "70", "71"];
    return { ...p, rank: top.indexOf("42") + 1, top };
  });
  store.addGridPoints(id, pts, [{ key: "42", title: "So Fresh Test Detailers", domain: "sofresh.invalid" }, { key: "9", title: "Rival Detailing", domain: "rival.invalid" }, { key: "5", title: "Garage Guy", domain: null }]);
  store.finishScan(id, { status: "done", finishedAt: at + 60_000 });
}

const srv = await startThrowawayServer({
  password: "aside check",
  async beforeStart(stateDir) {
    const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    seed(store, "gs_1", now - 20 * DAY, false);
    seed(store, "gs_2", now - 10 * DAY, true); // the one that will be set aside
    seed(store, "gs_3", now - 2 * DAY, true);
    // An imported scan of "auto detailing" (a different family).
    const v = validateGridImport({ source: "brightlocal", scannedOn: new Date(now - 5 * DAY).toISOString().slice(0, 10), keyword: "auto detailing", size: 5, spacingMiles: 1, points: Array.from({ length: 5 }, () => [1, 2, 3, 4, 5]), averageRank: 3, competitors: [{ name: "Rival Detailing", averageRank: 2 }] });
    assert.ok(v.ok, JSON.stringify(v));
    store.importGridScan({ client: P.id, g: v.value, center: HOME, points: placeImportedPoints(v.value, HOME), importedAt: now });
    store.close();
  },
});
let client;
async function call(name, args = {}, { expectError = false } = {}) {
  const res = await client.callTool({ name, arguments: { project: P.id, ...args } });
  const text = res.content?.[0]?.text ?? "";
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 300)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 600)}`);
  return body;
}
const scans = async (extra = "") => (await srv.app("GET", `/api/market/grid/scans?client=${P.id}&keyword=auto%20detailing${extra}`)).body;
const aside = (id, on, reason) => srv.app("POST", `/api/market/grid/aside?client=${P.id}&id=${id}&aside=${on ? 1 : 0}${reason ? `&reason=${encodeURIComponent(reason)}` : ""}`);

async function main() {
  const kw = { id: `${P.id}|auto detailing`, projectId: P.id, query: "auto detailing", status: "active", addedAt: 1, location: "Naples, FL" };
  assert.equal((await srv.putVault({ project: [P], trackedKeyword: [kw], serpCheck: [], workItem: [], annotation: [], issue: [], "~tombstones": [] })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = "aside check";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "aside-check", version: "1" });
  await client.connect(b);

  // Before: three RankLens scans and one import, newest first, gs_3's "scan before" is gs_2.
  let l = await scans();
  assert.deepEqual(l.scans.map((s) => s.id).slice(0, 2), ["gs_3", l.scans[1].id]);
  assert.equal(l.scans.length, 4);
  assert.equal(l.scans.find((s) => s.id === "gs_3").previousId, "gs_2");
  assert.equal(l.setAsideCount, 0);

  // Set aside: with a reason, never a delete.
  const r = await aside("gs_2", true, "a test scan with the wrong grid");
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.changed, r.body.aside, r.body.scan.setAside.reason, r.body.scan.setAside.by, r.body.setAsideCount], [true, true, "a test scan with the wrong grid", "you", 1]);
  l = await scans();
  assert.ok(!l.scans.some((s) => s.id === "gs_2"), "hidden from the default list");
  assert.equal(l.setAsideCount, 1, "and says how many are left out");
  assert.equal(l.scans.find((s) => s.id === "gs_3").previousId, "gs_1", "a scan set aside is never 'the scan before'");
  const all = await scans("&includeSetAside=1");
  assert.equal(all.scans.length, 4, "includeSetAside lists it again");
  assert.equal(all.scans.find((s) => s.id === "gs_2").setAside.reason, "a test scan with the wrong grid");
  assert.equal(all.scans.find((s) => s.id === "gs_3").previousId, "gs_1", "even when listed, the change skips it");
  assert.equal((await srv.app("GET", `/api/market/grid/scan?client=${P.id}&id=gs_3`)).body.previous.scan.id, "gs_1", "the one-scan read agrees");
  const one = await srv.app("GET", `/api/market/grid/scan?client=${P.id}&id=gs_2`);
  assert.equal(one.status, 200, "a set-aside scan can still be opened by id");
  assert.equal(one.body.points.length, 25, "its points are all still there");
  ok("set aside: kept with its reason, hidden from the list, never the scan before, still openable, listed again with includeSetAside");

  // Nothing is deleted: read the file itself.
  const raw = (await import("node:sqlite")).DatabaseSync;
  const dbf = new raw(path.join(srv.stateDir, "market", "market.sqlite"), { readOnly: true });
  assert.equal(dbf.prepare("SELECT COUNT(*) n FROM grid_scan WHERE client = ?").get(P.id).n, 4, "every scan is still a row");
  assert.equal(dbf.prepare("SELECT COUNT(*) n FROM grid_point WHERE scan_id = 'gs_2'").get().n, 25, "every point of the set-aside scan is still stored");
  assert.equal(dbf.prepare("SELECT COUNT(*) n FROM grid_biz WHERE scan_id = 'gs_2'").get().n, 3, "and its businesses");
  dbf.close();
  ok("nothing deleted: the scan, its 25 points and its businesses are still in the store");

  // The other readers leave it out.
  const kws = (await srv.app("GET", `/api/market/grid/keywords?client=${P.id}`)).body.keywords.find((k) => k.keyword === "auto detailing");
  assert.equal(kws.scans, 2, "the keyword list counts the two that count (gs_1, gs_3), not the one set aside");
  assert.equal(kws.setAside, 1);
  const mcp = await call("grid_results", { keyword: "auto detailing", source: "ranklens" });
  assert.equal(mcp.setAsideLeftOut, 1, "grid_results says how many were left out");
  assert.match(mcp.setAsideNote, /includeSetAside: true/);
  assert.ok(!mcp.history.some((h) => h.at && new Date(h.at).getTime() === now - 10 * DAY), "and the history does not list it");
  assert.equal(mcp.history.length, 3 - 1, "two RankLens scans in the history");
  const mcpAll = await call("grid_results", { keyword: "auto detailing", source: "ranklens", includeSetAside: true });
  assert.equal(mcpAll.history.length, 3);
  assert.equal(mcpAll.history.filter((h) => h.setAside).length, 1);
  assert.equal(mcpAll.setAsideLeftOut, undefined, "nothing left out when asked for");
  const comp = await call("grid_competitors", { keyword: "auto detailing", source: "ranklens" });
  assert.equal(comp.setAsideLeftOut, 1);
  ok("the Map grid's keyword list and the MCP reads leave it out and say so; includeSetAside brings it into the read");

  // Share-of-market style snapshot and onboarding readiness read the same store: they never see it.
  const store = (await openMarketStore(path.join(srv.stateDir, "market", "market.sqlite"))).store;
  try {
    assert.equal(store.scansOf(P.id).length, 3, "three scans count");
    assert.equal(store.scansOf(P.id, { includeSetAside: true }).length, 4, "four with the one set aside");
    // The share-of-market / report snapshot picks each keyword's scan for the day from the same list: with gs_3 (the newest) set aside it takes gs_1.
    const spec = { kind: "now", day: new Date(now).toISOString().slice(0, 10) };
    const picked = () => marketSnapshot(store, P, spec).mapGrid.scans.find((x) => x.keyword === "auto detailing")?.scanId;
    assert.equal(picked(), "gs_3", "the newest scan on the day");
    store.setScanAside(P.id, "gs_3", true, { by: "you" });
    assert.notEqual(picked(), "gs_3", "the snapshot never picks a set-aside scan (it falls back to the newest one that counts: the import)");
    assert.match(picked(), /^gi_brightlocal_/);
    store.setScanAside(P.id, "gs_3", false);
    const scansSeen = store.scanKeywords(P.id).find((k) => k.keyword === "auto detailing");
    assert.equal(scansSeen.scans, 2);
    // Setting aside the other two RankLens scans leaves the keyword with only its import: onboarding counts 0 RankLens scans.
    store.setScanAside(P.id, "gs_1", true, { by: "you" });
    store.setScanAside(P.id, "gs_3", true, { by: "you" });
    const k = store.scanKeywords(P.id).find((x) => x.keyword === "auto detailing");
    assert.deepEqual([k.scans, k.setAside], [0, 3]);
    store.setScanAside(P.id, "gs_1", false);
    store.setScanAside(P.id, "gs_3", false);
    store.setScanAside(P.id, "gs_2", false);
  } finally {
    store.close();
  }
  ok("snapshots, onboarding and every store reader skip it by default");

  // Bring back: it counts again, and it is the scan before gs_3 once more.
  const back = await aside("gs_2", false);
  assert.equal(back.status, 200);
  l = await scans();
  assert.ok(l.scans.some((s) => s.id === "gs_2" && !s.setAside), "it is back in the default list");
  assert.equal(l.setAsideCount, 0);
  assert.equal(l.scans.find((s) => s.id === "gs_3").previousId, "gs_2");
  assert.equal((await aside("gs_2", false)).body.changed, false, "bringing back what is not set aside changes nothing");
  ok("bring back: counts again, back in the list, the scan before again");

  // Refusals. (A scan that is running when the server starts is failed by the restart rule, so this one is made once the server is up.)
  const stRun = (await openMarketStore(path.join(srv.stateDir, "market", "market.sqlite"))).store;
  stRun.createScan({ id: "gs_run", client: P.id, keyword: "ppf", center: HOME, size: 5, spacing: 1, zoom: 12, device: "desktop", startedAt: Date.now() - 60_000, cost: 0.015 });
  stRun.close();
  assert.equal((await aside("gs_run", true)).status, 409, "a running scan cannot be set aside");
  assert.equal((await aside("nope", true)).status, 404);
  assert.equal((await srv.app("POST", `/api/market/grid/aside?client=${P.id}&id=gs_1&aside=1`)).status, 200);
  assert.equal((await aside("gs_1", false)).status, 200);
  ok("a running scan and an unknown scan are refused");

  // A re-import of a set-aside imported scan leaves it set aside.
  const imp = (await scans()).scans.find((s) => s.imported);
  assert.equal((await aside(imp.id, true, "the PDF was the wrong month")).status, 200);
  const st = (await openMarketStore(path.join(srv.stateDir, "market", "market.sqlite"))).store;
  try {
    const v = validateGridImport({ source: "brightlocal", scannedOn: new Date(imp.startedAt).toISOString().slice(0, 10), keyword: "auto detailing", size: 5, spacingMiles: 1, points: Array.from({ length: 5 }, () => [2, 2, 2, 2, 2]), averageRank: 2 });
    st.importGridScan({ client: P.id, g: v.value, center: HOME, points: placeImportedPoints(v.value, HOME), importedAt: now });
    assert.ok(st.scanById(P.id, imp.id).setAside, "still set aside after a re-import: only a person brings it back");
  } finally {
    st.close();
  }
  assert.equal((await aside(imp.id, false)).status, 200);
  ok("a re-import of a set-aside scan keeps it set aside");

  // The MCP tool (Claude's hands): dry run changes nothing, then it does, logged as Claude's.
  const tools = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(tools.includes("set_grid_scan_aside"));
  const dry = await call("set_grid_scan_aside", { scanId: "gs_1", aside: true, dryRun: true });
  assert.equal(dry.wrote, false);
  assert.equal((await scans()).setAsideCount, 0);
  const done = await call("set_grid_scan_aside", { scanId: "gs_1", aside: true, reason: "owner asked: test scan" });
  assert.deepEqual([done.wrote, done.aside, done.scan.setAside.by, done.scan.setAside.reason, done.setAsideForThisKeyword], [true, true, "claude", "owner asked: test scan", 1]);
  await call("set_grid_scan_aside", { scanId: "gs_run", aside: true }, { expectError: true });
  ok("set_grid_scan_aside: a dry run changes nothing, the real call sets it aside as Claude, a running scan is refused");

  // The Change Log: every set-aside and bring-back is an entry (the scan itself stays listed, marked).
  const log = (await srv.app("GET", `/api/learn/changelog?client=${P.id}&results=0&limit=200`)).body;
  const entries = log.entries ?? log.items ?? [];
  const asides = entries.filter((e) => e.source === "market-scan-aside");
  assert.ok(asides.length >= 6, `the log has the set-asides and bring-backs (${asides.length})`);
  const claudeOne = asides.find((e) => e.who === "claude");
  assert.ok(claudeOne && /Set aside a map grid scan: auto detailing/.test(claudeOne.title) && /owner asked: test scan/.test(claudeOne.detail), "Claude's set-aside is logged with its reason");
  assert.ok(asides.some((e) => e.who === "you" && /Brought back/.test(e.title)));
  const scanEntry = entries.find((e) => e.id === "scan|gs_1");
  assert.ok(scanEntry && /set aside/.test(scanEntry.detail), "the scan stays in the Log, marked as set aside");
  ok("the Change Log records each set-aside and bring-back (you / Claude) and keeps the scan listed, marked");

  // Different zoom is a different grid: never 'the scan before'.
  const st2 = (await openMarketStore(path.join(srv.stateDir, "market", "market.sqlite"))).store;
  seed(st2, "gs_z", now - DAY, true, { zoom: 10 });
  st2.close();
  const z = (await scans()).scans.find((s) => s.id === "gs_z");
  assert.equal(z.previousId, undefined, "a scan at another zoom is not compared with the one before it");
  ok("a scan at another zoom has no 'scan before' (the server's change since the last scan compares one grid only)");
}

let failed = false;
try {
  await main();
  console.log("grid_aside_check: ok");
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await srv.stop();
  process.exit(failed ? 1 : 0);
}
