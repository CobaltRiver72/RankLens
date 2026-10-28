// Comparing two map grid scans and the trend (src/lib/grid/compare.ts): a different grid is refused (never drawn point by point), the default pair,
// every point's move, the four numbers, who gained and lost, the trend series (RankLens and imports apart), and the Change Log's set-aside entries.
// Pure data; nothing is called or spent.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/grid_compare_check.ts
import assert from "node:assert/strict";
import { comparableWith, comparePicker, compareGrids, competitorChanges, defaultPair, gainedAndLost, gridDifferences, moveCounts, numberChanges, ownKeyOf, pointMoves, trendSeries, type CompareScan } from "../src/lib/grid/compare.ts";
import { clientMetrics, rankIn, type ScanPoint } from "../src/lib/grid/metrics.ts";
import { fitPadding, shouldFit } from "../src/lib/ui/mapFit.ts";
import { entriesFromScanAsides, entriesFromScanDeletes, entriesFromScans } from "../src/lib/changelog/merge.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const HOME = { lat: 26.1421, lng: -81.7948 };
const D = 86_400_000;
const T0 = Date.parse("2026-10-01T12:00:00Z");

const scan = (id: string, day: number, o: Partial<CompareScan> & { zoom?: number } = {}): CompareScan & { zoom: number; metrics?: ReturnType<typeof clientMetrics> } => ({ id, startedAt: T0 + day * D, status: "done", center: HOME, size: 3, spacingMiles: 1, zoom: 12, device: "desktop", source: "manual", ...o });
const pt = (row: number, col: number, rank: number | null, top: string[] = [], suspect?: string): ScanPoint => ({ row, col, lat: HOME.lat + row / 100, lng: HOME.lng + col / 100, rank, top, ...(suspect ? { suspect } : {}) });
/** A 3×3 scan from nine ranks (row by row); the client is "me", rivals "r1" and "r2" fill ranks around it. */
const grid = (ranks: (number | null)[], rival?: (i: number) => number | null): ScanPoint[] =>
  ranks.map((r, i) => {
    const top = ["", "", "", "", "", ""];
    if (r != null) top[r - 1] = "me";
    const rv = rival?.(i);
    if (rv != null && top[rv - 1] === "") top[rv - 1] = "r1";
    const other = top.findIndex((x) => x === "");
    if (other >= 0) top[other] = "r2";
    return pt(Math.floor(i / 3), i % 3, r, top);
  });

// --- the same grid, and the ways grids differ ------------------------------------------------------------------------------------------
{
  const a = scan("a", 0);
  assert.deepEqual(compareGrids(a, scan("b", 5)), { ok: true });
  for (const [what, other, word] of [
    ["size", scan("b", 5, { size: 5 }), /3×3 against 5×5/],
    ["spacing", scan("b", 5, { spacingMiles: 2 }), /1 mi against 2 mi/],
    ["zoom", scan("b", 5, { zoom: 10 }), /zoom 12 against zoom 10/],
    ["device", scan("b", 5, { device: "mobile" }), /desktop against mobile/],
    ["centre", scan("b", 5, { center: { lat: HOME.lat + 0.01, lng: HOME.lng } }), /different spot/],
    ["source", scan("b", 5, { source: "brightlocal", imported: true }), /a RankLens scan, the other BrightLocal/],
  ] as const) {
    const v = compareGrids(a, other);
    assert.equal(v.ok, false, `${what}: refused`);
    if (!v.ok) {
      assert.match(v.reason, /^Different grid/);
      assert.match(v.reason, /compare the trend only/);
      assert.match(v.reason, word);
    }
  }
  assert.deepEqual(gridDifferences(a, scan("b", 1)), []);
  assert.equal(compareGrids(a, a).ok, false, "a scan against itself");
  assert.equal(compareGrids(a, { ...scan("b", 5), setAside: { at: 1 } }).ok, false, "a set-aside scan is not compared");
  // An import is compared with imports of the same grid only.
  const i1 = scan("i1", 0, { source: "brightlocal", imported: true, size: 9, spacingMiles: 2, zoom: 0 });
  assert.equal(compareGrids(i1, scan("i2", 9, { source: "brightlocal", imported: true, size: 9, spacingMiles: 2, zoom: 0 })).ok, true);
  assert.equal(compareGrids(i1, scan("i3", 9, { source: "brightlocal", imported: true, size: 9, spacingMiles: 1, zoom: 0 })).ok, false);
  ok("compare refuses a different size, spacing, zoom, device, centre or source family, and says why and 'compare the trend only'; an import only with its own grid");
}

// --- the default pair ------------------------------------------------------------------------------------------------------------------
{
  const list = [scan("old", 0), scan("mid", 5, { size: 5 }), scan("new", 10), scan("aside", 8, { setAside: { at: 1 } } as never), scan("run", 12, { status: "running" })];
  const p = defaultPair(list)!;
  assert.deepEqual([p.a.id, p.b.id], ["old", "new"], "the newest finished scan against the newest earlier one of the same grid; a set-aside and a running scan are ignored");
  assert.deepEqual(comparableWith(list, list[2]).map((s) => s.id), ["old"]);
  assert.equal(defaultPair([scan("x", 0), scan("y", 3, { size: 7 })]), null, "no pair when the grids differ");
  assert.equal(defaultPair([scan("x", 0)]), null);
  // The newest has no partner of its grid but an older pair exists: that pair.
  const p2 = defaultPair([scan("a1", 0), scan("a2", 4), scan("odd", 9, { zoom: 10 })])!;
  assert.deepEqual([p2.a.id, p2.b.id], ["a1", "a2"]);
  ok("the default pair is the newest scan against the one before it on the same grid; set-aside and running scans are never offered");
}

// --- the change map ----------------------------------------------------------------------------------------------------------------------
{
  const A = grid([7, 3, null, 5, 5, 12, null, 2, 1]);
  const B = grid([2, 3, 4, null, 5, 18, null, null, 1]);
  const moves = pointMoves(A, B);
  assert.equal(moves.length, 9);
  const m = (i: number) => moves[i];
  assert.deepEqual([m(0).kind, m(0).places, m(0).label], ["up", 5, "#7 → #2"]);
  assert.deepEqual([m(1).kind, m(1).places], ["same", 0]);
  assert.deepEqual([m(2).kind, m(2).label], ["new", "not found → #4"], "found only in B");
  assert.deepEqual([m(3).kind, m(3).label], ["lost", "#5 → not found"], "found only in A");
  assert.deepEqual([m(5).kind, m(5).places], ["down", -6]);
  assert.equal(m(6).kind, "same", "not found in either is grey, not a move");
  assert.equal(m(6).places, null);
  assert.equal(m(7).kind, "lost");
  assert.deepEqual(moveCounts(moves), { up: 1, down: 1, same: 4, new: 1, lost: 2, none: 0 }, "1 up, 1 down, 4 same (one of them not found in either), 1 new, 2 lost");
  // A failed or thin point in either scan is left out, not read as a move.
  const A2 = A.map((p, i) => (i === 4 ? { ...p, suspect: "the check failed" } : p));
  const B2 = B.map((p, i) => (i === 8 ? { ...p, suspect: "thin answer" } : p));
  const left = pointMoves(A2, B2);
  assert.equal(left[4].kind, "none");
  assert.match(left[4].label, /Left out of the comparison: A: the check failed/);
  assert.equal(left[8].kind, "none");
  assert.match(left[8].why!, /B: thin answer/);
  assert.equal(moveCounts(left).none, 2);
  // A point that exists in only one scan is left out too.
  assert.equal(pointMoves(A.slice(0, 8), B)[8].kind, "none");
  // Matched by row and column, not by position in the list.
  assert.equal(pointMoves([...A].reverse(), B)[0].before, 7);
  ok("change map maths: up / down / same / new / lost, '#7 → #2', failed and missing points left out, matched by row and column");
}

// --- the numbers -------------------------------------------------------------------------------------------------------------------------
{
  const A = grid([7, 3, null, 5, 5, 12, null, 2, 1]);
  const B = grid([2, 3, 4, null, 5, 18, null, null, 1]);
  const n = numberChanges(A, B);
  assert.deepEqual(n.a, clientMetrics(A));
  assert.deepEqual(n.b, clientMetrics(B));
  // A: found 7 of 9 (7,3,5,5,12,2,1): avg 35/7 = 5; total = (35 + 2×21)/9 = 8.6; top3 = 3,2,1 = 3 of 9 = 33%; found 78%
  assert.deepEqual([n.a.avgRank, n.a.avgTotalRank, n.a.shareTop3, n.a.foundAt], [5, 8.6, 33, 78]);
  // B: found 6 of 9 (2,3,4,5,18,1): avg 33/6 = 5.5; total = (33 + 3×21)/9 = 10.7; top3 = 2,3,1 = 3 of 9 = 33%; found 67%
  assert.deepEqual([n.b.avgRank, n.b.avgTotalRank, n.b.shareTop3, n.b.foundAt], [5.5, 10.7, 33, 67]);
  assert.deepEqual(n.delta, { avgRank: 0.5, avgTotalRank: 2.1, shareTop3: 0, foundAt: -11 });
  assert.equal(numberChanges([], B).delta, null, "nothing to compare against");
  ok("the four numbers for A and B, and B − A");
}

// --- who gained, who lost ------------------------------------------------------------------------------------------------------------------
{
  // Rival r1 is #1 at the three east points in A and nowhere in B; the client moves up everywhere.
  const A = grid([4, 4, 4, 4, 4, 4, 4, 4, 4], (i) => (i % 3 === 2 ? 1 : null));
  const B = grid([2, 2, 2, 2, 2, 2, 2, 2, 2], () => null);
  const businesses = { me: { title: "Me Detailing" }, r1: { title: "Rival One" }, r2: { title: "Rival Two" } };
  const w = competitorChanges({ points: A, businesses }, { points: B, businesses });
  assert.deepEqual([w.mode, w.better, w.unit], ["points", "higher", "share of the top 3"]);
  const by = Object.fromEntries(w.rows.map((r) => [r.you ? "you" : r.name, r]));
  assert.deepEqual([by["Rival One"].a, by["Rival One"].b, by["Rival One"].delta], [33, 0, -33], "Rival One held the top 3 at 3 of 9 points, then none");
  assert.deepEqual([by.you.a, by.you.b, by.you.delta], [0, 100, 100]);
  assert.ok(w.rows.filter((r) => r.you).length === 1 && ownKeyOf(B) === "me");
  assert.equal(w.rows[0].you, true, "the biggest mover is first");
  const g = gainedAndLost(w);
  assert.ok(g.gained.some((r) => r.you) && g.lost.some((r) => r.name === "Rival One"));
  assert.ok(!g.gained.some((r) => r.name === "Rival One"));
  // An imported scan has no businesses per point: the tool's printed average rank, matched by name (lower is better).
  const t = competitorChanges({ points: [], imported: true, leaders: [{ name: "Rival One", avgRank: 3 }, { name: "Only A", avgRank: 4 }] }, { points: [], imported: true, leaders: [{ name: "RIVAL ONE ", avgRank: 2.2 }, { name: "Only B", avgRank: 6 }] });
  assert.deepEqual([t.mode, t.better], ["tool", "lower"]);
  const one = t.rows.find((r) => r.name.trim().toLowerCase() === "rival one")!;
  assert.deepEqual([one.a, one.b, one.delta], [3, 2.2, -0.8]);
  assert.equal(t.rows.find((r) => r.name === "Only A")!.delta, null, "absent from one scan: no change to state");
  assert.equal(gainedAndLost(t).gained[0].name.trim().toLowerCase(), "rival one", "a lower average rank is a gain");
  ok("who gained / lost: share of the top 3 per business A vs B, the client as one row; an import compares the tool's average rank by name");
}

// --- the trend ---------------------------------------------------------------------------------------------------------------------------
{
  const mk = (id: string, day: number, share: number, avg: number, o: Partial<CompareScan> & { baseline?: boolean } = {}) => ({ ...scan(id, day, o), baseline: o.baseline, metrics: { points: 9, avgRank: avg, avgTotalRank: avg + 1, shareTop3: share, foundAt: 80 } });
  const list = [
    mk("s3", 20, 55, 3.1),
    mk("s1", 0, 30, 6.2, { baseline: true }),
    mk("s2", 10, 40, 5, { size: 5 }), // the grid changed here
    mk("imp", 5, 20, 7, { source: "brightlocal", imported: true, size: 9, spacingMiles: 2 }),
    mk("gone", 12, 90, 1, { setAside: { at: 1 } } as never),
    { ...mk("run", 21, 99, 1), status: "running" },
    { ...mk("nothing", 22, 0, 0), metrics: { points: 0, avgRank: null, avgTotalRank: null, shareTop3: null, foundAt: null } },
  ];
  const s = trendSeries(list, "shareTop3");
  assert.deepEqual(s.own.map((p) => [p.id, p.value]), [["s1", 30], ["s2", 40], ["s3", 55]], "oldest first, RankLens's own scans only in this line");
  assert.deepEqual(s.imported.map((p) => [p.id, p.value]), [["imp", 20]], "an import is its own series");
  assert.deepEqual(s.own.map((p) => p.gridChanged), [false, true, true], "the grid changed at s2 and again at s3 (back to 3×3)");
  assert.equal(s.gridChanges, 2);
  assert.equal(s.own[0].baseline, true);
  assert.ok(![...s.own, ...s.imported].some((p) => ["gone", "run", "nothing"].includes(p.id)), "a scan set aside, a running one and one with no usable points are not charted");
  assert.deepEqual(trendSeries(list, "avgRank").own.map((p) => p.value), [6.2, 5, 3.1]);
  assert.deepEqual(trendSeries(list, "foundAt").own.map((p) => p.value), [80, 80, 80]);
  assert.match(s.own[0].grid, /^3×3 · 1 mi · zoom 12$/);
  assert.match(s.imported[0].grid, /^9×9 · 2 mi$/);
  ok("trend: avg rank, share of top 3 and found-at across every scan; RankLens and imports as separate series; grid changes noted; set-aside, running and empty scans left out");
}

// --- the Change Log ----------------------------------------------------------------------------------------------------------------------
{
  const e = entriesFromScanAsides([
    { scanId: "gs_1", keyword: "ppf naples", at: T0, aside: true, reason: "wrong grid", by: "you" },
    { scanId: "gs_1", keyword: "ppf naples", at: T0 + D, aside: false, reason: null, by: "claude" },
  ]);
  assert.deepEqual(e.map((x) => [x.title, x.who, x.kind]), [["Set aside a map grid scan: ppf naples", "you", "checks"], ["Brought back a map grid scan: ppf naples", "claude", "checks"]]);
  assert.match(e[0].detail!, /Why: wrong grid/);
  assert.notEqual(e[0].id, e[1].id);
  const marked = entriesFromScans([{ id: "gs_1", keyword: "ppf naples", startedAt: T0, status: "done", source: "manual", size: 7, setAside: { at: T0 + 1 } }]);
  assert.match(marked[0].detail!, /set aside: kept, left out of the numbers/);
  ok("the Change Log: a set-aside and a bring-back are entries (who, why); the scan stays listed, marked");
}
// --- the "Compare with" picker (the bug: the field vanished when the newest scan was another grid, and the cards measured the wrong scan) ---------
{
  const shown = scan("new", 20, { size: 9, spacingMiles: 2 });
  const list = [scan("a", 0), scan("b", 5), scan("imp", 8, { source: "brightlocal", imported: true, size: 9, spacingMiles: 2, zoom: 0 }), scan("c", 10, { size: 9, spacingMiles: 2 }), scan("aside", 12, { size: 9, spacingMiles: 2, setAside: { at: 1 } } as never), shown];
  const p = comparePicker(list, shown);
  assert.deepEqual(p.comparable.map((s) => s.id), ["c"], "only earlier scans of the SAME grid are offered (newest first), never one set aside");
  assert.deepEqual(p.different.map((d) => d.scan.id), ["imp", "b", "a"], "the others are listed as a different grid, with why");
  assert.match(p.different[0].why, /a RankLens scan, the other BrightLocal|BrightLocal/);
  assert.match(p.different.find((d) => d.scan.id === "a")!.why, /3×3 against 9×9 points/);
  assert.deepEqual(comparePicker(list, null), { comparable: [], different: [] });
  assert.deepEqual(comparePicker([scan("only", 0)], scan("only", 0)), { comparable: [], different: [] });
  // The cards now measure against the scan picked (not "the scan before"): the change is B − A of THAT pair.
  const A = grid([7, 3, null, 5, 5, 12, null, 2, 1]);
  const B = grid([2, 3, 4, null, 5, 18, null, null, 1]);
  assert.deepEqual(numberChanges(A, B).delta, { avgRank: 0.5, avgTotalRank: 2.1, shareTop3: 0, foundAt: -11 });
  // A competitor's moves between two scans of one grid (the map's Compare with while a business is shown).
  const bizA = grid([1, 1, 1, 1, 1, 1, 1, 1, 1], (i) => (i < 3 ? 2 : null));
  const bizB = grid([1, 1, 1, 1, 1, 1, 1, 1, 1], (i) => (i < 3 ? 3 : i === 8 ? 2 : null));
  const key = (p: ScanPoint) => rankIn(p.top, "r1");
  const mv = pointMoves(bizA, bizB, { a: key, b: key });
  assert.deepEqual([mv[0].kind, mv[0].label, mv[8].kind, mv[8].label, mv[4].kind], ["down", "#2 → #3", "new", "not found → #2", "same"]);
  ok("Compare with: only the same grid is offered (newest first, never a set-aside scan); a different grid is listed with why; a business's moves are drawn like yours");
}

// --- the map opens on the whole grid ---------------------------------------------------------------------------------------------------------
{
  const none = { key: undefined, n: 0 };
  assert.equal(shouldFit(none, "scan-1", 50), true, "first draw with pins: fit (the map is built after the pins arrive, so this was missed)");
  assert.equal(shouldFit({ key: "scan-1", n: 50 }, "scan-1", 50), false, "same scan, pins redrawn (a competitor picked): the view stays where it is");
  assert.equal(shouldFit({ key: "scan-1", n: 50 }, "scan-2", 50), true, "another scan or keyword: fit again");
  assert.equal(shouldFit({ key: "scan-1", n: 50 }, "scan-1|b", 60), true, "the businesses switched on: fit again to include them");
  assert.equal(shouldFit(none, "scan-1", 1), false, "one pin is not a grid");
  assert.equal(shouldFit(none, "scan-1", 0), false);
  assert.equal(shouldFit(none, undefined, 50), false, "a map with no fit key (the shop's pin) is left alone");
  assert.equal(shouldFit({ key: "scan-1", n: 0 }, "scan-1", 25), true, "a map that has never been fitted is fitted even with the same key");
  assert.equal(fitPadding([36, 36]), 32, "room for the biggest dot: half its width and a margin");
  assert.equal(fitPadding([20, undefined]), 24);
  assert.equal(fitPadding([]), 24);
  ok("fit-bounds: fits on the first draw, on a new scan or keyword and when businesses appear; never moves a view the person set");
}

// --- deleted scans in the Change Log ---------------------------------------------------------------------------------------------------------
{
  const e = entriesFromScanDeletes([{ scanId: "gs_1", keyword: "ppf naples", at: T0 + 3 * D, by: "you", summary: { startedAt: T0, source: "manual", size: 7, spacingMiles: 1, zoom: 12, points: 49, avgRank: 3.4, shareTop3: 41.2, foundAt: 90, baseline: true } }]);
  assert.equal(e.length, 1);
  assert.equal(e[0].title, "Deleted a map grid scan: ppf naples");
  assert.equal(e[0].who, "you");
  assert.equal(e[0].at, T0 + 3 * D);
  assert.match(e[0].detail!, /the \d{4}-\d{2}-\d{2} scan, 7×7 · 1 mi · zoom 12, it was the baseline\. It had: average rank 3\.4, in the top 3 at 41% of the points, found at 90%\. Deleted for good/);
  const i = entriesFromScanDeletes([{ scanId: "gi_x", keyword: "ppf", at: T0, by: "you", summary: { startedAt: T0, source: "brightlocal", imported: true, size: 9, spacingMiles: 2 } }]);
  assert.match(i[0].title, /Deleted an imported map grid scan/);
  assert.ok(!/zoom/.test(i[0].detail!), "an import has no zoom");
  ok("the Change Log line for a deleted scan: who, when, which scan and its numbers");
}
console.log("grid_compare_check: ok");
