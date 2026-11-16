// FIX 21 (data check of maps, ranks and AI): builder-level tests, one per rule. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_fix21_check.ts
import assert from "node:assert/strict";
import { buildRankings } from "../src/lib/report/rankings.ts";
import { clientZone, dayIn, monthWindow, zoneOfPlace } from "../src/lib/report/clientZone.ts";
import { hiddenGridsOf, pickGridKeywords, pickGridPairs, type ReportGridScan } from "../src/lib/report/local.ts";
import { buildReport, renderReportHtml, type ClientReport } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { printedLines } from "../src/lib/report/consistency.ts";
import type { ReportGridPicture } from "../src/lib/report/gridPicture.ts";
import { phoneReport } from "../src/lib/report/phoneView.ts";
import { positionText } from "../src/lib/report/numericResults.ts";
import { mapReadRows } from "../src/lib/report/mapDefinition.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const ID = { domain: "client.example" };
const pack = (rank: number) => [{ type: "maps", rankGroup: rank, domain: "client.example" }];
const organic = (rank: number | null) => (rank == null ? [] : [{ type: "organic", rankGroup: rank, domain: "client.example" }]);

// --- item 1: the month is the client's own month ---
{
  // the evening of 31 Oct in Florida: 8:30 pm EDT = 00:30 UTC on 1 Nov
  const late = Date.parse("2026-11-01T00:30:00Z"), early = Date.parse("2026-10-20T15:00:00Z");
  const mk = (device: string, at: number, rank: number) => ({ keyword: "ceramic coating", location: "Orlando,Florida,United States", device, checkedAt: at, items: pack(rank) });
  const maps = [mk("mobile", early, 6), mk("mobile", late, 1)];
  const gOrg = [{ keyword: "ceramic coating", location: "Orlando,Florida,United States", device: "mobile", checkedAt: late, items: organic(5) }];
  const utc = buildRankings(gOrg, maps, ID, "2026-10", { selection: { devices: ["mobile"] } })!;
  const fl = buildRankings(gOrg, maps, ID, "2026-10", { zone: "America/New_York", selection: { devices: ["mobile"] } })!;
  assert.equal(utc.keywords[0].map.end, 6, "cut in UTC the 31 Oct evening check is dropped (the old fault)");
  assert.equal(fl.keywords[0].map.end, 1, "cut in the client's own zone the check is October's");
  assert.equal(fl.keywords[0].dates.after, "2026-10-31", "and it is named by its local day");
  assert.equal(fl.zone, "America/New_York");
  // zones and the clock change on 1 Nov 2026
  for (const [zone, startUtc, endUtc] of [["America/New_York", "2026-10-01T04:00:00.000Z", "2026-11-01T03:59:59.999Z"], ["America/Los_Angeles", "2026-10-01T07:00:00.000Z", "2026-11-01T06:59:59.999Z"], ["Pacific/Honolulu", "2026-10-01T10:00:00.000Z", "2026-11-01T09:59:59.999Z"]] as const) {
    const w = monthWindow("2026-10", zone);
    assert.equal(new Date(w.start).toISOString(), startUtc, zone);
    assert.equal(new Date(w.end).toISOString(), endUtc, zone);
  }
  assert.deepEqual(monthWindow("2026-10"), { start: Date.UTC(2026, 9, 1), end: Date.UTC(2026, 10, 1) - 1 }, "no zone: UTC as before");
  assert.equal(dayIn(Date.parse("2026-11-01T04:30:00Z"), "America/New_York"), "2026-11-01", "after the clock change the evening is still the right day");
  // where the zone comes from
  assert.equal(zoneOfPlace("Tacoma,Washington,United States"), "America/Los_Angeles");
  assert.equal(zoneOfPlace("12 Main St, Miami, FL 33101, USA"), "America/New_York");
  assert.equal(zoneOfPlace("Morgantown, West Virginia"), "America/New_York", "west virginia is not virginia");
  assert.deepEqual(clientZone({ ga4: { timeZone: "America/Chicago" }, locations: ["Orlando,Florida,United States"] }), { zone: "America/Chicago", source: "analytics" });
  assert.deepEqual(clientZone({ locations: ["Orlando,Florida,United States", "Tampa,Florida,United States", "Mobile,Alabama,United States"] }), { zone: "America/New_York", source: "tracked searches" });
  assert.deepEqual(clientZone({}), { zone: "America/Los_Angeles", source: "default" });
  // grids: a scan finished the evening of 31 Oct is October's
  const scan = (id: string, keyword: string, finishedAt: number, share = 50): ReportGridScan => ({ id, keyword, size: 7, spacingMiles: 1, startedAt: finishedAt - 60_000, finishedAt, status: "done", metrics: { points: 49, shareTop3: share, avgRank: 5, foundAt: 30 } }) as never;
  const eve = scan("a", "ppf near me", late);
  assert.equal(pickGridKeywords([eve], "2026-10").length, 0, "UTC: dropped");
  assert.equal(pickGridKeywords([eve], "2026-10", [], 4, "America/New_York").length, 1, "the client's October: shown");
  assert.deepEqual(hiddenGridsOf([eve], "2026-10", [], "America/New_York"), []);
  ok("item 1: the month is cut in the client's own zone (map checks and grids of 31 Oct evening stay in October; DST, Honolulu and the default are right)");
}

// --- item 2: report grids ---
{
  const at = (d: string) => Date.parse(`${d}T18:00:00Z`);
  const scan = (id: string, keyword: string, d: string, source: string, share: number): ReportGridScan => ({ id, keyword, size: 7, spacingMiles: 1, startedAt: at(d) - 60_000, finishedAt: at(d), status: "done", source, metrics: { points: 49, shareTop3: share, avgRank: 5, foundAt: 30 } }) as never;
  // no 4-grid cap: all seven keywords are drawn, the main ones first
  const kws = ["ppf near me", "window tint near me", "ceramic coating near me", "car wrap near me", "paint correction near me", "headlight tint near me", "tint removal near me"];
  const scans = kws.map((k, i) => scan(`s${i}`, k, "2026-10-28", "schedule", 10 + i * 10));
  assert.equal(pickGridKeywords(scans, "2026-10", ["tint removal near me"]).length, 7, "every grid of the month");
  assert.equal(pickGridKeywords(scans, "2026-10", [], 4).length, 4, "an explicit max still caps");
  assert.equal(pickGridPairs(scans, "2026-10", [], null).length, 7, "default selection: no cap");
  assert.equal(pickGridPairs(scans, "2026-10", [], { limit: 3 } as never).length, 3, "a report's own limit caps");
  assert.equal(pickGridPairs(scans, "2026-10", [], { include: kws.slice(0, 6) } as never).length, 6, "include of 6 shows 6 (FD)");
  // a scheduled scan and a same-month one-off rescan of one grid: the scheduled scan stands (Huncho)
  const sched = scan("sched", "ppf near me", "2026-10-29", "schedule", 35), oneOff = scan("oneoff", "ppf near me", "2026-10-30", "manual", 65), claude = scan("c", "ppf near me", "2026-10-31", "claude", 70);
  assert.equal(pickGridKeywords([sched, oneOff, claude], "2026-10")[0].id, "sched");
  assert.equal(pickGridKeywords([oneOff, sched, claude], "2026-10")[0].id, "sched", "whatever the order");
  // no scheduled scan that month: the newest, as before
  assert.equal(pickGridKeywords([oneOff, claude], "2026-10")[0].id, "c");
  // a scheduled scan of an EARLIER month does not beat this month's one-off
  const old = scan("old", "ppf near me", "2026-09-29", "schedule", 20);
  assert.equal(pickGridKeywords([old, oneOff], "2026-10")[0].id, "oneoff");
  // a BrightLocal import is never preferred over or hidden behind a scheduled scan of its own
  const bl = scan("bl", "ppf near me", "2026-10-25", "brightlocal", 80);
  assert.equal(pickGridKeywords([bl, sched], "2026-10")[0].id, "sched", "the newer scheduled scan");
  // the page: every grid is drawn, an imported grid says where it came from, and the legend names the depth
  const cells = (n: number, size: number) => Array.from({ length: size }, (_, r) => Array.from({ length: size }, (_, c) => (r * size + c < n ? 2 : null)));
  const pic = (keyword: string, size: number, source?: string, depth?: number): ReportGridPicture => ({ keyword, before: null, now: { day: "2026-10-28", size, spacingMiles: 2, spots: size * size, shareTop3: 50, foundAt: 80, cells: cells(size * size / 2, size), ...(source ? { source } : {}), ...(depth ? { depth } : {}) } });
  const r = buildReport(monthlyInput());
  r.local!.grid!.month = "2026-10";
  r.local!.grid!.pictures = [pic("a one", 7), pic("b two", 7), pic("c three", 7), pic("d four", 7), pic("e five", 11, "brightlocal"), pic("f six", 7)];
  const lines = printedLines(renderReportHtml(r));
  for (const k of ["a one", "b two", "c three", "d four", "e five", "f six"]) assert.ok(lines.includes(k), `${k} is drawn`);
  assert.ok(lines.some((l) => /^BrightLocal · 11×11 · 2 mi$/.test(l) || /BrightLocal · 11×11 · 2 mi/.test(l)), JSON.stringify(lines.filter((l) => /BrightLocal|Top 3:/.test(l))));
  assert.ok(lines.some((l) => /not in top 20$/.test(l) && /^Colors:/.test(l)), "the legend says not in top 20");
  assert.ok(!lines.some((l) => /^Colors:.*not yet/.test(l)), "never 'not yet' for a spot that was checked");
  r.local!.grid!.pictures = [pic("deep", 7, undefined, 100)];
  assert.ok(printedLines(renderReportHtml(r)).some((l) => /^Colors:.*not in top 100$/.test(l)), "a top-100 scan says top 100");
  ok("item 3: the legend says not in top 20 (100 for a deeper scan), never 'not yet'");
  ok("item 2: no default grid cap; an explicit limit/include still decides; the scheduled scan beats a same-month one-off; BrightLocal is not mistaken for either");
}

// --- item 4: phone first; a set-aside or broken phone check hands its day to the same day's computer check ---
{
  const d = (day: string, h = 16) => Date.parse(`${day}T${h}:00:00Z`);
  const chk = (device: string, at: number, rank: number | null, extra: Record<string, unknown> = {}) => ({ keyword: "ppf near me", location: "Buffalo,New York,United States", device, checkedAt: at, items: organic(rank), ...extra });
  const go = (cs: ReturnType<typeof chk>[]) => buildRankings(cs, [], ID, "2026-10", { selection: { devices: ["mobile"] } })!.keywords[0];
  // the phone check broke (set aside), the computer check minutes apart is clean: the computer's #1 shows
  const broken = go([chk("mobile", d("2026-10-29"), null, { asideAt: d("2026-11-03") }), chk("desktop", d("2026-10-29", 17), 1)]);
  assert.equal(broken.google.end, 1, "the same day's computer check stands in for the set-aside phone check");
  // a phone check that is fine is read as before; the computer check beside it is not used
  const fine = go([chk("mobile", d("2026-10-29"), 4), chk("desktop", d("2026-10-29", 17), 1)]);
  assert.equal(fine.google.end, 4, "phone first");
  // a set-aside phone check with no computer check that day: not read (no false 'Not in top 20')
  const none = buildRankings([chk("mobile", d("2026-10-29"), null, { asideAt: 1 })], [], ID, "2026-10", { selection: { devices: ["mobile"] } });
  assert.ok(!none || none.keywords.length === 0, "a set-aside check is never read");
  // a phone check on another day does not borrow a computer check from a day with a good phone check
  const two = go([chk("mobile", d("2026-10-27"), 6), chk("mobile", d("2026-10-29"), 3), chk("desktop", d("2026-10-30"), 1)]);
  assert.equal(two.google.end, 3, "the computer check of a day with no broken phone check is not mixed in");
  // a failed phone check (status) hands its day over the same way
  const failed = go([chk("mobile", d("2026-10-29"), null, { status: "failed" }), chk("desktop", d("2026-10-29", 17), 2)]);
  assert.equal(failed.google.end, 2);
  // a search with no phone check at all still falls back to the computer (as since 2026-11-13)
  assert.equal(go([chk("desktop", d("2026-10-29"), 5)]).google.end, 5);
  // selection.rankings.devices works: a report that names the computer is not turned back into phone rows
  {
    const cs = [chk("desktop", d("2026-10-29"), 5)];
    const desk = buildRankings(cs, [], ID, "2026-10", { selection: { devices: ["desktop"] } })!;
    const base = buildReport(monthlyInput());
    const named = { ...base, rankings: desk, custom: { ...(base.custom ?? { order: [], notes: {}, charts: { donut: true, bars: true } }), selection: { rankings: { devices: ["desktop"] } } } } as ClientReport;
    assert.equal(phoneReport(named).rankings?.keywords.length, 1, "the computer rows stay");
    const unnamed = { ...named, custom: { ...named.custom!, selection: {} } } as ClientReport;
    assert.equal(phoneReport(unnamed).rankings, null, "no choice: desktop-only rows are never shown as phone rows");
  }
  ok("item 4: set-aside checks are never read; a broken phone check hands its day to the computer check; phone first otherwise");
}

// --- item 5: a thin map answer is "no usable map reading", not "Not in top 100" ---
{
  const at = Date.parse("2026-10-29T16:00:00Z");
  const others = (n: number) => Array.from({ length: n }, (_, i) => ({ type: "maps", rankGroup: i + 1, domain: `rival${i}.example` }));
  const mk = (keyword: string, items: object[]) => ({ keyword, location: "Fresno,California,United States", device: "mobile", checkedAt: at, depth: 100, items });
  const org = (keyword: string) => ({ keyword, location: "Fresno,California,United States", device: "mobile", checkedAt: at, items: organic(3) });
  const rk = buildRankings([org("ppf fresno"), org("tint fresno")], [mk("ppf fresno", others(1)), mk("tint fresno", others(30))], ID, "2026-10", { selection: { devices: ["mobile"] } })!;
  const thin = rk.keywords.find((k) => k.keyword === "ppf fresno")!, wide = rk.keywords.find((k) => k.keyword === "tint fresno")!;
  assert.equal(positionText(thin.map.end, thin.measurements?.map, thin.mapRead !== false), "No usable map reading");
  assert.equal(positionText(wide.map.end, wide.measurements?.map, wide.mapRead !== false), "Not in top 100", "a real map with the shop missing is still a real 'not found'");
  assert.equal(thin.mapRead, false);
  assert.deepEqual(mapReadRows(rk).map((k) => k.keyword), ["tint fresno"], "the thin answer is not counted in the map top 3 denominator");
  // the shop IS in a thin answer: that is a rank
  const found = buildRankings([org("a b")], [mk("a b", [{ type: "maps", rankGroup: 1, domain: "client.example" }])], ID, "2026-10", { selection: { devices: ["mobile"] } })!.keywords[0];
  assert.equal(positionText(found.map.end, found.measurements?.map, found.mapRead !== false), "#1");
  ok("item 5: a map that listed too few businesses reads 'No usable map reading' and is out of the map denominators");
}

console.log("report_fix21_check: all passed");
void pickGridPairs;
