// Asked by the LinkMap PM (2026-10-19) for Claude sessions setting up a client: rank_history by week or month (a whole stored range was
// ~182,000 characters day by day) or the newest N days; search_keywords listing every keyword with paging and a count (it capped at 5,000
// with no way to page); add_tracked_keyword saying plainly whether the keyword is tracked after the call (a filed keyword reads
// status "retired"). search_keywords is frozen for LinkMap: a call without the new options must answer exactly as before.
// Run: node test/mcp_long_reads_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { movesOf, periodOf, periodsOf } from "../mcp/tools/rank.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);

// --- rank_history's periods (pure)
assert.equal(periodOf("2026-01-01", "week"), "2026-W01");
assert.equal(periodOf("2025-12-29", "week"), "2026-W01", "a Monday in December can open the next year's week 1");
assert.equal(periodOf("2021-01-03", "week"), "2020-W53");
assert.equal(periodOf("2026-10-19", "month"), "2026-10");
const pts = [
  { date: "2026-10-05", source: "gsc", position: 10, impressions: 10, clicks: 1, rankingUrl: "https://x.invalid/a/" },
  { date: "2026-10-06", source: "gsc", position: 20, impressions: 30, clicks: 0, rankingUrl: "https://x.invalid/b/" },
  { date: "2026-10-07", source: "gsc", position: 18, impressions: 10, clicks: 2, rankingUrl: "https://x.invalid/b/" },
  { date: "2026-10-07", source: "dataforseo", position: 12 },
  { date: "2026-10-12", source: "gsc", position: 8, impressions: 20, clicks: 3, rankingUrl: "https://x.invalid/a/" },
  { date: "2026-10-13", source: "dataforseo", position: null },
];
const weeks = periodsOf(pts, "week");
assert.deepEqual(weeks.map((w) => w.period), ["2026-W41", "2026-W42"]);
assert.deepEqual(weeks[0].gsc, { days: 3, best: 10, average: 17.6, last: 18, clicks: 3, impressions: 50 }, "best, impression-weighted average, last, totals");
assert.deepEqual(weeks[0].serp, { checks: 1, best: 12, last: 12 });
assert.equal(weeks[0].rankingUrl, "https://x.invalid/b/", "the URL that ranked most days");
assert.equal(weeks[0].otherUrls, 1);
assert.deepEqual(weeks[1].serp, { checks: 1, best: null, last: null }, "a check that didn't find the client");
const moves = movesOf(weeks);
assert.equal(moves.up[0].change, 9.6, "17.6 → 8: up 9.6 places");
assert.deepEqual(moves.down, []);
ok("rank_history periods: ISO weeks and months, best / average / last, SERP checks, the URL that ranked most, the moves");

// --- the tools, through a real MCP client (the Search Console store seeded before the server starts, as fleet_keywords_check does)
const P = { id: "p-x", name: "Xample Tint", client: "https://xample.invalid/", domain: "xample.invalid", gscProperty: "sc-domain:xample.invalid", createdAt: 1, updatedAt: 1 };
const words = ["ceramic coating", "ceramic coating alpharetta", "ppf alpharetta", "window tint", "window tinting near me", "car wrap", "paint protection film"];
const DAYS = 200;
const PASSWORD = "throwaway check";
const today = Math.floor(Date.now() / 86_400_000);
const to = today - 5;
const from = to - DAYS + 1;
const iso = (d) => new Date(d * 86_400_000).toISOString().slice(0, 10);
const srv = await startThrowawayServer({
  password: PASSWORD,
  beforeStart: async (stateDir) => {
    const { openGscStore } = await import("../server/gscStore.mjs");
    fs.mkdirSync(path.join(stateDir, "gsc"), { recursive: true });
    const o = await openGscStore(path.join(stateDir, "gsc", "gsc.sqlite"));
    assert.ok(o.ok, o.reason);
    const rows = { total: [], query: [], page: [], queryPage: [], device: [], country: [] };
    for (let d = from; d <= to; d++) {
      rows.total.push({ day: d, keys: [], clicks: 1, impressions: 1, position: 1 });
      words.forEach((q, i) => rows.query.push({ day: d, keys: [q], clicks: 10 - i, impressions: 100 + i, position: 5 + i + ((d - from) % 7) }));
      rows.queryPage.push({ day: d, keys: ["ppf alpharetta", "https://xample.invalid/ppf/"], clicks: 8, impressions: 102, position: 7 });
    }
    o.store.replaceDays(P.gscProperty, from, to, rows, () => true);
    o.store.setTracked(P.gscProperty, true);
    o.store.close();
  },
});
try {
  assert.equal((await srv.putVault({ project: [P], trackedKeyword: [], "~tombstones": [] })).status, 200);
  const reg = [{ clientId: P.id, projectId: P.id, name: P.name, domain: "xample.invalid", gscProperty: P.gscProperty, rules: { brandTerms: ["xample"], cities: ["alpharetta"] } }];
  const sync = await srv.app("POST", "/api/companion/v1/clients/sync", { clients: reg });
  assert.equal(sync.status, 200, JSON.stringify(sync.body));
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "long-reads-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 600)}`);
    return expectError ? text : JSON.parse(text);
  };
  const R = { start: iso(from), end: iso(to) };

  // search_keywords: the frozen default is unchanged; the options page through everything
  const plain = await call("search_keywords", { project: P.id, query: "ceramic", ...R });
    assert.ok(!("total" in plain) && !("nextOffset" in plain));
  assert.ok(plain.results.length >= 2 && plain.results.every((r) => /ceramic/.test(r.query)));
  const count = await call("search_keywords", { project: P.id, query: "", all: true, countOnly: true, ...R });
  assert.equal(count.total, words.length);
  assert.deepEqual(count.results, []);
  const p1 = await call("search_keywords", { project: P.id, query: "", all: true, limit: 3, offset: 0, ...R });
  assert.deepEqual(p1.results.map((r) => r.query), words.slice(0, 3), "most clicks first");
  assert.equal(p1.nextOffset, 3);
  const p3 = await call("search_keywords", { project: P.id, query: "", all: true, limit: 3, offset: 6, ...R });
  assert.deepEqual(p3.results.map((r) => r.query), words.slice(6));
  assert.equal(p3.nextOffset, null, "the last page says so");
  const counted = await call("search_keywords", { project: P.id, query: "window", countOnly: true, ...R });
  assert.equal(counted.total, 2, "countOnly on a search counts the matches");
  ok("search_keywords: the default answer is unchanged (frozen); all + offset page through every keyword; countOnly counts");

  // add_tracked_keyword: says what it did
  const dry = await call("add_tracked_keyword", { project: P.id, keyword: "ppf buford ga", track: false, dryRun: true });
  assert.equal(dry.track, false);
  assert.equal(dry.tracking, false);
  assert.equal(dry.trackingBefore, null, "it was not on the roster");
  assert.match(dry.trackingNote, /not tracked/);
  const filed = await call("add_tracked_keyword", { project: P.id, keyword: "ppf buford ga", track: false });
  assert.equal(filed.tracking, false);
  assert.equal(filed.keyword.status, "retired");
  const tracked = await call("add_tracked_keyword", { project: P.id, keyword: "ppf buford ga" });
  assert.equal(tracked.track, true);
  assert.equal(tracked.tracking, true);
  assert.equal(tracked.trackingBefore, false);
  assert.equal(tracked.trackingNote, undefined);
  const again = await call("add_tracked_keyword", { project: P.id, keyword: "ppf buford ga", track: false });
  assert.equal(again.tracking, true, "filing a keyword the owner tracks leaves it tracked, and says so");
  assert.equal(again.trackingBefore, true);
  ok("add_tracked_keyword: track, tracking and trackingBefore in the answer and in the dry run; a filed keyword says it isn't tracked");

  // rank_history: 200 days of Search Console by month, by week, and the newest N days
  const full = await call("rank_history", { project: P.id, keyword: "ppf alpharetta", ...R });
  assert.equal(full.points.length, DAYS, "the default is unchanged: every day");
  const rh = await call("rank_history", { project: P.id, keyword: "ppf alpharetta", ...R, summary: true });
  assert.equal(rh.summaryBy, "month", "over 180 days: by month");
  assert.ok(!("points" in rh));
  assert.equal(rh.daysWithData, DAYS);
  assert.equal(rh.periods.reduce((n, x) => n + x.gsc.days, 0), DAYS, "every day lands in one month");
  assert.ok(rh.periods.every((x) => x.rankingUrl === "https://xample.invalid/ppf/"));
  assert.ok(JSON.stringify(rh).length < JSON.stringify(full).length / 5, "a fraction of the day-by-day size");
  const rw = await call("rank_history", { project: P.id, keyword: "ppf alpharetta", start: iso(to - 40), end: iso(to), summary: true });
  assert.equal(rw.summaryBy, "week");
  assert.ok(rw.periods.every((x) => /^\d{4}-W\d{2}$/.test(x.period)));
  assert.ok(rw.moves && Array.isArray(rw.moves.up));
  const rl = await call("rank_history", { project: P.id, keyword: "ppf alpharetta", ...R, limit: 5 });
  assert.equal(rl.points.length, 5);
  assert.equal(rl.points[4].date, R.end, "the newest days");
  assert.equal(rl.pointsTotal, DAYS);
  ok("rank_history: summary by month or week (a fraction of the size), limit keeps the newest days; the default is unchanged");
} finally {
  await srv.stop();
}
console.log("mcp long reads checks passed");
