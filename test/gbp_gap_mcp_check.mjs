// The map competitors and the profile gap through a REAL MCP client against a REAL throwaway server (docs/COMP-GAP-PLAN.md Part G):
// suggest_competitors gives topMaps5 (the client left out, each with its cid), set_keyword_map_competitors (dryRun first; the client's own
// listing refused; names filled from the map check), gbp_gap (the lines with their evidence, services unknown without tracking), and
// set_gbp_tracking shows how many of the businesses are chosen map competitors and stores the number the owner agreed. Nothing real is read.
// Run: node test/gbp_gap_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const log = (...a) => console.log(...a);
const DAY = 86_400_000;
const NAPLES = "Naples,Florida,United States";
const KW = "auto detailing naples";
const P = { id: "p-gap-mcp", name: "So Fresh Test Detailers", client: "https://sofresh.invalid/", domain: "sofresh.invalid", createdAt: 1, updatedAt: 1, business: { gmbName: "So Fresh Test Detailers" } };
const hours = { mon: [[480, 1020]], tue: [[480, 1020]], wed: [[480, 1020]], thu: [[480, 1020]], fri: [[480, 1020]] };
const biz = (rank, title, cid, extra) => ({ type: "maps", rankGroup: rank, title, cid, category: "Auto detailing service", isClaimed: true, workHours: hours, ...extra });
const now = Date.now();

const srv = await startThrowawayServer({
  password: "gbp gap check",
  async beforeStart(stateDir) {
    const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    store.addCheck({
      id: "m1", projectId: P.id, keyword: KW, kind: "maps", locationName: NAPLES, device: "desktop", depth: 100, checkedAt: now - DAY,
      items: [
        biz(1, "Detail Pros", "111", { domain: "detailpros.invalid", ratingValue: 4.9, ratingVotes: 210, totalPhotos: 120, additionalCategories: ["Paint protection film service"] }),
        biz(2, "Naples Auto Spa", "222", { domain: "autospa.invalid", ratingValue: 4.8, ratingVotes: 180, totalPhotos: 90, additionalCategories: ["Paint protection film service", "Window tinting service"] }),
        biz(3, "So Fresh Test Detailers", "42", { domain: "sofresh.invalid", ratingValue: 4.4, ratingVotes: 40, totalPhotos: 8, additionalCategories: [] }),
        biz(4, "Coast Coatings", "333", { domain: "coast.invalid", ratingValue: 4.7, ratingVotes: 150, totalPhotos: 70, additionalCategories: ["Paint protection film service"] }),
      ],
    }, "schedule");
    store.addCheck({ id: "o1", projectId: P.id, keyword: KW, locationName: NAPLES, device: "desktop", depth: 20, checkedAt: now - DAY, items: ["detailpros.invalid", "sofresh.invalid", "autospa.invalid"].map((d, i) => ({ type: "organic", rankGroup: i + 1, domain: d, url: `https://${d}/`, title: d })) }, "schedule");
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
const vault = async (name) => ((await (await fetch(`${srv.base}/__vault/tables?names=${name}`, { headers: { cookie: srv.cookie } })).json()).tables[name] ?? []);

async function main() {
  const put = await srv.putVault({ project: [P], trackedKeyword: [{ id: `${P.id}|${KW}`, projectId: P.id, query: KW, status: "active", addedAt: 1, location: "Naples, FL", tier: "money" }], serpCheck: [], workItem: [], annotation: [], issue: [], "~tombstones": [] });
  assert.equal(put.status, 200, JSON.stringify(put.body));

  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = "gbp gap check";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "gbp-gap-check", version: "1" });
  await client.connect(b);
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const t of ["suggest_competitors", "set_keyword_map_competitors", "gbp_gap"]) assert.ok(tools.includes(t), t);

  // 1. Suggestions: the top businesses of the map check, the client left out, each with its cid.
  const sug = await call("suggest_competitors", { keyword: KW });
  const k = sug.keywords[0];
  assert.equal(k.mapsChecked, true);
  assert.deepEqual(k.topMaps5.map((s) => [s.cid, s.name, s.position]), [["111", "Detail Pros", 1], ["222", "Naples Auto Spa", 2], ["333", "Coast Coatings", 4]], "the client's own listing (#3) is left out");
  assert.deepEqual(k.chosenMaps, []);
  assert.ok(k.topOrganic5.length > 0, "the organic pick is still there");
  log("  ok: suggest_competitors — topMaps5 (cids, positions, the client left out) beside topOrganic5; nothing chosen for the owner");

  // 2. Choosing: dryRun first, the client refused, names filled from the map check.
  const dry = await call("set_keyword_map_competitors", { keyword: KW, businesses: [{ cid: "111" }, { cid: "222" }], dryRun: true });
  assert.equal(dry.wrote, false);
  assert.deepEqual(dry.mapCompetitors.map((c) => [c.cid, c.name, c.chosenBy]), [["111", "Detail Pros", "claude"], ["222", "Naples Auto Spa", "claude"]]);
  assert.ok(!(await vault("trackedKeyword"))[0].mapCompetitors, "a dry run writes nothing");
  await call("set_keyword_map_competitors", { keyword: KW, businesses: [{ cid: "42" }] }, { expectError: true });
  await call("set_keyword_map_competitors", { keyword: "not tracked", businesses: [{ cid: "111" }] }, { expectError: true });
  const set = await call("set_keyword_map_competitors", { keyword: KW, businesses: [{ cid: "111" }, { cid: "222" }] });
  assert.equal(set.wrote, true);
  assert.match(set.note, /main \(money\) keyword/);
  const row = (await vault("trackedKeyword"))[0];
  assert.deepEqual(row.mapCompetitors.map((c) => [c.cid, c.name, c.domain, c.chosenBy]), [["111", "Detail Pros", "detailpros.invalid", "claude"], ["222", "Naples Auto Spa", "autospa.invalid", "claude"]]);
  assert.equal(row.tier, "money", "the rest of the keyword is untouched");
  assert.deepEqual((await call("suggest_competitors", { keyword: KW })).keywords[0].chosenMaps.map((c) => c.cid), ["111", "222"]);
  log("  ok: set_keyword_map_competitors — dryRun writes nothing, the client's own listing and an untracked keyword refused, names and websites filled from the map check, the keyword's other fields untouched");

  // 3. The gap: lines with evidence, from the map checks (no tracking: services unknown, said so).
  const gap = await call("gbp_gap", { keyword: KW });
  const g = gap.keywords[0];
  assert.deepEqual([g.keyword, g.main, g.gbpTracking, g.label], [KW, true, false, "evidence-not-a-decision"]);
  assert.deepEqual(g.chosen.map((c) => c.cid), ["111", "222"]);
  const texts = g.lines.map((l) => l.text);
  assert.ok(texts.includes(`2 of 2 list "Paint protection film service" as an extra category; you don't.`), JSON.stringify(texts));
  const line = g.lines.find((l) => /Paint protection film service/.test(l.text));
  assert.match(line.evidence[0], /^Detail Pros, read \d{4}-\d{2}-\d{2}$/, "which business, read on which day");
  assert.equal(g.services.known, false);
  assert.ok(g.numbers.find((n) => n.measure === "Reviews").youAreBehind, "40 reviews against 195");
  assert.ok(g.competitors.every((c) => c.source === "map check"));
  const all = await call("gbp_gap");
  assert.deepEqual(all.keywords.map((x) => x.keyword), [KW], "without a keyword: every main keyword that has map competitors");
  log("  ok: gbp_gap — the lines with the businesses and the day read, services unknown without tracking, every main keyword when none is named");

  // 4. The switch: how many are chosen map competitors, and what the owner agreed is stored.
  // Default (2026-10-23): with map competitors chosen, ONLY the client and those are read: no nearby fill-ins.
  const ask0 = await call("set_gbp_tracking", { on: true });
  assert.equal(ask0.wrote, false);
  assert.equal(ask0.list, "chosen");
  assert.match(ask0.summary, /would read 3 business\(es\) \(the client and the chosen map competitors only, no fill-ins\): about \$/);
  assert.ok(ask0.businesses.every((b) => b.you || b.chosen), "nothing unchosen is read");
  const askCap = await call("set_gbp_tracking", { on: true, cap: 2 });
  assert.equal(askCap.businesses.length, 2);
  assert.equal(askCap.leftOutByCap, 1, "the cap leaves one chosen competitor out, and says so");
  // The old selection, asked for by name: the chosen ones first, then nearby businesses to fill up.
  const ask = await call("set_gbp_tracking", { on: true, list: "auto" });
  assert.equal(ask.wrote, false);
  assert.match(ask.summary, /would read 4 business\(es\) \(2 of them map competitors chosen for main keywords, read first\): about \$/);
  assert.ok(!(await vault("project"))[0].gbpTracking, "nothing is written without confirm");
  await call("set_gbp_tracking", { on: true, list: "auto", confirm: true });
  assert.equal((await vault("project"))[0].gbpTracking.businesses, 4, "the number the owner agreed is kept: choosing more later never raises what is read");
  log("  ok: set_gbp_tracking — the chosen ones counted in the cost, nothing written without confirm, the agreed number stored");
}

main()
  .then(async () => {
    log("\ngbp gap MCP check: passed");
    await srv.stop();
    setTimeout(() => process.exit(0), 200).unref();
  })
  .catch(async (e) => {
    console.error(e);
    console.error("--- server log ---\n" + srv.log().slice(-3000));
    await srv.stop();
    process.exitCode = 1;
    setTimeout(() => process.exit(1), 200).unref();
  });
