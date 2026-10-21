// The pure parts of "What changed after" and the note layer: the windows and words (src/lib/work/beforeAfter.ts), a note's scope
// (events.ts eventScope), and which notes each chart shows (src/lib/timeline/notes.ts).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/before_after_check.ts
import assert from "node:assert/strict";
import { BEFORE_DAYS, countChangeText, countWindow, positionWindow, rowVerdict, spanOf, stateText, summarize, posChangeText, posMoveText, type KeywordRow } from "../src/lib/work/beforeAfter.ts";
import { eventScope, buildEvents, inScope, scopeContext } from "../src/lib/timeline/events.ts";
import { notesInScope } from "../src/lib/timeline/notes.ts";

let n = 0;
const ok = (m: string) => console.log(`  ✓ ${++n}. ${m}`);
const DAY = 86_400_000;
const addDays = (d: string, k: number) => new Date(Date.parse(`${d}T00:00:00Z`) + k * DAY).toISOString().slice(0, 10);
const run = (from: string, to: string, v: number) => {
  const out: { day: string; value: number }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push({ day: d, value: v });
  return out;
};
const DAYX = "2026-06-01";

// --- the span: 28 before, N after, "so far" and "too soon"
{
  assert.equal(BEFORE_DAYS, 28);
  const done = spanOf(DAYX, "2026-10-01", 28);
  assert.deepEqual([done.state, done.elapsed, done.before, done.after], ["complete", 28, { from: "2026-05-04", to: "2026-05-31" }, { from: "2026-06-02", to: "2026-06-29" }]);
  const part = spanOf(DAYX, "2026-06-15", 28);
  assert.deepEqual([part.state, part.elapsed, part.after.to], ["so-far", 14, "2026-06-15"]);
  assert.equal(spanOf(DAYX, "2026-06-05", 28).state, "too-soon");
  assert.equal(spanOf(DAYX, "2026-06-08", 28).state, "so-far", "seven days is enough to read");
  assert.equal(stateText(28, 14, "so-far"), "so far: 14 of 28 days");
  ok("28 days before, the first N after; a window not over is 'so far', under 7 days 'too soon'");
}
// --- positions: median before vs after, beyond the control
{
  const s = [...run("2026-05-04", "2026-05-31", 12), ...run("2026-06-02", "2026-06-29", 6)];
  const w = positionWindow(s, null, DAYX, "2026-10-01", 28, 7);
  assert.deepEqual([w.before.value, w.after?.value, w.change, w.adjusted, w.verdict], [12, 6, -6, -6, "improved"]);
  assert.equal(posChangeText(w), "12 → 6");
  assert.equal(posMoveText(w), "▲ 6");
  // The untouched keywords rose by 6 as well: nothing beyond them.
  const c = [...run("2026-05-04", "2026-05-31", 20), ...run("2026-06-02", "2026-06-29", 14)];
  const wc = positionWindow(s, c, DAYX, "2026-10-01", 28, 7);
  assert.deepEqual([wc.controlChange, wc.adjusted, wc.verdict], [-6, 0, "flat"]);
  assert.equal(posMoveText(wc), "no clear change");
  // Worse
  const worse = positionWindow([...run("2026-05-04", "2026-05-31", 5), ...run("2026-06-02", "2026-06-29", 9)], null, DAYX, "2026-10-01", 28, 7);
  assert.deepEqual([worse.verdict, posMoveText(worse)], ["declined", "▼ 4"]);
  // A fall out of the top 20 is 21: still a fall, shown "20+".
  const out = positionWindow([...run("2026-05-04", "2026-05-31", 8), ...run("2026-06-02", "2026-06-29", 21)], null, DAYX, "2026-10-01", 28, 7);
  assert.equal(out.verdict, "declined");
  assert.equal(posChangeText(out), "8 → 20+");
  ok("12 → 6 is better; the same move by the untouched keywords is no clear change; a fall out of the top 20 is a fall");
  // Honesty: too soon, too few, nothing
  assert.equal(positionWindow(s, null, DAYX, "2026-06-04", 28, 7).verdict, "too-soon");
  assert.equal(positionWindow(s, null, DAYX, "2026-06-04", 28, 7).after, null);
  assert.equal(positionWindow([...run("2026-05-29", "2026-05-31", 12), ...run("2026-06-02", "2026-06-29", 6)], null, DAYX, "2026-10-01", 28, 7).verdict, "too-few");
  assert.equal(positionWindow([], null, DAYX, "2026-10-01", 28, 7).verdict, "no-readings");
  const sofar = positionWindow([...run("2026-05-04", "2026-05-31", 12), ...run("2026-06-02", "2026-06-20", 6)], null, DAYX, "2026-06-20", 56, 7);
  assert.deepEqual([sofar.state, sofar.elapsed, sofar.verdict], ["so-far", 19, "improved"]);
  ok("too soon is no number; too few readings is no number; nothing stored says so; a 56-day window 19 days in reads 'so far'");
}
// --- counts
{
  const days = (from: string, to: string, clicks: number, impressions: number) => run(from, to, 0).map((p) => ({ day: p.day, clicks, impressions }));
  const s = [...days("2026-05-04", "2026-05-31", 5, 100), ...days("2026-06-02", "2026-06-29", 10, 160)];
  const c = countWindow(s, "clicks", DAYX, "2026-10-01", 28);
  assert.deepEqual([c.before.total, c.after?.total, c.changePct, c.verdict], [140, 280, 100, "improved"]);
  assert.equal(countWindow(s, "impressions", DAYX, "2026-10-01", 28).changePct, 60);
  assert.equal(countWindow([...days("2026-05-04", "2026-05-31", 0, 10), ...days("2026-06-02", "2026-06-29", 1, 10)], "clicks", DAYX, "2026-10-01", 28).verdict, "too-few", "28 clicks in all");
  assert.equal(countWindow([...days("2026-05-04", "2026-05-31", 0, 10), ...days("2026-06-02", "2026-06-29", 3, 10)], "clicks", DAYX, "2026-10-01", 28).verdict, "improved", "from none to plenty is a result");
  assert.equal(countWindow([...days("2026-05-04", "2026-05-31", 10, 10), ...days("2026-06-02", "2026-06-29", 5, 10)], "clicks", DAYX, "2026-10-01", 28).verdict, "declined");
  assert.equal(countWindow([...days("2026-05-04", "2026-05-31", 10, 10), ...days("2026-06-02", "2026-06-29", 10.4, 10)], "clicks", DAYX, "2026-10-01", 28).verdict, "flat");
  assert.equal(countWindow(s, "clicks", DAYX, "2026-06-03", 28).verdict, "too-soon");
  ok("clicks: +100% a day is better; under 30 clicks is 'too few clicks'; none → plenty is a result; -50% is worse; +4% is no clear change");
}
// --- Search Console's lag and the store's first day
{
  const days = (from: string, to: string, clicks: number) => run(from, to, 0).map((p) => ({ day: p.day, clicks, impressions: clicks * 10 }));
  // A note 10 days old, today 2026-06-12: the last settled day is 3 days back, so the after side is 7 days, not 10 with 3 empty ones.
  const series = [...days("2026-05-04", "2026-05-31", 10), ...days("2026-06-02", "2026-06-09", 10)]; // 06-10 .. 06-12 not reported yet
  const settled = countWindow(series, "clicks", DAYX, "2026-06-09", 28);
  assert.equal(settled.after?.days, 8, "the after side stops at the last settled day");
  assert.equal(settled.after?.perDay, 10);
  assert.equal(settled.changePct, 0, "a steady 10 a day stays 0%: the unreported days are not counted as zero");
  assert.deepEqual([settled.state, settled.elapsed], ["so-far", 8]);
  const unsettled = countWindow(series, "clicks", DAYX, "2026-06-12", 28);
  assert.ok(unsettled.changePct! < -20, "counted to today, the same data reads about -30% (the bug)");
  // A day only 5 settled days old is too soon, whatever today is.
  assert.equal(countWindow(series, "clicks", DAYX, "2026-06-07", 28).verdict, "too-soon");
  // A store that starts 10 days before the day has no 28 days before: not enough history, never 'improved' from zeros.
  const late = days("2026-05-23", "2026-05-31", 10).concat(days("2026-06-02", "2026-06-29", 10));
  const noFirst = countWindow(late, "clicks", DAYX, "2026-10-01", 28);
  assert.ok(noFirst.changePct! > 150, "without the first day the missing days read as zero: a false tripling");
  const withFirst = countWindow(late, "clicks", DAYX, "2026-10-01", 28, "2026-05-23");
  assert.equal(withFirst.before.days, 9, "the before side is the stored days only");
  assert.equal(withFirst.changePct, 0);
  const tooLate = countWindow(days("2026-05-29", "2026-05-31", 10).concat(days("2026-06-02", "2026-06-29", 10)), "clicks", DAYX, "2026-10-01", 28, "2026-05-29");
  assert.deepEqual([tooLate.historyShort, tooLate.verdict, tooLate.changePct], [true, "too-few", null]);
  assert.equal(countChangeText(tooLate), "Not enough history before");
  ok("Search Console windows end at the last settled day (a quiet unreported day is not a zero), and a store that starts late says 'not enough history before'");
}
// --- a row's verdict and the summary
{
  const win = (verdict: string): any => ({ days: 28, elapsed: 28, state: "complete", before: { value: 1, n: 9 }, after: { value: 1, n: 9 }, change: 0, controlChange: null, adjusted: 0, verdict });
  const row = (google: string | null, gsc: string | null): KeywordRow => ({ keyword: "k", source: "tracked", page: null, google: google ? [{ device: "desktop", windows: [win(google), win(google), win(google)] }] : [], maps: null, gscPosition: gsc ? [win(gsc), win(gsc), win(gsc)] : null, clicks: null, impressions: null });
  assert.deepEqual(rowVerdict(row("improved", "declined"), 0), { verdict: "improved", basis: "Google (computer)" });
  assert.deepEqual(rowVerdict(row("too-few", "declined"), 0), { verdict: "declined", basis: "Search Console position" }, "when Google cannot say, Search Console's position does");
  assert.equal(rowVerdict(row(null, null), 0).verdict, "no-readings");
  const sum = summarize([row("improved", null), row("declined", null), row("flat", null), row("too-soon", null), row(null, null)], 0);
  assert.deepEqual(sum, { keywords: 5, improved: 1, declined: 1, flat: 1, tooSoon: 1, tooFew: 0, noReadings: 1 });
  ok("a row is judged on Google (computer first), then Search Console; the summary counts each kind");
}
// --- scope and which notes a chart shows
{
  assert.deepEqual(eventScope({ subject: { kind: "page", value: "https://a.com/x/" }, keywords: ["k1"] }), { scope: { kind: "page", value: "https://a.com/x/" }, keywords: ["k1"] }, "a url note stays on its page; the keywords it names ride along");
  assert.deepEqual(eventScope({ subject: { kind: "site" }, keywords: ["k1"] }).scope, { kind: "keyword", value: "k1" });
  assert.deepEqual(eventScope({ subject: { kind: "site" }, keywords: ["k1", "K1 ", "k2"] }).scope, { kind: "keywords", values: ["k1", "k2"] }, "several keywords stay those keywords (repeats folded)");
  assert.deepEqual(eventScope({ subject: { kind: "site" } }).scope, { kind: "site" });
  const ann = (id: string, extra: object) => ({ id, projectId: "p", date: "2026-06-01", kind: "links", label: id, ...extra });
  const annotations = [ann("site-note", {}), ann("page-note", { url: "https://a.com/ceramic/" }), ann("other-page", { url: "https://a.com/tint/" }), ann("two-kw", { keywords: ["ppf", "tint film"] }), ann("kw-note", { keywords: ["ceramic coating"] })];
  const tracked = [{ query: "ceramic coating", pageUrl: "https://a.com/ceramic/" }, { query: "ppf", pageUrl: "https://a.com/ppf/" }, { query: "tint film", pageUrl: "https://a.com/tint/" }];
  const ids = (s: Parameters<typeof notesInScope>[3]) => notesInScope("p", annotations, tracked, s).map((x) => x.id).sort();
  assert.deepEqual(ids({ kind: "site" }), ["kw-note", "other-page", "page-note", "site-note", "two-kw"], "the whole client's chart shows every note");
  assert.deepEqual(ids({ kind: "page", value: "https://a.com/ceramic" }), ["kw-note", "page-note", "site-note"], "a page's chart: its own, the keywords it targets, and the client's");
  assert.deepEqual(ids({ kind: "keyword", value: "ppf" }), ["site-note", "two-kw"], "a keyword's chart: notes naming it, and the client's");
  assert.deepEqual(ids({ kind: "keyword", value: "ceramic coating" }), ["kw-note", "page-note", "site-note"], "and notes on the page it is meant to win");
  assert.equal(inScope(buildEvents({ projectId: "p", annotations: [annotations[3]] })[0], { kind: "keywords", values: ["ppf"] }, scopeContext(tracked)), true);
  ok("a note with a url is its page's, a note naming keywords is theirs (not the whole site), a note with neither is the client's; each chart shows the ones that concern it");
}
console.log("before/after checks passed");
