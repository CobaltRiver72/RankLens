// MCP session A §11: report headline edit/revert, build_all_reports, the AI rollups, gbp_history and the opportunity reads through a real
// MCP client on a throwaway server with a throwaway Search Console store and market store. Nothing real is read; no keys; nothing spends.
// Run: node test/mcp_report_admin_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const DAY = 86_400_000;
const to = Math.floor(Date.now() / DAY) - 3;
const prevFrom = to - 55;
const day = (n) => new Date(n * DAY).toISOString().slice(0, 10);
const SITE = "sc-domain:alpha.invalid";
const lastMonth = (() => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
})();

const srv = await startThrowawayServer({
  password: PASSWORD,
  async beforeStart(stateDir) {
    const { openGscStore } = await import("../server/gscStore.mjs");
    fs.mkdirSync(path.join(stateDir, "gsc"), { recursive: true });
    const o = await openGscStore(path.join(stateDir, "gsc", "gsc.sqlite"));
    assert.ok(o.ok, o.reason);
    const rows = { total: [], query: [], page: [], queryPage: [], device: [], country: [] };
    for (let d = prevFrom; d <= to; d++) {
      const now = d > to - 28;
      rows.total.push({ day: d, keys: [], clicks: 5, impressions: 100, position: 6 });
      // [query, page, clicks, impressions, position] per day, before and now
      const spec = [
        ["ceramic coating naples", "https://alpha.invalid/ceramic/", now ? 1 : 3, 30, 6],
        ["old winter special", "https://alpha.invalid/winter/", now ? 0 : 2, now ? 0 : 20, 8],
        ["window tint near me", "https://alpha.invalid/tint/", 1, 40, 9],
        ["alpha detail", "https://alpha.invalid/", 2, 6, 1],
        ["tint naples", "https://alpha.invalid/tint/", 0, 25, 7],
      ];
      for (const [q, pg, clicks, imp, pos] of spec) {
        if (!imp) continue;
        rows.query.push({ day: d, keys: [q], clicks, impressions: imp, position: pos });
        rows.page.push({ day: d, keys: [pg], clicks, impressions: imp, position: pos });
      }
    }
    o.store.replaceDays(SITE, prevFrom, to, rows, () => true);
    o.store.setTracked(SITE, true);
    o.store.close();
    const m = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    const t0 = Date.parse("2026-10-01T10:00:00Z");
    m.putProfile("p-a", "42", t0, { cid: "42", title: "Alpha Detail", rating: 4.5, reviews: 100, totalPhotos: 20, isClaimed: true, category: "Car detailer" });
    m.putProfile("p-a", "42", t0 + DAY, { cid: "42", title: "Alpha Detail", rating: 4.6, reviews: 104, totalPhotos: 22, isClaimed: true, category: "Car detailer" });
    m.close();
  },
});
try {
  const mk = (id, name, extra = {}) => ({ id, name, client: `${id}.invalid`, domain: `${id}.invalid`, createdAt: 1, updatedAt: 1, reportingClassification: { status: "seo", source: "test" }, ...extra });
  const A = mk("p-a", "Alpha Detail", { domain: "alpha.invalid", client: "alpha.invalid", gscProperty: SITE, aiTracking: { on: true, tier: "core", platforms: ["chatgpt"], cadence: "weekly", starredDaily: false, apiPromptLimit: 10 } });
  const B = mk("p-b", "Bravo Tint");
  const empty = { trackedKeyword: [], linkPlanItem: [], placementKit: [], placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], "~tombstones": [] };
  assert.equal((await srv.putVault({ project: [A, B], ...empty })).status, 200);
  const reg = [{ clientId: "p-a", projectId: "p-a", name: "Alpha Detail", domain: "alpha.invalid", gscProperty: SITE, rules: { brandTerms: ["alpha detail"], cities: ["naples"], services: ["ceramic coating", "window tint"] } }];
  assert.equal((await srv.app("POST", "/api/companion/v1/clients/sync", { clients: reg })).status, 200);

  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "report-admin-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 700)}`);
    return expectError ? text : JSON.parse(text);
  };
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["set_report_headline", "revert_report_headline", "build_all_reports", "ai_portfolio", "ai_competitors", "ai_tick", "gbp_history", "opportunities"]) assert.ok(tools.includes(n), n);

  // --- reports
  const noReport = await call("set_report_headline", { project: "p-a", month: lastMonth, lines: ["A line."] }, true);
  assert.match(noReport, /No report is built/);
  const bd = await call("build_all_reports", { dryRun: true });
  assert.deepEqual(bd.withoutReport.sort(), ["Alpha Detail", "Bravo Tint"]);
  assert.equal(bd.wrote, false);
  const built = await call("build_all_reports");
  assert.equal(built.wrote, true, JSON.stringify(built));
  assert.equal(built.run.built, 2);
  assert.match((await call("build_all_reports")).summary, /Nothing to build/);
  const stored = (await srv.app("GET", `/api/reports/one?client=p-a&month=${lastMonth}`)).body.report;
  assert.equal(stored.status, "draft");
  const builtHeadline = stored.report.headline;
  const hdry = await call("set_report_headline", { project: "p-a", lines: ["Clicks held steady this month.", "Two pages gained ground."], dryRun: true });
  assert.match(hdry.summary, /^Would replace/);
  assert.deepEqual((await srv.app("GET", `/api/reports/one?client=p-a&month=${lastMonth}`)).body.report.report.headline, builtHeadline, "dry run writes nothing");
  await call("set_report_headline", { project: "p-a", lines: ["a", "b", "c", "d", "e", "f"] }, true);
  await call("set_report_headline", { project: "p-a", lines: ["Shop Positioner did this."] }, true);
  const set = await call("set_report_headline", { project: "p-a", lines: ["Clicks held steady this month.", "Two pages gained ground."] });
  assert.equal(set.wrote, true, JSON.stringify(set));
  const edited = (await srv.app("GET", `/api/reports/one?client=p-a&month=${lastMonth}`)).body.report;
  assert.deepEqual(edited.report.headline, ["Clicks held steady this month.", "Two pages gained ground."]);
  assert.equal(edited.status, "draft", "still a draft: approving is the owner's click");
  const rv = await call("revert_report_headline", { project: "p-a" });
  assert.equal(rv.wrote, true);
  assert.deepEqual((await srv.app("GET", `/api/reports/one?client=p-a&month=${lastMonth}`)).body.report.report.headline, builtHeadline);
  assert.match((await call("revert_report_headline", { project: "p-a" })).summary, /Nothing to change/);
  // an approved report is locked (the owner approves in the app)
  assert.equal((await srv.app("POST", `/api/reports/approve?client=p-b&month=${lastMonth}`, { confirm: true })).status, 200);
  assert.match(await call("set_report_headline", { project: "p-b", lines: ["Late edit."] }, true), /approved and locked/);
  ok("reports: build_all_reports (dry run lists who, builds drafts, never touches existing), headline edit (dry run writes nothing, rule-checked, ≤5 lines) and revert, an approved report is locked");

  // --- AI
  const port = await call("ai_portfolio");
  assert.equal(port.trackingOn, 1);
  assert.equal(port.clients.find((c) => c.project === "Alpha Detail").on, true);
  const comp = await call("ai_competitors", { project: "p-a" });
  assert.ok(Array.isArray(comp.competitors) && comp.runs === 0);
  const tickPv = await call("ai_tick", { project: "p-a" });
  assert.equal(tickPv.needsConfirm, true);
  assert.match(tickPv.summary, /Pass confirm: true/);
  await call("ai_tick", { project: "p-b" }, true);
  assert.ok(tickPv.confirmToken, "the preview carries the server's signed quote");
  assert.match((await call("ai_tick", { project: "p-a", confirm: true })).tokenNote, /confirmToken/, "no token: only the preview again, with the reason");
  const tick = await call("ai_tick", { project: "p-a", confirm: true, confirmToken: tickPv.confirmToken });
  assert.equal(tick.wrote, true);
  const sam = await call("set_ai_tracking", { project: "p-a", samples: { chatgpt: 3 }, dryRun: true });
  assert.equal(sam.wouldBe?.samples?.chatgpt ?? sam.changes?.[0]?.after?.aiTracking?.samples?.chatgpt, 3);
  await call("set_ai_tracking", { project: "p-a", samples: { nonsense: 3 } }, true);
  await call("set_ai_tracking", { project: "p-a", samples: { chatgpt: 9 } }, true);
  ok("AI: ai_portfolio, ai_competitors, ai_tick (preview until confirm; refused while tracking is off), set_ai_tracking takes samples");

  // --- gbp_history
  const gh = await call("gbp_history", { project: "p-a", cid: "42" });
  assert.equal(gh.days, 2);
  assert.deepEqual(gh.history.map((x) => [x.rating, x.reviews, x.photos]), [[4.5, 100, 20], [4.6, 104, 22]]);
  assert.match(await call("gbp_history", { project: "p-a" }, true), /no cid|isn't in the stored map checks/);
  assert.match((await call("gbp_history", { project: "p-a", cid: "999" })).note, /No profile snapshots/);
  ok("gbp_history: daily rating, reviews and photos, oldest first; an unread business says so");

  // --- opportunities
  const dec = await call("opportunities", { project: "p-a", preset: "decaying" });
  const names = dec.rows.map((r) => r.keyword);
  assert.ok(names.includes("ceramic coating naples") && names.includes("old winter special"));
  const lost = dec.rows.find((r) => r.keyword === "old winter special");
  assert.equal(lost.lost, true, "a keyword with clicks before and none now is lost");
  assert.equal(lost.deltaClicks, -2 * 28);
  const cc = dec.rows.find((r) => r.keyword === "ceramic coating naples");
  assert.equal(cc.clicks, 28);
  assert.equal(cc.prevClicks, 84);
  assert.equal(cc.deltaClicks, -56);
  assert.ok(!names.includes("tint naples"), "steady keywords are not decaying");
  assert.match(dec.comparedWith, /→/);
  const near = await call("opportunities", { project: "p-a", preset: "nearme", compare: false });
  const nearNames = near.rows.map((r) => r.keyword);
  assert.ok(nearNames.includes("window tint near me") && nearNames.includes("tint naples"), "near-me and a city in the query are both local");
  assert.ok(!nearNames.includes("alpha detail"), "a brand search is not a local one");
  const brand = await call("opportunities", { project: "p-a", preset: "branded", compare: false });
  assert.deepEqual(brand.rows.map((r) => r.keyword), ["alpha detail"]);
  const low = await call("opportunities", { project: "p-a", preset: "lowctr", compare: false });
  assert.ok(low.rows.every((r) => r.position <= 10 && r.ctrGapPts > 0));
  const pages = await call("opportunities", { project: "p-a", level: "pages", preset: "decaying" });
  assert.ok(pages.rows.some((r) => r.page === "https://alpha.invalid/winter/" && r.lost));
  assert.ok(pages.rows.every((r) => typeof r.extraClicksPerMonth === "number" && "ctrGapPts" in r), "page-level opportunity score and CTR gap");
  await call("opportunities", { project: "p-a", level: "pages", preset: "nearme" }, true);
  await call("opportunities", { project: "p-a", preset: "decaying", compare: false }, true);
  await call("opportunities", { project: "p-b" }, true);
  ok("opportunities: decaying (with lost keywords and the change against the period before), near-me, branded, low-CTR, pages with their own score and CTR gap; bad combinations refused");
} finally {
  await srv.stop();
}
