// The local map grid end to end (docs/LOCAL-AND-AI-PLAN.md, phase L2): a REAL server on a throwaway state directory (no DataForSEO
// key: nothing can spend), two seeded scans, a real MCP client reading them and pricing a new one, and the LinkMap read route.
// Run: node test/grid_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { gridPoints } from "../src/lib/grid/geometry.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const log = (...a) => console.log(...a);
const DAY = 86_400_000;
const HOME = { lat: 26.1421, lng: -81.7948 };
const now = Date.now();
const P = { id: "p-grid", name: "So Fresh Test Detailers", client: "https://sofresh.invalid/", domain: "sofresh.invalid", createdAt: 1, updatedAt: 1, homePoint: { ...HOME, source: "gbp", confirmedAt: 1, cid: "42" } };

const srv = await startThrowawayServer({
  password: "grid check",
  async beforeStart(stateDir) {
    const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    // Two scans of one keyword: the shop gains the east side in the newer one.
    const seed = (id, at, better) => {
      store.createScan({ id, client: P.id, keyword: "auto detailing", center: HOME, size: 5, spacing: 1, zoom: 14, device: "desktop", startedAt: at, cost: 0.015 });
      const pts = gridPoints(HOME, { size: 5, spacingMiles: 1, zoom: 14 }).map((p) => {
        const east = p.col >= 3;
        const top = [...(east && !better ? ["9", "5", "42"] : east ? ["42", "9", "5"] : ["5", "42", "9"]), "70", "71"]; // five businesses: fewer is a thin answer
        return { ...p, rank: top.indexOf("42") + 1, top };
      });
      store.addGridPoints(id, pts, [{ key: "42", title: "So Fresh Test Detailers", domain: "sofresh.invalid" }, { key: "9", title: "Rival Detailing", domain: "rival.invalid" }, { key: "5", title: "Garage Guy", domain: null }]);
      store.finishScan(id, { status: "done", finishedAt: at + 60_000 });
    };
    seed("gs_old", now - 8 * DAY, false);
    seed("gs_new", now - DAY, true);
    // A scan still running: 3 of its 25 points are in, each saved as its answer arrived.
    store.createScan({ id: "gs_run", client: P.id, keyword: "ppf", center: HOME, size: 5, spacing: 1, zoom: 14, device: "desktop", startedAt: now - 90_000, cost: 0.015 });
    store.addGridPoints("gs_run", gridPoints(HOME, { size: 5, spacingMiles: 1, zoom: 14 }).slice(0, 3).map((p) => ({ ...p, rank: 2, top: ["9", "42"] })), [{ key: "42", title: "So Fresh Test Detailers", domain: "sofresh.invalid" }]);
    store.addGridTasks("gs_run", gridPoints(HOME, { size: 5, spacingMiles: 1, zoom: 14 }).slice(3).map((p) => ({ row: p.row, col: p.col, taskId: `T${p.row}${p.col}` })), now - 90_000); // 22 tasks still waiting; this server has no key to read them with
    // Google Maps lists no businesses for "tesla ppf near me" (Fick's, 3 Nov): a scan stored `no_results` — kept, an answer, not an error.
    const FIVE = { size: 5, spacingMiles: 1, zoom: 14 };
    const empty = (id, keyword, at) => {
      store.createScan({ id, client: P.id, keyword, center: HOME, size: 5, spacing: 1, zoom: 14, device: "desktop", startedAt: at, cost: 0.015 });
      store.addGridPoints(id, gridPoints(HOME, FIVE).map((p) => ({ ...p, rank: null, top: [], suspect: "Google Maps listed no businesses for this point" })), []);
      store.finishScan(id, { status: "no_results", finishedAt: at + 60_000, error: "Google Maps listed no businesses at 25 of 25 points." });
    };
    empty("gs_none", "tesla ppf near me", now - 2 * DAY);
    // A keyword with a real scan, then a newer check that found nothing.
    store.createScan({ id: "gs_then", client: P.id, keyword: "ppf coating", center: HOME, size: 5, spacing: 1, zoom: 14, device: "desktop", startedAt: now - 20 * DAY, cost: 0.015 });
    store.addGridPoints("gs_then", gridPoints(HOME, FIVE).map((p) => ({ ...p, rank: 2, top: ["9", "42", "5", "70", "71"] })), [{ key: "42", title: "So Fresh Test Detailers", domain: "sofresh.invalid" }, { key: "9", title: "Rival Detailing", domain: "rival.invalid" }]);
    store.finishScan("gs_then", { status: "done", finishedAt: now - 20 * DAY + 60_000 });
    empty("gs_then_none", "ppf coating", now - 3 * DAY);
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
const vaultProject = async () => ((await (await fetch(`${srv.base}/__vault/tables?names=project`, { headers: { cookie: srv.cookie } })).json()).tables.project ?? [])[0];

async function main() {
  const kw = { id: `${P.id}|auto detailing`, projectId: P.id, query: "auto detailing", status: "active", addedAt: 1, location: "Naples, FL" };
  assert.equal((await srv.putVault({ project: [P], trackedKeyword: [kw], serpCheck: [], workItem: [], annotation: [], issue: [], "~tombstones": [] })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = "grid check";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "grid-check", version: "1" });
  await client.connect(b);
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const t of ["grid_scan", "grid_results", "grid_competitors", "set_grid_schedule"]) assert.ok(tools.includes(t), t);

  // Reading the newest scan: the four numbers, the change, the text map, who owns the map.
  // A running scan shows its progress (read in words), with the points answered so far
  const running = await call("grid_results", { keyword: "ppf" });
  assert.equal(running.found, false);
  assert.deepEqual([running.scanning[0].pointsAnswered, running.scanning[0].pointsInGrid, running.scanning[0].percent], [3, 25, 12]);
  assert.match(running.note, /Scanning: 3 of 25 points answered, running for 1:\d\d\. Google Maps checks usually take 1-5 minutes and sometimes longer; a server restart does not lose them\./);
  const live = await srv.app("GET", `/api/market/grid/scan?client=${P.id}&id=gs_run`);
  assert.equal(live.body.points.length, 3, "a partial scan serves the dots it has");
  assert.equal(live.body.scan.progress.answered, 3);
  log("  ok: a running scan: grid_results says '3 of 25 points answered, running for …', and the scan route serves the 3 points already in");
  const r = await call("grid_results", { keyword: "auto detailing" });
  assert.equal(r.status, "done");
  assert.deepEqual([r.grid.size, r.grid.spacingMiles], [5, 1]);
  assert.equal(r.you.pointsCounted, 25);
  assert.equal(r.you.foundAtPercent, 100);
  assert.equal(r.you.shareOfTop3Percent, 100, "ranked 1–3 everywhere in this seed");
  assert.ok(r.you.averageRank < 2);
  assert.equal(r.map.length, 5);
  assert.match(r.map[0], /^ *2 +2 +2 +1 +1$/, "north row: #2 in the west, #1 in the east");
  assert.ok(r.changeSinceLastScan.averageTotalRank < 0, "the average total rank improved since the scan before");
  assert.equal(r.whoOwnsTheMap[0].name, "So Fresh Test Detailers", "everyone is in the top 3 everywhere here, so the best average rank decides: the shop owns this map");
  assert.ok(r.whoOwnsTheMap.some((w) => w.name === "Garage Guy"));
  assert.equal(r.history.length, 2);
  const old = await call("grid_results", { keyword: "auto detailing", date: new Date(now - 4 * DAY).toISOString().slice(0, 10) });
  assert.notEqual(old.scannedAt, r.scannedAt, "the scan on or before the date");
  assert.equal(old.changeSinceLastScan, null, "nothing before the first");
  const none = await call("grid_results", { keyword: "ceramic coating" });
  assert.equal(none.found, false);
  assert.match(none.note, /grid_scan/);
  log("  ok: grid_results — the four numbers, the change since the scan before, a text map, who owns the map, the scan on a date");

  const comp = await call("grid_competitors", { keyword: "auto detailing" });
  const rival = comp.competitors.find((c) => c.name === "Rival Detailing");
  assert.equal(rival.pointsWhereTheyBeatYou, 0, "the shop beats the rival everywhere in the newest scan");
  const garage = comp.competitors.find((c) => c.name === "Garage Guy");
  assert.ok(garage.pointsWhereTheyBeatYou > 0 && garage.wherePointsAreFromTheShop.west > 0, "the west side belongs to Garage Guy");
  log("  ok: grid_competitors — their numbers and where they beat the client");

  // import_grid_scan: a BrightLocal scan, free. A dry run writes nothing; confirm writes; the same client + keyword + day replaces; imported scans read back labelled.
  assert.ok((await client.listTools()).tools.map((t) => t.name).includes("import_grid_scan"));
  const rows = Array.from({ length: 9 }, (_, r) => Array.from({ length: 9 }, (_, c) => (r + c < 3 ? 1 : r + c < 8 ? 2 : c > 6 ? null : 4)));
  const imp = { keyword: "Window Tint", source: "brightlocal", scannedOn: "2026-08-10", size: 9, spacingMiles: 2, points: rows, averageRank: 2.3, competitors: [{ name: "Rival Tint", averageRank: 3.1, reviews: 90, rating: 4.6, primaryCategory: "Window tinting service", categories: ["Car detailer"], links: 12, authority: 20 }] };
  const scansOf = async () => (await srv.app("GET", `/api/market/grid/scans?client=${P.id}&keyword=window%20tint`)).body.scans;
  const dry = await call("import_grid_scan", imp);
  assert.deepEqual([dry.dryRun, dry.wrote], [true, false]);
  assert.match(dry.summary, /^Adds BrightLocal's 9×9 scan of “Window Tint” on 2026-08-10 .*Costs nothing\./);
  assert.equal((await scansOf()).length, 0, "the dry run wrote nothing");
  const refused = await call("import_grid_scan", { ...imp, points: rows.slice(0, 8) }, { }); // 8 rows for a 9×9: refused, never fixed
  assert.equal(refused.refused, true);
  assert.match(refused.problem, /8 row\(s\) but a 9×9 grid has 9/);
  const lateDate = await call("import_grid_scan", { ...imp, scannedOn: "2999-01-01", confirm: true });
  assert.equal(lateDate.refused, true, "a date in the future is refused even with confirm");
  assert.equal((await scansOf()).length, 0, "refused imports write nothing");
  const done = await call("import_grid_scan", { ...imp, confirm: true });
  assert.deepEqual([done.wrote, done.dryRun, done.replaced], [true, false, false]);
  const again = await call("import_grid_scan", { ...imp, averageRank: 2.4, confirm: true });
  assert.equal(again.replaced, true);
  const stored = await scansOf();
  assert.equal(stored.length, 1, "the same client + keyword + day + source is one scan");
  assert.deepEqual([stored[0].source, stored[0].imported, stored[0].costUsd, stored[0].printedAverageRank], ["brightlocal", true, 0, 2.4]);
  const read = await call("grid_results", { keyword: "Window Tint" });
  assert.deepEqual([read.source, read.imported, read.label], ["brightlocal", true, "BrightLocal · 9×9 · 2 mi"]);
  assert.equal(read.map.length, 9);
  assert.equal(read.whoOwnsTheMap[0].name, "Rival Tint");
  assert.equal(read.changeSinceLastScan, null);
  assert.equal((await call("grid_results", { keyword: "Window Tint", source: "ranklens" })).found, false, "asking for RankLens's own scans leaves the import out");
  const cmp = await call("grid_competitors", { keyword: "Window Tint" });
  assert.equal(cmp.imported, true);
  assert.equal(cmp.competitors[0].averageRank, 3.1);
  assert.equal((await srv.app("GET", `/api/market/grid/scans?client=${P.id}&keyword=auto%20detailing`)).body.scans.every((x) => !x.imported), true, "other keywords untouched");

  const deep = { ...imp, keyword: "Deep BrightLocal", depth: 100, size: 3, points: [[1, 21, 100], [101, 50, 99], [101, 2, 3]], averageRank: 53.1, competitors: [{ name: "Deep rival", averageRank: 86.4 }] };
  const deepDry = await call("import_grid_scan", deep);
  assert.equal(deepDry.wrote, false);
  assert.deepEqual(deepDry.warnings ?? [], []);
  assert.equal(deepDry.scan.depth, 100);
  assert.equal((await call("import_grid_scan", { ...deep, confirm: true })).wrote, true);
  const deepRead = await call("grid_results", { keyword: deep.keyword, source: "brightlocal" });
  assert.equal(deepRead.grid.depth, 100);
  assert.equal(deepRead.you.averageTotalRank, 53.1);
  assert.match(deepRead.map[0], /1 +21 +100/);
  assert.match(deepRead.mapKey, /top 100/);
  assert.equal(deepRead.whoOwnsTheMap[0].averageRank, 86.4);
  log("  ok: import_grid_scan — dry run writes nothing, bad rows and dates are refused, confirm writes, a re-import replaces, grid_results and grid_competitors read it labelled");

  // Scanning: the cost first; never spends without confirm; needs a key on the server.
  const ask = await call("grid_scan", { keywords: ["auto detailing", "ceramic coating"], size: 5 });
  assert.equal(ask.wrote, false);
  assert.deepEqual(ask.cost, { points: 25, checks: 50, usd: 0.03, perKeywordUsd: 0.015 });
  assert.match(ask.summary, /2 keyword\(s\) × 25 points = 50 map checks, about \$0\.03/);
  const askOne = await call("grid_scan", { keywords: ["auto detailing"] });
  assert.ok(askOne.confirmToken, "the preview carries the server's signed quote");
  const bareGo = await call("grid_scan", { keywords: ["auto detailing"], confirm: true });
  assert.equal(bareGo.dryRun, true, "confirm: true without the token only answers with the quote");
  await call("grid_scan", { keywords: ["auto detailing"], confirm: true, confirmToken: askOne.confirmToken }, { expectError: true }); // no DataForSEO key on this server
  assert.equal((await srv.app("GET", `/api/market/grid/scans?client=${P.id}`)).body.scans.filter((x) => !x.imported).length, 6, "no scan record for one that never started (the six are the two finished scans, the running one, a scan with a later empty check and two empty ones, seeded above)");
  log("  ok: grid_scan — the cost first; with no key on the server it refuses and nothing is recorded");

  // The weekly switch: OFF; cost shown; confirm to switch on; off needs none.
  const w = await call("set_grid_schedule", { weekly: ["auto detailing"] });
  assert.equal(w.wrote, false);
  assert.match(w.summary, /\$0\.0294 a scan, about \$0\.1/);
  assert.ok(!(await vaultProject()).mapGrid, "nothing written without confirm");
  await call("set_grid_schedule", { weekly: ["not tracked"], confirm: true }, { expectError: true });
  const on = await call("set_grid_schedule", { weekly: ["auto detailing"], size: 5, confirm: true });
  assert.equal(on.wrote, true);
  assert.deepEqual((await vaultProject()).mapGrid, { size: 5, spacingMiles: 1, zoom: 12, weekly: ["auto detailing"], scheduled: [{ keyword: "auto detailing", cadence: "weekly" }] });
  // A bigger grid for keywords already on the weekly switch raises the cost: it needs confirm too (the review's finding 8a).
  const bigger = await call("set_grid_schedule", { size: 9 });
  assert.equal(bigger.wrote, false, "9 × 9 costs more a scan: not without confirm");
  assert.match(bigger.summary, /This spends money/);
  assert.equal((await vaultProject()).mapGrid.size, 5);
  const swap = await call("set_grid_schedule", { weekly: ["auto detailing"], size: 5, dryRun: true });
  assert.equal(swap.wrote, false);
  const smaller = await call("set_grid_schedule", { size: 5 });
  assert.equal(smaller.wrote, true, "the same cost: no confirm needed");
  const off = await call("set_grid_schedule", { weekly: [] });
  assert.equal(off.wrote, true, "off needs no confirm");
  assert.deepEqual((await vaultProject()).mapGrid.weekly, []);
  log("  ok: set_grid_schedule — the weekly switch is off by default, shows its cost, needs confirm to switch on, none to switch off");

  // Each keyword its own cadence (docs/PROMPT-SERP-TRACKER-REDESIGN.md): every 2 weeks needs confirm (new to the schedule); monthly costs less, no confirm; "off" takes it off.
  const fort = await call("set_grid_schedule", { schedule: [{ keyword: "auto detailing", cadence: "biweekly" }] });
  assert.equal(fort.wrote, false, "a keyword new to the schedule: not without confirm");
  assert.match(fort.summary, /auto detailing: every 2 weeks/);
  await call("set_grid_schedule", { schedule: [{ keyword: "auto detailing", cadence: "biweekly" }], confirm: true });
  assert.deepEqual((await vaultProject()).mapGrid.scheduled, [{ keyword: "auto detailing", cadence: "biweekly" }]);
  assert.deepEqual((await vaultProject()).mapGrid.weekly, [], "weekly keeps only the weekly ones, so an older server never scans it weekly");
  const monthly = await call("set_grid_schedule", { schedule: [{ keyword: "auto detailing", cadence: "monthly" }] });
  assert.equal(monthly.wrote, true, "less often costs less: no confirm needed");
  assert.deepEqual((await vaultProject()).mapGrid.scheduled, [{ keyword: "auto detailing", cadence: "monthly" }]);
  await call("set_grid_schedule", { schedule: [{ keyword: "auto detailing", cadence: "off" }] });
  assert.deepEqual((await vaultProject()).mapGrid.scheduled, [], "off takes it off, no confirm");
  log("  ok: set_grid_schedule — a cadence per keyword: every 2 weeks asks first, monthly and off save at once, weekly holds only the weekly ones");

  // Google Maps lists no businesses for a keyword: an answer with a clear flag (added fields only), never an error and never "not scanned yet".
  const nobiz = await call("grid_results", { keyword: "tesla ppf near me" });
  assert.equal(nobiz.found, false, "the field LinkMap reads keeps its shape");
  assert.equal(nobiz.noBusinessesOnMaps, true);
  assert.equal(nobiz.noBusinessesOnMapsDetail.notAFailure, true);
  assert.equal(nobiz.noBusinessesOnMapsDetail.scanId, "gs_none");
  assert.equal(nobiz.noBusinessesOnMapsDetail.retryDue, false);
  assert.match(nobiz.noBusinessesOnMapsDetail.text, /^No businesses found on Maps here: no Maps results for "tesla ppf near me" since .*do not re-scan/);
  assert.match(nobiz.note, /No businesses found on Maps here/);
  assert.doesNotMatch(nobiz.note, /No map grid scan for this keyword yet/, "not told to scan it again");
  assert.equal(nobiz.history[0].status, "no_results", "the scan is in the history, as itself");
  const nobizComp = await call("grid_competitors", { keyword: "tesla ppf near me" });
  assert.equal(nobizComp.found, false);
  assert.equal(nobizComp.noBusinessesOnMaps, true);
  assert.match(nobizComp.note, /There are no competitors to list/);
  // A real scan with a newer empty check: the numbers are the real scan's, and the newest check says so.
  const then = await call("grid_results", { keyword: "ppf coating" });
  assert.equal(then.status, "done");
  assert.equal(then.you.pointsCounted, 25);
  assert.equal(then.newestCheckNoBusinessesOnMaps.scanId, "gs_then_none");
  assert.match(then.noBusinessesOnMapsNote, /the last scan that did find some/);
  assert.equal(then.noBusinessesOnMaps, undefined, "the top-level flag is only for a keyword with no real scan");
  const thenOld = await call("grid_results", { keyword: "ppf coating", date: new Date(now - 10 * DAY).toISOString().slice(0, 10) });
  assert.equal(thenOld.newestCheckNoBusinessesOnMaps, undefined, "asked for a day before the empty check: it is not mentioned");
  // grid_scan prices it, says it will be skipped, and never starts it silently.
  const plan = await call("grid_scan", { keywords: ["tesla ppf near me"], size: 5 });
  assert.equal(plan.dryRun, true);
  assert.deepEqual(plan.noBusinessesOnMaps, ["tesla ppf near me"]);
  assert.match(plan.noResultsNote, /not scanned again/);
  const forcePlan = await call("grid_scan", { keywords: ["tesla ppf near me"], size: 5, force: true });
  assert.equal(forcePlan.dryRun, true);
  assert.match(forcePlan.noResultsNote, /Scanned anyway/);
  // The app's own reads: the keyword list and the scan row say it too.
  const kwl = await srv.app("GET", `/api/market/grid/keywords?client=${P.id}`);
  assert.match(kwl.body.keywords.find((k) => k.keyword === "tesla ppf near me").noResults.text, /No businesses found on Maps here/);
  const nobizScans = await srv.app("GET", `/api/market/grid/scans?client=${P.id}&keyword=tesla%20ppf%20near%20me`);
  assert.equal(nobizScans.body.scans[0].status, "no_results");
  assert.equal(nobizScans.body.scans[0].noResults, true);
  log("  ok: no businesses on Maps: grid_results / grid_competitors say noBusinessesOnMaps: true with the day, why and the retry day (found: false and every old field unchanged); a real scan with a newer empty check says so; grid_scan skips it unless force");

  // LinkMap's read route.
  const T = (await srv.app("POST", "/api/settings/integration-tokens", { name: "LinkMap", scopes: ["read"] })).body.token;
  const v1 = await srv.v1(T, "GET", `/api/v1/clients/${P.id}/grid?keyword=auto%20detailing`);
  assert.equal(v1.status, 200, JSON.stringify(v1.body));
  assert.equal(v1.body.home.confirmed, true);
  assert.equal(v1.body.items.length, 2);
  const newest = v1.body.items[0];
  assert.equal(newest.metrics.points, 25);
  assert.ok(newest.change.avgTotalRank < 0);
  assert.equal(newest.points.length, 25);
  assert.ok(!("top" in newest.points[0]), "points carry the client's rank only");
  assert.ok(newest.leaders.some((l) => l.name === "Garage Guy") && newest.leaders[0].name === "So Fresh Test Detailers");
  assert.equal((await srv.v1(T, "GET", `/api/v1/clients/${P.id}/grid`)).body.items[0].points, undefined, "points only when a keyword is asked for");
  const v1Empty = await srv.v1(T, "GET", `/api/v1/clients/${P.id}/grid?keyword=tesla%20ppf%20near%20me`);
  assert.equal(v1Empty.body.items[0].status, "no_results");
  assert.equal(v1Empty.body.items[0].noResults, true, "an added flag: the scan is an answer, not a failure");
  assert.match(v1Empty.body.items[0].noResultsText, /No businesses found on Maps here/);
  assert.equal(v1Empty.body.items[0].metrics.points, 0);
  assert.equal((await srv.v1(null, "GET", `/api/v1/clients/${P.id}/grid`)).status, 401);
  log("  ok: /api/v1/clients/:id/grid — scans with their numbers and change; points and leaders for one keyword; token required");
}

main()
  .then(async () => {
    log("\ngrid MCP check: passed");
    await srv.stop();
    setTimeout(() => process.exit(0), 200).unref();
  })
  .catch(async (e) => {
    console.error(e);
    console.error("--- server log ---\n" + srv.log().slice(-3000));
    await srv.stop();
    process.exitCode = 1; // a failed check must fail the run even when the timer below is cut short
    setTimeout(() => process.exit(1), 200).unref();
  });
