// MCP session B, §8: every tracked keyword with its positions in one call, the full movers table, "same as client" schedules and
// choose_competitor. A REAL server on a throwaway state directory with made-up Search Console days and hand-made Google checks;
// no key, so nothing can be bought. Nothing touches a real vault.
// Run: node test/mcp_rank_table_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { openGscStore, toDay, fromDay } from "../server/gscStore.mjs";
import { earliestAvailableDay, FINAL_AFTER_DAYS } from "../server/gscIngest.mjs";

const log = (...a) => console.log(...a);
const DAY = 86_400_000;
const PW = "rank table check";
const HISTORY_FROM = earliestAvailableDay();
const HISTORY_TO = Math.floor(Date.now() / DAY) - FINAL_AFTER_DAYS - 1;
const END = HISTORY_TO; // the newest stored day
const dayStr = (d) => fromDay(d);

const SITE = "https://rank-test.invalid";
const P = { id: "p-rank-1", name: "Rank Test Detailer", client: null, domain: "rank-test.invalid", gscProperty: "sc-domain:rank-test.invalid", rankSchedule: { cadence: "daily", depth: 20 }, createdAt: 1, updatedAt: 1 };
const kw = (query, extra = {}) => ({ id: `${P.id}|${query}`, projectId: P.id, query, status: "active", addedAt: 1, location: "Naples, FL", tier: "money", ...extra });

const srv = await startThrowawayServer({
  password: PW,
  env: { RANKLENS_RANK_SCHEDULER: "1" },
  async beforeStart(stateDir) {
    fs.mkdirSync(path.join(stateDir, "gsc"), { recursive: true });
    const o = await openGscStore(path.join(stateDir, "gsc", "gsc.sqlite"));
    assert.ok(o.ok, o.reason);
    const rows = { total: [], query: [], page: [], queryPage: [], device: [], country: [] };
    for (let d = END - 55; d <= END; d++) {
      const age = END - d; // 0 = newest
      // "ceramic coating naples": 5 a month ago, 4 the week before last, 3 in the last 7 days. Always the target page.
      const p1 = age < 7 ? 3 : age < 14 ? 4 : 5;
      rows.query.push({ day: d, keys: ["ceramic coating naples"], clicks: 10, impressions: 100, position: p1 });
      rows.queryPage.push({ day: d, keys: ["ceramic coating naples", `${SITE}/ceramic-coating/`], clicks: 10, impressions: 100, position: p1 });
      // "ppf naples": position 8, but another page (the blog) has been winning it for the last 10 days.
      const page2 = age < 10 ? `${SITE}/blog/ppf-guide/` : `${SITE}/ppf/`;
      rows.query.push({ day: d, keys: ["ppf naples"], clicks: 2, impressions: 50, position: 8 });
      rows.queryPage.push({ day: d, keys: ["ppf naples", page2], clicks: 2, impressions: 50, position: 8 });
      rows.page.push({ day: d, keys: [`${SITE}/ceramic-coating/`], clicks: 10, impressions: 100, position: p1 });
      rows.total.push({ day: d, keys: [], clicks: 12, impressions: 150, position: 5 });
    }
    o.store.replaceDays("sc-domain:rank-test.invalid", Math.min(END - 55, HISTORY_FROM), Math.max(END, HISTORY_TO), rows, () => true);
    o.store.setTracked("sc-domain:rank-test.invalid", true);
    o.store.close();
  },
});

const organic = (domains) => domains.map((d, i) => ({ type: "organic", rankGroup: i + 1, domain: d, url: `https://${d}/x/`, title: `Title ${d}` }));
const check = (id, keyword, at, domains) => ({ id, projectId: P.id, keyword, locationScope: "local", locationName: "Naples,Florida,United States", device: "desktop", checkedAt: at, depth: 20, items: organic(domains), itemTypes: ["organic"] });

let client;
async function connectMcp() {
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PW;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "rank-table-check", version: "1" });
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
  if (process.env.VERBOSE) log(`\n→ ${name} ${JSON.stringify(args)}\n${text.slice(0, 3000)}`);
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 400)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
  return body;
}
async function table(name) {
  const r = await fetch(`${srv.base}/__vault/tables?names=${name}`, { headers: { cookie: srv.cookie } });
  return (await r.json()).tables[name] ?? [];
}

try {
  const now = Date.now();
  const put = await srv.putVault({
    project: [P],
    trackedKeyword: [kw("ceramic coating naples", { pageUrl: `${SITE}/ceramic-coating/`, competitors: [{ domain: "rival.invalid", chosenBy: "user", since: 1 }] }), kw("ppf naples", { pageUrl: `${SITE}/ppf/`, schedule: { cadence: "weekly" } }), kw("no data keyword"), kw("old keyword", { status: "retired" })],
    serpCheck: [
      check("m1", "ceramic coating naples", now - 3 * DAY, ["rival.invalid", "newrival.invalid", "other.invalid", "rank-test.invalid"]),
      check("m2", "ceramic coating naples", now - 1 * DAY, ["newrival.invalid", "rival.invalid", "rank-test.invalid", "other.invalid"]),
      check("m3", "ppf naples", now - 1 * DAY, ["rank-test.invalid", "newrival.invalid"]),
    ],
    workItem: [], playbook: [], annotation: [], gamePlanItem: [], issue: [], linkPlanItem: [], linkBudget: [], linkVendor: [], domainFlag: [], "~tombstones": [],
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const sync = await srv.app("POST", "/api/companion/v1/clients/sync", { clients: [{ clientId: "rank-test", projectId: P.id, name: P.name, domain: "rank-test.invalid", gscProperty: P.gscProperty }] });
  assert.equal(sync.status, 200, JSON.stringify(sync.body));
  const run = await srv.app("POST", `/api/market/run?client=${P.id}&wait=1`); // wait=1: the run answered in full (the app starts it in the background)
  assert.equal(run.status, 200, JSON.stringify(run.body));
  assert.equal(run.body.run.mirrored, 3, "the three hand-made checks are in the market store");
  const checksBefore = (await srv.app("GET", `/api/market/history?client=${P.id}&keyword=ceramic%20coating%20naples&days=30`)).body.checks.length;
  await connectMcp();

  // 1. The rank table: every keyword, every position, one call.
  log("\n1. list_tracked_keywords with positions");
  const t = await call("list_tracked_keywords", { project: P.id });
  assert.equal(t.total, 3, "the retired keyword is not listed");
  assert.deepEqual(t.rankRange, { start: dayStr(END - 27), end: dayStr(END) });
  const by = (q) => t.keywords.find((k) => k.keyword === q);
  const c = by("ceramic coating naples");
  assert.ok(Math.abs(c.rank.position7d - 3) < 0.05, `position7d ${c.rank.position7d}`);
  assert.ok(Math.abs(c.rank.previous7d - 4) < 0.05);
  assert.ok(Math.abs(c.rank.change7d - 1) < 0.05, "positive = moved up");
  assert.ok(Math.abs(c.rank.avg28d - 4.25) < 0.06);
  assert.equal(c.rank.clicks28d, 280);
  assert.equal(c.rank.impressions28d, 2800);
  assert.equal(c.rank.rankingUrl7d, `${SITE}/ceramic-coating/`);
  assert.equal(c.rank.targetRanksNow, true);
  assert.equal(c.rank.flags.wrongPage, false);
  assert.equal(c.rank.flags.urlSwaps, 0);
  assert.equal(c.google.position, 3);
  assert.equal(c.google.previous, 4);
  assert.equal(c.google.change, 1);
  assert.equal(c.google.location, "Naples,Florida,United States");
  assert.deepEqual(c.competitors.map((x) => [x.domain, x.position, x.previous, x.change]), [["rival.invalid", 2, 1, -1]], "a chosen competitor's position and move");
  assert.equal(c.localFinder, null, "Local Finder is off for this client");
  assert.match(c.checkFrom, /Naples/);
  assert.equal(c.schedule.everyDays, 1, "the client's daily schedule");
  assert.equal(c.schedule.ownCadence, null);
  const q2 = by("ppf naples");
  assert.equal(q2.rank.flags.wrongPage, true, "the blog has been winning it");
  assert.equal(q2.rank.flags.daysWrongPage, 10);
  assert.equal(q2.rank.flags.urlSwaps, 1);
  assert.equal(q2.rank.targetRanksNow, false);
  assert.equal(q2.rank.rankingUrl7d, `${SITE}/blog/ppf-guide/`);
  assert.equal(q2.rank.rankingUrl28d, `${SITE}/ppf/`, "over 28 days the target page still has most of the impressions");
  assert.deepEqual(q2.schedule.ownCadence, { cadence: "weekly" });
  assert.equal(q2.schedule.everyDays, 7);
  assert.equal(q2.google.position, 1);
  assert.equal(q2.google.previous, null);
  const nd = by("no data keyword");
  assert.equal(nd.rank, null, "no Search Console days: no rank figures, not zeros");
  assert.equal(nd.google, null);
  const plain = await call("list_tracked_keywords", { project: P.id, positions: false });
  assert.equal(plain.keywords.length, 3);
  assert.ok(plain.keywords.every((k) => k.rank === undefined && k.sources), "positions:false is the roster alone");
  const checksAfter = (await srv.app("GET", `/api/market/history?client=${P.id}&keyword=ceramic%20coating%20naples&days=30`)).body.checks.length;
  assert.equal(checksAfter, checksBefore, "reading the table ran no check");
  log("  ok: 7-day position and change, 28-day average, clicks, ranking URL, wrong-page and swap flags, Google position and move, competitors, checkFrom, schedule; nothing run");

  // 2. rank_movers: full table, mix-adjusted, Google anomaly.
  log("\n2. rank_movers extras");
  const range = { start: dayStr(END - 13), end: dayStr(END), compareStart: dayStr(END - 27), compareEnd: dayStr(END - 14) };
  const mv = await call("rank_movers", { project: P.id, ...range, table: true, minImpressions: 1 });
  // ceramic: the earlier 14 days were all 5, the last 14 days 7@4 and 7@3: before 5, after 3.5
  const row = mv.table.rows.find((r) => r.keyword === "ceramic coating naples");
  assert.equal(row.status, "both");
  assert.ok(Math.abs(row.before.position - 5) < 0.05 && Math.abs(row.after.position - 3.5) < 0.05, JSON.stringify(row));
  assert.equal(row.change, 1.5);
  assert.equal(mv.table.rows.find((r) => r.keyword === "ppf naples").change, 0);
  assert.equal(mv.table.total, 2);
  // Mix-adjusted: weights = before impressions (ceramic 1400, ppf 700): before (4.5*1400+8*700)/2100, after (3.5*1400+8*700)/2100.
  assert.ok(Math.abs(mv.mixAdjusted.before - (5 * 1400 + 8 * 700) / 2100) < 0.06);
  assert.ok(Math.abs(mv.mixAdjusted.after - (3.5 * 1400 + 8 * 700) / 2100) < 0.06);
  assert.ok(mv.mixAdjusted.change > 0, "moved up");
  assert.equal(mv.mixAdjusted.keywordsInBoth, 2);
  assert.equal(mv.googleAnomaly.overlaps, dayStr(END - 27) <= "2026-04-27", "the recent periods are after the logging error");
  const noTable = await call("rank_movers", { project: P.id, ...range });
  assert.equal(noTable.table, undefined, "the table is opt-in");
  const old = await call("rank_movers", { project: P.id, start: "2026-02-01", end: "2026-02-28" });
  assert.equal(old.googleAnomaly.overlaps, true);
  assert.match(old.googleAnomaly.note, /logging error/);
  log("  ok: table of every keyword (both/new/lost), mix-adjusted before/after on before-period weights, anomaly flag");

  // 3. A keyword back to "same as client".
  log("\n3. set_rank_schedule inherit");
  await call("set_rank_schedule", { project: P.id, cadence: "inherit" }, { expectError: true });
  const dry = await call("set_rank_schedule", { project: P.id, keyword: "ppf naples", cadence: "inherit", dryRun: true });
  assert.equal(dry.wrote, false);
  assert.match(dry.summary, /same as the client/);
  assert.deepEqual((await table("trackedKeyword")).find((k) => k.query === "ppf naples").schedule, { cadence: "weekly" }, "a dry run changes nothing");
  const ask = await call("set_rank_schedule", { project: P.id, keyword: "ppf naples", cadence: "inherit" });
  assert.equal(ask.wrote, false, "weekly → the client's daily checks more often: it spends, so not without confirm");
  assert.match(ask.summary, /pass confirm: true/);
  const reset = await call("set_rank_schedule", { project: P.id, keyword: "ppf naples", cadence: "inherit", confirm: true });
  assert.match(reset.summary, /follows the client's schedule/);
  const ppf = (await table("trackedKeyword")).find((k) => k.query === "ppf naples");
  assert.equal(ppf.schedule, undefined, "the keyword's own cadence is gone");
  assert.equal(ppf.updatedBy, "claude");
  const back = (await call("list_tracked_keywords", { project: P.id })).keywords.find((k) => k.keyword === "ppf naples").schedule;
  assert.equal(back.ownCadence, null);
  assert.equal(back.everyDays, 1, "now the client's daily");
  log("  ok: inherit needs a keyword; dry run changes nothing; the keyword's own cadence is removed");

  // 4. choose_competitor across the keywords it ranks for.
  log("\n4. choose_competitor");
  await call("choose_competitor", { project: P.id, domain: "https://www.rank-test.invalid/" }, { expectError: true });
  await call("choose_competitor", { project: P.id, domain: "nobody-ranks.invalid" }, { expectError: true });
  const cdry = await call("choose_competitor", { project: P.id, domain: "https://www.NewRival.invalid/page", dryRun: true });
  assert.equal(cdry.wrote, false);
  assert.deepEqual(cdry.keywords.map((k) => [k.keyword, k.result]).sort(), [["ceramic coating naples", "chosen"], ["ppf naples", "chosen"]], "every keyword it ranks for, none it doesn't");
  assert.ok((await table("trackedKeyword")).every((k) => !(k.competitors ?? []).some((x) => x.domain === "newrival.invalid")), "dry run wrote nothing");
  const chosen = await call("choose_competitor", { project: P.id, domain: "newrival.invalid", evidence: "ranks above us on both" });
  assert.match(chosen.summary, /^Chose newrival.invalid on 2 keywords/);
  const rows = await table("trackedKeyword");
  const cc = rows.find((k) => k.query === "ceramic coating naples");
  assert.deepEqual(cc.competitors.map((x) => x.domain), ["rival.invalid", "newrival.invalid"], "added after the one already there");
  assert.equal(cc.competitors[1].chosenBy, "claude");
  assert.equal(cc.updatedBy, "claude");
  assert.ok(!(rows.find((k) => k.query === "no data keyword").competitors ?? []).length, "a keyword it doesn't rank for is untouched");
  assert.ok((await table("project"))[0].competitorDomains.includes("newrival.invalid"));
  const again = await call("choose_competitor", { project: P.id, domain: "newrival.invalid" });
  assert.equal(again.wrote, false);
  assert.ok(again.keywords.every((k) => k.result === "already chosen"));
  const explicit = await call("choose_competitor", { project: P.id, domain: "hand-picked.invalid", keywords: ["no data keyword", "Ghost Keyword"] });
  assert.deepEqual(explicit.keywords.map((k) => [k.keyword, k.result]).sort(), [["Ghost Keyword".toLowerCase(), "not an active tracked keyword"], ["no data keyword", "chosen"]].sort());
  log("  ok: own site refused; a domain in no check refused; dry run; every keyword it ranks for; already-chosen left alone; explicit keywords");

  const act = JSON.stringify(await call("list_activity", { limit: 100 }));
  assert.ok(/"type":"tracked keyword"/.test(act));
  assert.ok(!JSON.stringify([t, mv, chosen]).toLowerCase().includes("disavow"));
  log("\nMCP rank table checks passed.");
} finally {
  await srv.stop();
}
process.exit(0);
