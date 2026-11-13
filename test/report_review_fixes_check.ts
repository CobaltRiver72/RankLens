// Three things Kalraj's reviewer found live (2026-11-13, 3:06 PM): attribute codes in "Ideas from the top shops" (Orlando), a sentence printed twice in the honest part
// (Harco), and a blog post named by its lowercased slug (Orlando). Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_review_fixes_check.ts
import assert from "node:assert/strict";
import { buildReport, renderReportHtml } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { plainAttributeWords } from "../src/lib/report/gbpPart.ts";
import { pageName } from "../src/lib/report/brand/plain.ts";
import { uniqueSentences, searchDecline } from "../src/lib/report/numericResults.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const text = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<head>[\s\S]*?<\/head>/, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&#x27;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");

// --- 1. no attribute code is ever printed ---
assert.equal(plainAttributeWords("has_wheelchair_accessible_entrance"), "Wheelchair accessible entrance");
assert.equal(plainAttributeWords("has_wheelchair_accessible_restroom"), "Wheelchair accessible restroom");
assert.equal(plainAttributeWords("has_seating"), "Seating");
assert.equal(plainAttributeWords("Main category: Auto_detailing"), "Main category: Auto detailing");
assert.equal(plainAttributeWords("Photos"), "Photos");
{
  const base = buildReport(monthlyInput());
  const you = { name: "Demo Shop", isYou: true, newReviews: null, rating: 4.8, totalReviews: 120, replies: { answered: 90, of: 120 }, posts: null, photosAdded: null };
  const r = { ...base, gbp: { month: base.month, businesses: [you], checklist: { done: 5, total: 9, open: [{ line: "has_wheelchair_accessible_entrance", topShops: "2 of 3" }, { line: "has_wheelchair_accessible_restroom", topShops: "2 of 3" }, { line: "has_seating", topShops: "2 of 3" }] }, visits: null, spam: null, history: null } } as never;
  const t = text(renderReportHtml(r));
  assert.match(t, /Wheelchair accessible entrance: 2 of 3 shops\./);
  assert.match(t, /Seating: 2 of 3 shops\./);
  assert.doesNotMatch(t, /has_|[a-z]_[a-z]/, "no code with underscores reaches the page");
  ok("Ideas from the top shops: attribute codes are plain words (a draft stored with codes too)");
}

// --- 2. a sentence the hand-written text already says is not added again ---
assert.equal(uniqueSentences(["Most of the drop was on your home page.", "Most of the drop was on your home page. Searches held steady."]), "Most of the drop was on your home page. Searches held steady.");
assert.equal(uniqueSentences(["Clicks fell.", "clicks fell!"]), "Clicks fell.");
{
  const base = buildReport(monthlyInput());
  const s = base.search!;
  const search = { ...s, previous: { ...(s.previous ?? s.totals), clicks: 300 }, totals: { ...s.totals, clicks: 200 }, previousPageRows: [{ page: "https://shop.test/", clicks: 220, impressions: 2000, position: 8 }, { page: "https://shop.test/other", clicks: 80, impressions: 900, position: 9 }], pageRows: [{ page: "https://shop.test/", clicks: 120, impressions: 1500, position: 9 }, { page: "https://shop.test/other", clicks: 80, impressions: 900, position: 9 }] };
  const custom = { order: [], hidden: [], blocks: [], notes: {}, charts: { donut: true, bars: true }, drops: [{ title: "Clicks from Google fell", why: "Most of the drop was on your home page.", whatWeDo: "We will review the home page in November." }] };
  const t = text(renderReportHtml({ ...base, search, custom } as never));
  const honest = /id="honest"[\s\S]*?<\/section>/.exec(renderReportHtml({ ...base, search, custom } as never))?.[0] ?? "";
  assert.equal((text(honest).match(/Most of the drop was on your home page\./g) ?? []).length, 1, `printed once: ${text(honest)}`);
  void t;
  assert.match(searchDecline({ ...base, search } as never).why, /Most of the drop was on your home page\./, "the automatic cause does say it too (so the page had it twice before)");
  ok("the honest part never says the same sentence twice (the hand-written card and the automatic cause)");
}

// --- 3. a blog post is named by a title in normal capitals ---
assert.equal(pageName("https://orlandocarcare.com/blog/does-xpel-ppf-turn-yellow-over-time/", { your: true }), 'your "Does XPEL PPF Turn Yellow Over Time?" blog post');
assert.equal(pageName("/blog/how-to-protect-paint", { your: true }), 'your "How to Protect Paint" blog post');
assert.equal(pageName("/blog/ppf-vs-ceramic-coating-in-orlando", { cap: true }), '"PPF vs Ceramic Coating in Orlando" blog post');
assert.equal(pageName("/ceramic-coating/", { your: true }), "your ceramic coating page", "a service page keeps its plain name");
assert.equal(pageName("/", { your: true }), "your home page");
{
  const base = buildReport(monthlyInput());
  const s = base.search!;
  const search = { ...s, previous: { ...(s.previous ?? s.totals), clicks: 300 }, totals: { ...s.totals, clicks: 200 }, previousPageRows: [{ page: "https://orlandocarcare.com/blog/does-xpel-ppf-turn-yellow-over-time/", clicks: 220, impressions: 2000, position: 8 }], pageRows: [{ page: "https://orlandocarcare.com/blog/does-xpel-ppf-turn-yellow-over-time/", clicks: 100, impressions: 1500, position: 9 }] };
  const custom = { order: [], hidden: [], blocks: [], notes: {}, charts: { donut: true, bars: true }, drops: [{ title: "Clicks from Google fell", why: "x", whatWeDo: "y" }] };
  const t = text(renderReportHtml({ ...base, search, custom } as never));
  assert.doesNotMatch(t, /does xpel ppf turn yellow over time blog post/, "never the lowercased slug");
  assert.match(t, /your "Does XPEL PPF Turn Yellow Over Time\?" blog post|"Does XPEL PPF Turn Yellow Over Time\?" blog post/);
  ok("a blog post in the honest part is named by its title in normal capitals, in quotes");
}
console.log("report_review_fixes_check: passed");
