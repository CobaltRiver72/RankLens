// The outcome of a change on the real stores (server/learnData.mjs outcome): the page's keywords against the untouched ones.
// Run: node test/outcome_data_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLearnData } from "../server/learnData.mjs";
import { openMarketStore } from "../server/marketStore.mjs";

const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const NOW = Date.parse("2026-10-01T12:00:00Z");
const EVENT = "2026-06-01";
const t0 = Date.parse(`${EVENT}T12:00:00Z`) - 100 * DAY;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "outcome-"));
const market = (await openMarketStore(path.join(dir, "m.sqlite"))).store;
const P = "p1";
const tk = (q, page) => ({ id: `${P}|${q}`, projectId: P, query: q, status: "active", pageUrl: page });
const tables = {
  project: [{ id: P, name: "SFSC", client: "sofresh.com" }],
  trackedKeyword: [tk("ceramic coating", "https://sofresh.com/ceramic/"), tk("ceramic coating naples", "https://sofresh.com/ceramic/"), tk("window tint", "https://sofresh.com/tint/"), tk("ppf", "https://sofresh.com/ppf/"), tk("detailing", "https://sofresh.com/detail/")],
  workItem: [{ id: "w1", projectId: P, kind: "internal-links", title: "Links to ceramic", status: "done", subjectKind: "page", subjectValue: "https://sofresh.com/ceramic/", doneOn: EVENT }],
  annotation: [{ id: "a-ppf", projectId: P, date: "2026-05-20", kind: "title", label: "PPF title changed", url: "https://sofresh.com/ppf/", createdAt: 1, updatedAt: 1 }],
  linkPlanItem: [], googleUpdate: [],
};
const vault = { read: async (names) => ({ tables: Object.fromEntries(names.map((n) => [n, tables[n] ?? []])) }) };
// positions: ceramic keywords 12 → 6 on the event day; window tint steady 10; ppf drops to 3 (it had its own change); detailing steady 8.
const pos = { "ceramic coating": (d) => (d < 100 ? 12 : 6), "ceramic coating naples": (d) => (d < 100 ? 14 : 8), "window tint": () => 10, ppf: (d) => (d < 100 ? 9 : 3), detailing: () => 8 };
for (const [kw, f] of Object.entries(pos)) {
  for (let d = 0; d < 200; d++) {
    market.addCheck({ id: `${kw}-${d}`, projectId: P, keyword: kw, locationName: "Naples", device: "desktop", depth: 20, checkedAt: t0 + d * DAY, items: [{ type: "organic", rankGroup: f(d), domain: "sofresh.com", url: "https://sofresh.com/x/", title: "t" }] }, "schedule");
  }
}
const learn = createLearnData({ vault, market, now: () => NOW });
const out = await learn.outcome(P, { scope: { kind: "page", value: "https://sofresh.com/ceramic" }, day: EVENT, measures: ["rank", "coverage", "ai"], exceptEventId: "wk|w1" });
let n = 0;
const ok = (m) => console.log(`  ✓ ${++n}. ${m}`);
{
  assert.deepEqual(out.subjectKeywords.sort(), ["ceramic coating", "ceramic coating naples"]);
  assert.equal(out.controlKeywords, 2, "window tint and detailing; PPF had a change of its own five days before, so it is not 'untouched'");
  const rank = out.results.find((r) => r.measure === "rank").outcome;
  assert.equal(rank.verdict, "improved");
  assert.equal(rank.windows[0].before.value, 13, "the subject is the mean of its keywords' daily positions: (12 + 14) / 2");
  assert.equal(rank.windows[0].after.value, 7);
  assert.equal(rank.windows[0].controlChange, 0, "the untouched keywords did not move; PPF's drop to 3 is not in the control");
  assert.equal(rank.windows[0].adjusted, -6);
  assert.equal(rank.control.members, 2);
  assert.equal(rank.label2, "indicative-not-proof", "the PPF title change is within 90 days");
  assert.ok(out.overlaps.every((e) => e.id !== "wk|w1"));
  ok("the page's keywords improved by 6 against two untouched keywords; the keyword with its own change is kept out of the control");
  assert.equal(out.results.find((r) => r.measure === "coverage").outcome.verdict, "no-history");
  const ai = out.results.find((r) => r.measure === "ai");
  assert.equal(ai.outcome.verdict, "no-history");
  assert.equal(ai.outcome.control.kind, "none");
  ok("no map scans and no AI runs are 'nothing stored', not a number");
}
{
  const site = await learn.outcome(P, { scope: { kind: "site" }, day: EVENT, measures: ["rank"] });
  assert.equal(site.results[0].outcome.control.kind, "none");
  assert.match(site.results[0].outcome.control.why, /whole client/);
  const soon = await learn.outcome(P, { scope: { kind: "keyword", value: "ceramic coating" }, day: "2026-09-25", measures: ["rank"] });
  assert.equal(soon.results[0].outcome.verdict, "too-soon");
  assert.equal(await learn.outcome("nope", { scope: { kind: "site" }, day: EVENT }), null);
  assert.equal(await learn.outcome(P, { scope: { kind: "site" }, day: "bad" }), null);
  ok("a change on the whole client has no control and says so; one made last week is 'too soon'; bad input is refused");
}
{
  // Live, 2026-10-09: a tracked keyword's location is the user's spelling ("Naples, FL") while its checks are stored under DataForSEO's
  // ("Naples,Florida,United States"). The rank line was empty for every client with a location set.
  const Q = "p2";
  const t2 = { project: [{ id: Q, name: "Loc Co", client: "loc.example" }], trackedKeyword: [{ id: `${Q}|tint`, projectId: Q, query: "tint", status: "active", location: "Naples, FL", device: "desktop" }], workItem: [], annotation: [], linkPlanItem: [], googleUpdate: [] };
  const v2 = { read: async (names) => ({ tables: Object.fromEntries(names.map((nm) => [nm, t2[nm] ?? []])) }) };
  for (let d = 0; d < 5; d++) market.addCheck({ id: `loc-${d}`, projectId: Q, keyword: "tint", locationName: "Naples,Florida,United States", device: "desktop", depth: 20, checkedAt: NOW - (5 - d) * DAY, items: [{ type: "organic", rankGroup: 7, domain: "loc.example", url: "https://loc.example/", title: "t" }] }, "schedule");
  const l2 = createLearnData({ vault: v2, market, now: () => NOW });
  const s = await l2.series(Q, "rank", { kind: "keyword", value: "tint" }, { from: iso(NOW - 10 * DAY), to: iso(NOW) });
  assert.equal(s.points.length, 5, "the checks stored under DataForSEO's spelling of the keyword's place are found");
  assert.ok(s.points.every((p) => p.value === 7));
  ok("a keyword set to 'Naples, FL' finds its checks stored as 'Naples,Florida,United States'");
}
{
  // Review 2026-10-09: a keyword missing from a deeper check is 21 (just past the top 20), never depth + 1; and the keywords a change
  // named are never its control.
  const R = "p3";
  const tk3 = (q, page) => ({ id: `${R}|${q}`, projectId: R, query: q, status: "active", ...(page ? { pageUrl: page } : {}) });
  const t3 = {
    project: [{ id: R, name: "Brakes Co", client: "brakes.example" }],
    trackedKeyword: [tk3("brake repair", "https://brakes.example/brakes/"), tk3("brake pads"), tk3("oil change", "https://brakes.example/oil/"), tk3("tires", "https://brakes.example/tires/")],
    annotation: [{ id: "chg", projectId: R, date: EVENT, kind: "content", label: "Brakes page rewrite", url: "https://brakes.example/brakes/", keywords: ["brake repair", "brake pads"], createdAt: 1, updatedAt: 1 }],
    workItem: [], linkPlanItem: [], googleUpdate: [],
  };
  const v3 = { read: async (names) => ({ tables: Object.fromEntries(names.map((nm) => [nm, t3[nm] ?? []])) }) };
  for (const kw of ["brake repair", "brake pads", "oil change", "tires"]) {
    for (let d = 0; d < 200; d++) {
      const inTop = kw !== "tires" || d < 100;
      market.addCheck({ id: `${R}-${kw}-${d}`, projectId: R, keyword: kw, locationName: "Naples", device: "desktop", depth: kw === "tires" && d >= 100 ? 100 : 20, checkedAt: t0 + d * DAY, items: inTop ? [{ type: "organic", rankGroup: kw === "brake repair" ? (d < 100 ? 12 : 6) : 10, domain: "brakes.example", url: "https://brakes.example/x/", title: "t" }] : [] }, "schedule");
    }
  }
  const l3 = createLearnData({ vault: v3, market, now: () => NOW });
  const tires = await l3.series(R, "rank", { kind: "keyword", value: "tires" }, { from: iso(t0 + 150 * DAY), to: iso(t0 + 160 * DAY) });
  assert.ok(tires.points.length > 0 && tires.points.every((p) => p.value === 21), "missing from a 100-deep check is 21, not 101");
  const o3 = await l3.outcome(R, { scope: { kind: "page", value: "https://brakes.example/brakes/" }, day: EVENT, measures: ["rank"], exceptEventId: "an|chg" });
  assert.deepEqual(o3.subjectKeywords, ["brake repair"]);
  assert.equal(o3.controlKeywords, 2, "'oil change' and 'tires': 'brake pads' was named by the change (and has no page), so it is not 'untouched'");
  ok("a keyword missing from a deeper check reads 21; the keywords a change named, and keywords with no page, are never its control");

  // The playbook: one rewrite seen as title + content on one day is one change; a page called /lost-car-keys/ is still counted.
  const S = "p4";
  const t4 = {
    project: [{ id: S, name: "Keys Co", client: "keys.example" }],
    trackedKeyword: [{ id: `${S}|car keys`, projectId: S, query: "car keys", status: "active", pageUrl: "https://keys.example/lost-car-keys/" }, { id: `${S}|locksmith`, projectId: S, query: "locksmith", status: "active", pageUrl: "https://keys.example/locksmith/" }],
    annotation: [
      { id: "t1", projectId: S, date: EVENT, kind: "title", label: "Title", url: "https://keys.example/lost-car-keys/", createdAt: 1, updatedAt: 1 },
      { id: "c1", projectId: S, date: EVENT, kind: "content", label: "Content", url: "https://keys.example/lost-car-keys/", createdAt: 1, updatedAt: 1 },
    ],
    workItem: [], linkPlanItem: [], googleUpdate: [],
  };
  const v4 = { read: async (names) => ({ tables: Object.fromEntries(names.map((nm) => [nm, t4[nm] ?? []])) }) };
  for (const kw of ["car keys", "locksmith"]) for (let d = 0; d < 200; d++) market.addCheck({ id: `${S}-${kw}-${d}`, projectId: S, keyword: kw, locationName: "Naples", device: "desktop", depth: 20, checkedAt: t0 + d * DAY, items: [{ type: "organic", rankGroup: kw === "car keys" && d >= 100 ? 5 : 11, domain: "keys.example", url: "https://keys.example/x/", title: "t" }] }, "schedule");
  const l4 = createLearnData({ vault: v4, market, now: () => NOW });
  const pb = await l4.playbook({ client: S });
  assert.equal(pb.changes, 1, "title + content on one page on one day: one change");
  assert.equal(pb.rows.length, 1);
  assert.equal(pb.rows[0].label, "Several changes at once");
  assert.equal(pb.rows[0].measured + pb.rows[0].unreadable + pb.rows[0].noControl, 1, "the /lost-car-keys/ page is not dropped as a 'lost link'");
  ok("the playbook: one edit on one page and day is measured once ('several changes at once'); a page named /lost-…/ is kept");
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(`outcome_data_check: ${n} passed`);
process.exit(0);
