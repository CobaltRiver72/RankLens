// "Did it work?" for finished work (src/lib/work/results.ts), pure.
// Run: node test/work_results_check.mjs
import assert from "node:assert/strict";
import { addDays } from "../src/lib/placement/results.ts";
import { byKind, measurable, overlapsAround, seriesRange, verdictOf, againstSite, workResult } from "../src/lib/work/results.ts";
import { pageKey } from "../src/lib/rank/trackedPositions.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const TODAY = "2026-09-30";
const DONE = "2026-06-01";
// A daily series around DONE: `before` clicks a day up to the day before, `after` from the day after.
const series = (before, after, { posBefore = 8, posAfter = 8 } = {}) => {
  const out = [];
  for (let d = addDays(DONE, -100); d <= addDays(DONE, 100); d = addDays(d, 1)) {
    if (d === DONE) continue;
    const b = d < DONE;
    out.push({ date: d, clicks: b ? before : after, impressions: (b ? before : after) * 20, position: b ? posBefore : posAfter });
  }
  return out;
};
// The whole site's series: this page's days plus the rest of the site's (the site includes the page).
const withRest = (page, rest) => rest.map((r) => {
  const own = page.find((p) => p.date === r.date);
  return { date: r.date, clicks: r.clicks + (own?.clicks ?? 0), impressions: r.impressions + (own?.impressions ?? 0), position: r.position };
});
const item = (o = {}) => ({ id: "w1", projectId: "p1", kind: "title-meta", title: "Rewrite title", status: "done", subjectKind: "page", subjectValue: "https://c.example/ppf/", doneOn: DONE, ...o });

// --- measurable ---------------------------------------------------------------------
assert.deepEqual(measurable(item()), { ok: true, subject: "page" });
assert.equal(measurable(item({ subjectKind: "site", subjectValue: undefined })).subject, "site");
assert.equal(measurable(item({ subjectKind: "keyword", subjectValue: "ppf naples" })).subject, "keyword");
assert.equal(measurable(item({ subjectKind: "domain", subjectValue: "x.com" })).ok, false);
assert.equal(measurable(item({ status: "planned", doneOn: undefined })).ok, false);
assert.equal(measurable(item({ subjectValue: "" })).ok, false, "a page item with no page has nothing to read");
ok("which items can be read: done, with a page, keyword or the site");

// --- the verdict, judged against the site --------------------------------------------
{
  const up = workResult(item(), { series: series(20, 40), siteSeries: withRest(series(20, 40), series(100, 100)), today: TODAY });
  assert.equal(up.verdict, "improved");
  assert.equal(up.basis, 28);
  assert.equal(up.versusSite[0].own, 100);
  assert.equal(up.versusSite[0].site, 0);
  const rode = workResult(item(), { series: series(20, 40), siteSeries: withRest(series(20, 40), series(100, 200)), today: TODAY });
  assert.equal(rode.verdict, "flat", "the page doubled in a month the whole site doubled: it did not 'work'");
  assert.equal(rode.versusSite[0].adjusted, 0);
  assert.match(rode.note, /rest of the site moved \+100%/);
  const down = workResult(item(), { series: series(40, 20), siteSeries: withRest(series(40, 20), series(100, 100)), today: TODAY });
  assert.equal(down.verdict, "declined");
  const bothUp = workResult(item(), { series: series(20, 20, { posBefore: 8, posAfter: 5 }), siteSeries: withRest(series(20, 20, { posBefore: 8, posAfter: 5 }), series(100, 100, { posBefore: 8, posAfter: 5 })), today: TODAY });
  assert.equal(bothUp.verdict, "flat", "the page moved up three places in a month the whole site did too: it did not 'work'");
  assert.equal(bothUp.versusSite[0].positionAdjusted, 0);
  const noSite = workResult(item(), { series: series(20, 40), today: TODAY });
  assert.equal(noSite.verdict, "improved");
  assert.equal(noSite.versusSite[0].site, null, "no site series: judged on its own, and says so by having no site figure");
  ok("up, down, flat; judged against the whole site's move in the same days");
}
{
  const mixed = workResult(item(), { series: series(20, 40, { posBefore: 5, posAfter: 8 }), siteSeries: withRest(series(20, 40, { posBefore: 5, posAfter: 8 }), series(100, 100)), today: TODAY });
  assert.equal(mixed.verdict, "mixed", "more clicks but worse position");
  const posOnly = workResult(item(), { series: series(20, 20, { posBefore: 8, posAfter: 5 }), siteSeries: withRest(series(20, 20, { posBefore: 8, posAfter: 5 }), series(100, 100)), today: TODAY });
  assert.equal(posOnly.verdict, "improved", "no click change but up three places");
  const tiny = workResult(item(), { series: series(0.3, 0.6), siteSeries: withRest(series(0.3, 0.6), series(100, 100)), today: TODAY });
  assert.equal(tiny.verdict, "too-little-data", "a percentage on a handful of clicks is noise");
  ok("mixed signals, a position-only move, and too few clicks to tell");
}

// --- not ready, no history, not measurable ------------------------------------------
{
  const soon = workResult(item({ doneOn: addDays(TODAY, -10) }), { series: series(20, 40).map((p) => ({ ...p, date: addDays(p.date, 120) })), today: TODAY });
  assert.equal(soon.verdict, "too-soon");
  assert.equal(soon.label, "no-result");
  const none = workResult(item(), { series: [], today: TODAY });
  assert.equal(none.verdict, "no-history");
  const dom = workResult(item({ subjectKind: "domain", subjectValue: "x.com" }), { series: series(20, 40), today: TODAY });
  assert.equal(dom.verdict, "not-measurable");
  assert.equal(dom.subject, null);
  ok("too soon, no history and not measurable are said plainly, never a made-up result");
}
{
  // exact settle rule: doneOn + 28 must be at least 3 days before today
  const edge = (daysAgo) => {
    const done = addDays(TODAY, -daysAgo);
    const s = [];
    for (let d = addDays(done, -100); d <= TODAY; d = addDays(d, 1)) if (d !== done) s.push({ date: d, clicks: d < done ? 20 : 40, impressions: 800, position: 8 });
    return workResult(item({ doneOn: done }), { series: s, today: TODAY });
  };
  assert.equal(edge(30).verdict, "too-soon", "30 days: the 28-day after side ends within the 3-day lag");
  assert.equal(edge(31).verdict, "improved", "31 days: settled");
  ok("the 28-day window settles 3 days after it closes");
}

// --- only inside the stored, synced history (lib/gsc/coverage.ts) ----------------------
{
  const full = { from: addDays(DONE, -200), to: addDays(TODAY, -3) };
  const inside = workResult(item(), { series: series(20, 40), siteSeries: withRest(series(20, 40), series(100, 100)), today: TODAY, range: full });
  assert.equal(inside.verdict, "improved");
  const stopped = workResult(item(), { series: series(20, 40), siteSeries: withRest(series(20, 40), series(100, 100)), today: TODAY, range: { from: full.from, to: addDays(DONE, 10) } });
  assert.equal(stopped.verdict, "incomplete-data", "sync stopped 10 days after: the 28-day window isn't covered");
  assert.equal(stopped.label, "no-result");
  const lateStart = workResult(item(), { series: series(20, 40), today: TODAY, range: { from: addDays(DONE, -5), to: full.to } });
  assert.equal(lateStart.verdict, "incomplete-data", "history starts after the before window opens");
  // A page with no rows at all inside a complete history fell out of Google: zero clicks, never "no history".
  const gone = workResult(item(), { series: series(40, 0), siteSeries: withRest(series(40, 0), series(100, 100)), today: TODAY, range: full });
  assert.equal(gone.verdict, "declined");
  // The whole rest of the site going to zero must not read as an infinite move.
  const siteGone = workResult(item(), { series: series(20, 40), siteSeries: withRest(series(20, 40), series(100, 0)), today: TODAY, range: full });
  assert.ok(siteGone.versusSite.every((v) => v.adjusted === null || Number.isFinite(v.adjusted)), "no Infinity");
  ok("windows outside the stored history are 'incomplete data', a vanished page is a decline, never Infinity");
}

// --- what else happened ---------------------------------------------------------------
{
  const gu = [{ id: "g1", name: "May 2026 core update", date: "2026-05-21", endDate: "2026-06-02", sourceUrl: "https://status.search.google.com/x", origin: "built-in" }, { id: "g2", name: "Far away", date: "2025-01-01", endDate: "2025-01-10", sourceUrl: "https://status.search.google.com/y", origin: "built-in" }];
  const ann = [
    { projectId: "p1", date: "2026-06-10", kind: "links", label: "Link live: newsy.example", url: undefined },
    { projectId: "p1", date: "2026-06-12", kind: "note", label: "about another page", url: "https://c.example/other/" },
    { projectId: "p2", date: "2026-06-10", kind: "links", label: "someone else's client" },
  ];
  const work = [
    item(),
    item({ id: "w2", title: "Same page, a week later", doneOn: "2026-06-08" }),
    item({ id: "w3", title: "Other page", subjectValue: "https://c.example/other/", doneOn: "2026-06-09" }),
    item({ id: "w4", title: "Whole site", subjectKind: "site", subjectValue: undefined, doneOn: "2026-06-15" }),
    item({ id: "w5", title: "Another client", projectId: "p2", doneOn: "2026-06-09" }),
    item({ id: "w6", title: "Not done", status: "planned", doneOn: undefined }),
  ];
  const { start, end } = seriesRange(DONE);
  const o = overlapsAround({ item: work[0], start, end, googleUpdates: gu, annotations: ann, workItems: work, pageKey, today: TODAY });
  assert.deepEqual(o.otherWork.map((w) => w.title), ["Same page, a week later", "Whole site"], "same page and site-wide work only; not another page, client or an unfinished item");
  assert.deepEqual(o.annotations.map((a) => a.label), ["Link live: newsy.example"], "a note about another page isn't an overlap; another client's isn't either");
  assert.deepEqual(o.googleUpdates.map((u) => u.name), ["May 2026 core update"], "the May update rolled out into the window; the 2025 one did not");
  const r = workResult(item(), { series: series(20, 40), siteSeries: withRest(series(20, 40), series(100, 100)), today: TODAY, overlaps: o });
  assert.equal(r.label, "indicative-not-proof");
  assert.match(r.note, /Indicative, not proof/);
  assert.match(r.note, /\(a Google update, a change on record, 2 other pieces of work\)/, "#49: the note says what else happened (a report lists nothing beside it); no internal labels or titles");
  assert.doesNotMatch(r.note, /listed|newsy|Whole site/);
  const clean = workResult(item(), { series: series(20, 40), siteSeries: withRest(series(20, 40), series(100, 100)), today: TODAY, overlaps: { googleUpdates: [], annotations: [], otherWork: [] } });
  assert.equal(clean.label, "no-overlap-found");
  assert.match(clean.note, /correlation, not proof/);
  const site = workResult(item({ subjectKind: "site", subjectValue: undefined }), { series: series(20, 40), today: TODAY, overlaps: { googleUpdates: [], annotations: [], otherWork: [] } });
  assert.match(site.note, /nothing to compare it with/, "#49: site-wide work says it has no control: a seasonal rise reads the same");
  ok("Google updates, annotations and other work on the same subject are listed; the label is never stronger than 'indicative'");
}

// --- by kind ------------------------------------------------------------------------------
{
  const mk = (id, kind, s, site = series(100, 100)) => workResult(item({ id, kind }), { series: s, siteSeries: withRest(s, site), today: TODAY });
  const results = [
    mk("a", "title-meta", series(20, 40)),
    mk("b", "title-meta", series(20, 30)),
    mk("c", "title-meta", series(20, 20)),
    mk("d", "title-meta", series(0.3, 0.6)),
    mk("e", "internal-links", series(40, 20)),
    workResult(item({ id: "f", kind: "citation", subjectKind: "domain", subjectValue: "x.com" }), { series: [], today: TODAY }),
  ];
  const k = byKind(results);
  const t = k.find((x) => x.kind === "title-meta");
  assert.deepEqual([t.measured, t.improved, t.flat, t.unreadable], [3, 2, 1, 1]);
  assert.equal(t.medianAdjustedClicksPct, 50, "median of +100, +50, 0");
  assert.equal(t.tooFewToSay, true, "3 measured is a pattern, not yet a finding");
  assert.equal(k.find((x) => x.kind === "internal-links").declined, 1);
  assert.equal(k.find((x) => x.kind === "citation"), undefined, "work that can't be measured isn't in the table");
  ok("by kind: counts, the median change, and 'too few to say' under 5");
}

// A page that had no clicks and now has plenty is a win, not "too few clicks to tell".
{
  const totals = (clicks) => ({ start: "a", end: "b", clicks, impressions: clicks * 20, position: clicks ? 8 : null, days: 28 });
  const win = (before, after) => ({ days: 28, ready: true, before: totals(before), after: totals(after), change: { clicks: before ? Math.round(((after - before) / before) * 1000) / 10 : null, impressions: null, position: null } });
  const side = (w) => againstSite(w, null);
  assert.equal(verdictOf(win(0, 150), side(win(0, 150))), "improved", "0 → 150 clicks is an improvement");
  assert.equal(verdictOf(win(0, 5), side(win(0, 5))), "too-little-data", "0 → 5 is still too few to say");
  assert.equal(verdictOf(win(0, 0), side(win(0, 0))), "too-little-data", "0 → 0 is nothing");
  ok("a page that went from no clicks to many is an improvement, not 'too few clicks'");
}

// A site that lost almost every click is not a control: dividing by (1 + -98.8%) multiplied a page's own -10% into +700% "against the site" (NVS Customs, September 2026:
// the hacked pages were cleaned out, the rest of the site "moved -98.8%").
{
  const totals = (clicks) => ({ start: "a", end: "b", clicks, impressions: clicks * 20, position: 8, days: 28 });
  const win = (before, after) => ({ days: 28, ready: true, before: totals(before), after: totals(after), change: { clicks: Math.round(((after - before) / before) * 1000) / 10, impressions: 0, ctr: null, position: 0 } });
  const own = win(100, 90);
  for (const lost of [-90, -98.8, -100]) {
    const site = { ...win(10_000, 10_000 * (1 + lost / 100)), change: { clicks: lost, impressions: 0, ctr: null, position: 0 } };
    const r = againstSite(own, site);
    assert.equal(r.site, null, `a site down ${lost}% is not shown as a comparison`);
    assert.equal(r.adjusted, null, "and nothing is adjusted by it");
    assert.equal(r.siteLost, lost);
    assert.equal(verdictOf(own, r), "too-little-data", "so the page is not called a win or a loss against it");
  }
  const mild = againstSite(own, { ...win(10_000, 8_000), change: { clicks: -20, impressions: 0, ctr: null, position: 0 } });
  assert.equal(mild.site, -20, "a site down 20% is still a control");
  assert.equal(mild.adjusted, 12.5, "-10% on a site that fell 20% is +12.5% against it");
  ok("a site that lost 90% or more of its clicks is not used to judge a page against (it multiplied -10% into +700%)");
}

console.log("work results checks passed");
