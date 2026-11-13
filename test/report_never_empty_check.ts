// Fix 15 (one template, never an empty part) and Fix 13 (Your Google listing), on the report itself, with no server.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_never_empty_check.ts
import assert from "node:assert/strict";
import { buildReport, renderReportHtml } from "../src/lib/report/monthly.ts";
import { reportLeftOut, v2Sections } from "../src/lib/report/layoutV2.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { cleanTable, cleanTiles, pruneBody, sayWeReplied, takePending } from "../src/lib/report/neverEmpty.ts";
import { withoutOurReplies } from "../src/lib/packages/report.ts";
import { glossaryEntries } from "../src/lib/report/editorial.ts";
import { resolveEditorial } from "../src/lib/report/editorial.ts";
import { resolvePackage } from "../src/lib/packages/model.ts";
import { checkPage } from "./lib/neverEmptyChecks.mjs";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const body = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<head>[\s\S]*?<\/head>/, " ");
const visible = (html: string) => body(html).replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&#x27;|&rsquo;/g, "'").replace(/\s+/g, " ");
/** The numbered sections of a page: [number, eyebrow label]. */
const outline = (html: string) => [...html.matchAll(/<div class="ey">(\d+) · ([^<]*)<\/div>/g)].map((m) => [Number(m[1]), m[2]] as const);

// --- the pure helpers ---
{
  const rows = [
    `<tr><td>Ceramic coating</td><td class="n">#3</td><td class="n">Not checked</td><td class="n">Not available yet</td></tr>`,
    `<tr><td>Window tint</td><td class="n">Not checked</td><td class="n">Not checked</td><td class="n">Not available yet</td></tr>`,
    `<tr class="you"><td>PPF</td><td class="n">#8</td><td class="n">#2</td><td class="n"></td></tr>`,
  ].join("");
  const out = cleanTable(["Service", "Google", "Map", "Posts"], rows, (h, rs) => `${h.join("|")}::${rs.map((r) => r.cells.map((c) => `${c.props.includes("blank") ? "_" : ""}${c.html}`).join(",")).join(";")}`);
  assert.equal(out, "Service|Google|Map::Ceramic coating,#3,_;PPF,#8,#2", "the Posts column (nobody has data) and the Window tint row (nothing measured) are gone; a lone empty cell is blank");
  assert.deepEqual(takePending().map((p) => p.what), ["Posts column", "row Window tint"]);
  assert.equal(cleanTable(["Service", "Google"], `<tr><td>A</td><td class="n">Not checked</td></tr>`, () => "x"), "", "a table with no data at all is not built");
  takePending();
  const tiles = (n: string) => `<div class="tile" data-report-key="x"><div class="lab">L</div><div class="num">${n}</div><div class="small">s</div></div>`;
  assert.equal(cleanTiles(tiles("Not available yet")), "");
  assert.equal(cleanTiles(tiles("12") + tiles("Not available yet")), tiles("12"));
  takePending();
  const pruned = pruneBody(`<p class="sub">x</p><h3 class="s">A part</h3><p class="empty">Nothing.</p><h3 class="s">Real</h3><p>Words</p>`);
  assert.equal(pruned.html, `<p class="sub">x</p><h3 class="s">Real</h3><p>Words</p>`, "a heading with nothing under it goes with its empty line");
  assert.equal(pruneBody(`<p class="sub">only a subtitle</p><p class="empty">No data.</p>`).real, false);
  assert.equal(pruneBody(`<p class="empty">No data.</p>`).why, "No data.");
  ok("cleanTable, cleanTiles and pruneBody leave out empty columns, rows, tiles, headings and sections");
}

// --- never empty, on a report that has almost nothing ---
const blank = buildReport({ ...monthlyInput(), gsc: null, ai: null, analytics: null, rankings: null, marketShare: null, local: undefined, gbp: null, prReleases: [], links: [], work: [] });
{
  const html = renderReportHtml(blank), text = visible(html);
  for (const bad of [/class="empty"/, /Not available yet/, /Not checked/, /No finished work/, /No AI answers are saved/, /No map results/, /Date range not recorded/])
    assert.doesNotMatch(bad.source.startsWith("class") ? body(html) : text, bad, `an empty report has no ${bad}`);
  const nums = outline(html);
  assert.deepEqual(nums.map((n) => n[0]), nums.map((_n, i) => i + 1), "the section numbers run 1, 2, 3 with no gap");
  const left = reportLeftOut(blank);
  assert.ok(left.length >= 3 && left.every((x) => x.id && x.label && x.why), "every section left out is named with a reason");
  assert.ok(left.some((x) => x.id === "mapGrid" && /whole section/.test(x.label)), "the map is named as left out");
  assert.doesNotMatch(html, /Left out of this report|whole section|no valid scan/, "the owner's list never reaches the client's page");
  ok("a report with no data prints no empty line, no 'Not available yet', numbers 1..n, and lists what it left out for the owner");
}

// --- the contents list and Words used follow the page ---
{
  const r = buildReport(monthlyInput());
  const html = renderReportHtml(r);
  const toc = /<!--sp:toc-->([\s\S]*?)<!--\/sp:toc-->/.exec(html)![1];
  const names = [...toc.matchAll(/<br>([^<]*)<\/div>/g)].flatMap((m) => m[1].split(" · "));
  const labelOf: Record<string, string> = { "At a glance": "At a glance", "Our work": "What we did", Next: "Next priorities", "Visits and leads": "Visits and leads", "Google search": "What Google sent you", "The honest part": "What went down", Wins: "Wins", "Your services": "Core services", "Search results": "Results by service", "Google results": "Google results", "The map": "Map", "Press release and links": "Press and links", "Google Business Profile": "Google listing", "AI search": "AI" };
  const expected = outline(html).map((n) => labelOf[n[1]]).filter(Boolean);
  assert.deepEqual(names.filter((n) => n !== "Words used"), expected, "the contents list names the numbered sections, in order");
  assert.equal(names[names.length - 1], "Words used");
  // a client with no map: the contents list has no Map, and a term that only the map used leaves Words used
  const noMap = buildReport({ ...monthlyInput(), local: undefined });
  const h2 = renderReportHtml(noMap);
  assert.doesNotMatch(/<!--sp:toc-->([\s\S]*?)<!--\/sp:toc-->/.exec(h2)![1], /Map\b/);
  const gl = [...h2.matchAll(/data-report-scope="glossaryEntry\.([^"]+)"/g)].map((m) => decodeURIComponent(m[1]));
  const text = visible(h2.split('<section id="glossary">')[0]).toLowerCase();
  for (const term of gl) assert.ok(text.includes(term.replace(/s$/, "")), `Words used: "${term}" appears on the page`);
  const ed = resolveEditorial();
  assert.ok(!glossaryEntries(`<body><!--sp:toc--><div>Press release</div><!--/sp:toc--><p>Nothing</p></body>`, ed).some((t) => /press release/i.test(t.term)), "a word only in the contents list is not 'used'");
  ok("the contents list matches the numbered sections; Words used lists only words that are on the page");
}

// --- Fix 13: Your Google listing ---
const you = { name: "Demo Shop", isYou: true, newReviews: null, rating: 4.8, totalReviews: 120, replies: { answered: 90, of: 120 }, posts: null, photosAdded: null };
const rival = (n: string) => ({ name: n, isYou: false, newReviews: null, rating: 4.6, totalReviews: 80, replies: null, posts: null, photosAdded: null });
const withGbp = (g: object) => buildReport({ ...monthlyInput(), gbp: { month: "2026-10", businesses: [you, rival("Alpha Auto Spa"), rival("Beta Detail Co")], checklist: null, visits: null, spam: null, history: null, ...g } as never });
{
  const html = renderReportHtml(withGbp({ checklist: { done: 5, total: 9, open: [{ line: "Photos", topShops: "2 of 3" }, { line: "Products", topShops: null }, { line: "Services", topShops: "3 of 3" }] }, visitsStatus: { state: "not-checked-in-period", reason: "No tagged profile sessions were observed. This does not prove zero." } }));
  const text = visible(html), sec = /<section id="gbp">[\s\S]*?<\/section>/.exec(html)![0];
  assert.match(sec, /<th class="n">Reviews you replied to<\/th>/);
  assert.doesNotMatch(sec, /<th[^>]*>Replied to<\/th>/);
  assert.doesNotMatch(sec, /<th[^>]*>(?:Posts|Photos added)<\/th>/, "no shop has post or photo data: both columns are hidden");
  assert.doesNotMatch(sec, /Not available yet/, "no 'Not available yet' across a row");
  assert.match(sec, /<li>Photos: 2 of 3 shops\.<\/li>/);
  assert.match(sec, /<li>Services: 3 of 3 shops\.<\/li>/);
  assert.doesNotMatch(sec, /Products/, "an idea with no count is left out");
  assert.doesNotMatch(sec, /: shops\./);
  assert.doesNotMatch(text, /tagged profile|does not prove|Website visits from your profile link/, "no visits measured: the part is left out and the old words never appear");
  ok("Your Google listing: 'Reviews you replied to', complete idea lines only, no empty Posts/Photos columns, no visits part without data");

  const html2 = renderReportHtml(withGbp({ businesses: [{ ...you, posts: { month: 3, last30: 3 }, photosAdded: { count: 7, days: 30 } }, rival("Alpha Auto Spa"), rival("Beta Detail Co")], checklist: { done: 5, total: 9, open: [{ line: "Products", topShops: null }] }, visits: { visits: 40, before: 30, leads: 4, leadsBefore: 2 } }));
  const sec2 = /<section id="gbp">[\s\S]*?<\/section>/.exec(html2)![0];
  // The work-volume guard (content.ts clientWorkVolumeHtml) blanks every number under "Posts" and "Photos added" on purpose (the client never reads how much work we did),
  // so these two columns are empty in every row on the finished page and are not printed, whatever the stored data says.
  assert.doesNotMatch(sec2, /<th[^>]*>(?:Posts|Photos added)<\/th>/);
  assert.doesNotMatch(sec2, /Ideas from the top shops/, "when no idea has a count, the block is left out");
  assert.match(sec2, /Website visits from your profile link/);
  assert.doesNotMatch(sec2, /Not available yet/);
  ok("the work-volume guard still empties Posts and Photos added, so the columns stay out; visits come back with data; an ideas block with no complete line is left out");
}

// --- Fix 13: we never reply to reviews ---
{
  assert.equal(sayWeReplied("Replied to 5 customer reviews on Google in October."), true);
  assert.equal(sayWeReplied("Reply to reviews on your Google listing."), true);
  assert.equal(sayWeReplied("We will respond to your reviews."), true);
  assert.equal(sayWeReplied("3 of your 10 Google reviews have no reply from you."), false, "the owner's own numbers are fine");
  assert.equal(sayWeReplied("Reviews you replied to"), false);
  assert.equal(sayWeReplied("Updated your Google listing categories."), false);
  const base = buildReport(monthlyInput());
  const dirty = {
    ...base,
    headline: [...base.headline, "We replied to 12 reviews this month."],
    workGroups: [{ side: "off", label: "Google Business Profile", items: [{ id: "x", kind: "gmb-reviews", line: "Replied to 4 customer reviews on Google.", doneOn: "2026-10-05", proven: true }, { id: "y", kind: "gmb-categories", line: "Updated your Google listing categories and services.", doneOn: "2026-10-06", proven: true }] }] as never,
    custom: { order: [], hidden: [], blocks: [], notes: {}, charts: { donut: true, bars: true }, priorities: [{ text: "Reply to reviews on your listing.", date: "In November" }, { text: "Add new photos.", date: "In November" }] } as never,
  };
  const clean = withoutOurReplies(dirty);
  assert.ok(!clean.headline.some((l) => /replied/i.test(l)));
  assert.deepEqual(clean.workGroups.flatMap((g) => g.items.map((w) => w.id)), ["y"]);
  assert.deepEqual(clean.custom!.priorities!.map((p) => p.text), ["Add new photos."]);
  const text = visible(renderReportHtml(dirty));
  assert.doesNotMatch(text, /Replied to 4|We replied|Reply to reviews on your listing/);
  assert.equal(withoutOurReplies(base), base, "a report with nothing to block comes back untouched");
  ok("a work line, priority or headline that says or suggests we replied to reviews never reaches the page");
}

// --- one October report per package, from a fixture with real data in nearly every part ---
{
  const defs = [["Level 1", "maps-only"], ["Level 2", "maps-website"], ["Level 4", "full"], ["Foundation", "maps-website"], ["Clarity", "full"]] as const;
  const mk = (name: string, scope: string) => ({ id: name, name, scope, allowances: {}, technicalUnit: null, monthlyLinkBudget: null, linkHardCap: null, reportType: "full", reportSections: null });
  const state = { packages: defs.map(([n, sc]) => mk(n, sc)), assignments: Object.fromEntries(defs.map(([n]) => [n, [{ at: 1, by: "t", before: {}, after: { packageId: n, startDate: "2026-10-01", overrides: {}, notes: "" } }]])) };
  for (const [name, scope] of defs) {
    const ai = name === "Foundation" || name === "Clarity";
    const base = buildReport({ ...monthlyInput(), gbp: { month: "2026-10", businesses: [you, rival("Alpha Auto Spa"), rival("Beta Detail Co")], checklist: { done: 5, total: 9, open: [{ line: "Photos", topShops: "2 of 3" }, { line: "Products", topShops: null }] }, visits: null, spam: null, history: null } as never });
    const r = { ...base, clientPackage: resolvePackage(state, name, name, "2026-10", "2026-11-13"), nextClientPackage: resolvePackage(state, name, name, "2026-11", "2026-11-13") };
    const html = renderReportHtml(r);
    const shape = checkPage(html, name, { ai });
    assert.ok(shape.sections.length >= 8, `${name}: the full fixture has most sections (${shape.sections.length})`);
    const t = visible(html);
    if (scope === "maps-only") assert.doesNotMatch(t, /Plan to write|Location page|Published a new blog/i, `${name}: website work`);
    console.log(`\n--- ${name} (full fixture, October) ---\n  ${shape.sections.map((s) => `${s.n}. ${s.title}`).join("\n  ")}\n  contents: ${shape.toc.join(" · ")}\n  words: ${shape.terms.join(", ")}`);
  }
  ok("five packages on a full fixture: no empty part, continuous numbering, contents list and Words used match, AI only for Foundation and Clarity");
}

console.log("report_never_empty_check: ok");
void v2Sections;
