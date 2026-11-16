// FIX 21 through a real server and a real MCP client: set_serp_check_aside, set_broken_checks_aside, reread_goto_results, rescore_grid_scans, ai_cycles, report_layout summary,
// and the readers that must leave a set-aside check out (list_serp_checks, rank_history, positions_table). A throwaway state directory, no DataForSEO key: nothing can spend.
// Run: node test/fix21_mcp_check.mjs (through tsx; mcp/node_modules installed)
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { openAiStore } from "../server/aiStore.mjs";
import { gridPoints } from "../src/lib/grid/geometry.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const NAPLES = "Naples,Florida,United States";
const now = Date.now();
const at = (n) => now - n * DAY;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const HOME = { lat: 39.7392, lng: -104.9903 };
const P = { id: "p-f21", name: "Fix Twentyone Detailing", client: "https://client.example/", domain: "client.example", createdAt: 1, updatedAt: 1, homePoint: { ...HOME, source: "gbp", confirmedAt: 1, cid: "777" } };
const org = (rows) => rows.map(([rank, domain, title, url]) => ({ type: "organic", rankGroup: rank, domain, title: title ?? domain, url: url ?? `https://${domain}/` }));
const GOOD = org([[1, "rival.example", "Rival PPF Naples, FL"], [2, "client.example", "Fix Twentyone"], [3, "other.example", "Other Naples"]]);
const OUT = org([[1, "a.example", "Elite Wraps Dallas, TX"], [2, "b.example", "Max Tint Phoenix, AZ"], [3, "c.example", "Pro PPF Atlanta, GA"], [4, "e.example", "Miami Wraps, Miami, FL"], [5, "f.example", "Chicago PPF, Chicago, IL"], [6, "g.example", "Boston Tint Boston, MA"], [7, "d.example", "Local Shop Naples, FL"]]);
const THREE_OUT = org([[1, "a.example", "Elite Wraps Dallas, TX"], [2, "b.example", "Max Tint Phoenix, AZ"], [3, "c.example", "Pro PPF Atlanta, GA"], [4, "d.example", "Local Shop Denver, CO"]]);
const goto = (shop) => `https://www.google.com/goto?url=${encodeURIComponent(`https://${shop}/ppf/`)}`;

const srv = await startThrowawayServer({
  password: "fix21 check",
  async beforeStart(stateDir) {
    const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    const add = (o) => assert.ok(store.addCheck({ projectId: P.id, keyword: "ppf near me", locationName: NAPLES, device: "mobile", depth: 20, itemTypes: ["organic"], ...o }, "schedule"));
    add({ id: "g1", checkedAt: at(6), items: GOOD, resultsCount: 90000 });
    add({ id: "g2", checkedAt: at(5), items: GOOD, resultsCount: 90000 });
    add({ id: "hand-1", checkedAt: at(7), items: GOOD, resultsCount: 90000 }); // a hand-made check: the app also keeps a copy of it in the vault
    add({ id: "bad1", checkedAt: at(3), items: OUT, resultsCount: 0 }); // the broken one: 6 of the top 10 are 600+ miles from the Denver pin
    add({ id: "bad2", keyword: "window tint near me", checkedAt: at(3) + 1000, items: OUT, resultsCount: 0 });
    add({ id: "held1", keyword: "ceramic near me", checkedAt: at(3) + 2000, items: THREE_OUT, resultsCount: 0 }); // 3 of 10 out of area: held for a person
    // A goto-wrapped result stored the old way (domain google.com): the shop is at #3.
    add({ id: "go1", keyword: "paint protection film centennial", device: "desktop", checkedAt: at(4), items: org([[1, "rival.example"], [2, "other.example"]]), resultsCount: 1000 });
    store.db.prepare("INSERT INTO serp_item (check_id, type, pos, domain, url, title) VALUES ('go1', 'organic', 3, 'google.com', ?, 'Client')").run(goto("client.example"));
    // DecoTinting-style grid scan: the shop's own pin is 777 with another website.
    store.createScan({ id: "gs1", client: P.id, keyword: "window tinting sheridan co", center: HOME, size: 5, spacing: 1, zoom: 12, device: "desktop", startedAt: at(10), cost: 0.015 });
    store.addGridPoints("gs1", gridPoints(HOME, { size: 5, spacingMiles: 1, zoom: 12 }).map((p, i) => ({ ...p, rank: null, top: i === 24 ? ["9", "5", "8", "6", "4"] : ["777", "9", "5", "8", "6"] })), [{ key: "777", title: "DeCo Tint PPF Wrap", domain: "tintamerica.example" }, { key: "9", title: "Rival", domain: "rival.example" }]);
    store.finishScan("gs1", { status: "done", finishedAt: at(10) + 60_000 });
    store.close();
    // AI rounds: ChatGPT asked 3 of 4 prompts early in the month and all 4 later; Gemini's later round has one answer still waiting.
    const ai = (await openAiStore(path.join(stateDir, "ai", "ai.sqlite"))).store;
    const early = at(12);
    const late = at(2);
    const runs = [];
    const mk = (platform, cycleAt, prompts, tag) => prompts.forEach((pr) => runs.push({ id: `${tag}|${pr}`, client: P.id, promptId: pr, promptText: `prompt ${pr}`, promptKind: "commercial", platform, sample: 1, kind: "cycle", cycleAt }));
    mk("chatgpt", early, ["a", "b", "c"], "ce");
    mk("chatgpt", late, ["a", "b", "c", "d"], "cl");
    mk("gemini", late, ["a", "b", "c", "d"], "gl");
    ai.addRuns(runs, early);
    for (const r of runs) if (r.id !== "gl|d") ai.db.prepare("UPDATE ai_run SET status = 'done', done_at = ? WHERE id = ?").run(r.cycleAt + 60_000, r.id);
    ai.db.prepare("UPDATE ai_run SET status = 'posted' WHERE id = 'gl|d'").run();
    ai.close?.();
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
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
  return body;
}

async function main() {
  const kw = (q) => ({ id: `${P.id}|${q}`, projectId: P.id, query: q, status: "active", addedAt: 1, location: "Naples, FL" });
  assert.equal((await srv.putVault({ project: [P], trackedKeyword: ["ppf near me", "window tint near me", "ceramic near me", "paint protection film centennial"].map(kw), serpCheck: [{ id: "hand-1", projectId: P.id, keyword: "ppf near me", locationName: NAPLES, device: "mobile", depth: 20, checkedAt: at(7), items: GOOD, itemTypes: ["organic"], createdBy: "person" }], workItem: [], annotation: [], issue: [], "~tombstones": [] })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = "fix21 check";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "fix21-check", version: "1" });
  await client.connect(b);

  // --- set_serp_check_aside: dry run, confirm, every reader, bring back ----------------------------------------------------------------------------------------
  const dry = await call("set_serp_check_aside", { checkId: "g2", aside: true, reason: "test" });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.wrote, false);
  assert.match(dry.summary, /Would set aside/);
  let list = await call("list_serp_checks", { keyword: "ppf near me", days: 30 });
  assert.deepEqual(list.checks.map((c) => c.id), ["hand-1", "g1", "g2", "bad1"], "the dry run changed nothing");
  const real = await call("set_serp_check_aside", { checkId: "g2", aside: true, reason: "ran from the wrong place", confirm: true });
  assert.equal(real.wrote, true);
  assert.equal(real.check.setAside.by, "claude");
  assert.equal(real.check.setAside.reason, "ran from the wrong place");
  list = await call("list_serp_checks", { keyword: "ppf near me", days: 30 });
  assert.deepEqual(list.checks.map((c) => c.id), ["hand-1", "g1", "bad1"], "list_serp_checks leaves it out");
  assert.equal(list.setAsideLeftOut, 1);
  assert.match(list.setAsideNote, /includeSetAside: true/);
  const listAll = await call("list_serp_checks", { keyword: "ppf near me", days: 30, includeSetAside: true });
  assert.deepEqual(listAll.checks.map((c) => c.id), ["hand-1", "g1", "g2", "bad1"]);
  assert.equal(listAll.checks.find((c) => c.id === "g2").setAside.by, "claude");
  assert.equal(listAll.setAsideLeftOut, undefined);
  const hist = await call("rank_history", { keyword: "ppf near me", start: dayOf(at(20)), end: dayOf(now) });
  const histAll = await call("rank_history", { keyword: "ppf near me", start: dayOf(at(20)), end: dayOf(now), includeSetAside: true });
  const dfs = (h) => h.points.filter((p) => p.source === "dataforseo").length;
  assert.equal(dfs(histAll) - dfs(hist), 1, "rank_history leaves the set-aside check out unless asked");
  // A hand-made check also lives in the vault: set aside in the store, it must not come back through the vault copy.
  const h0 = await call("rank_history", { keyword: "ppf near me", start: dayOf(at(20)), end: dayOf(now) });
  assert.ok(h0.points.some((p) => p.fetchedAt.startsWith(dayOf(at(7)))), "hand-1 counts before it is set aside");
  await call("set_serp_check_aside", { checkId: "hand-1", aside: true, reason: "test: hand-made", confirm: true });
  const h1 = await call("rank_history", { keyword: "ppf near me", start: dayOf(at(20)), end: dayOf(now) });
  assert.ok(!h1.points.some((p) => p.fetchedAt.startsWith(dayOf(at(7)))), "a set-aside hand-made check does not come back from the vault copy");
  const h2 = await call("rank_history", { keyword: "ppf near me", start: dayOf(at(20)), end: dayOf(now), includeSetAside: true });
  assert.ok(h2.points.some((p) => p.fetchedAt.startsWith(dayOf(at(7)))), "includeSetAside brings it back");
  await call("set_serp_check_aside", { checkId: "hand-1", aside: false, confirm: true });
  // The wrong client's id is refused.
  const wrong = await srv.app("POST", `/api/market/checks/aside?client=other-client&id=g1&aside=1`);
  assert.equal(wrong.status, 404, "a check of another client cannot be set aside through this client");
  const pt = await call("positions_table", { keywords: ["ppf near me"], devices: "mobile" });
  assert.match(String(pt.rows[0][5]), new RegExp(dayOf(at(3))), "positions_table reads the newest check (the broken one, still in use here)");
  await call("set_serp_check_aside", { checkId: "bad1", aside: true, reason: "broken", confirm: true });
  const pt2 = await call("positions_table", { keywords: ["ppf near me"], devices: "mobile" });
  assert.match(String(pt2.rows[0][5]), new RegExp(dayOf(at(6))), "with the newer ones set aside, positions_table reads the newest check that still counts (g1)");
  assert.equal(pt2.rows[0][2], 2, "and the shop is #2 there, not 'not in top 20'");
  assert.equal(pt2.setAsideLeftOut, 2);
  const ptAll = await call("positions_table", { keywords: ["ppf near me"], devices: "mobile", includeSetAside: true });
  assert.match(String(ptAll.rows[0][5]), new RegExp(dayOf(at(3))), "includeSetAside reads the newest, set aside or not");
  const back = await call("set_serp_check_aside", { checkId: "g2", aside: false, confirm: true });
  assert.equal(back.wrote, true);
  assert.equal(back.check.setAside, undefined);
  list = await call("list_serp_checks", { keyword: "ppf near me", days: 30 });
  assert.deepEqual(list.checks.map((c) => c.id), ["hand-1", "g1", "g2"], "brought back: counts again (bad1 is still aside)");
  await call("set_serp_check_aside", { checkId: "bad1", aside: false, confirm: true });
  await call("set_serp_check_aside", { checkId: "nope-id", aside: true, confirm: true }, { expectError: true });
  ok("set_serp_check_aside: dry run first, confirm sets it aside as Claude; list_serp_checks, rank_history and positions_table leave it out and say so; includeSetAside reads it; bring back");

  // --- set_broken_checks_aside: dry run lists, confirm applies ---------------------------------------------------------------------------------------------------
  const from = dayOf(at(5));
  const to = dayOf(at(2));
  const dryB = await call("set_broken_checks_aside", { from, to });
  assert.equal(dryB.dryRun, true);
  assert.equal(dryB.wouldSetAside, 2);
  assert.deepEqual(dryB.checkIds.sort(), ["bad1", "bad2"]);
  const fs = await import("node:fs");
  const review = fs.readFileSync(dryB.reviewFile, "utf8");
  assert.match(review, /DRY RUN: nothing has been set aside/);
  assert.match(review, /\| Fix Twentyone Detailing \| ppf near me \| mobile \| \d{4}-\d{2}-\d{2} \| 7 of 7 \| Boston MA/, "the dry run is written as a readable table: client, keyword, device, day, out of area, farthest places");
  assert.match(review, /ceramic near me/, "the held-back list is in it too");
  assert.deepEqual(dryB.checks.map((c) => [c.client, c.keyword, c.device, c.day].join(" | ")).sort(), [`${P.name} | ppf near me | mobile | ${dayOf(at(3))}`, `${P.name} | window tint near me | mobile | ${dayOf(at(3))}`].sort());
  assert.match(dryB.checks[0].why, /more than 60 miles/);
  assert.deepEqual(dryB.heldBack.map((c) => c.checkId), ["held1"]);
  assert.equal((await call("list_serp_checks", { keyword: "ppf near me", days: 30 })).checks.length, 4, "the dry run wrote nothing");
  const dryIds = await call("set_broken_checks_aside", { checkIds: [...dryB.checkIds, "g1", "held1", "no-such-check"] });
  assert.equal(dryIds.dryRun, true);
  assert.deepEqual([dryIds.given, dryIds.wouldSetAside, dryIds.alreadyAside, dryIds.skippedShopFound.map((x) => x.checkId), dryIds.notInStore, dryIds.reconciled], [5, 3, 0, ["g1"], ["no-such-check"], true], "an id list dry run says per id what would happen (g1 has the shop at #2)");
  assert.equal(dryIds.skippedShopFound[0].rank, 2);
  const doneB = await call("set_broken_checks_aside", { from, to, checkIds: dryB.checkIds, confirm: true });
  assert.equal(doneB.setAside, 2);
  const againB = await call("set_broken_checks_aside", { from, to, confirm: true });
  assert.equal(againB.setAside, 0, "running it again sets nothing twice");
  const heldB = await call("set_broken_checks_aside", { from, to, checkIds: ["held1"], confirm: true });
  assert.equal(heldB.setAside, 1, "a held-back check the owner looked at can be set aside by naming its id");
  const left = await call("list_serp_checks", { keyword: "ppf near me", days: 30 });
  assert.deepEqual(left.checks.map((c) => c.id), ["hand-1", "g1", "g2"]);
  const all = await call("list_serp_checks", { keyword: "ppf near me", days: 30, includeSetAside: true });
  assert.equal(all.checks.find((c) => c.id === "bad1").setAside.by, "claude");
  assert.match(all.checks.find((c) => c.id === "bad1").setAside.reason, /FIX-21 apply list/, "the default reason is kept with each");
  ok("set_broken_checks_aside: the dry run lists client / keyword / device / day / why and the held-back one; an id list sets exactly those aside (shop found is skipped, the answer reconciles); twice sets nothing twice");

  // --- reread_goto_results ------------------------------------------------------------------------------------------------------------------------------------
  const dryG = await call("reread_goto_results", {});
  assert.equal(dryG.dryRun, true);
  assert.equal(dryG.checksAffected, 1);
  assert.deepEqual([dryG.checks[0].keyword, dryG.checks[0].clientRankBefore, dryG.checks[0].clientRankAfter, dryG.checks[0].rankChanged], ["paint protection film centennial", null, 3, true]);
  assert.equal(dryG.wrote, false);
  const doneG = await call("reread_goto_results", { confirm: true });
  assert.equal(doneG.resultsChanged, 1);
  assert.equal((await call("reread_goto_results", { confirm: true })).resultsChanged, 0);
  const ptG = await call("positions_table", { keywords: ["paint protection film centennial"], devices: "desktop" });
  assert.equal(ptG.rows[0][2], 3, "positions_table now reads the shop at #3");
  ok("reread_goto_results: the dry run shows rank before/after, confirm applies, twice changes nothing; positions_table reads the shop afterwards");

  // --- rescore_grid_scans ----------------------------------------------------------------------------------------------------------------------------------------
  const dryR = await call("rescore_grid_scans", {});
  assert.equal(dryR.dryRun, true);
  assert.equal(dryR.matchedClientBy.cid, "777", "the client's cid comes from its pin");
  assert.deepEqual([dryR.scans[0].before.shareTop3, dryR.scans[0].after.shareTop3, dryR.scans[0].matchedBy, dryR.scans[0].listingWebsite], [0, 96, "cid", "tintamerica.example"]);
  const doneR = await call("rescore_grid_scans", { confirm: true });
  assert.equal(doneR.wrote, true);
  const gr = await call("grid_results", { keyword: "window tinting sheridan co" });
  assert.equal(gr.you?.shareOfTop3Percent ?? gr.summary?.shareOfTop3Percent ?? JSON.stringify(gr).match(/"shareOfTop3Percent":\s*(\d+)/)?.[1] * 1, 96);
  const undo = await call("rescore_grid_scans", { scanIds: ["gs1"], undo: true });
  assert.equal(undo.restored, 1);
  ok("rescore_grid_scans: matched by the client's cid, 0% → 96% in the dry run, grid_results reads 96% after confirm, undo puts it back");

  // --- ai_cycles --------------------------------------------------------------------------------------------------------------------------------------------------
  const cy = await call("ai_cycles", { from: dayOf(at(20)), to: dayOf(now) });
  const find = (platform, day) => cy.cycles.find((c) => c.platform === platform && c.scope === "prompts" && c.cycleAt.startsWith(day));
  assert.equal(find("chatgpt", dayOf(at(12))).promptsAsked, 3);
  assert.equal(find("chatgpt", dayOf(at(12))).full, false);
  assert.equal(find("chatgpt", dayOf(at(2))).full, true);
  assert.equal(find("chatgpt", dayOf(at(2))).answers, 4);
  assert.equal(find("gemini", dayOf(at(2))).full, false);
  assert.match(find("gemini", dayOf(at(2))).notFullBecause, /still waiting/);
  assert.ok(cy.newestFull.some((id) => id.startsWith("chatgpt|cycle|prompts|")));
  assert.ok(!cy.newestFull.some((id) => id.startsWith("gemini|")), "no full round for gemini in the range");
  ok("ai_cycles: per tool, cycle id, dates, prompts asked/answered, answers, full or not (and why), the newest full round");

  // --- report_layout summary: a small answer, never the whole layout ----------------------------------------------------------------------------------------
  const lay = await client.callTool({ name: "report_layout", arguments: { project: P.id, month: "2026-10", summary: true } });
  assert.ok(!lay.isError, String(lay.content?.[0]?.text).slice(0, 300));
  const L = JSON.parse(lay.content[0].text);
  assert.equal(L.summary, true);
  assert.ok(Array.isArray(L.sections) && Array.isArray(L.selections) && Array.isArray(L.parts));
  ok("report_layout summary: true returns the shape (sections, selections, part sizes)");
}

try {
  await main();
  console.log("fix21_mcp_check: ok");
} catch (e) {
  console.error(e);
  console.error("--- server log tail ---\n" + srv.log().slice(-1500));
  process.exitCode = 1;
} finally {
  await srv.stop();
  process.exit(process.exitCode ?? 0);
}
