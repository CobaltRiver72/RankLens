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
fs.rmSync(dir, { recursive: true, force: true });
console.log(`outcome_data_check: ${n} passed`);
process.exit(0);
