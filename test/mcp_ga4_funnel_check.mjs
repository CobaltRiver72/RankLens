// Claude's "After the click" tools (mcp/tools/ga4Funnel.mjs): search_funnel, pages_without_leads, change_leads, through a real MCP client on a real
// server on a throwaway state directory. Analytics comes from GA-1's fake Google (ingested into the throwaway ga4.sqlite before the server
// starts); Search Console days are made up. Nothing real is read and the tools only read. Each answer is compared with the screens' own route.
// Run: node test/mcp_ga4_funnel_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { createFakeGa4 } from "./lib/fakeGa4.mjs";
import { openGscStore, toDay } from "../server/gscStore.mjs";
import { openGa4Store } from "../server/ga4Store.mjs";
import { createGa4Google } from "../server/ga4Google.mjs";
import { createGa4Ingest } from "../server/ga4Ingest.mjs";

const log = (...a) => console.log(...a);
const PW = "ga4 funnel check";
const NOW = Date.parse("2026-04-15T16:00:00Z");
const START = "2026-03-18";
const END = "2026-04-14";
const P = { id: "p-precision", name: "Precision Auto Styling", client: null, domain: "precisionx.com", gscProperty: "sc-domain:precisionx.com", createdAt: 1, updatedAt: 1, ga4: { propertyId: "111", leadEvents: null } };
const PLAIN = { id: "p-plain", name: "Plain Shop", client: null, domain: "plain.invalid", createdAt: 1, updatedAt: 1 };
const KW = "ppf alpharetta";

const srv = await startThrowawayServer({
  password: PW,
  async beforeStart(stateDir) {
    // Analytics: the fake Google, ingested once into the state directory the server will open.
    const fake = createFakeGa4({ properties: { 111: { name: "Precision Auto Styling", timeZone: "America/New_York", created: "2026-01-01", keyEvents: ["click_call", "generate_lead"], uri: "https://www.precisionx.com" } } });
    const google = createGa4Google({ getToken: async () => "tok", fetchFn: fake.fetchFn, sleep: async () => {}, log: { log() {}, warn() {} } });
    fs.mkdirSync(path.join(stateDir, "ga4"), { recursive: true });
    const g = await openGa4Store(path.join(stateDir, "ga4", "ga4.sqlite"));
    assert.ok(g.ok);
    const ingest = createGa4Ingest({ store: g.store, google, listClients: async () => [{ client: P.id, propertyId: "111", leadEvents: null }], now: () => NOW, pauseMs: 0, log: { log() {}, warn() {} } });
    await ingest.runAll();
    g.store.close();
    // Search Console: the keyword ranks on two pages.
    fs.mkdirSync(path.join(stateDir, "gsc"), { recursive: true });
    const o = await openGscStore(path.join(stateDir, "gsc", "gsc.sqlite"));
    assert.ok(o.ok, o.reason);
    const rows = { total: [], query: [], page: [], queryPage: [], device: [], country: [] };
    const A = "https://www.precisionx.com/ppf/";
    const B = "https://www.precisionx.com/";
    for (let d = toDay(START) - 5; d <= toDay(END); d++) {
      rows.total.push({ day: d, keys: [], clicks: 14, impressions: 280, position: 6 });
      rows.query.push({ day: d, keys: [KW], clicks: 9, impressions: 200, position: 5 });
      rows.queryPage.push({ day: d, keys: [KW, A], clicks: 6, impressions: 150, position: 4 }, { day: d, keys: [KW, B], clicks: 3, impressions: 50, position: 9 });
      rows.page.push({ day: d, keys: [A], clicks: 8, impressions: 190, position: 4 }, { day: d, keys: [B], clicks: 6, impressions: 90, position: 8 });
    }
    o.store.replaceDays("sc-domain:precisionx.com", toDay(START) - 5, toDay(END), rows, () => true);
    o.store.setTracked("sc-domain:precisionx.com", true);
    o.store.close();
  },
});
let client;
async function call(name, args = {}, { expectError = false } = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "";
  assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 600)}`);
  return expectError ? text : JSON.parse(text);
}
try {
  assert.equal((await srv.putVault({ project: [P, PLAIN], trackedKeyword: [], "~tombstones": [] })).status, 200);
  const sync = await srv.app("POST", "/api/companion/v1/clients/sync", { clients: [{ clientId: "precision", projectId: P.id, name: P.name, domain: P.domain, gscProperty: P.gscProperty, rules: {} }] });
  assert.equal(sync.status, 200, JSON.stringify(sync.body));
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PW;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "ga4-funnel-check", version: "1" });
  await client.connect(b);
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["search_funnel", "pages_without_leads", "change_leads"]) assert.ok(tools.includes(n), `${n} is registered`);
  // read-only: none of them takes dryRun or confirm (they change nothing, so there is nothing to confirm)
  for (const t of (await client.listTools()).tools.filter((x) => ["search_funnel", "pages_without_leads", "change_leads"].includes(x.name))) assert.ok(!("confirm" in (t.inputSchema.properties ?? {})) && !("dryRun" in (t.inputSchema.properties ?? {})), `${t.name} only reads`);

  const route = async (p) => (await srv.app("GET", p)).body;

  log("\n1. search_funnel for a page: the same numbers as the screens");
  const pg = await call("search_funnel", { project: P.id, page: "https://www.precisionx.com/ppf/", start: START, end: END });
  const fr = await route(`/api/ga4/screens/funnel?client=${P.id}&start=${START}&end=${END}&pages=${encodeURIComponent("https://www.precisionx.com/ppf/")}`);
  assert.equal(pg.funnel.visits, fr.totals.sessions);
  assert.equal(pg.funnel.leads, fr.totals.leads);
  assert.equal(pg.funnel.leadRate, fr.totals.leadRate, "the route's rate, not a second formula");
  assert.equal(pg.funnel.clicks, 8 * 28, "Search Console clicks of that page over the 28 days");
  assert.equal(pg.funnel.impressions, 190 * 28);
  assert.ok(pg.funnel.visits > 0);
  assert.equal(pg.funnel.visitsPerClick, pg.funnel.visits / pg.funnel.clicks);
  assert.ok(pg.notes.some((n) => /Leads = click_call, generate_lead/.test(n)), "what a lead is is said");
  log("  ok");

  log("\n2. search_funnel for a keyword: through its ranking pages");
  const kw = await call("search_funnel", { project: P.id, keyword: KW, start: START, end: END });
  assert.equal(kw.funnel.clicks, 9 * 28);
  assert.equal(kw.funnel.impressions, 200 * 28);
  assert.equal(kw.pages.length, 2);
  const both = await route(`/api/ga4/screens/funnel?client=${P.id}&start=${START}&end=${END}&pages=${encodeURIComponent("https://www.precisionx.com/ppf/|https://www.precisionx.com/")}`);
  assert.equal(kw.funnel.visits, both.totals.sessions, "a keyword's visits are its ranking pages' visits");
  assert.equal(kw.funnel.leads, both.totals.leads);
  assert.match(kw.visitsAndLeadsAreFor, /2 pages this keyword ranks on/, "said, so nobody quotes them as the keyword's own");
  const nothing = await call("search_funnel", { project: P.id, keyword: "never ranked anywhere", start: START, end: END });
  assert.equal(nothing.funnel.visits, null);
  assert.match(nothing.note, /no page ranking/);
  await call("search_funnel", { project: P.id, start: START, end: END }, { expectError: true });
  await call("search_funnel", { project: P.id, keyword: KW, page: "x.com/a" }, { expectError: true });
  log("  ok");

  log("\n3. a period that starts before Analytics does says so");
  const early = await call("search_funnel", { project: P.id, page: "https://www.precisionx.com/ppf/", start: "2025-12-20", end: "2026-01-20" });
  assert.ok(early.notes.some((n) => /Analytics only starts on 2026-01-01/.test(n)), JSON.stringify(early.notes));
  assert.ok(early.funnel.visits > 0, "numbers from that day on, not a fake zero");
  log("  ok");

  log("\n4. pages_without_leads");
  const nl = await call("pages_without_leads", { project: P.id, start: START, end: END, min: 1 });
  const nr = await route(`/api/ga4/screens/no-leads?client=${P.id}&start=${START}&end=${END}&min=1`);
  assert.equal(nl.leadsTracked, true);
  assert.equal(nl.total, nr.total);
  assert.deepEqual(nl.pages.map((x) => [x.page, x.visits]), nr.rows.map((x) => [x.page, x.sessions]));
  const huge = await call("pages_without_leads", { project: P.id, start: START, end: END, min: 100000 });
  assert.equal(huge.total, 0);
  log("  ok");

  log("\n5. change_leads");
  const cl = await call("change_leads", { project: P.id, day: "2026-02-20", page: "https://www.precisionx.com/ppf/", windowDays: 28 });
  const cr = (await route(`/api/ga4/screens/change-leads?client=${P.id}&day=2026-02-20&page=${encodeURIComponent("https://www.precisionx.com/ppf/")}&days=28`)).windows[0];
  assert.equal(cl.windows.length, 1);
  assert.equal(cl.windows[0].before.visits, cr.before.sessions);
  assert.equal(cl.windows[0].after.leads, cr.after.leads);
  assert.equal(cl.windows[0].state, "complete");
  const short = await call("change_leads", { project: P.id, day: "2026-04-04", windowDays: 28 });
  assert.match(short.windows[0].state, /so far \(10 of 28 days\)/);
  assert.ok(short.windows[0].perDay.visitsAfter > 0, "a window not over is read per day");
  const future = await call("change_leads", { project: P.id, day: "2026-04-14", windowDays: 28 });
  assert.equal(future.windows[0].after, null);
  assert.match(future.windows[0].state, /not started/);
  log("  ok");

  log("\n6. a client without Analytics: said plainly, nothing invented");
  for (const [name, args] of [["search_funnel", { project: PLAIN.id, page: "plain.invalid/a" }], ["pages_without_leads", { project: PLAIN.id }], ["change_leads", { project: PLAIN.id, day: "2026-02-20" }]]) {
    const r = await call(name, args);
    assert.equal(r.connected, false, name);
    assert.match(r.message, /not connected to Google Analytics/);
    assert.equal(r.funnel, undefined);
  }
  log("  ok");
  log("\nmcp ga4 funnel check: ok");
} finally {
  await srv.stop();
}
process.exit(0);
