// FIX 21 (data check of maps, ranks and AI): builder-level tests, one per rule. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_fix21_check.ts
import assert from "node:assert/strict";
import { buildRankings } from "../src/lib/report/rankings.ts";
import { clientZone, dayIn, monthWindow, zoneOfPlace } from "../src/lib/report/clientZone.ts";
import { hiddenGridsOf, pickGridKeywords, pickGridPairs, pickMonthGrids, readLocalInput, type ReportGridScan } from "../src/lib/report/local.ts";
import { buildReport, renderReportHtml, type ClientReport } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { consistencyFindings, printedLines } from "../src/lib/report/consistency.ts";
import type { ReportGridPicture } from "../src/lib/report/gridPicture.ts";
import { phoneReport } from "../src/lib/report/phoneView.ts";
import { aiReportPart, chooseCycles } from "../src/lib/ai/report.ts";
import { rowSearchLabels } from "../src/lib/report/numericResults.ts";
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
  // the default draws the grids scanned IN the month; a keyword last scanned in an older month is not drawn as this month's
  const staleScan = scan("stale", "old keyword", "2026-08-12", "schedule", 30);
  assert.deepEqual(pickMonthGrids([...scans, staleScan], "2026-10").map((x) => x.id).sort(), scans.map((x) => x.id).sort());
  assert.ok(!pickGridPairs([...scans, staleScan], "2026-10", [], null).some((x) => x.after.id === "stale"));
  assert.ok(pickGridPairs([...scans, staleScan], "2026-10", [], { include: ["old keyword"] } as never).some((x) => x.after.id === "stale"), "an explicit include may still name it");
  assert.equal(pickMonthGrids([staleScan], "2026-10").length, 1, "a client with no scan in the month keeps the old reading");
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
  assert.ok(lines.some((l) => /^(?:After|Starting point|First scan) · .* · BrightLocal · 11×11 · 2 mi/.test(l)), JSON.stringify(lines.filter((l) => /BrightLocal|Top 3:/.test(l))));
  assert.ok(lines.some((l) => /not in top 20$/.test(l) && /^Colors:/.test(l)), "the legend says not in top 20");
  assert.ok(!lines.some((l) => /^Colors:.*not yet/.test(l)), "never 'not yet' for a spot that was checked");
  r.local!.grid!.pictures = [pic("deep", 7, undefined, 100)];
  assert.ok(printedLines(renderReportHtml(r)).some((l) => /^Colors:.*not in top 100$/.test(l)), "a top-100 scan says top 100");
  // the gate: a grid scanned this month and not drawn; a legend that says "not yet"; an import that is not labelled
  const row = (keyword: string) => ({ keyword, scannedOn: "2026-10-28", spots: 49, gridText: "7 × 7 spots, 1 mile apart", shareTop3: 40, shareTop3Before: null, beforeOn: null, avgRank: 5, foundAt: 80 });
  const g = buildReport(monthlyInput());
  g.local!.grid!.month = "2026-10";
  g.local!.zone = "America/New_York";
  g.local!.grid!.rows = [row("a one"), row("b two"), row("c three")] as never;
  g.local!.grid!.pictures = [pic("a one", 7), pic("b two", 7)];
  const f = consistencyFindings(g, renderReportHtml(g)).filter((x) => /not drawn/.test(x.what));
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.match(f[0].what, /c three/);
  g.local!.grid!.pictures = [pic("a one", 7), pic("b two", 7), pic("c three", 7)];
  assert.deepEqual(consistencyFindings(g, renderReportHtml(g)).filter((x) => /not drawn/.test(x.what)), [], "every grid drawn: no finding");
  const narrowed = { ...g, custom: { ...(g.custom ?? { order: [], notes: {}, charts: { donut: true, bars: true } }), selection: { mapGrid: { include: ["a one", "b two"] } } } } as ClientReport;
  narrowed.local = { ...g.local!, grid: { ...g.local!.grid!, pictures: [pic("a one", 7), pic("b two", 7)] } };
  assert.deepEqual(consistencyFindings(narrowed, renderReportHtml(narrowed)).filter((x) => /not drawn/.test(x.what)), [], "the report's own choice of grids is respected");
  const notYet = renderReportHtml(g).replace("not in top 20", "not yet");
  assert.ok(consistencyFindings(g, notYet).some((x) => /legend says "not yet"/.test(x.what)));
  ok("item 3: the legend says not in top 20 (100 for a deeper scan), never 'not yet'");
  // the "before" of a grid is the scheduled scan of the month before, not the one-off rescan the server calls "previous"
  {
    const mk = (id: string, d: string, source: string, found = 30, previousId?: string) => ({ id, keyword: "ppf near me", size: 3, spacingMiles: 1, startedAt: at(d) - 60_000, finishedAt: at(d), status: "done", source, ...(previousId ? { previousId } : {}), metrics: { points: 9, shareTop3: 40, avgRank: 5, foundAt: found } });
    const all = [mk("sep1", "2026-09-29", "schedule"), mk("sep2", "2026-09-30", "manual", 30, "sep1"), mk("oct1", "2026-10-29", "schedule", 30, "sep2")];
    const detail = (id: string) => { const x = all.find((y) => y.id === id)!; return { scan: { keyword: x.keyword, size: 3, spacingMiles: 1, startedAt: x.startedAt, finishedAt: x.finishedAt, source: undefined }, metrics: { points: 9, shareTop3: 40, foundAt: 30 }, points: Array.from({ length: 9 }, (_, i) => ({ row: Math.floor(i / 3), col: i % 3, rank: 2 })) }; };
    const local = await readLocalInput({ grid: async () => ({ scans: all }), gridScan: async (id: string) => detail(id) }, { month: "2026-10" });
    assert.equal(local.gridPictures?.length, 1);
    assert.equal(local.gridPictures![0].now.day, "2026-10-29");
    assert.equal(local.gridPictures![0].before?.day, "2026-09-29", "the scheduled scan of September, not the one-off rescan of 30 Sep");
    // a scheduled scan that found the shop nowhere while the same month's rescan found it: the rescan stands
    const broken = { ...mk("b1", "2026-10-28", "schedule", 0), metrics: { points: 9, shareTop3: 0, avgRank: null, foundAt: 0 } }, found = mk("b2", "2026-10-29", "manual", 80);
    assert.equal(pickGridKeywords([broken as never, found as never], "2026-10")[0].id, "b2");
  }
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
  assert.ok(none && none.keywords.length === 1 && none.keywords[0].google.end == null && none.keywords[0].measurements?.google.state !== "measured", "a set-aside check is never read: the row has no rank");
  // a phone check on another day does not borrow a computer check from a day with a good phone check
  const two = go([chk("mobile", d("2026-10-27"), 6), chk("mobile", d("2026-10-29"), 3), chk("desktop", d("2026-10-30"), 1)]);
  assert.equal(two.google.end, 3, "the computer check of a day with no broken phone check is not mixed in");
  // a failed phone check (status) hands its day over the same way
  const failed = go([chk("mobile", d("2026-10-29"), null, { status: "failed" }), chk("desktop", d("2026-10-29", 17), 2)]);
  assert.equal(failed.google.end, 2);
  // a good phone MAP check the same day does not stop the set-aside phone GOOGLE check handing its day to the computer check (Buffalo: map #1 and the Google check broken)
  const withMap = buildRankings([chk("mobile", d("2026-10-29"), null, { asideAt: d("2026-11-03") }), chk("desktop", d("2026-10-29", 17), 1)], [{ keyword: "ppf near me", location: "Buffalo,New York,United States", device: "mobile", checkedAt: d("2026-10-29"), items: pack(2) }], ID, "2026-10", { selection: { devices: ["mobile"] } })!.keywords[0];
  assert.equal(withMap.google.end, 1, "the computer check stands in even though the phone map check is good");
  assert.equal(withMap.map.end, 2);
  // a key whose only phone checks are set aside is read from its computer checks on every day
  const onlyAside = go([chk("mobile", d("2026-10-20"), null, { asideAt: 1 }), chk("desktop", d("2026-10-27"), 7)]);
  assert.equal(onlyAside.google.end, 7);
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
  // the page and the gate: the thin row prints "No usable map reading" and nothing is flagged
  {
    const base = buildReport(monthlyInput());
    const thinRank = { ...base, rankings: { ...rk, primaryDevice: "mobile" as const } } as ClientReport;
    const html = renderReportHtml(thinRank);
    const lines = printedLines(html);
    assert.ok(lines.includes("No usable map reading"), JSON.stringify(lines.filter((l) => /Not in top|ppf fresno|map reading/i.test(l))));
    assert.ok(!lines.some((l, i) => l === "ppf fresno" && /Not in top 100/.test(lines[i + 2] ?? "")), "the thin search is not 'Not in top 100'");
    const f = consistencyFindings(thinRank, html).filter((x) => /map reading|ppf fresno/i.test(x.what));
    assert.deepEqual(f, [], JSON.stringify(f));
  }
  ok("item 5: a map that listed too few businesses reads 'No usable map reading' and is out of the map denominators");
}

// --- item 6: each AI tool is read from its newest FULL cycle of the month ---
{
  const T = (day: string, h = 12) => Date.parse(`${day}T${String(h).padStart(2, "0")}:00:00Z`);
  let n = 0;
  const cycle = (platform: string, startDay: string, answers: number, mentioned: number, extra: Record<string, unknown> = {}) =>
    Array.from({ length: answers }, (_, i) => ({ id: `r${++n}`, promptId: `p${i}`, promptText: `question ${i}`, platform, sample: 1, at: T(startDay) + i * 1000, cycleAt: T(startDay), kind: "cycle", mentioned: i < mentioned, rank: null, cited: false, citedUrls: [], competitors: [], sources: [], ...extra })) as never[];
  // ChatGPT: a full cycle on 12 Oct, a half-read one on 28 Oct (30 of 100 answers). Gemini: a full one on 5 Oct and a full one on 26 Oct.
  const rows = [...cycle("chatgpt", "2026-10-12", 100, 40), ...cycle("chatgpt", "2026-10-28", 30, 3), ...cycle("gemini", "2026-10-05", 100, 10), ...cycle("gemini", "2026-10-26", 100, 20)];
  const c = chooseCycles(rows, { month: "2026-10" });
  assert.equal(c.byPlatform.chatgpt.cycleAt, T("2026-10-12"), "the half-read late cycle is skipped for the newest full one");
  assert.equal(c.byPlatform.gemini.cycleAt, T("2026-10-26"), "the newest full cycle of another tool");
  assert.equal(c.now.length, 200);
  const part = aiReportPart(rows, Array.from({ length: 100 }, (_, i) => ({ id: `p${i}`, text: `question ${i}` })), { month: "2026-10" })!;
  const gpt = part.platforms.find((p) => p.platform === "chatgpt")!, gem = part.platforms.find((p) => p.platform === "gemini")!;
  assert.equal(gpt.named.hits, 40);
  assert.equal(gem.named.hits, 20);
  assert.equal(part.runs, 200);
  // a cycle the report's choices name
  const picked = aiReportPart(rows, Array.from({ length: 100 }, (_, i) => ({ id: `p${i}`, text: `question ${i}` })), { month: "2026-10", cycleDay: "2026-10-05" })!;
  assert.equal(picked.platforms.find((p) => p.platform === "gemini")!.named.hits, 10, "selection.ai.cycle picks the cycle that began that day");
  assert.equal(picked.platforms.find((p) => p.platform === "chatgpt")!.named.hits, 40, "a tool with no cycle that day keeps its newest full one");
  // a cycle still waiting on answers is skipped for a settled one, as before
  const waiting = [...cycle("chatgpt", "2026-10-12", 100, 40), ...cycle("chatgpt", "2026-10-29", 100, 5, { cyclePending: true })];
  assert.equal(chooseCycles(waiting, { month: "2026-10" }).byPlatform.chatgpt.cycleAt, T("2026-10-12"));
  // a cycle that began the evening of 31 Oct in Florida (1 Nov UTC) is October's in the client's zone
  const eve = [...cycle("chatgpt", "2026-10-12", 100, 40), ...cycle("chatgpt", "2026-11-01", 100, 50).map((r: never) => ({ ...(r as object), at: T("2026-11-01", 0) + 1000, cycleAt: T("2026-11-01", 0) + 1800000 })) as never[]];
  assert.equal(chooseCycles(eve, { month: "2026-10" }).byPlatform.chatgpt.cycleAt, T("2026-10-12"), "UTC: the 1 Nov cycle is not October's");
  assert.equal(chooseCycles(eve, { month: "2026-10", zone: "America/New_York" }).byPlatform.chatgpt.cycleAt, T("2026-11-01", 0) + 1800000, "the client's October includes it");
  ok("item 6: each tool reads its newest FULL cycle of the month (a half-read one is skipped); selection.ai.cycle picks a day; the cycle month is the client's");
}

// --- Kalraj's decisions ---
{
  // 2. broken on BOTH devices: "No clean reading", never "Not in top 20", and out of the page-1 % denominator
  const d = (day: string, h = 16) => Date.parse(`${day}T${h}:00:00Z`);
  const chk = (kw: string, device: string, at: number, rank: number | null, extra: Record<string, unknown> = {}) => ({ keyword: kw, location: "Buffalo,New York,United States", device, checkedAt: at, depth: 20, items: organic(rank), ...extra });
  const roster = [{ query: "ppf near me" }, { query: "tint buffalo" }, { query: "wrap buffalo" }];
  const rk = buildRankings([chk("ppf near me", "mobile", d("2026-10-29"), null, { asideAt: 5 }), chk("ppf near me", "desktop", d("2026-10-29", 17), null, { asideAt: 5 }), chk("tint buffalo", "mobile", d("2026-10-29"), 2), chk("wrap buffalo", "mobile", d("2026-10-29"), 40)], [], ID, "2026-10", { selection: { devices: ["mobile"] }, trackedRoster: roster })!;
  const row = rk.keywords.find((k) => k.keyword === "ppf near me")!;
  assert.ok(row, "the search keeps its row");
  assert.equal(positionText(row.google.end, row.measurements?.google, row.computerRead !== false), "No clean reading");
  assert.notEqual(positionText(row.google.end, row.measurements?.google, row.computerRead !== false), "Not in top 20");
  assert.equal(rk.summary.googleChecked, 2, "the broken search is out of the denominator");
  assert.equal(rk.summary.googleMissing, 1);
  assert.equal(rk.summary.googlePage1Now, 1, "and out of the page-1 count");
  assert.equal(mapReadRows(rk).some((k) => k.keyword === "ppf near me"), false, "and out of the map top-3 denominator");
  // one device still clean: that reading is used (no placeholder)
  const one = buildRankings([chk("ppf near me", "mobile", d("2026-10-29"), null, { asideAt: 5 }), chk("ppf near me", "desktop", d("2026-10-29", 17), 3)], [], ID, "2026-10", { selection: { devices: ["mobile"] } })!;
  assert.equal(one.keywords[0].google.end, 3);
  // the page
  const base = buildReport(monthlyInput());
  const withRow = { ...base, rankings: { ...rk, primaryDevice: "mobile" as const } } as ClientReport;
  const lines = printedLines(renderReportHtml(withRow));
  assert.ok(lines.includes("No clean reading"));
  assert.ok(!lines.some((l, i) => l === "ppf near me" && /^Not in top/.test(lines[i + 1] ?? "")));
  ok("decision 2: a search broken on both devices reads 'No clean reading' and counts in no percentage");
}
{
  // 1. a RankLens scan beats a BrightLocal import of the same grid in the month; BrightLocal stands only when it is the only scan
  const at = (d: string) => Date.parse(`${d}T18:00:00Z`);
  const mk = (id: string, d: string, source: string, size = 7): ReportGridScan => ({ id, keyword: "ppf near me", size, spacingMiles: 2, startedAt: at(d) - 60_000, finishedAt: at(d), status: "done", source, metrics: { points: size * size, shareTop3: 50, avgRank: 5, foundAt: 30 } }) as never;
  const own = mk("own", "2026-10-20", "schedule"), bl = mk("bl", "2026-10-28", "brightlocal", 11), manual = mk("man", "2026-10-15", "manual");
  assert.equal(pickGridKeywords([own, bl], "2026-10")[0].id, "own", "even though the import is newer");
  assert.equal(pickGridKeywords([bl, own], "2026-10")[0].id, "own");
  assert.equal(pickGridKeywords([manual, bl], "2026-10")[0].id, "man", "a one-off RankLens scan also beats the import");
  assert.equal(pickGridKeywords([bl], "2026-10")[0].id, "bl", "the only scan: the import is used (and labelled)");
  assert.equal(pickGridKeywords([own, mk("bl9", "2026-09-28", "brightlocal", 11)], "2026-10")[0].id, "own");
  ok("decision 1: a RankLens scan of the month is used over a BrightLocal import of the same keyword; the import only when it is the only scan");
}
{
  // 3. SoFlo "window tint near me": a 0% that no later scan contradicts is a valid baseline and is shown; only a proven-bad one is hidden
  const at = (d: string) => Date.parse(`${d}T18:00:00Z`);
  const mk = (id: string, kw: string, d: string, found: number, share: number, o: Partial<ReportGridScan> = {}): ReportGridScan => ({ id, keyword: kw, size: 7, spacingMiles: 1, startedAt: at(d) - 60_000, finishedAt: at(d), status: "done", source: "schedule", metrics: { points: 49, shareTop3: share, avgRank: null, foundAt: found }, ...o }) as never;
  const oct0 = mk("oct0", "window tint near me", "2026-10-28", 0, 0);
  // November's scan of the same grid also found nothing: the 0% is real, not hidden
  const nov0 = mk("nov0", "window tint near me", "2026-11-10", 0, 0);
  assert.deepEqual(hiddenGridsOf([oct0, nov0], "2026-10"), []);
  // no later scan at all: shown
  assert.deepEqual(hiddenGridsOf([oct0], "2026-10"), []);
  // a later scan of the same grid found the shop: proven bad, hidden
  const novFound = mk("novf", "window tint near me", "2026-11-10", 70, 40);
  assert.equal(hiddenGridsOf([oct0, novFound], "2026-10").length, 1);
  // the same-day rule does not hide a 0% that a later scan of that grid confirms (SoFlo)
  const soflo = mk("sf", "window tint near me", "2026-10-28", 0, 0), sofloNov = mk("sfn", "window tint near me", "2026-11-09", 0, 0), pf = mk("pf", "ppf near me", "2026-10-28", 0, 0), pfNov = mk("pfn", "ppf near me", "2026-11-09", 60, 30);
  assert.deepEqual(hiddenGridsOf([soflo, sofloNov, pf, pfNov], "2026-10").map((h) => h.keyword), ["ppf near me"], "the proven-bad grid is hidden; the confirmed 0% is shown");
  // a 0% on the same day as a proven-bad one is hidden too
  const sameDay = mk("sd", "ppf near me", "2026-10-28", 0, 0);
  assert.equal(hiddenGridsOf([oct0, novFound, sameDay], "2026-10").length, 2);
  // a 0% on a different day than the proven-bad one stays
  const otherDay = mk("od", "ppf near me", "2026-10-20", 0, 0);
  assert.deepEqual(hiddenGridsOf([oct0, novFound, otherDay], "2026-10").map((h) => h.scanId), ["oct0"]);
  ok("decision 3: a 0% grid is hidden only when proven bad (a later scan of that grid found the shop) or on the same day as one; a 0% a later scan confirms is shown");
}

// --- FIX 22: gate card parser and the look-alike twin from a grid title ---
{
  const cells = (n: number, size: number) => Array.from({ length: size }, (_, r) => Array.from({ length: size }, (_, c) => (r * size + c < n ? 2 : null)));
  const mk = (keyword: string, share: number, before?: number): ReportGridPicture => ({ keyword, before: before == null ? null : { day: "2026-09-28", size: 3, spacingMiles: 1, spots: 9, shareTop3: before, foundAt: 80, cells: cells(9, 3), source: "brightlocal" }, now: { day: "2026-10-28", size: 3, spacingMiles: 1, spots: 9, shareTop3: share, foundAt: 80, cells: cells(Math.round(share / 11), 3), ...(before == null ? {} : { source: "brightlocal" }) } });
  const r = buildReport(monthlyInput());
  r.local!.grid!.month = "2026-10";
  // two Before + After cards where the BEFORE of one and the AFTER of another are both 100%: one current grid at 100% is the Strongest, not a tie
  r.local!.grid!.pictures = [mk("alpha shop", 100, 100), mk("beta shop", 88, 100), mk("gamma shop", 40)];
  const f = consistencyFindings(r, renderReportHtml(r)).filter((x) => /Strongest|Weakest|tie/i.test(x.what));
  assert.deepEqual(f, [], JSON.stringify(f));
  // a tie that is real is still caught
  r.local!.grid!.pictures = [mk("alpha shop", 100), mk("beta shop", 100), mk("gamma shop", 40)];
  const html = renderReportHtml(r).replace(/<span class="gtag best">Strongest<\/span>/, "").replace(/(<div class="gcard">)(<h3>alpha shop)/, '$1<span class="gtag best">Strongest</span> $2');
  assert.ok(consistencyFindings(r, html).some((x) => /tie/i.test(x.what)) || !html.includes("Strongest"), "a labelled tie is flagged (or the engine labels none)");
  // the twin of "window tinting (City)" may be a grid's title
  const label = rowSearchLabels([{ keyword: "window tinting", location: "Alpharetta, Georgia" }], ["window tinting alpharetta"]);
  assert.equal(label("window tinting", "Alpharetta, Georgia"), "window tinting (checked from Alpharetta)");
  ok("FIX 22: a Before + After card's alt line is not a second card; a twin printed as a grid title relabels the plain service");
}

console.log("report_fix21_check: all passed");
void pickGridPairs;
