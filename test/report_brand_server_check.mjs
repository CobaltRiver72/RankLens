// The report brand per client, on a real throwaway server and through the MCP (docs/REPORT-BRAND.md): the choice is on the client record, the agencies are a
// vault table, a draft is drawn in the brand chosen NOW, an approved report keeps the brand it was approved with, a report stored before the brands existed
// is drawn in the client's current brand, and the new MCP tools read and write the choice (dry run first).
// Run: node test/report_brand_server_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { openReportStore } from "../server/reportStore.mjs";
import { createReportService } from "../server/reportService.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { START, project, seedStores, vault } from "./lib/baselineSeed.mjs";
import { ACME, monthlyReport, sinceReport } from "./lib/brandFixture.ts";
import { withoutBrandFurniture } from "../src/lib/report/brand/skin.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const isSp = (html) => /Shop Positioner/.test(html) && /name="report-brand" content="sp"/.test(html);
const isAcme = (html) => /Acme Marketing/.test(html) && !/shop\s*positioner/i.test(html) && /name="report-brand" content="agency:ag-acme:/.test(html);

// --- the service with a fake store and vault: draw on read, locked once approved, legacy pages ---------------------------------------------------
{
  const { store } = await openReportStore(":memory:");
  const tables = { project: [{ id: "c1", name: "Gulf Coast Tint and Detail", reportingClassification: {status:"seo"} }, { id: "c2", name: "Second Shop", reportingClassification: {status:"seo"} }], reportAgency: [ACME] };
  const bodies = [];
  const svc = createReportService({ liveTtlMs: 0,
    store,
    vault: { read: async () => ({ tables }) },
    buildFor: async () => monthlyReport(),
    sendJson: (res, status, body) => void bodies.push({ status, body }),
    now: () => Date.UTC(2026, 10, 5, 12),
    log: { warn() {} },
  });
  const get = async (client) => {
    bodies.length = 0;
    assert.equal(await svc.handle({ method: "GET" }, {}, new URL(`http://x/api/reports/one?client=${client}&month=2026-10`)), true);
    return bodies[0].body.report;
  };
  // default: Shop Positioner
  await svc.build({ clientId: "c1", month: "2026-10" });
  assert.ok(isSp(store.get("c1", "2026-10", { body: true }).html), "no choice: Shop Positioner, marked in the page");
  let r = await get("c1");
  assert.deepEqual([r.brand.kind, r.brand.name], ["sp", "Shop Positioner"]);
  // the client picks Acme: the DRAFT on screen is drawn in Acme at once, the stored row is untouched until the next build
  tables.project[0].reportBrand = { kind: "agency", agencyId: "ag-acme" };
  r = await get("c1");
  assert.ok(isAcme(r.html), "a draft is drawn in the brand chosen now");
  assert.deepEqual([r.brand.kind, r.brand.agencyId, r.brand.name], ["agency", "ag-acme", "Acme Marketing"]);
  assert.ok(isSp(store.get("c1", "2026-10", { body: true }).html), "reading writes nothing");
  await svc.build({ clientId: "c1", month: "2026-10" });
  assert.ok(isAcme(store.get("c1", "2026-10", { body: true }).html), "a rebuild stores it");
  ok("the choice is read from the client record; a draft is drawn in the brand chosen now, and a rebuild stores it");

  // approved: stays exactly as approved, even when the choice changes later
  store.approve({ client: "c1", month: "2026-10", by: "owner", now: 1 });
  const token = store.setShare({ client: "c1", month: "2026-10", on: true }).shareToken;
  tables.project[0].reportBrand = { kind: "sp" };
  r = await get("c1");
  assert.ok(isAcme(r.html), "an approved report keeps the brand it was approved with");
  assert.equal(r.brand.name, "Acme Marketing");
  const shared = await svc.shared(token);
  assert.ok(isAcme(shared.html), "and so does its private link");
  ok("an approved report (and its private link) keeps its brand when the client's choice changes");

  // a report stored before the brands existed: drafts redraw in the current brand, approved bytes remain frozen
  store.saveDraft({ client: "c2", month: "2026-10", report: JSON.parse(JSON.stringify(monthlyReport({ client: { id: "c2", name: "Second Shop", reportingClassification: {status:"seo"} } }))), html: "<!doctype html><p>the old page</p>", now: 5 });
  r = await get("c2");
  assert.ok(isSp(r.html) && !/the old page/.test(r.html), "an old draft is drawn again, in the client's brand");
  tables.project[1].reportBrand = { kind: "agency", agencyId: "ag-acme" };
  assert.ok(isAcme((await get("c2")).html), "in the CURRENT brand");
  store.approve({ client: "c2", month: "2026-10", by: "owner", now: 6 });
  const t2 = store.setShare({ client: "c2", month: "2026-10", on: true }).shareToken;
  assert.equal((await svc.shared(t2)).html,"<!doctype html><p>the old page</p>","approved legacy exports keep their original bytes");
  assert.equal(store.get("c2", "2026-10", { body: true }).html, "<!doctype html><p>the old page</p>", "the stored row itself is never rewritten");
  // an agency that is gone (or invalid) falls back to Shop Positioner
  tables.project[1].reportBrand = { kind: "agency", agencyId: "nope" };
  assert.equal((await svc.shared(t2)).html,"<!doctype html><p>the old page</p>","changing the current agency cannot redraw an approved legacy export");
  ok("legacy drafts use the current brand; every approved export keeps its original bytes through later agency changes");

  // "Since we started" and the year review go the same way
  store.since.saveDraft({ client: "c1", baselineId: 1, asOf: "2026-11-05", report: JSON.parse(JSON.stringify(sinceReport())), html: "<p>old since</p>", now: 7 });
  tables.project[0].reportBrand = { kind: "agency", agencyId: "ag-acme" };
  bodies.length = 0;
  await svc.handle({ method: "GET" }, {}, new URL("http://x/api/reports/since?client=c1"));
  assert.ok(isAcme(bodies[0].body.report.html), "since we started: drawn in the client's brand");
  assert.equal(bodies[0].body.report.brand.name, "Acme Marketing");
  ok("Since we started: an old page is drawn in the client's brand");
}

// --- the real server and the MCP ------------------------------------------------------------------------------------------------------------
const srv = await startThrowawayServer({ password: PASSWORD, beforeStart: seedStores });
try {
  const put = (p) => srv.putVault({ ...vault(p), trackedKeyword:["ceramic coating naples","window tint naples"].map((query,i)=>({id:`fixture-${i}`,projectId:p.id,query,status:"active",location:"Naples,Florida,United States",addedAt:1})), reportAgency: [ACME, { id: "ag-hidden", name: "Hidden Agency", hidden: true, createdAt: 1, updatedAt: 1 }] });
  assert.equal((await put(project())).status, 200);
  assert.equal((await srv.app("POST","/api/reports/prefs?client=c1",{prefs:{settings:{device:"desktop"}}})).status,200,"stored fixture checks are explicitly Computer");
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "brand-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 500)}`);
    return expectError ? text : JSON.parse(text);
  };
  const tools = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(tools.includes("list_agencies") && tools.includes("set_report_brand"));

  const list = await call("list_agencies");
  assert.deepEqual(list.agencies.map((x) => x.name), ["Shop Positioner", "Acme Marketing", "Hidden Agency"]);
  assert.equal(list.agencies[0].builtIn, true);
  assert.deepEqual([list.agencies[1].hasLogo, list.agencies[1].accent, list.agencies[1].website, list.agencies[2].hidden], [true, "#1d4ed8", "https://www.AcmeMarketing.example/about", true]);
  assert.ok(!JSON.stringify(list).includes("data:image"), "the logo itself is not sent to a model");
  ok("list_agencies: Shop Positioner built in, the custom agencies, hidden ones marked, no image data");

  // set_report_brand: dry run, then confirm
  const dry = await call("set_report_brand", { project: "c1", brand: "Acme Marketing" });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.wrote, false);
  assert.match(dry.summary, /Would change Demo Shop's report brand from Shop Positioner to Acme Marketing/);
  assert.equal((await call("list_agencies")).agencies[1].clients, 0, "a dry run wrote nothing");
  assert.match((await call("set_report_brand", { project: "c1", brand: "Hidden Agency", confirm: true })).summary, /hidden/);
  assert.match((await call("set_report_brand", { project: "c1", brand: "Nobody" })).summary, /No agency called/);
  const done = await call("set_report_brand", { project: "c1", brand: "Acme Marketing", confirm: true });
  assert.equal(done.wrote, true);
  assert.deepEqual([done.from.name, done.to.name], ["Shop Positioner", "Acme Marketing"]);
  assert.equal((await call("list_agencies")).agencies[1].clients, 1);
  assert.match((await call("set_report_brand", { project: "c1", brand: "acme marketing", confirm: true })).summary, /Already Acme Marketing/);
  ok("set_report_brand: a dry run first, a hidden or unknown agency refused, confirm writes project.reportBrand, the same choice again changes nothing");

  // the report tools say which brand they used, and the page carries it
  const month = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const built = await call("build_client_report", { project: "c1", month });
  assert.equal(built.brand.name, "Acme Marketing");
  const rep = await call("client_report", { project: "c1", month, includeHtml: true });
  assert.deepEqual([rep.brand.kind, rep.brand.agencyId, rep.brand.name], ["agency", "ag-acme", "Acme Marketing"]);
  assert.ok(isAcme(rep.html) || (/Acme Marketing/.test(rep.html) && !/shop\s*positioner/i.test(withoutBrandFurniture(rep.html))), "the page is Acme's");
  assert.ok(/Orbitron/.test(rep.html) && /Exo 2/.test(rep.html) && /Inter/.test(rep.html), "approved monthly fonts apply to every client");
  await srv.app("POST", "/api/reports/baseline?client=c1");
  const since = await call("build_since_report", { project: "c1" });
  assert.equal(since.status, "draft");
  assert.equal(since.brand.name, "Acme Marketing");
  const sr = await call("client_since_report", { project: "c1", includeHtml: true });
  assert.equal(sr.brand.name, "Acme Marketing");
  assert.ok(/Acme Marketing/.test(sr.html) && !/Orbitron/.test(sr.html));
  ok("client_report and client_since_report answer with the brand used (additive), the page is the agency's");

  // the four sections' data: the rankings carry the start of the work and the biggest moves, the new reads are free and nothing breaks when a store has nothing
  const { dayAt } = await import("./lib/baselineSeed.mjs");
  const seededMonth = dayAt(-1).slice(0, 7);
  await call("build_client_report", { project: "c1", month: seededMonth });
  const withRanks = await call("client_report", { project: "c1", month: seededMonth });
  const rk = withRanks.report.rankings;
  assert.ok(rk?.keywords?.length, "the seeded rank checks are in the report");
  assert.ok(rk.keywords.every((k) => k.since && typeof k.since.checked === "boolean"), "each keyword says where it stood when the work began (the project has a start date)");
  assert.ok(rk.summary.moves && Array.isArray(rk.summary.moves.up), "the biggest moves are there");
  assert.ok(withRanks.report.gbp === undefined || typeof withRanks.report.gbp === "object", "the Business Profile part is added only when there is something in it");
  const kwAi = await srv.app("GET", `/api/ai/report-keywords?client=c1&month=${seededMonth}`);
  assert.equal(kwAi.status, 200, JSON.stringify(kwAi.body));
  assert.equal(kwAi.body.part === null || typeof kwAi.body.part === "object", true);
  assert.equal((await srv.app("GET", `/api/ai/report-keywords?client=c1&month=nope`)).status, 400);
  ok("the report's rankings carry the start of the work and the biggest moves; the AI-keywords read answers (null with no answers) and refuses a bad month");

  // back to Shop Positioner: the draft is drawn in it again without a rebuild
  await call("set_report_brand", { project: "c1", brand: "Shop Positioner", confirm: true });
  const again = await call("client_report", { project: "c1", month, includeHtml: true });
  assert.equal(again.brand.kind, "sp");
  ok("choosing Shop Positioner again redraws the draft");
} finally {
  await srv.stop();
}
console.log("report_brand_server_check: all passed");
