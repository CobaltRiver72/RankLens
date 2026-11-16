// FIX 24: the report-searches tools through the real MCP registry, auth and HTTP routes, against a throwaway server (no key, no network, nothing spent).
//   report_searches (read), suggest_report_searches (read), set_report_searches (dry run until confirm: true; every search must be tracked; [] clears).
// Run: node test/mcp_report_searches_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { SERVER_INSTRUCTIONS } from "../mcp/instructions.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PW = "searches check";
const lastMonth = (() => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
})();
const P = { cities: ["Naples, FL"], id: "p-srch", name: "Search Detailer", domain: "search-detailer.invalid", client: "search-detailer.invalid", createdAt: 1, updatedAt: 1, reportingClassification: { status: "seo", source: "test" } };
const KW = [["ppf naples", "money", true], ["window tint naples", "money", true], ["ceramic coating naples", "supporting", true], ["retired search", "supporting", false]];

const srv = await startThrowawayServer({
  password: PW,
  env: { RANKLENS_REPORTS_POST_LIMIT: "500" },
  async beforeStart(stateDir) {
    const m = await openMarketStore(path.join(stateDir, "market", "market.sqlite"));
    let n = 0;
    for (const [kw, rank] of [["ppf naples", 2], ["window tint naples", 12]]) {
      for (const kind of ["organic", "maps"]) {
        m.store.addCheck({ id: `fx-${n++}`, projectId: P.id, keyword: kw, locationName: "Naples,Florida,United States", device: "mobile", kind, depth: 20, checkedAt: Date.parse(`${lastMonth}-28T12:00:00Z`), items: kind === "organic" ? [{ type: "organic", domain: P.domain, rankGroup: rank }, { type: "organic", domain: "rival.invalid", rankGroup: 1 }] : [{ type: "maps", title: P.name, domain: P.domain, cid: "you", rankGroup: 2 }, { type: "maps", title: "Rival", domain: "rival.invalid", cid: "rival", rankGroup: 1 }] }, "test");
      }
    }
    m.store.close();
  },
});

try {
  const empty = { workItem: [], playbook: [], annotation: [], gamePlanItem: [], issue: [], linkPlanItem: [], linkBudget: [], serpCheck: [], linkAction: [], trackedKeyword: [], servicePage: [], sitePage: [], reportAgency: [] };
  const tracked = KW.map(([query, tier, on], i) => ({ id: `kw${i}`, projectId: P.id, query, location: "Naples, FL", tier, status: on ? "active" : "retired" }));
  assert.equal((await srv.putVault({ ...empty, project: [P], trackedKeyword: tracked, servicePage: [{ id: "svc", projectId: P.id, name: "Paint Protection Film", core: true, mainKeyword: "ppf naples", keywords: ["ppf naples"] }, { id: "svc2", projectId: P.id, name: "Window Tinting", core: true, mainKeyword: "window tint naples", keywords: ["window tint naples"] }] })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PW;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "report-searches-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 900)}`);
    return expectError ? { error: text } : JSON.parse(text);
  };
  const base = { project: P.id, month: lastMonth };

  const names = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["report_searches", "suggest_report_searches", "set_report_searches"]) {
    assert.ok(names.includes(n), n);
    assert.match(SERVER_INSTRUCTIONS, new RegExp(n), `the instructions name ${n}`);
  }
  ok("the three tools are registered and named in the standing instructions");

  // nothing set
  const none = await call("report_searches", base);
  assert.deepEqual(none.searches, []);
  assert.equal(none.tracked, 3, "three active tracked searches (a retired one does not count)");

  // the suggestion: read-only, tracked searches only, each with why
  const sug = await call("suggest_report_searches", base);
  assert.equal(sug.tracked, 3);
  assert.ok(sug.searches.length >= 2 && sug.searches.length <= 3, JSON.stringify(sug.searches));
  assert.deepEqual(sug.searches.filter((s) => s.kind === "main").map((s) => s.search), ["ppf naples", "window tint naples"], "each core service's main search");
  assert.match(sug.searches[0].why, /^main search of Paint Protection Film/);
  assert.ok(sug.searches.every((s) => KW.some(([q, , on]) => on && q === s.search)), "only tracked searches");
  assert.deepEqual((await call("report_searches", base)).searches, [], "suggesting saves nothing");
  await call("suggest_report_searches", { ...base, size: 5 }, true);
  ok("suggest_report_searches: core mains first, why for each, tracked only, nothing saved; size below 10 is refused");

  // set: an unknown search refuses the whole call and names it; a retired one is not tracked
  const bad = await call("set_report_searches", { ...base, searches: ["ppf naples", "bogus search", "retired search"], confirm: true }, true);
  assert.match(bad.error, /bogus search/);
  assert.match(bad.error, /retired search/);
  assert.deepEqual((await call("report_searches", base)).searches, [], "nothing saved");
  // dry run first
  const dry = await call("set_report_searches", { ...base, searches: ["PPF Naples", "window tint naples"] });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.wrote, false);
  assert.deepEqual(dry.changes[0].after, ["ppf naples", "window tint naples"], "the tracked spelling");
  assert.deepEqual((await call("report_searches", base)).searches, [], "a dry run writes nothing");
  // confirm
  const done = await call("set_report_searches", { ...base, searches: ["PPF Naples", "window tint naples"], confirm: true });
  assert.equal(done.wrote, true);
  const saved = await call("report_searches", base);
  assert.deepEqual(saved.searches, ["ppf naples", "window tint naples"]);
  assert.equal(saved.count, 2);
  // the same again changes nothing
  assert.equal((await call("set_report_searches", { ...base, searches: ["ppf naples", "window tint naples"], confirm: true })).wrote, false);
  // the report build reads it; the layout shows it among the client's preferences
  await call("build_client_report", base);
  assert.deepEqual((await call("report_layout", { ...base, summary: false })).preferences.searches, ["ppf naples", "window tint naples"]);
  // a draft override must be tracked searches too
  await call("edit_report_draft", { ...base, searches: ["bogus search"] }, true);
  await call("edit_report_draft", { ...base, searches: ["ppf naples"] });
  assert.deepEqual((await call("report_searches", base)).draftOverride, ["ppf naples"]);
  await call("edit_report_draft", { ...base, searches: null });
  assert.equal((await call("report_searches", base)).draftOverride, null);
  // the built draft obeys the list: only the listed search is a row, and it comes back when the list is cleared
  const rows = async () => (await call("client_report", base)).html;
  const before = await rows();
  assert.match(before, /window tint naples/, "without a list both searches are rows");
  await call("set_report_searches", { ...base, searches: ["ppf naples"], confirm: true });
  const listedHtml = await rows();
  assert.doesNotMatch(listedHtml, /window tint naples/, "an unlisted search is not in the draft");
  assert.match(listedHtml, /ppf naples/);
  await call("set_report_searches", { ...base, searches: ["ppf naples", "window tint naples"], confirm: true });
  // clear
  const cleared = await call("set_report_searches", { ...base, searches: [], confirm: true });
  assert.equal(cleared.wrote, true);
  assert.deepEqual((await call("report_searches", base)).searches, []);
  ok("set_report_searches: unknown or retired searches refuse the whole call; dry run first; confirm writes; [] clears; a draft may override");
} finally {
  await srv.stop();
}
console.log("mcp_report_searches_check: all passed");
