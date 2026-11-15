// A sentence or figure line is never printed twice in one card or section (2026-11-13, the final check of the October drafts).
// One case per repeat type; made-up data only, nothing is built, approved or sent for a real client.
//  1. "What went down" card: the Why said the card's own figure line again ("Visits from Google: 98, down 25.8%").
//  2. Miracle Auto Spa: the Why said "Leads from Google visits fell from 2 to 1." again.
//  3. Buffalo Car Care: the press section printed "Your press release is published. It is indexed in ..." twice in a row.
//  4. The last safety pass: exact repeats go (spaces and case ignored), nothing is reworded, owner text with other words stays.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_repeat_check.ts
import assert from "node:assert/strict";
import { buildReport, renderReportHtml, type ClientReport } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { groupedHonest, uniqueSentences } from "../src/lib/report/numericResults.ts";
import { dropRepeatedSentences } from "../src/lib/report/content.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const text = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;
const section = (html: string, startsWith: string, until: string) => {
  const a = html.indexOf(startsWith);
  assert.ok(a >= 0, `"${startsWith}" is in the page`);
  const b = html.indexOf(until, a + startsWith.length);
  return html.slice(a, b < 0 ? undefined : b);
};
const base = (): ClientReport => ({ ...buildReport(monthlyInput()), aiOff: true, clientPackage: { client: "c", name: "Level 1", aiInReport: false, aiInReportBasis: "package", packageId: "l1", packageName: "Level 1", startDate: "2026-01-01", state: "set" } as never } as ClientReport);

// --- 1. the card's own figure line is not said again in its Why (Davinci, FD Window Tint, Fick's, Pure Precision, So Fresh, Tint Pros Vancouver) ---
{
  const r = base();
  r.search = { ...r.search!, totals: { clicks: 98, impressions: 13114, ctr: 98 / 13114, position: 9 }, previous: { clicks: 130, impressions: 13566, ctr: 130 / 13566, position: 9 } };
  const cards = [
    { title: "Times shown in Google: 13,114, down 3.3%", why: "", whatWeDo: "" },
    { title: "Visits from Google: 98, down 25.8%", why: "", whatWeDo: "" },
    { title: "Stayed and looked around: 72%, from 75%", why: "", whatWeDo: "" },
    { title: "Leads per visit: 2%, from 3%", why: "", whatWeDo: "" },
    { title: "Page 1 on Google: 4, from 6", why: "", whatWeDo: "" },
  ];
  const h = groupedHonest(r, cards)!;
  for (const c of cards) assert.equal(count(h.why.toLowerCase(), c.title.toLowerCase().replace(/[.]$/, "")), 0, `the Why does not repeat "${c.title}"`);
  assert.match(h.why, /Your window tint page lost \d+ clicks/, "a real explanation (where the drop was) is still given");
  // A card with nothing more to say than its figure: no Why at all, never the figure again.
  const quiet = { ...r, search: { ...r.search!, previous: null } } as ClientReport;
  const only = groupedHonest(quiet, [{ title: "Visits from Google: 98, down 25.8%", why: "", whatWeDo: "" }])!;
  assert.equal(only.why, "We checked how people reach your site and found no single change that explains it. We will check the same again next month.", "FIX 17: nothing to add but the plain statement that the cause is not known yet and what is checked, never the figure again");
  // On the page: each figure line appears once in the card and the empty Why is not printed as a bare label.
  const html = renderReportHtml({ ...quiet, custom: { ...(quiet.custom ?? {}), drops: [cards[1]] } } as never);
  const card = text(section(html, '<div class="down"', "</section>"));
  assert.equal(count(card, "Visits from Google: 98, down 25.8%"), 1, "the figure line is printed once");
  assert.doesNotMatch(card, /Why\s+What we do/, "the Why is never a bare label");
  // The old shape (a Why that holds the figure line) is also caught when the text comes with the card.
  assert.equal(groupedHonest(quiet, [{ title: "Visits from Google: 98, down 25.8%", why: "Visits from Google: 98, down 25.8%. Most visits were lost on the home page.", whatWeDo: "" }])!.why, "Most visits were lost on the home page.");
  ok("1: the Why never repeats a figure line of its own card");
}

// --- 2. Miracle Auto Spa: "Leads from Google visits fell from 2 to 1." printed in the card and again in its Why ---
{
  const r = base();
  r.analytics = { ...(r.analytics as never as Record<string, unknown>), previousPeriod: { start: "2026-09-01", end: "2026-09-30" }, leads: { now: 1, prev: 2, changePct: -50 } } as never;
  const line = "Leads from Google visits fell from 2 to 1.";
  const h = groupedHonest(r, [{ title: line, why: "", whatWeDo: "" }, { title: "Visits from Google: 5, down 50%", why: "", whatWeDo: "" }])!;
  assert.equal(count(h.why, line), 0, "the Why does not say the leads line again");
  assert.equal(uniqueSentences(["Most of the drop was on your home page.", line], [line]), "Most of the drop was on your home page.");
  const html = renderReportHtml({ ...r, custom: { ...(r.custom ?? {}), drops: [{ title: "Visits from Google: 5, down 50%", why: "", whatWeDo: "" }] } } as never);
  const card = text(section(html, '<div class="down"', "</section>"));
  assert.equal(count(card, line), 1, "the leads line is printed once in the card");
  ok("2: the leads line is said once");
}

// --- 3. Buffalo Car Care: the press section printed the published line twice in a row ---
{
  const r = base();
  r.month = "2026-10";
  r.publicationCampaigns = [{ releaseId: "r1", headline: "PPF release", campaignMonth: "2026-10", publishedOn: "2026-10-20", placements: [{ url: "https://news.example.test/ppf", outlet: "News Example", publishedOn: "2026-10-20" }] }] as never;
  const line = "Your press release is published. It is indexed in Google, Google News, Bing and Yahoo.";
  // Buffalo's saved intro for the section is the old planned text; the page turns it into the published line, and the status line says it as well.
  const stale = "Your paint protection film press release is drafted. Publication is planned for November. Planned outlets include AP News and StreetInsider.";
  const html = renderReportHtml({ ...r, custom: { ...(r.custom ?? {}), selection: { ...(r.custom?.selection ?? {}), pr: { text: { intro: stale } } } } } as never);
  const pr = text(section(html, '<section id="pr"', "</section>"));
  assert.equal(count(pr, line), 1, "the published line is printed once in the press section");
  const plain = renderReportHtml(r as never);
  assert.equal(count(text(section(plain, '<section id="pr"', "</section>")), line), 1, "and once without an intro");
  ok("3: the press status line is printed once");
}

// --- 4. the last safety pass ---
{
  const html = [
    '<section id="a"><h2>T</h2>',
    '<p class="sub">Your press release is published. It is indexed in Google.</p>',
    '<p data-report-key="x">your  press release is PUBLISHED.   It is indexed in Google.</p>',
    '<p>Owner wrote this sentence once. Owner wrote this sentence once. A different closing sentence stays.</p>',
    '<p>Short. Short.</p>',
    '<table><tr><td>Not in the top 20 on Google</td></tr><tr><td>Not in the top 20 on Google</td></tr></table>',
    '<div class="down"><h3>Dipped.</h3><ul><li>Visits from Google: 98, down 25.8%</li></ul><div class="row"><b>Why</b><span>Visits from Google: 98, down 25.8%.</span><b>What we do</b><span>Review the pages that lost visits.</span></div></div>',
    '<div class="win"><p>Your shop is easy to find on the map.</p></div><div class="win"><p>Your shop is easy to find on the map.</p></div>',
    '<p>Call Mr. Dentless about ceramic coating today. Ask Mr. Dentless about ceramic coating today.</p>',
    '</section>',
  ].join("");
  const out = dropRepeatedSentences(html);
  assert.equal(count(out, "indexed in Google"), 1, "an exact repeat (spaces and case ignored) in one section is dropped; the first copy stays");
  assert.match(out, /<p class="sub">Your press release is published\. It is indexed in Google\.<\/p>/, "the first copy is untouched");
  assert.equal(count(out, "Owner wrote this sentence once."), 1);
  assert.match(out, /A different closing sentence stays\./, "other sentences of the paragraph stay, word for word");
  assert.equal(count(out, "Not in the top 20 on Google"), 2, "table cells are never touched");
  assert.equal(count(out, "Short."), 2, "short labels are never touched");
  assert.equal(count(out, "Visits from Google: 98, down 25.8%"), 1, "a card never repeats its own figure line");
  assert.doesNotMatch(out, /<b>Why<\/b>/, "a label with nothing left after it goes too");
  assert.match(out, /What we do<\/b><span>Review the pages that lost visits\./);
  assert.equal(count(out, "Your shop is easy to find on the map."), 2, "two different cards may say the same thing");
  assert.match(out, /Call Mr\. Dentless about ceramic coating today\. Ask Mr\. Dentless about ceramic coating today\./, "sentences that only share an ending are kept whole");
  assert.equal(dropRepeatedSentences(out), out, "running it again changes nothing");
  // Nothing to drop: the page comes back byte for byte.
  const clean = '<section id="b"><h2>T</h2><p>One long enough sentence here. Another long enough sentence here.</p><ul><li>A list line that is long enough.</li></ul></section>';
  assert.equal(dropRepeatedSentences(clean), clean);
  ok("4: only exact repeats are dropped, nothing is reworded, tables and short labels are left alone");
}
console.log("report_repeat_check: all passed");
