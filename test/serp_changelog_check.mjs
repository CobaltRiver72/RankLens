// The SERP change log on the server (handoff item D): changes are read from the stored checks when they land, kept with
// stable ids, grouped by day, and a person's notes / reviewed state / action taken are kept apart from them.
// Throwaway data only: fake vault, fake DataForSEO, real market store in a temp folder.
// Run: node test/serp_changelog_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { createRankScheduler } from "../server/rankScheduler.mjs";
import { createMarketApi } from "../server/marketApi.mjs";
import { syncEvents } from "../server/serpChanges.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const NAPLES = "Naples,Florida,United States";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-changelog-"));
const store = (await openMarketStore(path.join(dir, "market.sqlite"))).store;

const org = (rows) => rows.map(([domain, p = "/", title = domain], i) => ({ type: "organic", rankGroup: i + 1, domain, url: `https://${domain}${p}`, title }));
const fill = (lead, n = 20) => [...lead, ...Array.from({ length: n - lead.length }, (_, i) => [`filler${i}.example`])];
const DIRS = fill([["yelp.com", "/a"], ["angi.com", "/b"], ["thumbtack.com", "/c"], ["bbb.org", "/d"], ["mapquest.com", "/e"], ["rival1.example"], ["client.example", "/ceramic-coating/"], ["rival2.example"], ["c.example", "/blog/x/"], ["d.example"]]);
const BLOGS = fill([["blog1.example", "/blog/a/"], ["blog2.example", "/blog/b/"], ["news1.example", "/news/c/"], ["blog3.example", "/guides/d/"], ["blog4.example", "/articles/e/"], ["rival1.example"], ["yelp.com", "/a"], ["rival2.example"], ["c.example", "/blog/x/"], ["client.example", "/ceramic-coating/"]]);

function fakeVault(tables) {
  let mtimeMs = 1;
  return {
    tables,
    async read(names) {
      return { mtimeMs, tables: Object.fromEntries(names.map((n) => [n, JSON.parse(JSON.stringify(tables[n] || []))])) };
    },
    async patch(ops, base) {
      if (base !== mtimeMs) return { ok: false, status: 412, body: {} };
      for (const o of ops) {
        const rows = (tables[o.table] ||= []);
        const at = rows.findIndex((r) => r.id === o.row.id);
        if (at >= 0) rows[at] = o.row;
        else rows.push(o.row);
      }
      mtimeMs++;
      return { ok: true, status: 200, body: { ok: true, mtimeMs } };
    },
  };
}

let clock = Date.parse("2026-10-05T06:00:00Z");
const KW = ["ceramic coating naples", "ppf naples", "window tint naples", "boat detailing near me"];
const vault = fakeVault({
  project: [{ id: "p", name: "Client Co", client: "https://client.example/", rankSchedule: { cadence: "daily", depth: 20 }, mapsSchedule: { on: true, depth: 20 } }],
  trackedKeyword: KW.map((q) => ({ id: `p|${q}`, projectId: "p", query: q, status: "active", location: "Naples, FL", targetPage: "https://client.example/ceramic-coating/" })),
  sitePage: [{ id: "sp1", projectId: "p", url: "https://client.example/ceramic-coating/", urlKey: "client.example/ceramic-coating", kind: "service" }],
  serpCheck: [],
});
let mode = "dirs";
let mapsMode = "a";
const serp = async (items) =>
  items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: org(mode === "dirs" ? DIRS : BLOGS), itemTypes: mode === "dirs" ? ["organic", "local_pack"] : ["organic", "ai_overview"] }));
const mapsRows = (names) => names.map((n, i) => ({ type: "maps", rankGroup: i + 1, title: n, cid: `cid-${n}` }));
const maps = async (items) => items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: mapsRows(mapsMode === "a" ? ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"] : ["K", "A", "B", "C", "D", "E", "F", "G", "H", "I"]), itemTypes: ["maps"] }));
const sched = createRankScheduler({ vault, store, spend: { reserve: async () => ({ ok: true }) }, serp, maps, stateFile: path.join(dir, "schedule.json"), now: () => clock });

// Day 1: the baseline. Directories rule, and the target is a service page.
const r1 = await sched.run();
assert.ok(r1.changes > 0, "the first look is stored as changes");
const evs1 = store.events("p", { from: 0, to: clock + DAY });
assert.equal(evs1.filter((e) => e.kind === "baseline").length, 4, "one baseline per keyword");
assert.equal(evs1.filter((e) => e.kind === "page-type-mismatch").length, 4, "directories lead and the target page is a service page: noted on the first look");

// Day 2: Google ranks blogs and news.
clock += DAY;
mode = "blogs";
mapsMode = "b";
const r2 = await sched.run();
assert.ok(r2.changes > 0);
const day2 = store.events("p", { from: clock - DAY / 2, to: clock + DAY });
assert.equal(day2.filter((e) => e.kind === "page-type-change").length, 4, "directories → blog / news articles, on every keyword");
assert.ok(day2.some((e) => e.kind === "own-move" && /You fell from #7 to #10/.test(e.summary)));
assert.ok(day2.some((e) => e.kind === "maps-enter" && e.who === "K"), "a business entering the map pack");
assert.ok(day2.some((e) => e.kind === "maps-leave" && e.who === "J"));
assert.ok(day2.some((e) => e.kind === "feature-appear" && e.who === "ai_overview"));
assert.equal(store.events("p", { from: 0, to: clock + DAY }).filter((e) => e.kind === "page-type-mismatch").length, 4, "no new mismatch notes: it was noted on day 1");

// The same history read again changes nothing; a later pass with nothing new does nothing.
const tables = { project: vault.tables.project, trackedKeyword: vault.tables.trackedKeyword, sitePage: vault.tables.sitePage };
assert.equal(syncEvents({ store, tables }), 0, "stable ids: nothing is stored twice");
ok("the first look is a baseline (and a mismatch note); the day Google ranks blogs instead is stored: page type, our move, the map pack, SERP features; reading again stores nothing");

// A suspect check is no change and no baseline.
clock += DAY;
mode = "bad";
// Bad: the site and its competitors vanish, other states appear (the sort of run item A sets aside).
const badItems = fill([["forum1.example", "/f/", "Boat Detailing Maine"], ["x.example", "/", "Detailing Kansas"], ["y.example", "/", "Detailing Ohio"]], 20);
const serpBad = async (items) => items.map((it) => ({ id: it.id, keyword: it.keyword, checkedAt: clock, items: org(badItems), itemTypes: ["organic"] }));
const schedBad = createRankScheduler({ vault, store, spend: { reserve: async () => ({ ok: true }) }, serp: serpBad, maps, stateFile: path.join(dir, "schedule-bad.json"), now: () => clock });
const rb = await schedBad.run();
assert.equal(rb.suspect, 4);
assert.equal(store.events("p", { from: 0, to: clock + DAY }).filter((e) => e.day === "2026-10-07" && e.kind !== "maps-enter" && e.kind !== "maps-leave" && e.kind !== "maps-move" && e.kind !== "own-maps-move").length, 0, "a set-aside check makes no organic change");
ok("a check set aside as suspect is neither a change nor a baseline");

// --- the API: the log by day, notes, review ------------------------------------------------------
const sendJson = (res, code, body) => Object.assign(res, { code, body });
const api = createMarketApi({ store, scheduler: sched, sendJson, now: () => clock });
const call = async (method, q, body) => {
  const res = {};
  const req = Object.assign((async function* () { if (body) yield Buffer.from(JSON.stringify(body)); })(), { method });
  assert.equal(await api(req, res, new URL(`http://x${q}`)), true);
  return res;
};
{
  const log = await call("GET", `/api/market/changes?client=p`);
  assert.equal(log.code, 200);
  const days = log.body.days.map((d) => d.day);
  assert.deepEqual(days.slice(0, 2), ["2026-10-06", "2026-10-05"], "newest day first");
  const d2 = log.body.days.find((d) => d.day === "2026-10-06");
  assert.equal(d2.probableUpdate, true, "4 of 4 keywords changed on the same day: it looks like a Google update");
  assert.equal(d2.keywordsChanged, 4);
  assert.equal(d2.id, "day|p|2026-10-06");
  assert.equal(log.body.days.find((d) => d.day === "2026-10-05").probableUpdate, false, "the baseline day is not an update");
  const high = d2.events.filter((e) => e.severity === "high");
  assert.ok(high.length >= 4 && d2.events[0].severity === "high", "the page-type changes come first");

  // Notes: on the day, and on one change.
  const typeChange = d2.events.find((e) => e.kind === "page-type-change");
  assert.equal((await call("POST", `/api/market/changes/note?client=p&id=nope`, { note: "x" })).code, 404, "only this client's changes");
  const n1 = await call("POST", `/api/market/changes/note?client=p&id=${encodeURIComponent(d2.id)}`, { note: "Google update: directories out, blogs in", reviewed: true, action: "Changed the ceramic coating page to a blog-style guide", by: "me" });
  assert.equal(n1.code, 200);
  assert.ok(n1.body.review.reviewedAt, "reviewed");
  const n2 = await call("POST", `/api/market/changes/note?client=p&id=${encodeURIComponent(typeChange.id)}`, { note: "check the page layout" });
  assert.equal(n2.body.review.reviewedAt, null, "a note alone does not mark it reviewed");
  const again = await call("GET", `/api/market/changes?client=p`);
  const day = again.body.days.find((d) => d.day === "2026-10-06");
  assert.equal(day.review.note, "Google update: directories out, blogs in");
  assert.equal(day.review.action, "Changed the ceramic coating page to a blog-style guide");
  assert.ok(day.review.reviewedAt);
  assert.equal(day.events.find((e) => e.id === typeChange.id).review.note, "check the page layout");
  // Partial updates keep the rest.
  await call("POST", `/api/market/changes/note?client=p&id=${encodeURIComponent(d2.id)}`, { annotationId: "ann1" });
  const kept = (await call("GET", `/api/market/changes?client=p`)).body.days.find((d) => d.day === "2026-10-06").review;
  assert.equal(kept.annotationId, "ann1");
  assert.equal(kept.note, "Google update: directories out, blogs in", "a later change keeps the earlier fields");
  // Notes survive the events being read again.
  syncEvents({ store, tables });
  assert.equal((await call("GET", `/api/market/changes?client=p`)).body.days.find((d) => d.day === "2026-10-06").review.note, "Google update: directories out, blogs in");
  // Filters.
  const one = await call("GET", `/api/market/changes?client=p&keyword=${encodeURIComponent("ppf naples")}`);
  assert.ok(one.body.days.every((d) => d.events.every((e) => e.keyword === "ppf naples")));
  assert.equal((await call("GET", `/api/market/changes`)).code, 400);

  const chk = await call("GET", `/api/market/checks?client=p&days=30&keyword=${encodeURIComponent("ceramic coating naples")}`);
  assert.equal(chk.body.checks.length, 2, "good checks only: the set-aside one is left out");
  const mchk = await call("GET", `/api/market/checks?client=p&kind=maps`);
  assert.ok(mchk.body.checks.every((c) => c.kind === "maps" && c.items.some((i) => i.type === "maps")));
  ok("the API: days newest first, a probable Google update, notes / reviewed / action taken per change and per day, partial updates, checks for the views");
}

fs.rmSync(dir, { recursive: true, force: true });
console.log("serp_changelog_check: all passed");
