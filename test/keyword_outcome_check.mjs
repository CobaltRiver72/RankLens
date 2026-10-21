// "What changed after": one note keyword by keyword (server/learnData.mjs outcomeByKeyword + src/lib/work/beforeAfter.ts).
// Run: node test/keyword_outcome_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLearnData } from "../server/learnData.mjs";
import { openMarketStore } from "../server/marketStore.mjs";
import { AFTER_WINDOWS, posChangeText, posMoveText, rowVerdict } from "../src/lib/work/beforeAfter.ts";
import { eventScope } from "../src/lib/timeline/events.ts";

const DAY = 86_400_000;
const NOW = Date.parse("2026-10-01T12:00:00Z");
const EVENT = "2026-06-01";
const t0 = Date.parse(`${EVENT}T12:00:00Z`) - 100 * DAY;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kwout-"));
const market = (await openMarketStore(path.join(dir, "m.sqlite"))).store;
const P = "p1";
const CERAMIC = "https://sofresh.com/ceramic/";
const tk = (q, page) => ({ id: `${P}|${q}`, projectId: P, query: q, status: "active", pageUrl: page });
const tables = {
  project: [{ id: P, name: "SFSC", client: "sofresh.com", gscProperty: "sc-domain:sofresh.com" }],
  trackedKeyword: [tk("ceramic coating", CERAMIC), tk("ceramic coating naples", CERAMIC), tk("window tint", "https://sofresh.com/tint/"), tk("ppf", "https://sofresh.com/ppf/"), { ...tk("detailing", "https://sofresh.com/detail/"), device: "both" }, tk("boat wash", "https://sofresh.com/boat/")],
  workItem: [],
  annotation: [
    { id: "n1", projectId: P, date: EVENT, kind: "links", label: "Built 6 links to the ceramic page", url: CERAMIC, createdAt: 1, updatedAt: 1 },
    // Names two keywords and no page: stays on those two (never the whole site).
    { id: "n2", projectId: P, date: "2026-07-15", kind: "content", label: "New copy", keywords: ["window tint", "ppf"], note: "rewrote both", createdAt: 1, updatedAt: 1 },
    { id: "n3", projectId: P, date: "2026-09-28", kind: "other", label: "Fixed the sitemap", createdAt: 1, updatedAt: 1 },
  ],
  linkPlanItem: [],
  googleUpdate: [],
};
const vault = { read: async (names) => ({ tables: Object.fromEntries(names.map((n) => [n, tables[n] ?? []])) }) };
// Google checks: ceramic coating 12 → 6 on the computer (phone steady at 15); ceramic naples 14 → 8; the rest steady, boat wash 20 → 20.
const pos = { "ceramic coating": (d) => (d < 100 ? 12 : 6), "ceramic coating naples": (d) => (d < 100 ? 14 : 8), "window tint": () => 10, ppf: () => 9, detailing: () => 8, "boat wash": () => 20 };
for (const [kw, f] of Object.entries(pos)) {
  for (let d = 0; d < 220; d++) market.addCheck({ id: `${kw}-${d}`, projectId: P, keyword: kw, locationName: "Naples", device: "desktop", depth: 20, checkedAt: t0 + d * DAY, items: [{ type: "organic", rankGroup: f(d), domain: "sofresh.com", url: "https://sofresh.com/x/", title: "t" }] }, "schedule");
}
for (let d = 0; d < 220; d++) market.addCheck({ id: `m-${d}`, projectId: P, keyword: "ceramic coating", locationName: "Naples", device: "mobile", depth: 20, checkedAt: t0 + d * DAY + 1000, items: [{ type: "organic", rankGroup: 15, domain: "sofresh.com", url: "https://sofresh.com/x/", title: "t" }] }, "schedule");
// Maps: every third day, 12 → 4 on the day.
for (let d = 0; d < 220; d += 3) market.addCheck({ id: `map-${d}`, projectId: P, keyword: "ceramic coating", locationName: "Naples", device: "desktop", depth: 100, kind: "maps", checkedAt: t0 + d * DAY + 2000, items: [{ type: "maps", rankGroup: d < 100 ? 12 : 4, domain: "sofresh.com", title: "SFSC", cid: "1" }] }, "schedule");
// Search Console (a stand-in store): ceramic coating gets 5 clicks a day before and 10 after, from position 12 to 6.
const gscQueries = { "ceramic coating": { b: [5, 100, 12], a: [10, 160, 6] }, "ceramic coating naples": { b: [1, 40, 14], a: [1, 50, 9] }, "window tint": { b: [3, 60, 10], a: [3, 60, 10] } };
const gsc = {
  tracked: () => true,
  read: async (fn, site, start, end, o = {}) => {
    if (fn === "queryPages") return o.pageExact === CERAMIC ? [{ query: "ceramic coating", page: CERAMIC, clicks: 900, impressions: 5000, position: 8 }, { query: "ceramic coating naples", page: CERAMIC, clicks: 100, impressions: 900, position: 10 }, { query: "best ceramic coating cost", page: CERAMIC, clicks: 20, impressions: 700, position: 18 }] : [];
    if (fn === "series") {
      const q = gscQueries[o.query];
      if (!q) return [];
      const out = [];
      for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += DAY) {
        const [c, i, p] = iso(t) < EVENT ? q.b : q.a;
        out.push({ date: iso(t), clicks: c, impressions: i, position: p });
      }
      return out;
    }
    return [];
  },
};
const learn = createLearnData({ vault, market, gsc, now: () => NOW });
let n = 0;
const ok = (m) => console.log(`  ✓ ${++n}. ${m}`);

{
  // A page note: the tracked keywords of the page plus what Search Console says the page ranks for.
  const out = await learn.outcomeByKeyword(P, { event: "an|n1" });
  assert.equal(out.event.id, "an|n1");
  assert.equal(out.day, EVENT);
  assert.deepEqual(out.rows.map((r) => r.keyword), ["ceramic coating", "ceramic coating naples", "best ceramic coating cost"]);
  assert.deepEqual(out.rows.map((r) => r.source), ["tracked", "tracked", "search-console"]);
  assert.deepEqual(out.windows, [28, 56, 90]);
  const cc = out.rows[0];
  // Google: the computer and the phone are two lines, never one mixed series.
  assert.deepEqual(cc.google.map((g) => g.device), ["desktop", "mobile"]);
  const desk = cc.google[0].windows[0];
  assert.equal(desk.before.value, 12);
  assert.equal(desk.after.value, 6);
  assert.equal(desk.change, -6);
  assert.equal(desk.controlChange, 0, "window tint, ppf, detailing, boat wash did not move (window tint and ppf had a note of their own five+ weeks after, outside the 28 days but inside 90: still not untouched)");
  assert.equal(desk.verdict, "improved");
  assert.equal(cc.google[1].windows[0].verdict, "flat", "the phone line did not move");
  assert.equal(posChangeText(desk), "12 → 6");
  assert.equal(posMoveText(desk), "▲ 6");
  ok("the page's keywords, tracked and from Search Console; computer and phone rank are separate lines (12 → 6 and no change)");
  // Maps
  assert.equal(cc.maps[0].before.value, 12);
  assert.equal(cc.maps[0].after.value, 4);
  assert.equal(cc.maps[0].verdict, "improved");
  // Search Console
  assert.equal(cc.gscPosition[0].verdict, "improved");
  assert.equal(cc.clicks[0].before.total, 5 * 28);
  assert.equal(cc.clicks[0].after.total, 10 * 28);
  assert.equal(cc.clicks[0].changePct, 100);
  assert.equal(cc.clicks[0].verdict, "improved");
  assert.equal(cc.impressions[0].changePct, 60);
  assert.equal(rowVerdict(cc, 0).verdict, "improved");
  assert.equal(rowVerdict(cc, 0).basis, "Google (computer)");
  ok("Maps 12 → 4, Search Console position 12 → 6, clicks 5 → 10 a day (+100%), impressions +60%; the row's verdict rests on Google (computer)");
  // The Search Console only keyword has no rank checks and no series.
  const rare = out.rows[2];
  assert.deepEqual(rare.google, []);
  assert.equal(rare.gscPosition, null);
  assert.equal(rowVerdict(rare, 0).verdict, "no-readings");
  ok("a keyword with nothing stored says so: no readings, never an invented number");
  // Control and summary
  assert.equal(out.control.keywords > 0, true);
  assert.equal(out.summary[0].improved, 2);
  assert.equal(out.summary[0].noReadings, 1);
  assert.equal(out.label, "indicative-not-proof", "the window-tint note is within 90 days of the page note");
  assert.ok(out.overlaps.length > 0);
  assert.equal(out.overlaps.every((e) => e.id !== "an|n1"), true);
  ok("the summary counts, the control is named, and the other changes near the day are listed beside it");
}
{
  // A note naming two keywords stays on those two.
  const out = await learn.outcomeByKeyword(P, { event: "an|n2" });
  assert.deepEqual(eventScope({ subject: { kind: "site" }, keywords: ["window tint", "ppf"] }).scope, { kind: "keywords", values: ["window tint", "ppf"] });
  assert.deepEqual(out.rows.map((r) => r.keyword), ["window tint", "ppf"]);
  assert.equal(out.scope.kind, "keywords");
  ok("a note naming two keywords is those two keywords, not the whole client");
}
{
  // Whole-client note: every tracked keyword, no control, "too soon" for a note from three days ago.
  const site = await learn.outcomeByKeyword(P, { event: "an|n3" });
  assert.equal(site.rows.length, 6);
  assert.match(site.control.why, /whole client/);
  const w = site.rows[0].google[0].windows[0];
  assert.equal(w.state, "too-soon");
  assert.equal(w.verdict, "too-soon");
  assert.equal(w.after, null);
  assert.equal(site.rows[0].clicks[0].verdict, "too-soon");
  assert.equal(site.rows[0].clicks[0].after, null);
  ok("a note about the whole client lists the tracked keywords with no control; one from three days ago is too soon");
}
{
  // A window younger than 28 days is "so far", read as far as it got.
  const day = "2026-09-10";
  const out = await learn.outcomeByKeyword(P, { scope: { kind: "keyword", value: "ceramic coating" }, day });
  const w = out.rows[0].google[0].windows;
  assert.equal(w[0].state, "so-far");
  assert.equal(w[0].elapsed, 21);
  assert.equal(w[0].verdict, "flat", "after the event day the line was already at 6, so before and after are the same here");
  assert.equal(w[2].state, "so-far");
  ok("a window not over yet is 'so far' (21 of 28 days), not a result for 28");
  assert.equal(await learn.outcomeByKeyword("nope", { scope: { kind: "site" }, day }), null);
  const bad = await learn.outcomeByKeyword(P, { event: "an|zzz" });
  assert.equal(bad.error, "no-such-change");
  assert.equal(await learn.outcomeByKeyword(P, { scope: { kind: "site" }, day: "bad" }), null);
  ok("an unknown client, a bad day or an unknown note is refused");
}
{
  // The rank line a chart draws takes one device, never both mixed.
  const s = await learn.series(P, "rank", { kind: "keyword", value: "ceramic coating" }, { from: "2026-05-01", to: "2026-06-30" });
  const before = s.points.find((p) => p.day === "2026-05-20");
  assert.equal(before.value, 12, "the computer's line (the phone's 15 is not averaged in)");
  assert.equal(before.n, 1);
  const both = await learn.series(P, "rank", { kind: "keyword", value: "detailing" }, { from: "2026-05-01", to: "2026-06-30" });
  assert.equal(both.points.length > 50, true, "a keyword checked on 'both' devices still has its rank line (the computer's)");
  ok("the daily rank line of a keyword with no device set is one device's, never both mixed (12, not 13.5)");
}
{
  // Several keywords as a series scope (clicks added up).
  const c = await learn.series(P, "clicks", { kind: "keywords", values: ["ceramic coating", "window tint"] }, { from: "2026-05-20", to: "2026-05-21" });
  assert.equal(c.points[0].value, 8);
  const r = await learn.series(P, "rank", { kind: "keywords", values: ["ceramic coating", "window tint"] }, { from: "2026-05-20", to: "2026-05-21" });
  assert.equal(r.keywords, 2);
  ok("several keywords read as a group: their clicks are added, their ranks averaged");
}
{
  // Search Console lags: a note 10 days old reads Search Console to the last settled day (3 days back), not to today.
  const day = "2026-09-21";
  const out = await learn.outcomeByKeyword(P, { scope: { kind: "keyword", value: "ceramic coating" }, day });
  assert.equal(out.settledTo, "2026-09-28");
  const c = out.rows[0].clicks[0];
  assert.equal(c.after.days, 7, "the 7 settled days after the note, not the 10 since");
  assert.equal(c.state, "so-far");
  assert.equal(c.elapsed, 7);
  assert.equal(out.rows[0].google[0].windows[0].elapsed, 10, "Google's own checks are same-day: read to today");
  // The store starts 5 days before that note: no 28 days before to compare with.
  const late = createLearnData({ vault, market, gsc: { ...gsc, firstDay: () => "2026-09-16" }, now: () => NOW });
  const short = (await late.outcomeByKeyword(P, { scope: { kind: "keyword", value: "ceramic coating" }, day })).rows[0].clicks[0];
  assert.deepEqual([short.historyShort, short.verdict, short.changePct], [true, "too-few", null], "not enough history before, never a number built on missing days");
  ok("Search Console is read to the last settled day (7 of the 10 days since), and a store that starts late says 'not enough history before'");
}
console.log("keyword outcome checks passed");
