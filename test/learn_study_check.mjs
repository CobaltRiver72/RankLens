// The links dose table and the playbook table on real throwaway stores (server/learnData.mjs links, playbook), and their routes.
// Run: node test/learn_study_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLearnData } from "../server/learnData.mjs";
import { createLearnApi } from "../server/learnApi.mjs";
import { openMarketStore } from "../server/marketStore.mjs";

const DAY = 86_400_000;
const NOW = Date.parse("2026-10-01T12:00:00Z");
const EVENT = "2026-05-12";
const t0 = Date.parse("2026-02-01T12:00:00Z");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "study-"));
const market = (await openMarketStore(path.join(dir, "m.sqlite"))).store;
const P = "p1";
const tracked = [];
const work = [];
const linkItems = [];
const eventIdx = Math.round((Date.parse(`${EVENT}T12:00:00Z`) - t0) / DAY);
const specs = [...Array.from({ length: 6 }, (_, i) => ({ q: `up ${i}`, up: true })), ...Array.from({ length: 6 }, (_, i) => ({ q: `flat ${i}`, up: false }))];
for (const [i, s] of specs.entries()) {
  const url = `https://sofresh.com/p${i}/`;
  tracked.push({ id: `${P}|${s.q}`, projectId: P, query: s.q, status: "active", pageUrl: url });
  for (let d = 0; d < 240; d++) {
    const pos = s.up ? (d < eventIdx ? 15 : 9) : 11;
    market.addCheck({ id: `${s.q}-${d}`, projectId: P, keyword: s.q, locationName: "Naples", device: "desktop", depth: 20, checkedAt: t0 + d * DAY, items: [{ type: "organic", rankGroup: pos, domain: "sofresh.com", url, title: "t" }] }, "schedule");
  }
  if (s.up) {
    work.push({ id: `w${i}`, projectId: P, kind: "title", title: `Rewrite title ${i}`, status: "done", subjectKind: "page", subjectValue: url, doneOn: EVENT });
    for (let k = 0; k < 3; k++) linkItems.push({ id: `l${i}${k}`, projectId: P, month: "2026-05", targetPage: url, anchorType: "partial", vendorDomain: "blog.example.com", status: "verified", liveAt: `2026-05-${12 + k}` });
  }
}
const tables = { project: [{ id: P, name: "SFSC", client: "sofresh.com" }], trackedKeyword: tracked, workItem: work, linkPlanItem: linkItems, annotation: [], googleUpdate: [] };
const vault = { read: async (names) => ({ tables: Object.fromEntries(names.map((n) => [n, tables[n] ?? []])) }) };
const learn = createLearnData({ vault, market, now: () => NOW });
let n = 0;
const ok = (m) => console.log(`  ✓ ${++n}. ${m}`);
{
  const { table, page } = await learn.links({ client: P, page: "https://sofresh.com/p0/" });
  const g = Object.fromEntries(table.groups.map((x) => [x.key, x]));
  assert.equal(g["3-5"].pages, 6);
  assert.equal(g["3-5"].cells[30].median, -6, "6 places up 30 days after a month of 3 links");
  assert.equal(g["0"].cells[30].median, 0, "pages with no links did not move");
  assert.equal(g["3-5"].beyondNone[30], -6);
  assert.equal(g["0"].pages >= 5, true);
  assert.equal(page.find((m) => m.month === "2026-05").links, 3);
  assert.equal(page.find((m) => m.month === "2026-05").after30, 9);
  ok("the dose table on stored rank checks: 3 links a month, 6 places up beyond pages with none; one page's months beside it");
}
{
  const pb = await learn.playbook({ client: "all" });
  // Each page's title rewrite and its first link went live the same day: one gain, so one change ("several at once"), never the same
  // 6 places credited to both rows (review 2026-10-09). The links of the next two days are their own changes.
  assert.equal(pb.rows.find((r) => r.label === "Title rewrites"), undefined);
  const both = pb.rows.find((r) => r.label === "Several changes at once");
  assert.equal(both.measured, 6);
  assert.equal(both.gains, 6);
  assert.equal(both.typical, "6 places up");
  assert.equal(both.tooFew, false);
  const link = pb.rows.find((r) => r.label === "Links going live");
  assert.ok(link && link.measured + link.unreadable + link.noControl >= 5, JSON.stringify(pb.rows));
  assert.ok(pb.patterns.some((p) => p.label === "Several changes at once" && p.measured === 6 && p.gains === 6 && p.typical === "6 places up"), "the shape the reports' provider takes");
  assert.match(pb.note, /not proof/);
  ok("the playbook table: a title rewrite and a link on the same page and day are one change measured once (6 of 6 gained, 6 places up); later links counted on their own");
}
{
  const sent = [];
  const res = { };
  const api = createLearnApi({ learn, sendJson: (r, code, body) => (sent.push([code, body]), true) });
  const call = async (p) => api({ method: "GET" }, res, new URL(`http://x${p}`));
  assert.equal(await call(`/api/learn/links?client=${P}`), true);
  assert.equal(await call("/api/learn/playbook"), true);
  assert.equal(await call(`/api/learn/outcome?client=${P}&kind=page&value=${encodeURIComponent("https://sofresh.com/p0/")}&day=${EVENT}`), true);
  assert.equal(await call(`/api/learn/outcome?client=${P}&day=bad`), true);
  assert.deepEqual(sent.map((s) => s[0]), [200, 200, 200, 400]);
  assert.equal(sent[2][1].results.find((r) => r.measure === "rank").outcome.verdict, "improved");
  ok("the routes: links, playbook and outcome answer; a bad day is a 400");
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(`learn_study_check: ${n} passed`);
process.exit(0);
