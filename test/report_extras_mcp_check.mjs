// Phase R end to end (docs/LOCAL-AND-AI-PLAN.md): a REAL server on a throwaway state directory (no DataForSEO key and no file store: nothing can spend),
// seeded checks, and a real MCP client: Local Services Ads in serp_snapshot, the Local Finder ranks and switch, the screenshots list, the picture refusals,
// the report-screenshots switch.
// Run: node test/report_extras_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { gridPoints } from "../src/lib/grid/geometry.ts";
import { withoutBrandFurniture } from "../src/lib/report/brand/skin.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const log = (...a) => console.log(...a);
const now = Date.now();
const NAPLES = "Naples,Florida,United States";
const DAY = 86_400_000;
const HOME = { lat: 26.1421, lng: -81.7948 };
const P = { id: "p-rx", name: "So Fresh Test Detailers", client: "https://sofresh.invalid/", domain: "sofresh.invalid", createdAt: 1, updatedAt: 1, rankSchedule: { cadence: "daily", depth: 20 }, business: { gmbName: "So Fresh Test Detailers", telephone: "(239) 555-0111" }, reportingClassification: { status: "seo", source: "test" } };
const P2 = { id: "p-rx2", name: "Nothing Set Up", client: "https://nothing.invalid/", domain: "nothing.invalid", createdAt: 1, updatedAt: 1, reportingClassification: { status: "seo", source: "test" } };
const kw = (query, location = "Naples, FL") => ({ id: `${P.id}|${query}`, projectId: P.id, query, status: "active", addedAt: 1, location });
const lsaItems = [
  { type: "local_services", rankGroup: 1, title: "Rival Detailing", domain: "rival.invalid", ratingValue: 4.9, ratingVotes: 300 },
  { type: "local_services", rankGroup: 2, title: "So Fresh Test Detailers", phone: "+1 239 555 0111" },
];
const organic = [{ type: "organic", rankGroup: 1, domain: "rival.invalid", url: "https://rival.invalid/", title: "Rival" }, { type: "organic", rankGroup: 2, domain: "sofresh.invalid", url: "https://sofresh.invalid/", title: "So Fresh" }];

const srv = await startThrowawayServer({
  password: "extras check",
  async beforeStart(stateDir) {
    const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    const base = { projectId: P.id, keyword: "auto detailing naples", locationName: NAPLES, device: "desktop", depth: 20 };
    store.addCheck({ ...base, id: "o1", checkedAt: now - 3600_000, items: [...organic, ...lsaItems], itemTypes: ["organic", "local_services"], taskId: "TASK-o1" }, "schedule");
    const fin = (n, mine) => Array.from({ length: n }, (_, i) => ({ type: "finder", rankGroup: i + 1, title: mine === i + 1 ? "So Fresh Test Detailers" : `Biz ${i + 1}`, cid: `c${i}`, ratingValue: 4.5, ratingVotes: 10 + i }));
    store.addCheck({ ...base, id: "f0", kind: "finder", checkedAt: now - 2 * 86_400_000, items: fin(20, 5), itemTypes: ["finder"] }, "schedule");
    store.addCheck({ ...base, id: "f1", kind: "finder", checkedAt: now - 3600_000, items: fin(20, 3), itemTypes: ["finder"] }, "schedule");
    store.addCheck({ ...base, id: "o2", keyword: "ppf naples", checkedAt: now - 3600_000, items: organic, itemTypes: ["organic"], taskId: "TASK-o2" }, "schedule");
    // A map check (for the Business Profile comparison) and two map grid scans (for the report).
    const biz = (n, title, domain, rating, votes) => ({ type: "maps", rankGroup: n, title, ...(domain ? { domain, url: `https://${domain}/` } : {}), cid: `cid${n}`, ratingValue: rating, ratingVotes: votes, category: "Auto detailing service", totalPhotos: 20 + n });
    store.addCheck({ ...base, id: "m1", kind: "maps", checkedAt: now - 3600_000, items: [biz(1, "Rival Detailing", "rival.invalid", 4.9, 400), biz(2, "So Fresh Test Detailers", "sofresh.invalid", 4.7, 120)], itemTypes: ["maps"] }, "schedule");
    const seed = (id, at, better) => {
      store.createScan({ id, client: P.id, keyword: "auto detailing naples", center: HOME, size: 5, spacing: 1, zoom: 14, device: "desktop", startedAt: at, cost: 0.015 });
      const pts = gridPoints(HOME, { size: 5, spacingMiles: 1, zoom: 14 }).map((p) => {
        const top = [...(p.col >= 3 && !better ? ["9", "5", "", "42"] : ["42", "9", "5"]), "70", "71"]; // five businesses: fewer is a thin answer
        return { ...p, rank: top.indexOf("42") + 1, top };
      });
      store.addGridPoints(id, pts, [{ key: "42", title: "So Fresh Test Detailers", domain: "sofresh.invalid" }, { key: "9", title: "Rival Detailing", domain: "rival.invalid" }, { key: "5", title: "Garage Guy", domain: null }]);
      store.finishScan(id, { status: "done", finishedAt: at + 60_000 });
    };
    seed("gs_old", now - 40 * DAY, false); // an earlier MONTH: two scans of one month are never a before and an after (Fix 14 item 3)
    seed("gs_new", now - DAY, true);
    store.addShot({ checkId: "o1", client: P.id, keyword: "auto detailing naples", location: NAPLES, device: "desktop", checkedAt: now - 3600_000, shotAt: now, sha256: "a".repeat(64), bytes: 1234, contentType: "image/png", source: "manual", cost: 0.004 });
    store.close();
  },
});
let client;
async function call(name, args = {}, { expectError = false, project = P.id } = {}) {
  const res = await client.callTool({ name, arguments: { project, ...args } });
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
const vaultProject = async (id = P.id) => ((await (await fetch(`${srv.base}/__vault/tables?names=project`, { headers: { cookie: srv.cookie } })).json()).tables.project ?? []).find((p) => p.id === id);

async function main() {
  const serpRow = { id: "sched|p-rx|auto detailing naples|naples,florida,united states|desktop", projectId: P.id, keyword: "auto detailing naples", locationScope: "local", locationName: NAPLES, device: "desktop", checkedAt: now - 3600_000, depth: 20, items: [...organic, ...lsaItems], itemTypes: ["organic", "local_services"] };
  assert.equal((await srv.putVault({ project: [P, P2], trackedKeyword: [kw("auto detailing naples")], serpCheck: [serpRow], workItem: [], annotation: [], issue: [], "~tombstones": [] })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = "extras check";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "extras-check", version: "1" });
  await client.connect(b);
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const t of ["local_finder_ranks", "set_local_finder", "serp_screenshots", "save_serp_screenshot", "set_report_screenshots"]) assert.ok(tools.includes(t), t);

  // Local Services Ads: free, in the snapshot.
  const snap = await call("serp_snapshot", { keyword: "auto detailing naples" });
  assert.ok(snap.localServicesAds, "the box is listed");
  assert.equal(snap.localServicesAds.advertisers.length, 2);
  assert.match(snap.localServicesAds.text, /You run Local Services Ads here, and 1 other business do/, "the shop recognised by phone");
  log("  ok: serp_snapshot — Local Services Ads listed, the shop recognised by its phone (free)");

  // Local Finder.
  const fr = await call("local_finder_ranks");
  assert.equal(fr.switchOn, false);
  assert.equal(fr.keywords[0].rank, 3, "the latest check");
  assert.equal(fr.keywords[0].rankBefore, 5);
  assert.equal(fr.keywords[0].top.length, 5);
  const ask = await call("set_local_finder", { on: true });
  assert.equal(ask.wrote, false);
  assert.equal(ask.costOver30Days.usd, 0.04, "1 keyword daily at 20 results: 30 × $0.0012 = $0.036");
  assert.ok(!(await vaultProject()).finderSchedule, "nothing is written without confirm");
  const noGoogle = await call("set_local_finder", { on: true, confirm: true }, { project: P2.id });
  assert.equal(noGoogle.wrote, false, "follows the Google schedule: that must be on first");
  assert.match(noGoogle.summary, /Google checks are off/);
  const on = await call("set_local_finder", { on: true, confirm: true });
  assert.equal(on.wrote, true);
  assert.deepEqual((await vaultProject()).finderSchedule, { on: true, depth: 20 });
  const off = await call("set_local_finder", { on: false });
  assert.equal(off.wrote, true, "off needs no confirm");
  assert.equal((await vaultProject()).finderSchedule.on, false);
  log("  ok: local_finder_ranks (rank and change); set_local_finder — the cost first, confirm to switch on, needs the Google schedule, none to switch off");

  // A cadence of its own (docs/PROMPT-SERP-TRACKER-REDESIGN.md): it runs without the Google checks, still asks first, and "same" goes back to following them.
  const ownAsk = await call("set_local_finder", { on: true, cadence: "biweekly" }, { project: P2.id });
  assert.equal(ownAsk.wrote, false, "switching on spends: confirm first");
  assert.match(ownAsk.summary, /every 2 weeks/);
  const ownOn = await call("set_local_finder", { on: true, cadence: "biweekly", confirm: true }, { project: P2.id });
  assert.equal(ownOn.wrote, true, "with a cadence of its own the Google checks need not be on");
  assert.deepEqual((await vaultProject(P2.id)).finderSchedule, { on: true, depth: 20, cadence: "biweekly" });
  const same = await call("set_local_finder", { on: true, cadence: "same", confirm: true }, { project: P2.id });
  assert.equal(same.wrote, false, "back to following the Google checks, which are off: refused");
  assert.match(same.summary, /Google checks are off/);
  await call("set_local_finder", { on: false }, { project: P2.id });
  assert.deepEqual((await vaultProject(P2.id)).finderSchedule, { on: false, depth: 20, cadence: "biweekly" }, "off keeps the cadence for next time");
  log("  ok: set_local_finder — a cadence of its own runs without the Google checks, asks first; \"same\" follows them again");

  // Screenshots.
  const list = await call("serp_screenshots");
  assert.equal(list.count, 1);
  assert.equal(list.pictures[0].open, `/api/files/${"a".repeat(64)}`);
  const dry = await call("save_serp_screenshot", { keyword: "auto detailing naples" });
  assert.equal(dry.wrote, false);
  assert.match(dry.summary, /already has a picture/, "a check already photographed costs nothing");
  const none = await call("save_serp_screenshot", { keyword: "a keyword nobody checked" });
  assert.match(none.summary, /No stored Google check/);
  log("  ok: serp_screenshots lists the pictures; save_serp_screenshot spends nothing on one already taken or on a keyword with no check");

  // Report screenshots switch.
  const sAsk = await call("set_report_screenshots", { on: true });
  assert.equal(sAsk.wrote, false);
  assert.deepEqual(sAsk.cost, { usd: 0.004, pictures: 1, perPicture: 0.004 }, "never more pictures than keywords");
  assert.ok(!(await vaultProject()).reportShots);
  const sOn = await call("set_report_screenshots", { on: true, max: 4, confirm: true });
  assert.equal(sOn.wrote, true);
  assert.equal((await vaultProject()).reportShots.on, true);
  assert.equal((await vaultProject()).reportShots.max, 4);
  const sOff = await call("set_report_screenshots", { on: false });
  assert.equal(sOff.wrote, true);
  assert.equal((await vaultProject()).reportShots.on, false);
  log("  ok: set_report_screenshots — OFF by default, the cost first, confirm to switch on, none to switch off");

  // The client report carries the local sections the server holds (the picture can't be fetched here: no file store, so it is left out).
  const month = new Date(now - DAY).toISOString().slice(0, 7);
  await call("build_client_report", { month });
  const rep = await call("client_report", { month });
  assert.ok(rep.report.local, "the local sections are in the report");
  assert.equal(rep.report.local.grid.rows[0].keyword, "auto detailing naples");
  assert.ok(rep.report.local.grid.rows[0].shareTop3 > rep.report.local.grid.rows[0].shareTop3Before, "more of the area than the scan before");
  const pic = rep.report.local.grid.pictures;
  assert.equal(pic.length, 1, "one picture for the one scanned keyword");
  assert.equal(pic[0].keyword, "auto detailing naples");
  assert.equal(pic[0].now.cells.length, 5, "the 5 x 5 grid itself, read from the stored scan");
  assert.ok(pic[0].before && pic[0].before.shareTop3 < pic[0].now.shareTop3, "the scan before it beside the newest");
  assert.equal((rep.html.match(/class="g" role="img"/g) || []).length, 2, "two grids drawn, side by side");
  assert.match(rep.html, /Top 3: \d+%/);
  assert.equal(rep.report.local.gbp.rows[0].name, "So Fresh Test Detailers", "the shop first, then the businesses compared");
  assert.deepEqual(rep.report.local.shots, [], "a picture that can't be fetched is left out of the page");
  assert.match(rep.html, /Where you show on the Google map/);
  assert.match(rep.html, /Google Business Profile/);
  assert.doesNotMatch(withoutBrandFurniture(rep.html), /shop[\s._-]*positioner/i);
  log("  ok: client_report — the map grid and the Business Profile sections from the server's data; an unfetchable picture left out");

  // The routes refuse before spending when the file store is missing.
  const r = await srv.app("POST", `/api/market/shots/take?client=${P.id}&check=f1&confirm=1`);
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.match(r.body.message, /only a Google results page/);
  const r2 = await srv.app("POST", `/api/market/shots/take?client=${P.id}&check=nope&confirm=1`);
  assert.equal(r2.status, 409);
  assert.match(r2.body.message, /not in the server's store/);
  const r3 = await srv.app("POST", `/api/market/shots/take?client=${P.id}&check=o2&confirm=1`);
  assert.equal(r3.status, 409, "a good check, but this server has no file store: refused before any spend");
  assert.match(r3.body.message, /file storage is not set up/);
  log("  ok: the picture route refuses a map/Finder list, an unknown check and a missing file store before any spend");
}

main()
  .then(async () => {
    log("\nreport extras MCP check: passed");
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
