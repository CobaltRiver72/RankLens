// Reports R2: the Rankings section (start of the month against the end, Google and the map pack), work grouped the way a shop owner thinks of
// it with the plain client lines, "Did it work?" at 28 / 56 / 90 days, market changes, and a headline of the 3–5 biggest changes.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_r2_check.ts
import assert from "node:assert/strict";
import { buildRankings as buildRankingsForDevice, type RankCheck } from "../src/lib/report/rankings";
import { buildDidItWork, buildWorkGroups, defaultLine, groupOf, pickForResults } from "../src/lib/report/workGroups";
import { buildReport, legacyRenderReportHtml as renderReportHtml, type ReportInput } from "../src/lib/report/monthly";
import { withoutBrandFurniture } from "../src/lib/report/brand/skin";

// Historical desktop-renderer fixture. The phone default and v2 layout have dedicated modern regressions.
const buildRankings=(...args:Parameters<typeof buildRankingsForDevice>)=>buildRankingsForDevice(args[0],args[1],args[2],args[3],{...args[4],selection:{devices:["desktop"],...args[4]?.selection}});
const ok = (m: string) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const at = (d: string) => Date.parse(`${d}T10:00:00Z`);
const org = (kw: string, d: string, pos: number | null, o: Partial<RankCheck> = {}): RankCheck => ({ keyword: kw, location: "Naples, FL", device: "desktop", checkedAt: at(d), items: [...(pos ? Array.from({ length: pos - 1 }, (_, i) => ({ type: "organic", rankGroup: i + 1, domain: `other${i}.example` })) : []), ...(pos ? [{ type: "organic", rankGroup: pos, domain: "www.shop.example", url: "https://www.shop.example/x/" }] : [{ type: "organic", rankGroup: 1, domain: "other.example" }])], ...o });
const map = (kw: string, d: string, pos: number | null, o: Partial<RankCheck> = {}): RankCheck => ({ keyword: kw, location: "Naples, FL", device: "desktop", checkedAt: at(d), items: [...(pos ? Array.from({ length: pos - 1 }, (_, i) => ({ type: "maps", rankGroup: i + 1, title: `Rival ${i}`, cid: `r${i}` })) : []), ...(pos ? [{ type: "maps", rankGroup: pos, title: "The Shop", cid: "c-you" }] : [{ type: "maps", rankGroup: 1, title: "Rival", cid: "r" }])], ...o });
const ID = { domain: "shop.example", cids: ["c-you"], names: ["The Shop"] };

// --- the rankings ---------------------------------------------------------------------------------------------------
{
  const o = [
    org("ceramic coating naples", "2026-09-30", 14), org("ceramic coating naples", "2026-09-12", 18), org("ceramic coating naples", "2026-09-29", 2, { device: "mobile" }), org("ceramic coating naples", "2026-10-05", 12), org("ceramic coating naples", "2026-10-28", 3),
    org("window tint naples", "2026-10-01", 9), org("window tint naples", "2026-10-29", 12),
    org("ppf naples", "2026-10-15", 6), // one check only
    org("boat detailing", "2026-10-03", null), org("boat detailing", "2026-10-27", 8),
    org("old keyword", "2026-08-01", 4), // nothing in October
  ];
  const m = [map("ceramic coating naples", "2026-09-30", 5), map("ceramic coating naples", "2026-10-28", 2), map("window tint naples", "2026-10-01", 1), map("window tint naples", "2026-10-29", 2)];
  const r = buildRankings(o, m, ID, "2026-10")!;
  const by = (k: string) => r.keywords.find((x) => x.keyword === k)!;
  assert.deepEqual(r.period, { start: "2026-10-01", end: "2026-10-31" });
  const c = by("ceramic coating naples");
  assert.deepEqual([c.google.start, c.google.end], [14, 3], "start: the last check up to two days into the month (a check on Sept 30, within ten days before), not an older one, not the mobile one; end: the last in the month");
  assert.deepEqual([c.map.start, c.map.end], [5, 2]);
  assert.equal(c.comparable, true);
  assert.deepEqual([by("window tint naples").google.start, by("window tint naples").google.end], [9, 12]);
  const one = by("ppf naples");
  assert.deepEqual([one.comparable, one.google.start, one.google.end], [false, null, 6], "one check: shown at its end position, no 'before'");
  assert.deepEqual([by("boat detailing").google.start, by("boat detailing").google.end], [null, 8], "not found at the start, #8 at the end");
  assert.equal(r.keywords.find((x) => x.keyword === "old keyword"), undefined, "no check in the month: not in the month's report");
  const s = r.summary;
  assert.equal(s.tracked, 4);
  assert.equal(s.comparable, 3);
  assert.deepEqual(s.reachedTop3, ["ceramic coating naples"]);
  assert.deepEqual(s.reachedPage1.sort(), ["boat detailing", "ceramic coating naples"], "14 → 3 and not found → 8 reached page 1");
  assert.deepEqual(s.leftPage1, ["window tint naples"], "9 → 12 slipped off page 1");
  assert.deepEqual([s.googleTop3Now, s.googlePage1Now, s.googlePage1Start], [1, 3, 1]);
  assert.deepEqual([s.mapTop3Now, s.mapReachedTop3], [2, ["ceramic coating naples"]]);
  assert.equal(r.keywords[0].keyword, "ceramic coating naples", "the biggest gain first");
  assert.equal(buildRankings([], [], ID, "2026-10"), null, "no checks: no section");
  // a listing with no website is found by its Google id or its exact name
  const byName = buildRankings([org("k", "2026-10-02", 3), org("k", "2026-10-20", 3)], [map("k", "2026-10-02", 4, { items: [{ type: "maps", rankGroup: 4, title: "The Shop" }] }), map("k", "2026-10-20", 2, { items: [{ type: "maps", rankGroup: 2, title: "THE SHOP!" }] })], { ...ID, cids: [] }, "2026-10")!;
  assert.deepEqual([byName.keywords[0].map.start, byName.keywords[0].map.end], [4, 2]);
  ok("rankings: start (the last check around the 1st) against end (the last in the month), desktop only, one check = no 'before', reached top 3 / page 1, slipped off page 1, map pack by website, id or name");
}

// --- the work, grouped ---------------------------------------------------------------------------------------------------
{
  const w = (id: string, kind: string, doneOn: string, o: Record<string, unknown> = {}) => ({ id, kind, title: `internal ${id}`, doneOn, ...o });
  assert.equal(groupOf("redirect").label, "Pages cleaned up");
  assert.equal(groupOf("title-meta").label, "Page improvements");
  assert.equal(groupOf("internal-links").label, "Internal links");
  assert.equal(groupOf("link-purchase").label, "Links and articles");
  assert.equal(groupOf("pr").label, "Press");
  assert.equal(groupOf("gmb-photos").label, "Google Business Profile");
  assert.equal(groupOf("audit").label, "Other");
  const g = buildWorkGroups([
    w("1", "redirect", "2026-10-05", { clientLine: "Combined your old estero page into your estero page and redirected it.", doneBy: "evidence", proof: { source: "redirect", at: "2026-10-05", after: "301 to the target" } }),
    w("2", "copy", "2026-10-02", { subjectKind: "page", subjectValue: "https://shop.example/ceramic-coating/" }),
    w("3", "gmb-photos", "2026-10-09", { clientLine: "Added 19 photos to your Google Business Profile.", doneBy: "evidence", proof: { source: "gbp-change", at: "2026-10-09", before: "12", after: "31" } }),
    w("4", "internal-links", "2026-10-03", { clientLine: "Shop Positioner added links from 3 pages." }),
    w("5", "audit", "2026-10-04"),
  ]);
  assert.deepEqual(g.map((x) => x.label), ["Pages cleaned up", "Page improvements", "Internal links", "Google Business Profile", "Other"], "in the shop owner's order; empty groups left out");
  assert.equal(g[0].items[0].proven, true);
  assert.equal(g[0].items[0].beforeAfter, undefined, "a redirect keeps page addresses in its proof: the client line says it in words, so the addresses stay off the page");
  assert.equal(g[1].items[0].line, "Improved the content on your ceramic coating page.", "no client line: the Fix 10 line for the kind of work, with the page's own service, never the internal title");
  assert.equal(g[1].items[0].proven, false, "a tick is not 'seen by RankLens'");
  assert.equal(g[3].items[0].beforeAfter, "12 → 31");
  assert.equal(g[2].items[0].line, "Connected your service and location pages with stronger internal links.", "a client line that names the agency is never printed: the standard wording instead");
  assert.equal(defaultLine({ id: "x", kind: "schema", title: "t", subjectKind: "page", subjectValue: "https://shop.example/" }), "Business details code (schema) on your home page.");
  ok("work groups: shop-owner order, the plain line (or the standard wording), 'seen by RankLens' only for evidence, before → after kept, a line with the agency's name never printed");
}

// --- did it work -----------------------------------------------------------------------------------------------------------
{
  const done = [
    { id: "a", kind: "copy", title: "t", doneOn: "2026-10-03" }, // 28 days before Oct 31
    { id: "b", kind: "copy", title: "t", doneOn: "2026-09-06" }, // 55 days
    { id: "c", kind: "copy", title: "t", doneOn: "2026-08-03" }, // 89 days
    { id: "d", kind: "copy", title: "t", doneOn: "2026-10-21" }, // 10 days: too soon
    { id: "e", kind: "copy", title: "t", doneOn: "2026-09-20" }, // 41 days: between windows
    { id: "f", kind: "copy", title: "t", doneOn: "2026-10-04" }, // 27 days but the reading is too-soon
  ];
  const notes = { a: { verdict: "improved" as const, note: "up 20%" }, b: { verdict: "flat" as const, note: "no change" }, c: { verdict: "declined" as const, note: "down 12%" }, d: { verdict: "improved" as const, note: "x" }, e: { verdict: "improved" as const, note: "y" }, f: { verdict: "too-soon" as const, note: "z" } };
  const r = buildDidItWork(done, notes, "2026-10-31");
  assert.deepEqual(r.map((x) => [x.line.slice(0, 7), x.after, x.verdict]), [["Page wo", 28, "improved"], ["Page wo", 56, "flat"], ["Page wo", 90, "declined"]], "28, 56 and 90 days; 10 days, 41 days and a 'too soon' reading are left out");
  assert.deepEqual(buildDidItWork(done, undefined, "2026-10-31"), [], "no readings: no section");
  const read28 = buildDidItWork(done, { b: { verdict: "improved" as const, note: "Up after the work (28 days; the rest of the site moved +2% in the same days)." } }, "2026-10-31");
  assert.deepEqual(read28.map((x) => x.after), [28], "#49: 'Read after' is the window the verdict was read at, not the item's age (55 days)");
  const pick = pickForResults([{ id: "1", status: "done", doneOn: "2026-10-03" }, { id: "2", status: "done", doneOn: "2026-10-20" }, { id: "3", status: "done", doneOn: "2026-05-01" }, { id: "4", status: "planned" }], "2026-10-31", "2026-10", 5, () => true).map((x) => x.id);
  assert.deepEqual(pick, ["1", "2"], "the 28-day item first, then the month's own; nothing older than 100 days, nothing open");
  ok("did it work: items about 28 / 56 / 90 days old with a real verdict; too soon, between windows and unmeasurable are left out; the readings are picked window first");
}

// --- the report -------------------------------------------------------------------------------------------------------------
{
  const rankings = buildRankings([org("ceramic coating naples", "2026-10-02", 14), org("ceramic coating naples", "2026-10-28", 3), org("window tint", "2026-10-02", 9), org("window tint", "2026-10-28", 12)], [map("ceramic coating naples", "2026-10-02", 5), map("ceramic coating naples", "2026-10-28", 2)], ID, "2026-10")!;
  const input = (o: Partial<ReportInput> = {}): ReportInput => ({
    client: { id: "c", name: "The Shop", domain: "shop.example" }, month: "2026-10", today: "2026-11-05", gsc: null, work: [], links: [], prReleases: [], syndication: [], issues: [], rankings, ...o,
  });
  const r = buildReport(input({
    work: [
      { id: "w1", kind: "redirect", title: "internal", status: "done", doneOn: "2026-10-05", clientLine: "Combined your old page into your main page and redirected it.", doneBy: "evidence", proof: { source: "redirect", at: "2026-10-05" } },
      { id: "w2", kind: "copy", title: "internal 2", status: "done", doneOn: "2026-10-06" },
      { id: "w3", kind: "pr", title: "internal 3", status: "done", doneOn: "2026-10-07" },
    ],
    workNotes: { w2: { verdict: "improved", note: "up" } },
    market: [{ keyword: "ceramic coating near me", day: "2026-10-12", text: "Google now shows more directories for \"ceramic coating near me\"." }, { keyword: "x", day: "2026-10-13", text: "Shop<b></b>Positioner changed it." }],
  }));
  assert.ok(r.headline.length <= 5 && r.headline.length >= 3, "3–5 lines");
  assert.match(r.headline[0], /reached the top 3 on Google: ceramic coating naples/, "the biggest win leads, with no device word");
  assert.ok(r.headline.some((h) => /\d+ of the \d+ searches with a Google map reading (?:is|are) in the top 3 on the Google map, 1 of them new this month/.test(h)), "FIX 17: one definition of top 3 on the map: N of M, the movement said as new this month");
  assert.ok(r.headline.some((h) => /3 pieces of work finished: 1 page clean-up, 1 page improvement, 1 press item\./.test(h)));
  assert.equal(r.market[1].text, "Google's results for \"x\" changed.", "a market line that names the agency is replaced");
  const html = renderReportHtml(r);
  assert.match(html, /<h2>Where you rank on Google<\/h2>/);
  assert.match(html, /<span class="now">Position 3<\/span> <span class="sub">was 14<\/span>[\s\S]*?<\/td>[\s\S]*?<span class="now">Position 2<\/span> <span class="sub">was 5<\/span>/, "Google and the map side by side: now in red, a month ago in grey");
  assert.match(html, /<span class="now">Position 12<\/span> <span class="sub">was 9<\/span>/);
  assert.match(html, /<h4>Pages cleaned up<\/h4>/);
  assert.match(html, /<span class="tag">Confirmed<\/span>/);
  assert.match(html, /<h2>Changes in Google's results<\/h2>/);
  assert.doesNotMatch(withoutBrandFurniture(html), /internal 2|internal 3|Positioner|RankLens/, "no internal title, no tool name and no agency name inside the report (the agency's own cover, footer and closing panel are the only places)");
  // sections are skipped cleanly with no data
  const empty = renderReportHtml(buildReport(input({ rankings: null })));
  assert.doesNotMatch(empty, /Where you rank on Google|Did it work|Changes in Google|The on-page work/);
  assert.match(buildReport(input({ rankings: null })).headline[0], /No traffic numbers/);
  ok("the report: a 3–5 line headline led by the biggest win, the Rankings table (Google and the map pack, start → end, arrows), grouped work, market changes, no internal titles or agency name, sections skipped cleanly");
}
console.log("report_r2_check: all passed");
