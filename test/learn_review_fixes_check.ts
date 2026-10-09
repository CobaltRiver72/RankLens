// The review of data plan phases 3–4 (2026-10-09): the fixes, each on the input that broke it.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/learn_review_fixes_check.ts
import assert from "node:assert/strict";
import { tallyPlaybook, type Measured } from "../src/lib/work/playbookTable.ts";
import { buildEvents, eventsAround } from "../src/lib/timeline/events.ts";
import { buildUnits, doseTable, type LinkIn, type PageSeries } from "../src/lib/links/dose.ts";
import { addDays, type Pt } from "../src/lib/work/outcomes.ts";
import { notThePage } from "../server/pageFacts.mjs";

let n = 0;
const ok = (m: string) => console.log(`  ✓ ${++n}. ${m}`);

// 1. The playbook counts only results judged against untouched keywords.
{
  const m = (i: number, controlled: boolean): Measured => ({ id: `c|${i}`, projectId: "p", day: `2026-0${(i % 8) + 1}-10`, kind: "title", source: "logged", page: `https://x.com/p${i}/`, outcome: { verdict: "improved", gain: -4, basis: 28, controlled } });
  const rows = tallyPlaybook([...[0, 1, 2, 3, 4].map((i) => m(i, false)), m(5, true)]);
  assert.equal(rows[0].measured, 1, "five results with nothing to compare with are not 'a gain beyond the trend'");
  assert.equal(rows[0].noControl, 5);
  assert.equal(rows[0].tooFew, true);
  const legacy = tallyPlaybook([0, 1, 2, 3, 4].map((i) => ({ ...m(i, true), outcome: { verdict: "improved" as const, gain: -2, basis: 28 } })));
  assert.equal(legacy[0].measured, 5, "an outcome that doesn't say is counted as before");
  assert.equal(tallyPlaybook([{ ...m(1, true), kind: "several" }])[0].label, "Several changes at once");
  ok("the playbook: a result with no control is set aside (noControl), not counted as a gain; one edit seen as several fields is 'several changes at once'");
}

// 2. A live link is one event, not two.
{
  const ev = buildEvents({
    projectId: "p",
    annotations: [{ id: "ann|link-live|L1", projectId: "p", date: "2026-05-02", kind: "links", label: "Link live: blog → /ppf/", url: "https://x.com/ppf/" } as never, { id: "a2", projectId: "p", date: "2026-05-03", kind: "title", label: "PPF title", url: "https://x.com/ppf/" } as never],
    linkItems: [{ id: "L1", projectId: "p", targetPage: "https://x.com/ppf/", liveAt: "2026-05-02", vendorDomain: "blog.example" } as never],
  });
  assert.deepEqual(ev.map((e) => e.id).sort(), ["an|a2", "lk|L1|live"]);
  const lone = buildEvents({ projectId: "p", annotations: [{ id: "ann|link-live|GONE", projectId: "p", date: "2026-05-02", kind: "links", label: "Link live", url: "https://x.com/ppf/" } as never] });
  assert.equal(lone.length, 1, "with no Link Plan item behind it, the annotation is the only record and stays");
  assert.deepEqual(eventsAround(ev, "2026-05-02", 5, ["lk|L1|live", "an|a2"]), [], "several ids can be left out at once");
  ok("a link going live is on the timeline once (the Link Plan's event), not also as its annotation");
}

// 3. The dose table: a horizon needs 5 PAGES WITH A READING; a "no links" month is followed by no link.
{
  const START = "2026-01-01";
  const TODAY = "2026-10-01";
  const series = (v: number): Pt[] => Array.from({ length: 270 }, (_, i) => ({ day: addDays(START, i), value: v }));
  const pages: PageSeries[] = [];
  const links: LinkIn[] = [];
  // Five pages get 6 links this September (no reading yet at +30), one page got 6 in May (readable).
  for (let i = 0; i < 6; i++) {
    pages.push({ projectId: "a", page: `a.com/p${i}`, series: series(10) });
    const month = i < 5 ? "2026-09" : "2026-05";
    for (let k = 0; k < 6; k++) links.push({ projectId: "a", targetPage: `https://a.com/p${i}/`, liveAt: `${month}-${String(2 + k).padStart(2, "0")}`, vendorDomain: "x.example" });
  }
  const units = buildUnits({ links, pages, today: TODAY });
  const six = doseTable(units, TODAY).groups.find((g) => g.key === "6+")!;
  assert.equal(six.pages, 6);
  assert.equal(six.cells[30].pages, 1, "only the May page has a 30-day reading");
  assert.equal(six.cells[30].median, null, "one page is too few to say, whatever the row's page count");
  assert.equal(six.cells[30].tooFew, true);
  // Page p5 got its links on 2026-05-02: its February and March "no links" months would be read across them.
  const p5 = units.filter((u) => u.page === "a.com/p5" && u.links === 0).map((u) => u.month);
  assert.ok(!p5.includes("2026-02") && !p5.includes("2026-03"), `no comparison month runs into the May links (${p5.join(", ")})`);
  ok("the dose table: 'too few to say' counts pages with a reading at that horizon; a no-links month never runs into a later link");
}

// 4. The page watch: a challenge, an error page or a page that lost its words is not a new version of the page.
{
  const real = { title: "Ceramic Coating Naples | SFSC", h1: "Ceramic coating", words: 900 };
  assert.match(notThePage({ title: "Just a moment...", h1: "", words: 20 }, real) ?? "", /block or error page/);
  assert.match(notThePage({ title: "Site Under Maintenance", h1: "", words: 40 }, real) ?? "", /block or error page/);
  assert.match(notThePage({ title: "Account Suspended", h1: "", words: 10 }, null) ?? "", /block or error page/, "not even as a first read");
  assert.match(notThePage({ title: "Ceramic Coating Naples | SFSC", h1: "Ceramic coating", words: 60 }, real) ?? "", /almost all the words went/);
  assert.equal(notThePage({ title: "Ceramic Coating Naples | Best Price", h1: "Ceramic coating", words: 820 }, real), null, "a real rewrite is a change");
  assert.equal(notThePage({ title: "Coming soon", h1: "", words: 30 }, { title: "Coming soon", h1: "", words: 30 }), null, "a page that IS a coming-soon page stays one");
  ok("the page watch: block, error and maintenance pages and a sudden loss of almost every word are failed reads, not changes");
}
console.log(`learn_review_fixes_check: ${n} passed`);
