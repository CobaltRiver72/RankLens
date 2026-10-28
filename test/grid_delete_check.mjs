// The map grid's DELETE (the owner's own exception to "RankLens deletes nothing", grid scans ONLY, the app only), the All keywords overview and the
// business pins (Show businesses). A REAL server on a throwaway state directory (no key: nothing can spend), seeded scans, a real MCP client.
// Run: node test/grid_delete_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { gridPoints } from "../src/lib/grid/geometry.ts";
import { placeImportedPoints, validateGridImport } from "../src/lib/grid/import.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const HOME = { lat: 26.1421, lng: -81.7948 };
const now = Date.now();
const P = { id: "p-del", name: "So Fresh Test Detailers", client: "https://sofresh.invalid/", domain: "sofresh.invalid", createdAt: 1, updatedAt: 1, homePoint: { ...HOME, source: "gbp", confirmedAt: 1, cid: "42" } };
const CFG = { size: 5, spacingMiles: 1, zoom: 12 };
const BIZ = [
  { key: "42", title: "So Fresh Test Detailers", domain: "sofresh.invalid", lat: HOME.lat, lng: HOME.lng },
  { key: "9", title: "Rival Detailing", domain: "rival.invalid", lat: HOME.lat + 0.01, lng: HOME.lng + 0.01 }, // placed by the scan's own record
  { key: "5", title: "Garage Guy", domain: null }, // placed from the shops pulled around the client
  { key: "7", title: "Nowhere Wraps", domain: null }, // no stored location anywhere
];

function seed(store, id, at, better, kw = "auto detailing", over = {}) {
  store.createScan({ id, client: P.id, keyword: kw, center: HOME, size: CFG.size, spacing: CFG.spacingMiles, zoom: CFG.zoom, device: "desktop", startedAt: at, cost: 0.015, ...over });
  const pts = gridPoints(HOME, CFG).map((p) => {
    const east = p.col >= 3;
    const top = [...(east && !better ? ["9", "5", "42"] : east ? ["42", "9", "5"] : ["5", "42", "9"]), "7", "70"];
    return { ...p, rank: top.indexOf("42") + 1, top };
  });
  store.addGridPoints(id, pts, BIZ);
  store.finishScan(id, { status: "done", finishedAt: at + 60_000 });
}

const srv = await startThrowawayServer({
  password: "delete check",
  async beforeStart(stateDir) {
    const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    seed(store, "d_1", now - 30 * DAY, false); // the baseline
    seed(store, "d_2", now - 15 * DAY, true);
    seed(store, "d_3", now - 2 * DAY, true);
    seed(store, "w_1", now - 9 * DAY, true, "window tint");
    seed(store, "x_only_aside", now - 3 * DAY, true, "aside only kw");
    store.setScanAside(P.id, "x_only_aside", true, { by: "you", reason: "test" });
    const v = validateGridImport({ source: "brightlocal", scannedOn: new Date(now - 20 * DAY).toISOString().slice(0, 10), keyword: "auto detailing", size: 9, spacingMiles: 2, points: Array.from({ length: 9 }, () => [1, 2, 3, 4, 5, 6, 7, 8, 9]), averageRank: 5, competitors: [{ name: "Rival Detailing", averageRank: 2.5 }, { name: "Other", averageRank: 4 }] });
    store.importGridScan({ client: P.id, g: v.value, center: HOME, points: placeImportedPoints(v.value, HOME), importedAt: now });
    // The shops pulled around the client (the "All shops nearby" pull): Garage Guy's pin.
    store.putArea(P.id, now - DAY, [{ cid: "5", title: "Garage Guy", lat: HOME.lat - 0.01, lng: HOME.lng - 0.01 }]);
    store.close();
  },
});
let client;
async function call(name, args = {}) {
  const res = await client.callTool({ name, arguments: { project: P.id, ...args } });
  const text = res.content?.[0]?.text ?? "";
  assert.ok(!res.isError, `${name} failed: ${text.slice(0, 400)}`);
  return JSON.parse(text);
}
const del = (id, confirm = "DELETE", headers = {}) => fetch(`${srv.base}/api/market/grid/delete?client=${P.id}&id=${encodeURIComponent(id)}&confirm=${confirm}`, { method: "POST", headers: { cookie: srv.cookie, "sec-fetch-site": "same-origin", ...headers } }).then(async (r) => ({ status: r.status, body: await r.json() }));
const scans = async (extra = "") => (await srv.app("GET", `/api/market/grid/scans?client=${P.id}&keyword=auto%20detailing${extra}`)).body;
const dbRead = async () => new (await import("node:sqlite")).DatabaseSync(path.join(srv.stateDir, "market", "market.sqlite"), { readOnly: true });

async function main() {
  const kw = { id: `${P.id}|auto detailing`, projectId: P.id, query: "auto detailing", status: "active", addedAt: 1, location: "Naples, FL" };
  assert.equal((await srv.putVault({ project: [P], trackedKeyword: [kw], serpCheck: [], workItem: [], annotation: [], issue: [], "~tombstones": [] })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = "delete check";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "delete-check", version: "1" });
  await client.connect(b);

  // --- All keywords -------------------------------------------------------------------------------------------------------------------------
  let ov = (await srv.app("GET", `/api/market/grid/overview?client=${P.id}`)).body;
  assert.deepEqual(ov.keywords.map((k) => k.keyword).sort(), ["auto detailing", "window tint"], "a keyword whose only scan is set aside has no row");
  const ad = ov.keywords.find((k) => k.keyword === "auto detailing");
  assert.equal(ad.scanId, "d_3", "the newest finished scan");
  assert.equal(ad.scans, 4, "the three RankLens scans and the import");
  assert.equal(ad.previousId, "d_2", "the change is against the scan before on the same grid (the 9×9 import is another grid)");
  assert.equal(ad.cells.length, 25);
  assert.ok(ad.metrics.shareTop3 != null && ad.change && "avgRank" in ad.change && "shareTop3" in ad.change && "foundAt" in ad.change);
  assert.deepEqual([ad.owner.name, ad.owner.you], ["You", true], "the shop wins the top 3 at the most points");
  assert.ok(ad.cells.every((c) => c >= 0) && ad.cells.some((c) => c === 1), "the thumbnail carries each point's rank");
  const wt = ov.keywords.find((k) => k.keyword === "window tint");
  assert.equal(wt.previousId, undefined, "one scan: no change to show");
  await srv.app("POST", `/api/market/grid/aside?client=${P.id}&id=d_3&aside=1`);
  ov = (await srv.app("GET", `/api/market/grid/overview?client=${P.id}`)).body;
  assert.equal(ov.keywords.find((k) => k.keyword === "auto detailing").scanId, "d_2", "a scan set aside is never the keyword's newest");
  await srv.app("POST", `/api/market/grid/aside?client=${P.id}&id=d_3&aside=0`);
  ok("overview: one row per keyword with scans, the newest scan that counts, the change on the same grid only, a grid thumbnail, who owns it");

  // --- business pins ----------------------------------------------------------------------------------------------------------------------
  const biz = (await srv.app("GET", `/api/market/grid/businesses?client=${P.id}&id=d_3`)).body;
  const by = Object.fromEntries(biz.businesses.map((x) => [x.name, x]));
  assert.deepEqual(biz.home, HOME);
  assert.equal(by.You.you, true);
  assert.deepEqual([by["Rival Detailing"].located, by["Rival Detailing"].lat], [true, HOME.lat + 0.01], "placed by the scan's own record of the business");
  assert.deepEqual([by["Garage Guy"].located, by["Garage Guy"].lat], [true, HOME.lat - 0.01], "placed from the shops pulled around the client");
  assert.equal(by["Nowhere Wraps"].located, false, "no stored location: listed, not guessed");
  assert.ok(by["Rival Detailing"].shareTop3 > 0 && by["Rival Detailing"].avgRank > 0 && by["Rival Detailing"].firstAt >= 0);
  const imp = (await scans()).scans.find((s) => s.imported);
  assert.deepEqual((await srv.app("GET", `/api/market/grid/businesses?client=${P.id}&id=${imp.id}`)).body.businesses, [], "an import has no businesses per point");
  ok("business pins: each competitor's location from the scan, the shops around the client or nothing; never guessed; an import has none");

  // --- delete: what it refuses ----------------------------------------------------------------------------------------------------
  const before = await dbRead();
  const counts = () => ({ scans: before.prepare("SELECT COUNT(*) n FROM grid_scan").get().n, points: before.prepare("SELECT COUNT(*) n FROM grid_point").get().n });
  const c0 = counts();
  assert.equal((await del("d_2", "delete")).status, 400, "the word must be DELETE, exactly");
  assert.equal((await del("d_2", "")).status, 400);
  const fromMcp = await del("d_2", "DELETE", { "x-ranklens-source": "claude-mcp", "x-ranklens-tool": "anything" });
  assert.equal(fromMcp.status, 403, "a request labelled as Claude's is refused");
  assert.equal(fromMcp.body.code, "app-only");
  assert.equal((await del("p-del")).status, 404, "a client id is not a scan");
  assert.equal((await del("nope")).status, 404);
  assert.equal((await del("../../etc/passwd")).status, 404);
  const o2 = (await openMarketStore(path.join(srv.stateDir, "market", "market.sqlite"))).store;
  o2.createScan({ id: "foreign", client: "someone-else", keyword: "x", center: HOME, size: 3, spacing: 1, zoom: 12, device: "desktop", startedAt: now - DAY, cost: 0 });
  o2.finishScan("foreign", { status: "done", finishedAt: now });
  o2.createScan({ id: "d_run", client: P.id, keyword: "ppf", center: HOME, size: 3, spacing: 1, zoom: 12, device: "desktop", startedAt: Date.now() - 1000, cost: 0 });
  o2.close();
  assert.equal((await del("foreign")).status, 404, "another client's scan is not this client's to delete");
  assert.equal((await del("d_run")).status, 409, "a running scan can't be deleted");
  assert.deepEqual(counts(), { scans: c0.scans + 2, points: c0.points }, "nothing was deleted by any refused request (only the two scans added above are new)");
  const tools = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(!tools.some((t) => /delete|remove/.test(t) && /grid|scan/.test(t)), "no MCP tool deletes a scan");
  assert.ok(tools.includes("set_grid_scan_aside"), "Claude can set one aside instead");
  ok("delete refuses: a wrong word, a request from the MCP, a client id, an unknown id, another client's scan, a running scan; the MCP has no delete tool");

  // --- delete: the real thing -----------------------------------------------------------------------------------------------------
  const kwBefore = (await srv.app("GET", `/api/market/grid/keywords?client=${P.id}`)).body.keywords.find((k) => k.keyword === "auto detailing");
  assert.equal(kwBefore.scans, 3);
  const baseline = (await scans()).scans.find((s) => s.baseline);
  assert.equal(baseline.id, "d_1");
  const r = await del("d_1");
  assert.equal(r.status, 200);
  assert.equal(r.body.deleted, true);
  assert.equal(r.body.summary.size, 5);
  assert.ok(!("points" in r.body.summary) || typeof r.body.summary.points === "number", "the record holds numbers, never the points");
  const after = (await scans()).scans;
  assert.ok(!after.some((s) => s.id === "d_1"), "gone from the list");
  assert.equal((await srv.app("GET", `/api/market/grid/scan?client=${P.id}&id=d_1`)).status, 404, "and from the store");
  const db2 = await dbRead();
  for (const t of ["grid_point", "grid_biz", "grid_task"]) assert.equal(db2.prepare(`SELECT COUNT(*) n FROM ${t} WHERE scan_id = 'd_1'`).get().n, 0, `${t} rows of that scan are gone`);
  assert.equal(db2.prepare("SELECT COUNT(*) n FROM grid_point WHERE scan_id = 'd_2'").get().n, 25, "the other scans are untouched");
  const logged = db2.prepare("SELECT * FROM grid_scan_delete_log WHERE scan_id = 'd_1'").get();
  const summary = JSON.parse(logged.summary);
  assert.deepEqual([logged.keyword, logged.by, summary.size, summary.baseline], ["auto detailing", "you", 5, true]);
  assert.ok(summary.shareTop3 != null && summary.avgRank != null && summary.points === 25, "the one-line record keeps the scan's numbers");
  assert.ok(!logged.summary.includes('"top"'), "…and none of its points");
  assert.equal((await scans()).scans.find((s) => s.baseline)?.id, "d_2", "the next finished scan of the keyword becomes its baseline");
  assert.equal((await del("d_1")).status, 404, "deleting it again finds nothing");
  ok("delete: typed DELETE removes the scan, its points, businesses and tasks; the rest is untouched; the next scan becomes the baseline");

  // --- logged in the Change Log ------------------------------------------------------------------------------------------------------
  const entries = (await srv.app("GET", `/api/learn/changelog?client=${P.id}&results=0&limit=200`)).body;
  const list = entries.entries ?? entries.items ?? [];
  const e = list.find((x) => x.source === "market-scan-delete");
  assert.ok(e, "the Log has the deletion");
  assert.match(e.title, /Deleted a map grid scan: auto detailing/);
  assert.equal(e.who, "you");
  assert.match(e.detail, /5×5/);
  assert.match(e.detail, /it was the baseline/);
  assert.match(e.detail, /in the top 3 at \d+% of the points/);
  assert.match(e.detail, /Deleted for good/);
  assert.ok(e.at >= now - 5000, "when");
  assert.ok(!list.some((x) => x.id === "scan|d_1"), "the scan's own entry goes with it (the line above is what stays)");
  ok("the Change Log keeps who, when and which scan (keyword, day, grid) with its numbers");

  // --- an import can be deleted too (it is a map grid scan) ---------------------------------------------------------------------
  assert.equal((await del(imp.id)).status, 200);
  assert.ok(!(await scans()).scans.some((s) => s.imported));
  ok("a BrightLocal import of the grid can be deleted the same way");
}

let failed = false;
try {
  await main();
  console.log("grid_delete_check: ok");
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await srv.stop();
  process.exit(failed ? 1 : 0);
}
