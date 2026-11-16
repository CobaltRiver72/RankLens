// FIX 20 (after the FIX 19 re-check): eight wording and label rules, each with a gate check. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_fix20_check.ts
import assert from "node:assert/strict";
import { buildReport, renderReportHtml, type ClientReport } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { consistencyFindings, printedLines } from "../src/lib/report/consistency.ts";
import { cleanPriorities } from "../src/lib/report/clientCopy.ts";
import { rowSearchLabels } from "../src/lib/report/numericResults.ts";
import { autoCards } from "../src/lib/report/cards.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const base = () => buildReport(monthlyInput());
const custom = (r: ClientReport, extra: Record<string, unknown>) => ({ ...r, custom: { ...(r.custom ?? { order: [], notes: {}, charts: { donut: true, bars: true } }), ...extra } }) as ClientReport;
const inject = (html: string, body: string) => html.replace("</main>", `<section>${body}</section></main>`);
const gate = (r: ClientReport, html: string, re: RegExp) => consistencyFindings(r, html).filter((f) => re.test(f.what));

// --- item 1: the win points to a section the report has ---
{
  const r = base();
  r.search = { ...r.search!, totals: { ...r.search!.totals, clicks: 150 }, previous: { ...r.search!.totals, clicks: 100 }, vsPrevious: { ...(r.search!.vsPrevious ?? {}), clicks: 50 } } as never;
  const win = autoCards(r).wins.find((w) => w.title === "Clicks from Google");
  assert.ok(win, "the clicks win exists");
  assert.match(win!.sentence, /The change is shown in What Google sent you\./);
  assert.doesNotMatch(win!.sentence, /Google details/);
  const html = renderReportHtml(r);
  assert.deepEqual(gate(r, html, /Google details/), []);
  const bad = inject(html, `<div class="ey">7 · Wins</div><p>6.4% Clicks from Google 116 this month. The change is shown in the Google details.</p>`);
  const f = gate(r, bad, /Google details/);
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.match(f[0].what, /What Google sent you/);
  ok("item 1: the win names What Google sent you; the gate blocks a pointer to a section the report does not have");
}

// --- item 2: the plain service checked from a city never reads as the "service city" search ---
{
  const rows = [{ keyword: "ceramic coating folsom", location: "Folsom, California" }, { keyword: "ceramic coating", location: "Folsom, California" }, { keyword: "paint protection film", location: "Folsom, California" }];
  const label = rowSearchLabels(rows);
  assert.equal(label("ceramic coating folsom", "Folsom, California"), "ceramic coating folsom");
  assert.equal(label("ceramic coating", "Folsom, California"), "ceramic coating (checked from Folsom)", "has a twin row: says where it was checked from");
  assert.equal(label("paint protection film", "Folsom, California"), "paint protection film (Folsom)", "no twin: the label it always had");
  assert.equal(rowSearchLabels(rows, ["paint protection film folsom"])("paint protection film", "Folsom, California"), "paint protection film (checked from Folsom)", "a twin printed in Top searches counts too");
  const r = base();
  const html = renderReportHtml(r);
  const bad = inject(html, `<div class="ey">10 · Google results</div><p>Where you show up on Google</p><p>ceramic coating (Folsom)</p><p>Not in top 20</p><p>ceramic coating folsom</p><p>#2</p><p>Note</p>`);
  const f = gate(r, bad, /reads like the search/);
  assert.equal(f.length, 1, JSON.stringify(consistencyFindings(r, bad).map((x) => x.what)));
  assert.match(f[0].what, /ceramic coating \(checked from Folsom\)/);
  ok("item 2: a row with a twin 'service city' search says 'checked from'; the gate blocks the look-alike pair");
}

// --- item 3: a first-look client's tracking line does not date checking before it began ---
{
  const r = base();
  r.startedOn = "2026-10-05";
  const at = Date.parse("2026-11-03T12:00:00Z");
  r.firstLook = { firstAt: at, searches: 1, ranks: [{ keyword: "window tint naples", google: { rank: 4, depth: 20, at }, map: { rank: 1, depth: 100, at } }], ai: [] } as never;
  r.workGroups = [{ key: "other", label: "Other", side: "other", items: [{ id: "trk", kind: "tracking-setup", line: "Saved tracking settings.", doneOn: "2026-10", reportMonth: "2026-10", proven: false }] }] as never;
  const html = renderReportHtml(r), lines = printedLines(html);
  assert.ok(lines.some((l) => /^Saved your starting point\./.test(l)), "the line is only the saved starting point");
  assert.ok(!lines.some((l) => /started checking where you show up/.test(l)), "no 'started checking' dated before the first results");
  const bad = inject(html, `<p>Working with us since October 2026 · Tracking since November 2026</p><p>Saved your starting point and started checking where you show up on Google and the map. October 2026</p>`);
  const f = gate(r, bad, /Tracking since/);
  assert.ok(f.length >= 1, JSON.stringify(f));
  assert.match(f[0].what, /Saved your starting point\./);
  ok("item 3: a first-look client says only 'Saved your starting point'; the gate blocks 'started checking' dated before the first results");
}

// --- item 4: 'both months' needs readings from two months (SpeedEFX: all in October) ---
{
  const r = base();
  const s = r.rankings!.summary;
  const day = Date.parse("2026-10-29T20:00:00Z");
  const mk = (startAt: number | null) => ({ ...r, rankings: { ...r.rankings!, keywords: r.rankings!.keywords.map((k) => ({ ...k, comparable: true, startAt })), summary: { ...s, googlePage1Now: 25, googlePage1ComparableNow: 14, comparable: 39, googlePage1Start: 16 } } }) as ClientReport;
  const title = (x: ClientReport) => autoCards(x).drops.map((d) => d.title).find((t) => /^Page 1 on Google/.test(t));
  assert.equal(title(mk(day)), "Page 1 on Google (of the 39 searches read at both times): 14, from 16", "start and latest readings in the report month: not 'both months'");
  assert.equal(title(mk(Date.parse("2026-09-28T20:00:00Z"))), "Page 1 on Google (of the 39 searches checked both months): 14, from 16", "a September start reading: both months is true");
  const html = renderReportHtml(r);
  const bad = inject(html, `<div class="ey">6 · The honest part</div><p>Page 1 on Google (of the 39 searches checked both months): 14, from 16</p><p>${r.monthLabel} is your starting month. The Google search results shown include time before and after work began.</p>`);
  const f = gate(r, bad, /every reading is from the starting month/);
  assert.equal(f.length, 1, JSON.stringify(f));
  ok("item 4: 'checked both months' only with an earlier-month start reading; the gate blocks it in a starting-month report");
}

// --- item 5: the honest part quotes the priority as Next priorities prints it ---
{
  const r = base();
  const html = renderReportHtml(r);
  const bad = inject(html, `<div class="ey">6 · The honest part</div><p>What we do This is in Next priorities: Fix the quote that is nowhere in Next.</p>`);
  const f = gate(r, bad, /quotes the Next priority/);
  assert.equal(f.length, 1, JSON.stringify(consistencyFindings(r, bad).map((x) => x.what)));
  ok("item 5: the honest part quotes the priority as printed; the gate blocks a quote Next does not say");
}

// --- item 6: done 'rebuilt the services list, adding new services' never beside next 'add the services still missing' ---
{
  const done = ["Rebuilt the services list on your Google listing, adding new services and the searches customers use."];
  const next = cleanPriorities([{ text: "Google listing and posts. Review your Google listing against the services you offer. Publish a new post every week." }], { done }).cards[0].text;
  assert.doesNotMatch(next, /still missing/);
  assert.match(next, /Add a short description to each service on your Google listing\./);
  // no such done line: the old step stays
  assert.match(cleanPriorities([{ text: "Review your Google listing against the services you offer." }], { done: ["Wrote two blog posts."] }).cards[0].text, /still missing from your Google listing/);
  const r = custom(base(), { priorities: [{ text: "Add the services you offer that are still missing from your Google listing.", date: "November" }], extraWork: [{ text: done[0], date: "October 2026" }] });
  const f = gate(r, renderReportHtml(r), /services were added/);
  assert.equal(f.length, 1, JSON.stringify(consistencyFindings(r, renderReportHtml(r)).map((x) => x.what)));
  assert.match(f[0].what, /Add a short description to each service/);
  ok("item 6: after services were added the next step is new; the gate names an owner's contradicting line");
}

// --- item 7: the Part 1 line says 'the honest part' only when the report has one ---
{
  const r = base();
  const lines = printedLines(renderReportHtml(r));
  const has = lines.some((l) => /^\d+ · The honest part$/.test(l));
  const sub = lines.find((l) => /^Part 1 · The one-minute read The main results/.test(l)) ?? "";
  assert.equal(/the honest part/.test(sub), has, `${sub} (honest section: ${has})`);
  const hidden = { ...r, hidden: [...(r.hidden ?? []), "honest"] } as ClientReport;
  const hl = printedLines(renderReportHtml(hidden));
  const hs = hl.find((l) => /^Part 1 · The one-minute read The main results/.test(l)) ?? "";
  assert.ok(!hl.some((l) => /^\d+ · The honest part$/.test(l)), "the honest part is hidden");
  assert.match(hs, /The main results, our work and what comes next\./);
  ok("item 7: no honest part, no 'the honest part' in the Part 1 line");
}

// --- item 8: a stored rank-table intro that promises dates over a table with none ---
{
  const r = custom(base(), { selection: { rankings: { text: { intro: "Selected examples are shown below. Each tracking check has a date. Google's monthly average is shown separately." } } } });
  const html = renderReportHtml(r);
  const f = gate(r, html, /printed above a table with no dates/);
  if (printedLines(html).some((l) => /Each tracking check has a date/.test(l))) {
    assert.equal(f.length, 1, JSON.stringify(f));
    assert.match(f[0].what, /Take that sentence out/);
  } else {
    // the fixture's report prints no Google results table: check the rule on injected lines
    const bad = inject(html, `<div class="ey">10 · Google results</div><p>Where you show up on Google</p><p>Selected examples. Each tracking check has a date.</p><p>Search</p><p>Google</p><p>Google map</p><p>Note</p>`);
    assert.equal(gate(r, bad, /printed above a table with no dates/).length, 1);
  }
  ok("item 8: the gate names a sentence about check dates above a table with no dates (the owner's words are not rewritten)");
}

console.log("report_fix20_check: all passed");
