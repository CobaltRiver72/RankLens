// The server's feed for the report's Rankings and market changes (/api/market/report-data), from a real market store on a throwaway server.
// Run: node test/report_data_server_check.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { REPORT_RELEASE_ID } from "../server/reportPolicy.mjs";
import { openMarketStore } from "../server/marketStore.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const at = (d) => Date.parse(`${d}T10:00:00Z`);
const org = (n, domainAt) => Array.from({ length: 20 }, (_, i) => ({ type: "organic", rankGroup: i + 1, domain: i + 1 === n ? "demo-shop.invalid" : `o${i}.invalid`, url: `https://${i + 1 === n ? "demo-shop.invalid" : `o${i}.invalid`}/` }));
const maps = (n) => Array.from({ length: 6 }, (_, i) => ({ type: "maps", rankGroup: i + 1, title: i + 1 === n ? "Demo Shop" : `Rival ${i}`, domain: i + 1 === n ? "demo-shop.invalid" : undefined, cid: i + 1 === n ? "c-you" : `r${i}` }));
const srv = await startThrowawayServer({
  beforeStart: async (stateDir) => {
    const { store } = await openMarketStore(path.join(stateDir, "market", "market.sqlite"));
    const put = (id, kind, kw, day, items) => store.addCheck({ id, projectId: "c1", keyword: kw, kind, locationName: "Naples,Florida,United States", device: "desktop", depth: 20, checkedAt: at(day), items, itemTypes: [kind] }, "schedule");
    put("o1", "organic", "ceramic coating naples", "2026-08-31", org(14));
    put("o2", "organic", "ceramic coating naples", "2026-09-28", org(3));
    put("m1", "maps", "ceramic coating naples", "2026-08-31", maps(5));
    put("m2", "maps", "ceramic coating naples", "2026-09-28", maps(2));
    put("o3", "organic", "other month only", "2026-07-02", org(2));
    store.addEvents([
      { id: "e1", project: "c1", keyword: "ceramic coating near me", kind: "page-type-change", severity: "high", at: at("2026-09-12"), day: "2026-09-12", summary: "Google now shows more directories for \"ceramic coating near me\"." },
      { id: "e2", project: "c1", keyword: "x", kind: "organic-move", severity: "normal", at: at("2026-09-12"), day: "2026-09-12", summary: "someone moved" },
      { id: "e3", project: "c1", keyword: "y", kind: "feature-appear", severity: "info", at: at("2026-09-13"), day: "2026-09-13", summary: "an info-level thing" },
      { id: "e4", project: "c1", keyword: "z", kind: "page-type-change", severity: "normal", at: at("2026-08-05"), day: "2026-08-05", summary: "an August change" },
    ]);
    store.close?.();
  },
});
try {
  assert.equal((await srv.putVault({ project: [{ id: "c1", name: "Demo Shop", client: "https://demo-shop.invalid/", createdAt: 1, updatedAt: 1, reportingClassification: { status: "seo", source: "test" } }], trackedKeyword: [{id:"tk",projectId:"c1",query:"ceramic coating naples",status:"active",location:"Naples,Florida,United States",addedAt:1}], servicePage: [{id:"core-tint",projectId:"c1",name:"Window Tinting",url:"https://demo-shop.invalid/window-tinting/",core:true,keywords:["ceramic coating naples"]}], workItem: [], annotation: [], issue: [], "~tombstones": [] })).status, 200);
  assert.equal((await srv.app("POST","/api/reports/prefs?client=c1",{prefs:{settings:{device:"desktop"}}})).status,200,"fixture explicitly selects its recorded Computer source");
  const built = (await srv.app("POST", "/api/reports/build?client=c1&month=2026-09", {})).body;
  assert.equal(built.ok,true,JSON.stringify(built));assert.equal(built.report.report.builtWith.release,REPORT_RELEASE_ID);assert.equal(built.report.report.setup.services.length,1,"Default server builder reads every actual core service, not an empty MCP-only inventory");assert.match(built.report.report.setup.cohort,/core-tint/);
  const d = (await srv.app("GET", "/api/market/report-data?client=c1&month=2026-09")).body;
  assert.equal(d.ok, true, JSON.stringify(d));
  const k = d.rankings.keywords.find((x) => x.keyword === "ceramic coating naples");
  assert.deepEqual([k.google.start, k.google.end, k.map.start, k.map.end, k.comparable], [14, 3, 5, 2, true]);
  assert.equal(d.rankings.keywords.length, 1, "only keywords checked in the month");
  assert.deepEqual(d.rankings.summary.reachedTop3, ["ceramic coating naples"]);
  assert.deepEqual(d.market.map((m) => m.keyword), ["ceramic coating near me"], "only a notable change of Google's results, in the month; not a position move, not info, not August");
  assert.match(d.market[0].text, /Google now shows more directories/);
  assert.equal((await srv.app("GET", "/api/market/report-data?client=c1&month=2026-13")).status, 400);
  assert.equal((await srv.app("GET", "/api/market/report-data?client=c1")).status, 400);
  assert.equal((await srv.app("GET", "/api/market/report-data?client=nope&month=2026-09")).status, 404);
  const none = (await srv.app("GET", "/api/market/report-data?client=c1&month=2025-01")).body;
  assert.equal(none.rankings, null, "a month with no checks has no Rankings");
  assert.deepEqual(none.market, []);
  console.log("  ✓ /api/market/report-data: the month's rankings (start → end, Google and map pack) and notable market changes from the stored checks; a bad month is 400, an unknown client 404, an empty month has nothing");
} finally {
  await srv.stop();
}
console.log("report_data_server_check: all passed");
process.exit(0);
