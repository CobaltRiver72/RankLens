// "Did it work?" on daily ranks, the map grid and AI Visibility (src/lib/work/outcomes.ts): windows, control, too soon, too few.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/outcomes_check.ts
import assert from "node:assert/strict";
import { addDays, meanSeries, outcomeOf, sideOf, type Pt } from "../src/lib/work/outcomes.ts";

let n = 0;
const ok = (m: string) => console.log(`  ✓ ${++n}. ${m}`);
const EVENT = "2026-06-01";
const TODAY = "2026-10-01";
/** A daily series from `from` for `days` days: value(d) where d is the offset from the event day. */
const daily = (from: string, days: number, f: (offset: number) => number | null): Pt[] =>
  Array.from({ length: days }, (_, i) => {
    const day = addDays(from, i);
    const offset = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${EVENT}T00:00:00Z`)) / 86_400_000);
    return { day, value: f(offset) };
  });
const span = (f: (o: number) => number | null) => daily(addDays(EVENT, -95), 200, f);

// 1. A page that went from position 12 to 6, while the untouched keywords stayed put: it worked, in every window.
{
  const own = span((o) => (o < 0 ? 12 : 6));
  const control = span(() => 10);
  const r = outcomeOf({ measure: "rank", series: own, control, controlMembers: 3, eventDay: EVENT, today: TODAY, overlaps: 0 });
  assert.equal(r.verdict, "improved");
  assert.equal(r.basis, 28);
  assert.deepEqual(r.windows.map((w) => w.verdict), ["improved", "improved", "improved"]);
  assert.equal(r.windows[0].before.value, 12);
  assert.equal(r.windows[0].after?.value, 6);
  assert.equal(r.windows[0].change, -6);
  assert.equal(r.windows[0].controlChange, 0);
  assert.equal(r.gain, -6);
  assert.equal(r.control.kind, "untouched-keywords");
  assert.equal(r.label2, "no-overlap-found");
  assert.match(r.note, /Better after the change \(28 days: 12 → 6, -6 positions; the untouched keywords moved 0/);
  ok("a page that went from 12 to 6 while the untouched keywords stayed put worked, and says by how much");
}
// 2. The same rise, but everything else rose too: it did not "work".
{
  const own = span((o) => (o < 0 ? 12 : 6));
  const control = span((o) => (o < 0 ? 12 : 6));
  const r = outcomeOf({ measure: "rank", series: own, control, controlMembers: 4, eventDay: EVENT, today: TODAY });
  assert.equal(r.verdict, "flat");
  assert.equal(r.windows[0].adjusted, 0);
  assert.equal(r.gain, 0);
  ok("a ranking that rose with everything else did not 'work': judged on the change beyond the control");
}
// 3. No control at all: said so, and the verdict still comes, marked as including anything else that moved.
{
  const r = outcomeOf({ measure: "rank", series: span((o) => (o < 0 ? 5 : 9)), control: null, noControlWhy: "the change is on the whole client", eventDay: EVENT, today: TODAY, overlaps: 2 });
  assert.equal(r.verdict, "declined");
  assert.equal(r.control.kind, "none");
  assert.match(r.note, /no untouched keywords to compare with/);
  assert.equal(r.label2, "indicative-not-proof", "something else happened in the window");
  ok("with no control the verdict says so; anything else around the day makes it 'indicative, not proof'");
}
// 4. Too soon: the change was 10 days ago.
{
  const r = outcomeOf({ measure: "rank", series: daily("2026-05-01", 200, (o) => (o < 0 ? 12 : 6)), eventDay: "2026-09-21", today: TODAY });
  assert.equal(r.verdict, "too-soon");
  assert.equal(r.basis, null);
  assert.equal(r.windows.every((w) => !w.ready), true);
  assert.equal(r.label2, "no-result");
  assert.equal(r.gain, null);
  ok("ten days on, every window is 'too soon'; no number is shown");
  // 40 days on: the 28-day window is ready, 56 and 90 are not.
  const r40 = outcomeOf({ measure: "rank", series: span((o) => (o < 0 ? 12 : 6)), eventDay: EVENT, today: addDays(EVENT, 40) });
  assert.deepEqual(r40.windows.map((w) => w.ready), [true, false, false]);
  assert.equal(r40.windows[1].verdict, "too-soon");
  assert.equal(r40.basis, 28);
  ok("forty days on, 28 days is read and 56 and 90 wait");
}
// 5. Too few readings: a rank check on three days only.
{
  const sparse = span((o) => (o === -3 || o === 2 || o === 3 ? 7 : null));
  const r = outcomeOf({ measure: "rank", series: sparse, eventDay: EVENT, today: TODAY });
  assert.equal(r.verdict, "too-little-data");
  assert.equal(r.windows[0].change, null);
  assert.equal(r.label2, "no-result");
  assert.equal(outcomeOf({ measure: "rank", series: [], eventDay: EVENT, today: TODAY }).verdict, "no-history");
  // A control with too few readings is not used.
  const r2 = outcomeOf({ measure: "rank", series: span((o) => (o < 0 ? 12 : 6)), control: span((o) => (o === 4 ? 3 : null)), eventDay: EVENT, today: TODAY });
  assert.equal(r2.control.kind, "none");
  assert.equal(r2.windows[0].controlChange, null);
  ok("too few readings on either side is 'too few to tell', never a number; a control with too few readings is not used");
}
// 6. Coverage (weekly scans) and AI (a reading per cycle) need only two a side, and higher is better.
{
  const scans = (vals: [number, number][]): Pt[] => vals.map(([off, v]) => ({ day: addDays(EVENT, off), value: v }));
  const cov = outcomeOf({ measure: "coverage", series: scans([[-20, 20], [-10, 22], [7, 55], [14, 60], [21, 58]]), eventDay: EVENT, today: TODAY });
  assert.equal(cov.verdict, "improved");
  assert.equal(cov.windows[0].before.value, 21);
  assert.equal(cov.windows[0].after?.value, 58);
  assert.equal(cov.better, "higher");
  const covDown = outcomeOf({ measure: "coverage", series: scans([[-20, 60], [-10, 62], [7, 40], [14, 41]]), eventDay: EVENT, today: TODAY });
  assert.equal(covDown.verdict, "declined");
  const oneScan = outcomeOf({ measure: "coverage", series: scans([[-10, 22], [7, 55]]), eventDay: EVENT, today: TODAY });
  assert.equal(oneScan.verdict, "too-little-data", "one scan a side is not enough");
  const ai = outcomeOf({ measure: "ai", series: scans([[-30, 25], [-5, 25], [10, 75], [30, 75]]), eventDay: EVENT, today: TODAY, noControlWhy: "AI answers are about the whole business" });
  assert.equal(ai.verdict, "improved");
  assert.equal(ai.control.kind, "none");
  const aiSmall = outcomeOf({ measure: "ai", series: scans([[-30, 25], [-5, 30], [10, 30], [30, 32]]), eventDay: EVENT, today: TODAY });
  assert.equal(aiSmall.verdict, "flat", "5 points of 100 is inside the noise");
  ok("map coverage and AI named-in: higher is better, two readings a side are enough, a small move is 'no clear change'");
}
// 7. The pieces.
{
  assert.deepEqual(sideOf([{ day: "2026-01-01", value: 3 }, { day: "2026-01-02", value: 9 }, { day: "2026-01-03", value: null }, { day: "2026-01-09", value: 100 }], "2026-01-01", "2026-01-05"), { value: 6, n: 2 });
  assert.deepEqual(meanSeries([[{ day: "a", value: 2 }, { day: "b", value: 4 }], [{ day: "a", value: 4 }, { day: "b", value: null }]]), [{ day: "a", value: 3 }, { day: "b", value: 4 }]);
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  ok("windows are medians of the readings in them; the control is the mean of its keywords by day");
}
console.log("outcomes_check: all passed");
