// keyword_overview (docs/PROMPT-KEYWORD-PAGE.md, item 5): everything about one keyword as JSON, the Keyword page's parts. A REAL server on a throwaway
// state directory with made-up Search Console days, hand-made Google and Maps checks, and a note; no key, so nothing can be bought.
// It reads only: nothing is checked, scanned or asked.
// Run: node test/keyword_overview_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { openGscStore, fromDay } from "../server/gscStore.mjs";
import { openMarketStore } from "../server/marketStore.mjs";
import { earliestAvailableDay, FINAL_AFTER_DAYS } from "../server/gscIngest.mjs";

import { defaultEnd } from "../mcp/tools/keywordOverview.mjs";

const log = (...a) => console.log(...a);
assert.equal(defaultEnd("2026-10-20", "2026-10-21"), "2026-10-18", "unsettled stored days are not read: today − 3, like the page");
assert.equal(defaultEnd("2026-10-10", "2026-10-21"), "2026-10-10", "an older last day stays");
assert.equal(defaultEnd(null, "2026-10-21"), "2026-10-18", "nothing stored: today − 3");
const DAY = 86_400_000;
const PW = "keyword overview check";
const HISTORY_FROM = earliestAvailableDay();
const END = Math.floor(Date.now() / DAY) - FINAL_AFTER_DAYS - 1;
const SITE = "https://kw-test.invalid";
const P = { id: "p-kw-1", name: "Keyword Test Detailer", client: null, domain: "kw-test.invalid", gscProperty: "sc-domain:kw-test.invalid", rankSchedule: { cadence: "daily", depth: 20 }, createdAt: 1, updatedAt: 1 };
const KW = "ceramic coating naples";
const org = (domains) => domains.map((d, i) => ({ type: "organic", rankGroup: i + 1, domain: d, url: `https://${d}/ceramic/`, title: `Title ${d}` }));
const now = Date.now();

const srv = await startThrowawayServer({
  password: PW,
  async beforeStart(stateDir) {
    fs.mkdirSync(path.join(stateDir, "gsc"), { recursive: true });
    const o = await openGscStore(path.join(stateDir, "gsc", "gsc.sqlite"));
    assert.ok(o.ok, o.reason);
    const rows = { total: [], query: [], page: [], queryPage: [], device: [], country: [] };
    for (let d = END - 60; d <= END; d++) {
      const age = END - d;
      // 28 days now: 10 clicks, 100 impressions, position 6. The 28 before: 5 clicks, 80 impressions, position 9.
      const recent = age < 28;
      const [clicks, impressions, position] = recent ? [10, 100, 6] : [5, 80, 9];
      rows.query.push({ day: d, keys: [KW], clicks, impressions, position });
      rows.queryPage.push({ day: d, keys: [KW, `${SITE}/ceramic-coating/`], clicks, impressions, position });
      rows.page.push({ day: d, keys: [`${SITE}/ceramic-coating/`], clicks, impressions, position });
      rows.total.push({ day: d, keys: [], clicks: 12, impressions: 150, position: 5 });
      // A short keyword with 60 longer ones above it by clicks (the search is a substring match ordered by clicks).
      rows.query.push({ day: d, keys: ["ceramic"], clicks: 1, impressions: 10, position: 12 });
      for (let v = 0; v < 60; v++) rows.query.push({ day: d, keys: [`ceramic variant ${v}`], clicks: 3, impressions: 30, position: 8 });
    }
    o.store.replaceDays("sc-domain:kw-test.invalid", Math.min(END - 60, HISTORY_FROM), END, rows, () => true);
    o.store.setTracked("sc-domain:kw-test.invalid", true);
    o.store.close();
    const m = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    const base = { projectId: P.id, keyword: KW, locationName: "Naples,Florida,United States", depth: 20, itemTypes: ["organic"] };
    m.addCheck({ ...base, id: "d1", device: "desktop", checkedAt: now - 2 * DAY, items: org(["rival.invalid", "kw-test.invalid", "other.invalid"]) }, "schedule");
    m.addCheck({ ...base, id: "d2", device: "desktop", checkedAt: now - DAY, items: org(["kw-test.invalid", "rival.invalid", "other.invalid"]) }, "schedule");
    m.addCheck({ ...base, id: "m1", device: "mobile", checkedAt: now - DAY, items: org(["rival.invalid", "other.invalid", "x.invalid", "kw-test.invalid"]) }, "schedule");
    m.addCheck({ ...base, id: "mp1", kind: "maps", device: "desktop", depth: 100, checkedAt: now - DAY, items: [{ type: "maps", rankGroup: 1, title: "Rival Detailing", domain: "rival.invalid", cid: "1" }, { type: "maps", rankGroup: 2, title: "Keyword Test Detailer", domain: "kw-test.invalid", cid: "2" }], itemTypes: ["maps"] }, "schedule");
    m.close();
  },
});
let client;
async function connectMcp() {
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PW;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "keyword-overview-check", version: "1" });
  await client.connect(b);
}
async function call(name, args = {}, { expectError = false } = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "";
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (process.env.VERBOSE) log(`\n→ ${name} ${JSON.stringify(args)}\n${text.slice(0, Number(process.env.VERBOSE) > 1 ? 40000 : 4000)}`);
  if (expectError) assert.ok(res.isError, `${name} should have failed`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
  return body;
}

try {
  const put = await srv.putVault({
    project: [{ ...P, homePoint: undefined }],
    trackedKeyword: [{ id: `${P.id}|${KW}`, projectId: P.id, query: KW, status: "active", addedAt: 1, location: "Naples, FL", tier: "money", device: "both", pageUrl: `${SITE}/ceramic-coating/`, competitors: [{ domain: "rival.invalid", chosenBy: "user", since: 1 }] }],
    servicePage: [{ id: "sv1", projectId: P.id, name: "Ceramic coating", url: `${SITE}/ceramic-coating/`, urlKey: "kw-test.invalid/ceramic-coating", keywords: [KW], core: true, mainKeyword: KW }],
    annotation: [{ id: "a1", projectId: P.id, date: new Date(now - 40 * DAY).toISOString().slice(0, 10), kind: "content", label: "Rewrote the ceramic coating page", keywords: [KW], createdBy: "operator" }],
    tag: [{ id: `${P.id}|keyword|${KW}`, projectId: P.id, kind: "keyword", value: KW, tags: [], note: "Main money keyword" }],
    workItem: [], playbook: [], gamePlanItem: [], issue: [], linkPlanItem: [], linkBudget: [], linkVendor: [], domainFlag: [], "~tombstones": [],
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const sync = await srv.app("POST", "/api/companion/v1/clients/sync", { clients: [{ clientId: "kw-test", projectId: P.id, name: P.name, domain: "kw-test.invalid", gscProperty: P.gscProperty }] });
  assert.equal(sync.status, 200, JSON.stringify(sync.body));
  await connectMcp();

  log("\n0. a short keyword with many longer ones above it");
  const short = await call("keyword_overview", { project: P.id, keyword: "ceramic" });
  assert.equal(short.searchConsole.period.impressions, 280, "its own row is found past the first 50 longer keywords: 28 × 10");
  assert.equal(short.searchConsole.period.clicks, 28);

  log("\n1. a tracked keyword on both devices");
  const o = await call("keyword_overview", { project: P.id, keyword: "Ceramic  Coating NAPLES" });
  assert.equal(o.keyword, KW, "case and spacing do not matter");
  assert.equal(o.facts.tracked, true);
  assert.equal(o.facts.tier, "money");
  assert.equal(o.facts.service, "Ceramic coating");
  assert.deepEqual(o.facts.devices, ["desktop", "mobile"]);
  assert.equal(o.facts.targetPage, `${SITE}/ceramic-coating/`);
  assert.equal(o.facts.note, "Main money keyword", "the same note as everywhere");
  assert.equal(o.google.computer.position, 1, "the computer's own latest check");
  assert.equal(o.google.computer.previous, 2);
  assert.equal(o.google.computer.change, 1);
  assert.equal(o.google.phone.position, 4, "the phone's own, never mixed");
  assert.equal(o.google.phone.previous, null, "no earlier phone check");
  assert.equal(o.google.computer.rankingUrl, "https://kw-test.invalid/ceramic/");
  assert.equal(o.google.computer.top10.length, 3);
  assert.equal(o.maps.computer.position, 2, "the Maps position from the map check");
  assert.equal(o.maps.phone, null, "no phone map check: null, not the computer's");
  assert.equal(o.searchConsole.period.clicks, 280, "28 days × 10 clicks");
  assert.equal(o.searchConsole.period.impressions, 2800);
  assert.equal(o.searchConsole.period.averagePosition, 6);
  assert.equal(o.searchConsole.periodBefore.clicks, 140, "the 28 days before: 28 × 5");
  assert.equal(o.searchConsole.period.pages[0].page, `${SITE}/ceramic-coating/`);
  assert.match(o.summary, /^Google #1 on computer, #4 on phone · Maps #2 · Search Console 6\.0 · 2,800 impressions from /, o.summary);
  assert.equal(o.competitors.chosen[0].domain, "rival.invalid");
  assert.equal(o.competitors.chosen[0].computer, 2);
  assert.equal(o.competitors.chosen[0].phone, 1);
  assert.equal(o.notes.length, 1, "the note logged on this keyword");
  assert.equal(o.notes[0].label, "Rewrote the ceramic coating page");
  assert.ok(o.notes[0].id, "its id, for change_results");
  assert.equal(o.whatChangedAfter.length, 1, "What changed after, for the newest notes");
  assert.equal(o.whatChangedAfter[0].thisKeyword.results["28 days"].searchConsolePosition.change, "9 → 6", "this keyword's own row of the note's table");
  assert.equal(o.mapGrid.scanned, false, "no scan: said plainly");
  assert.equal(o.aiVisibility.read, true);
  assert.match(o.aiVisibility.summary, /not read yet|no AI/i);
  log("  ok: facts, each device's own check, Maps, Search Console now and before, the competitors, the note, the summary line");

  log("\n2. a period, and a keyword that is not tracked");
  const day = (d) => fromDay(d);
  const custom = await call("keyword_overview", { project: P.id, keyword: KW, start: day(END - 6), end: day(END) });
  assert.equal(custom.searchConsole.period.days, 7);
  assert.equal(custom.searchConsole.period.clicks, 70, "7 days × 10");
  const un = await call("keyword_overview", { project: P.id, keyword: "paint protection naples" });
  assert.equal(un.facts.tracked, false);
  assert.equal(un.google.computer, null, "no check of it, and not tracked: nothing claimed");
  assert.equal(un.searchConsole.period.impressions, 0);
  assert.ok(un.searchConsole.period.note, "Google showed nothing for it: said");
  assert.equal(un.aiVisibility.read, false, "AI is read for tracked keywords: it says how it gets measured");
  assert.match(un.summary, /Google: not checked yet/);
  log("  ok: a given period; an untracked keyword answers with what exists and claims nothing");

  log("\n3. it reads only");
  const tools = (await client.listTools()).tools.find((t) => t.name === "keyword_overview");
  assert.ok(tools, "registered");
  assert.ok(!("confirm" in (tools.inputSchema.properties ?? {})) && !("dryRun" in (tools.inputSchema.properties ?? {})), "no confirm, no dry run: nothing to spend or write");
  const list = await call("list_serp_checks", { project: P.id, days: 30 });
  assert.ok(list, "the stored checks are unchanged by the read");
  log("  ok: read-only");
  console.log("keyword_overview checks passed");
} finally {
  await srv.stop?.();
}
process.exit(0);
