// The local sections of the client report (docs/LOCAL-AND-AI-PLAN.md, phase R): the map grid, the Business Profile comparison, AI answers and
// pictures of Google's results. Pure data in, report out: nothing invented, a section with no data left out, every number dated, the agency's
// name never added. No server, no paid call.
// Run: node test/report_local_check.mjs
import assert from "node:assert/strict";
import { buildReport, renderReportHtml } from "../src/lib/report/monthly.ts";
import { buildLocalSections, fromAiApi, fromGbpApi, fromGridApi, readLocalInput, renderLocalHtml } from "../src/lib/report/local.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const T = (iso) => Date.parse(`${iso}T12:00:00Z`);
const base = { client: { id: "c", name: "So Fresh Test Detailers", domain: "sofresh.invalid" }, month: "2026-09", today: "2026-10-08", gsc: null, work: [], links: [], prReleases: [], syndication: [], issues: [] };
const scan = (id, keyword, day, share, over = {}) => ({ id, keyword, size: 7, spacingMiles: 1, startedAt: T(day), finishedAt: T(day), status: "done", metrics: { points: 49, avgRank: 4.2, avgTotalRank: 9.1, shareTop3: share, foundAt: 88 }, ...over });

// --- the map grid ------------------------------------------------------------------------------------------------------------
{
  const scans = [
    scan("a1", "ceramic coating naples", "2026-09-02", 20),
    scan("a2", "ceramic coating naples", "2026-09-26", 41, { previousId: "a1" }),
    scan("a3", "ceramic coating naples", "2026-10-03", 60, { previousId: "a2" }), // after the month's end: not this report's
    scan("b1", "ppf naples", "2026-09-20", 10),
    scan("f1", "tint naples", "2026-09-21", 99, { status: "failed", metrics: null }),
    scan("r1", "wrap naples", "2026-09-22", 99, { status: "running", metrics: null }),
  ];
  const l = buildLocalSections({ grid: scans }, "2026-09");
  assert.deepEqual(l.grid.rows.map((r) => r.keyword), ["ceramic coating naples", "ppf naples"], "failed and running scans are not reported; best share first");
  const c = l.grid.rows[0];
  assert.equal(c.scannedOn, "2026-09-26", "the newest scan on or before the month's end");
  assert.deepEqual([c.shareTop3, c.shareTop3Before, c.beforeOn], [41, 20, "2026-09-02"], "against the scan before it");
  assert.equal(c.gridText, "7 × 7 spots, 1 mile apart");
  assert.equal(l.grid.rows[1].shareTop3Before, null, "no earlier scan: no comparison");
  const html = renderLocalHtml(l);
  assert.match(html, /41% of spots/);
  assert.match(html, /not from one address/, "said what a scan is");
  assert.equal(buildLocalSections({ grid: [scan("x", "k", "2026-10-02", 30)] }, "2026-09").grid, null, "nothing scanned by the month's end: no section");
  ok("map grid: the newest finished scan per keyword by the month's end, against the one before; failed, running and later scans left out");
}

// --- the Business Profile ------------------------------------------------------------------------------------------------------
{
  const row = (name, isYou, rating, reviews, over = {}) => ({ name, isYou, rating, reviews, photos: 10, categories: ["Car detailer"], primaryCategory: "Auto detailing service", ...over });
  const gbp = { asOf: T("2026-10-07"), hasPaid: false, rows: [row("So Fresh Test Detailers", true, 4.7, 120), row("Rival One", false, 4.9, 400), row("Rival Two", false, 4.5, 90), row("Rival Three", false, 4.8, 60), row("Rival Four", false, 4.2, 30), row("Rival Five", false, 4.0, 5)] };
  const l = buildLocalSections({ gbp }, "2026-09");
  assert.equal(l.gbp.rows.length, 5, "the client and four others");
  assert.equal(l.gbp.rows[0].isYou, true);
  assert.equal(l.gbp.asOf, "2026-10-07");
  assert.deepEqual(l.gbp.summary, ["1 of the 4 businesses compared have more Google reviews than the shop's 120.", "2 of the 4 compared have a higher star rating than the shop's 4.7."]);
  const html = renderLocalHtml(l);
  assert.match(html, /as of 2026-10-07/);
  const messy = buildLocalSections({ gbp: { asOf: 1, hasPaid: false, rows: [row("Me", true, 4.7000000001, 5), row("Them", false, 4.6499999999999995, 9)] } }, "2026-09");
  assert.deepEqual(messy.gbp.rows.map((r) => r.rating), [4.7, 4.6], "a rating is shown to one decimal, never as a float's tail");
  assert.doesNotMatch(html, /New reviews/, "the paid columns only when the paid reads are on");
  const paid = buildLocalSections({ gbp: { ...gbp, hasPaid: true, rows: gbp.rows.map((r) => ({ ...r, reviews30: 4, replyRate: 0.5 })) } }, "2026-09");
  assert.match(renderLocalHtml(paid), /New reviews \(30 days\)[\s\S]*50%/);
  assert.equal(buildLocalSections({ gbp: { asOf: 1, hasPaid: false, rows: [row("Rival", false, 4, 4)] } }, "2026-09").gbp, null, "the shop isn't in the comparison: no section");
  const best = buildLocalSections({ gbp: { asOf: 1, hasPaid: false, rows: [row("Me", true, 5, 900), row("Them", false, 4, 4)] } }, "2026-09");
  assert.match(best.gbp.summary[0], /has the most Google reviews/);
  ok("Business Profile: the client and four others, plain sentences, dated, the paid columns only when those reads are on, nothing when the shop isn't in the list");
}

// --- AI answers ----------------------------------------------------------------------------------------------------------------
{
  const ai = fromAiApi({
    runs: 12,
    cycleAt: T("2026-10-05"),
    platforms: [
      { platform: "chatgpt", now: { mentioned: { hits: 2, of: 3 }, cited: { hits: 1, of: 3 }, avgRank: 2, runs: 3 }, visibilityChange: 33 },
      { platform: "gemini", now: { mentioned: { hits: 0, of: 0 }, cited: { hits: 0, of: 0 }, avgRank: null, runs: 0 }, visibilityChange: null },
    ],
    shareOfVoice: [{ key: "client", name: "You", mentions: 2, share: 0.4 }, { key: "r1", name: "Rival One", mentions: 3, share: 0.6 }, { key: "r2", name: "Rival Two", mentions: 0, share: 0 }],
  });
  const l = buildLocalSections({ ai }, "2026-09");
  assert.deepEqual(l.ai.rows, [{ platform: "ChatGPT", named: "2 of 3", namedPct: 67, cited: "1 of 3", change: 33 }], "a platform with no runs is left out");
  assert.deepEqual(l.ai.others, [{ name: "Rival One", mentions: 3 }]);
  const html = renderLocalHtml(l);
  assert.match(html, /answer differently each time/, "said to be a sample");
  assert.match(html, /Asked on 2026-10-05/);
  assert.match(html, /\+33 pts/);
  assert.equal(fromAiApi({ runs: 0, platforms: [] }), null);
  assert.equal(buildLocalSections({ ai: null }, "2026-09").ai, null);
  ok("AI answers: named x of y per assistant, linked x of y, change in points, who else is named, said to be a sample and dated; an assistant with no runs left out");
}

// --- pictures and the whole report ---------------------------------------------------------------------------------------------
{
  const shots = [
    { keyword: "ppf naples", location: "Naples,Florida,United States", checkedAt: T("2026-09-14"), sha256: "a".repeat(64) },
    { keyword: "tint naples", location: "Naples,Florida,United States", checkedAt: T("2026-10-04"), sha256: "b".repeat(64) },
    { keyword: "wrap naples", location: null, checkedAt: T("2026-09-30"), sha256: "c".repeat(64), dataUri: "data:image/png;base64,AAAA" },
  ];
  const l = buildLocalSections({ shots }, "2026-09");
  assert.deepEqual(l.shots.map((s) => s.keyword), ["wrap naples", "ppf naples"], "searched by the month's end, newest first");
  const html = renderLocalHtml(l);
  assert.match(html, /src="data:image\/png;base64,AAAA"/, "a picture the caller could fetch is inside the page");
  assert.match(html, new RegExp(`src="/api/files/${"a".repeat(64)}"`), "otherwise the app shows it from the file store");

  const r = buildReport({ ...base, local: { grid: [scan("a1", "k1", "2026-09-02", 20), scan("a2", "k1", "2026-09-26", 41, { previousId: "a1" })], shots } });
  assert.ok(r.local.grid && r.local.shots.length);
  assert.ok(r.headline.some((h) => /more visible around the area for 1 of 1 keywords scanned/.test(h)), r.headline.join(" | "));
  assert.ok(r.headline.some((h) => /in the top 3 at 41% of the spots scanned around it \(1 keyword\)/.test(h)), "a report with only local data still opens with what it found: " + r.headline.join(" | "));
  assert.ok(!r.headline.some((h) => /No traffic numbers/.test(h)));
  const page = renderReportHtml(r);
  assert.match(page, /Visibility on the map/);
  assert.match(page, /\.shots\{/, "the page carries the picture styles");
  assert.doesNotMatch(page, /shop[\s._-]*positioner/i, "the agency's name is never added");
  const plain = buildReport(base);
  assert.equal(plain.local, undefined, "no local data: no local sections, the report as before");
  assert.doesNotMatch(renderReportHtml(plain), /Visibility on the map|AI assistants|Google Business Profile/);
  assert.equal(buildReport({ ...base, local: { grid: [], gbp: null, ai: null, shots: [] } }).local, undefined, "all empty: no section at all");
  ok("pictures: by the month's end, newest first, inside the page when the caller fetched them; the whole report keeps its old shape without local data and never carries the agency's name");
}

// --- the readers ---------------------------------------------------------------------------------------------------------------
{
  const g = fromGridApi({ scans: [{ ...scan("a", "k", "2026-09-02", 5), cost: 1, center: {} }] });
  assert.deepEqual(Object.keys(g[0]).sort(), ["finishedAt", "id", "keyword", "metrics", "size", "spacingMiles", "startedAt", "status"], "only what a report reads");
  assert.equal(fromGbpApi({ hasMaps: false, table: { rows: [{}] } }), null);
  assert.equal(fromGbpApi({ hasMaps: true, asOf: 5, table: { rows: [{ name: "A", isYou: true, categories: [] }] } }).rows[0].name, "A");
  const out = await readLocalInput({ grid: async () => { throw new Error("store down"); }, gbp: async () => ({ hasMaps: false }), shots: async () => ({ shots: [{ keyword: "k", location: null, checkedAt: 1, sha256: "d".repeat(64) }] }) });
  assert.deepEqual(out.grid, [], "a source that fails is left out");
  assert.equal(out.gbp, null);
  assert.equal(out.ai, null);
  assert.equal(out.shots.length, 1);
  ok("the readers: only what a report reads; a source that fails or is missing is left out and the rest stands");
}
console.log("report_local_check: all passed");
