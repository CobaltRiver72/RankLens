// "What happened when I got X links" (src/lib/links/dose.ts): per page-month, the dose table, the splits, "too few to say".
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/links_dose_check.ts
import assert from "node:assert/strict";
import { GROUPS, buildUnits, doseTable, linkKindOf, pageView, type LinkIn, type PageSeries } from "../src/lib/links/dose.ts";
import { addDays, type Pt } from "../src/lib/work/outcomes.ts";

let n = 0;
const ok = (m: string) => console.log(`  ✓ ${++n}. ${m}`);
const TODAY = "2026-10-01";
const START = "2026-01-01";
/** A daily position series from START: `before` until `at`, then `after`. */
const series = (at: string, before: number, after: number): Pt[] => Array.from({ length: 270 }, (_, i) => ({ day: addDays(START, i), value: addDays(START, i) < at ? before : after }));
const link = (projectId: string, page: string, liveAt: string, extra: Partial<LinkIn> = {}): LinkIn => ({ projectId, targetPage: `https://${projectId}.com/${page}/`, liveAt, anchorType: "partial", vendorDomain: "blog.example.com", ...extra });
const ps = (projectId: string, page: string, s: Pt[]): PageSeries => ({ projectId, page: `${projectId}.com/${page}`, series: s });

// 1. kinds
{
  assert.equal(linkKindOf({ liveUrl: "https://acme.blogspot.com/post" }), "web2");
  assert.equal(linkKindOf({ liveUrl: "https://www.yelp.com/biz/x" }), "directory");
  assert.equal(linkKindOf({ vendorDomain: "newsite.com", notes: "press release pickup" }), "pr");
  assert.equal(linkKindOf({ vendorDomain: "autoblog.example" }), "paid");
  ok("the kind of link is read from the address it is on: Web 2.0, directory, press release, paid post");
}

// 2. six pages gain 4 links in May and climb 6 places; eight pages gain none and do not move
const pages: PageSeries[] = [];
const links: LinkIn[] = [];
for (let i = 0; i < 6; i++) {
  const c = i < 3 ? "a" : "b";
  pages.push(ps(c, `up${i}`, series("2026-05-12", 15, 9)));
  for (let k = 0; k < 4; k++) links.push(link(c, `up${i}`, `2026-05-${String(12 + k).padStart(2, "0")}`, { vendorDomain: "blog.example.com" }));
}
for (let i = 0; i < 8; i++) pages.push(ps(i < 4 ? "a" : "b", `flat${i}`, series("2999-01-01", 15, 15)));
const units = buildUnits({ links, pages, today: TODAY });
{
  const may = units.filter((u) => u.month === "2026-05" && u.links === 4);
  assert.equal(may.length, 6);
  assert.equal(may[0].group, "3-5");
  assert.equal(may[0].anchor, "2026-05-12");
  assert.equal(may[0].before, 15);
  assert.deepEqual([may[0].change[30], may[0].change[60], may[0].change[90]], [-6, -6, -6]);
  assert.equal(may[0].kind, "paid");
  assert.equal(may[0].anchorType, "partial");
  // Months right after a link month are not comparison months for that page (a link's effect is slow).
  assert.ok(!units.some((u) => u.page === "a.com/up0" && (u.month === "2026-06" || u.month === "2026-07") && u.links === 0));
  assert.ok(units.some((u) => u.page === "a.com/up0" && u.month === "2026-08" && u.links === 0), "three months on it is a comparison month again");
  // The unfinished horizon is not a number.
  const sep = units.find((u) => u.page === "a.com/flat0" && u.month === "2026-09");
  assert.equal(sep?.change[60], null, "60 days after mid-September has not happened");
  ok("page-months: the links gained, where it ranked before, and 30/60/90 days after; a link's slow months are not comparisons");
}
{
  const t = doseTable(units, TODAY);
  const by = Object.fromEntries(t.groups.map((g) => [g.key, g]));
  assert.equal(by["3-5"].pages, 6);
  assert.equal(by["3-5"].tooFew, false);
  assert.equal(by["3-5"].cells[30].median, -6);
  assert.equal(by["0"].cells[30].median, 0);
  assert.equal(by["3-5"].beyondNone[30], -6, "6 places up beyond what pages with no links did");
  assert.equal(by["6+"].units, 0);
  assert.equal(by["6+"].tooFew, true);
  assert.equal(by["6+"].cells[30].median, null, "a group with fewer than 5 pages shows no number");
  assert.equal(t.clients, 2);
  assert.equal(t.byKind.find((k) => k.key === "paid")?.pages, 6);
  assert.equal(t.byAnchor.find((k) => k.key === "partial")?.cells[90].median, -6);
  assert.match(t.note, /not proof/);
  ok("the dose table: 3–5 links a month is 6 places up beyond no links; an empty or small group says 'too few to say'; splits by kind and anchor");
}
{
  // Four pages only: under 5 pages in the group.
  const t = doseTable(buildUnits({ links: links.slice(0, 16), pages: pages.slice(0, 4).concat(pages.slice(6)), today: TODAY }), TODAY);
  const g = t.groups.find((x) => x.key === "3-5")!;
  assert.equal(g.pages, 4);
  assert.equal(g.tooFew, true);
  assert.equal(g.cells[30].median, null);
  assert.equal(g.cells[30].n, 4, "how many it is made of is still said");
  ok("4 pages in a group is 'too few to say': no number, but the count is shown");
}
{
  const v = pageView(units, "a", "https://a.com/up0/");
  assert.equal(v.find((m) => m.month === "2026-05")?.links, 4);
  assert.equal(v.find((m) => m.month === "2026-05")?.after30, 9);
  assert.ok(v[0].month >= v[v.length - 1].month, "newest first");
  assert.equal(GROUPS.length, 4);
  ok("one page's view: links a month beside its position 30/60/90 days later");
}
// 3. a page with too few readings is not measured at all
{
  const few = buildUnits({ links: [link("a", "x", "2026-05-12")], pages: [ps("a", "x", [{ day: "2026-05-01", value: 9 }, { day: "2026-05-02", value: 9 }])], today: TODAY });
  assert.equal(few.length, 0);
  ok("a page with too few rank readings is not measured");
}
console.log("links_dose_check: all passed");
