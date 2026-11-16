// FIX 23 part A: which map grids a monthly report draws (scheduled grids only; the shop's own name never). Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_fix23_grids_check.ts
import assert from "node:assert/strict";
import { buildLocalSections, hiddenGridsOf, pickGridPairs, pickMonthGrids, readLocalInput, selectScheduledGrids, type ReportGridScan } from "../src/lib/report/local.ts";
import { brandGrid, gridRulesOf } from "../src/lib/report/gridRules.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const at = (d: string) => Date.parse(`${d}T18:00:00Z`);
const scan = (id: string, keyword: string, d: string, source: string, share: number, o: Partial<ReportGridScan> & { found?: number } = {}): ReportGridScan => ({
  id, keyword, size: 7, spacingMiles: 1, startedAt: at(d) - 60_000, finishedAt: at(d), status: "done", source,
  metrics: { points: 49, shareTop3: share, avgRank: 5, foundAt: o.found ?? (share === 0 ? 0 : 30) }, ...o,
}) as never;
const ids = (l: { id: string }[]) => l.map((x) => x.id).sort();
const project = (scheduled: string[], extra: Record<string, unknown> = {}) => ({ name: "Precision Auto Styling", domain: "precisionautostyling.com", cities: ["Alpharetta"], mapGrid: { size: 7, spacingMiles: 1, scheduled: scheduled.map((keyword) => ({ keyword, cadence: "monthly" })) }, ...extra });

// --- the rule ---
{
  const rules = gridRulesOf(project(["ppf near me", "window tint near me", "window tinting alpharetta", "ppf alpharetta"]));
  assert.deepEqual(rules.scheduled.map((s) => [s.size, s.spacingMiles]), [[7, 1], [7, 1], [7, 1], [7, 1]]);
  // scheduled vs a one-off in the same month: the scheduled scan stands
  const sched = scan("s1", "ppf near me", "2026-10-20", "schedule", 0, { found: 12 }), oneOff = scan("o1", "ppf near me", "2026-10-25", "manual", 60);
  assert.deepEqual(ids(selectScheduledGrids([oneOff, sched], "2026-10", rules)), ["s1"], "the scheduled scan, whatever the order");
  // no scheduled scan: the one-off of the SAME size and spacing; a different size or spacing is ignored
  const manual = scan("m1", "window tinting alpharetta", "2026-10-12", "manual", 79), claude = scan("c1", "window tinting alpharetta", "2026-10-14", "claude", 70);
  const bigger = scan("b1", "window tinting alpharetta", "2026-10-20", "manual", 10, { size: 9 }), wider = scan("w1", "window tinting alpharetta", "2026-10-21", "manual", 11, { spacingMiles: 2 });
  // (its first scan ON the schedule ran in November: it counts for October; a keyword never scanned on its schedule does not)
  const nov = scan("n1", "window tinting alpharetta", "2026-11-04", "schedule", 50);
  assert.deepEqual(ids(selectScheduledGrids([manual, claude, bigger, wider, nov], "2026-10", rules)), ["c1"], "the newest one-off on the scheduled grid; the other sizes are ignored");
  assert.deepEqual(ids(selectScheduledGrids([manual, claude], "2026-10", rules)), [], "on the schedule but never scanned on it (added later): left out");
  assert.deepEqual(ids(selectScheduledGrids([manual, claude, scan("d1", "window tinting alpharetta", "2026-12-02", "schedule", 50)], "2026-10", rules)), [], "first scheduled scan two months later: left out");
  assert.deepEqual(ids(selectScheduledGrids([bigger, wider, nov], "2026-10", rules)), [], "only a different grid: the keyword is left out");
  // partial never counts (Precision "ppf alpharetta"); a failed scan neither
  const partial = scan("p1", "ppf alpharetta", "2026-10-22", "schedule", 30, { status: "partial" }), partial2 = scan("p2", "ppf alpharetta", "2026-10-23", "manual", 30, { status: "partial" });
  assert.deepEqual(ids(selectScheduledGrids([partial, partial2], "2026-10", rules)), [], "partial scans leave the keyword out (no empty card)");
  // a keyword not on the schedule is never drawn, even when scanned in the month
  const off = scan("x1", "tint removal near me", "2026-10-22", "manual", 50);
  assert.deepEqual(ids(selectScheduledGrids([off, sched], "2026-10", rules)), ["s1"]);
  // a keyword scanned ON its schedule in the month counts even if taken off the schedule since (Fick's Oct 2026)
  const gone = scan("g1", "ceramic coating near me", "2026-10-22", "schedule", 96);
  assert.deepEqual(ids(selectScheduledGrids([gone, sched], "2026-10", rules)), ["g1", "s1"]);
  // a BrightLocal import never counts when it is the only scan; a RankLens scan stands over it
  const bl = scan("bl1", "window tint near me", "2026-10-25", "brightlocal", 80);
  assert.deepEqual(ids(selectScheduledGrids([bl], "2026-10", rules)), [], "a BrightLocal-only keyword is left out");
  const own = scan("w2", "window tint near me", "2026-10-10", "schedule", 7);
  assert.deepEqual(ids(selectScheduledGrids([bl, own], "2026-10", rules)), ["w2"]);
  // an earlier or later month's scan is not this month's
  assert.deepEqual(ids(selectScheduledGrids([scan("old", "ppf near me", "2026-09-28", "schedule", 20), scan("new", "ppf near me", "2026-11-02", "schedule", 20)], "2026-10", rules)), []);
  // FIX 21's broken-batch exception stays: a scheduled 0% that a same-month one-off found is not trusted
  const zero = scan("z1", "ppf near me", "2026-10-20", "schedule", 0), found = scan("z2", "ppf near me", "2026-10-21", "manual", 40);
  assert.deepEqual(ids(selectScheduledGrids([zero, found], "2026-10", rules)), ["z2"], "broken batch: the rescan stands");
  // ... but a scheduled 0% with no rescan (SoFlo "window tint near me") is shown
  assert.deepEqual(ids(selectScheduledGrids([zero], "2026-10", rules)), ["z1"], "a real 0% still shows");
  ok("scheduled vs one-off, same-size one-off, other size, partial, off-schedule, BrightLocal, broken batch");
}

// --- pickMonthGrids / pickGridPairs / hidden ---
{
  const p = project(["ppf near me", "window tint near me", "ceramic coating alpharetta", "precision auto"]);
  const rules = gridRulesOf(p);
  const scans = [
    scan("a", "ppf near me", "2026-10-20", "schedule", 0, { found: 5 }), // 0% shared by metrics.foundAt != 0 so not "nowhere"
    scan("b", "window tint near me", "2026-10-21", "schedule", 7),
    scan("c", "ceramic coating alpharetta", "2026-10-13", "manual", 1),
    scan("cn", "ceramic coating alpharetta", "2026-11-06", "schedule", 20), // its first scheduled scan: November
    scan("brand", "precision auto", "2026-10-21", "schedule", 90),
    scan("extra", "tint removal near me", "2026-10-21", "manual", 55),
    scan("bl", "ppf alpharetta", "2026-10-21", "brightlocal", 55),
  ];
  assert.deepEqual(ids(pickMonthGrids(scans, "2026-10", [], null, rules)), ["a", "b", "c"], "scheduled keywords (scheduled or same-size one-off), no brand, no off-schedule, no import");
  assert.equal(pickMonthGrids(scans, "2026-10").length, 6, "without rules: the FIX 21 reading is unchanged (every grid of the month)");
  assert.deepEqual(ids(pickGridPairs(scans, "2026-10", [], null, null, rules).map((x) => x.after)), ["a", "b", "c"]);
  assert.deepEqual(ids(pickGridPairs(scans, "2026-10", [], { limit: 2 } as never, null, rules).map((x) => x.after)).length, 2);
  assert.deepEqual(ids(pickGridPairs(scans, "2026-10", [], { exclude: ["window tint near me"] } as never, null, rules).map((x) => x.after)), ["a", "c"], "an exclude-only selection still uses the scheduled default");
  // a saved selection wins exactly as saved (an off-schedule keyword; a keyword with only partial scans is read the FIX 21 way) ...
  const saved = pickGridPairs(scans, "2026-10", [], { include: ["tint removal near me", "ppf near me"] } as never, null, rules);
  assert.deepEqual(saved.map((x) => x.after.id), ["extra", "a"], "include is kept as saved, in order");
  // ... except the shop's own name, which is dropped even from a saved selection
  const withBrand = pickGridPairs(scans, "2026-10", [], { include: ["precision auto", "ppf near me"] } as never, null, rules);
  assert.deepEqual(withBrand.map((x) => x.after.id), ["a"], "brand grid dropped from a saved selection");
  // no scheduled scan in the month: today's fallback stands
  const lone = [scan("l1", "tint removal near me", "2026-10-21", "manual", 50)];
  assert.deepEqual(ids(pickMonthGrids(lone, "2026-10", [], null, rules)), ["l1"], "no scheduled grid scanned: the FIX 21 fallback");
  assert.deepEqual(ids(pickMonthGrids([scan("pb", "precision", "2026-10-21", "manual", 50)], "2026-10", [], null, rules)), [], "the fallback never draws the shop's own name either");
  // a client with no schedule at all
  assert.deepEqual(ids(pickMonthGrids(lone, "2026-10", [], null, gridRulesOf({ name: "X", mapGrid: null }))), ["l1"]);
  // hidden grids: a scheduled 0% proven wrong by a later scan stays hidden (FIX 21), on the scheduled reading
  const nowhere = scan("hz", "ppf near me", "2026-10-20", "schedule", 0), later = scan("hl", "ppf near me", "2026-11-05", "schedule", 40);
  assert.deepEqual(hiddenGridsOf([nowhere, later], "2026-10", [], null, rules).map((h) => h.keyword), ["ppf near me"]);
  const confirm = scan("hc", "ppf near me", "2026-11-05", "schedule", 0);
  assert.deepEqual(hiddenGridsOf([nowhere, confirm], "2026-10", [], null, rules), [], "a 0% confirmed by the next scan is real, shown");
  ok("defaults, no-rules unchanged, saved selection wins, brand dropped from saved, fallback, hidden");
}

// --- the whole read: rows, pictures and numbers are the same grids ---
{
  const rules = gridRulesOf(project(["ppf near me", "window tint near me"]));
  const grid = [scan("a", "ppf near me", "2026-10-20", "schedule", 20), scan("b", "window tint near me", "2026-10-21", "schedule", 40), scan("e", "tint removal near me", "2026-10-21", "manual", 99), scan("br", "precision auto styling", "2026-10-21", "manual", 99)];
  const detail = async (id: string) => ({ scan: grid.find((g) => g.id === id), points: [] });
  void detail;
  const local = await readLocalInput({ grid: async () => ({ scans: grid }) }, { month: "2026-10", rules });
  assert.deepEqual(local.pickedScanIds?.slice().sort(), ["a", "b"]);
  const sec = buildLocalSections(local, "2026-10");
  assert.deepEqual(sec.grid?.rows.map((r) => r.keyword).sort(), ["ppf near me", "window tint near me"], "the table rows are the drawn grids, not every scan");
  const old = buildLocalSections(await readLocalInput({ grid: async () => ({ scans: grid }) }, { month: "2026-10" }), "2026-10");
  assert.equal(old.grid?.rows.length, 4, "no rules: as before");
  ok("rows follow the drawn grids; no rules leaves the old table");
}

// --- the brand test ---
{
  const names = (p: Record<string, unknown>) => gridRulesOf(p as never).names;
  const precision = names({ name: "Precision Auto Styling" });
  for (const k of ["precision auto styling", "Precision Auto Styling near me", "precision auto", "precision"]) assert.ok(brandGrid(k, precision), `${k}: the shop's name`);
  for (const k of ["xpel ppf near me", "ceramic pro alpharetta", "suntek tint near me", "auto styling", "window tinting alpharetta"]) assert.ok(!brandGrid(k, precision), `${k}: not the name`);
  const buffalo = names({ name: "Buffalo Car Care" });
  assert.ok(!brandGrid("car care near me", buffalo) && !brandGrid("ceramic coating buffalo", buffalo) && !brandGrid("car care", buffalo), "a name's generic or city words alone are not the name");
  assert.ok(brandGrid("buffalo car care", buffalo) && brandGrid("buffalo car care reviews", buffalo));
  const tint = names({ name: "Tint Pros Fresno" });
  assert.ok(!brandGrid("tint pros near me", tint) && !brandGrid("window tint fresno", tint), "tint pros alone is generic");
  assert.ok(brandGrid("tint pros fresno", tint));
  const roch = names({ name: "Rochester Car Care" });
  assert.ok(!brandGrid("ceramic coating rochester", roch) && !brandGrid("car care near me", roch));
  assert.ok(!brandGrid("rochester", roch, ["Rochester"]), "a city alone is not the shop's name");
  // aliases count (aiAliases.client), a word-prefix of an alias too
  const alias = names({ name: "Pure Precision", aiAliases: { client: ["Pure Precision Auto Spa"] } });
  assert.ok(brandGrid("pure precision auto spa", alias) && brandGrid("pure precision auto", alias) && !brandGrid("precision", alias));
  ok("brand grids: own name, prefixes, aliases; product brands and generic or city words are not brand");
}

console.log("report_fix23_grids_check: all passed");
