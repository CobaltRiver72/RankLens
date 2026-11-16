// Historical monthly renderer coverage. Approved v2 output is covered by report_layout_v2_check and report_layout_v2_server_check.
// Map grid pictures in the monthly report: for each grid-scanned keyword (main searches first, at most 4) the newest scan of the month beside the scan before it, with the
// legend once and "In the top 3 at X% of spots." under each; one scan shows that one, labelled; the summary table stays; both brands; no scan, no pictures.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_grid_pictures_check.ts
import assert from "node:assert/strict";
import { buildLocalSections, pickGridKeywords, readLocalInput, renderLocalHtml, type ReportGridScan } from "../src/lib/report/local";
import { cellsOf, pictureFromDetail, type ReportGridPicture } from "../src/lib/report/gridPicture";
import { buildReport, legacyRenderReportHtml as renderReportHtml } from "../src/lib/report/monthly";
import { withoutBrandFurniture } from "../src/lib/report/brand/skin";
import { acmeBrand, monthlyInput } from "./lib/brandFixture";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const at = (d: string) => Date.parse(`${d}T10:00:00Z`);
const visible = (html: string) => withoutBrandFurniture(html).replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");

const scan = (id: string, keyword: string, d: string, share: number, o: Partial<ReportGridScan> = {}): ReportGridScan => ({
  id, keyword, size: 3, spacingMiles: 1, startedAt: at(d), finishedAt: at(d) + 60_000, status: "done",
  metrics: { points: 9, avgRank: 4, avgTotalRank: 5, shareTop3: share, foundAt: 90 }, ...o,
});
const pts = (ranks: (number | null)[]) => ranks.map((rank, i) => ({ row: Math.floor(i / 3), col: i % 3, rank }));
const detail = (s: ReportGridScan, ranks: (number | null)[], prev?: { s: ReportGridScan; ranks: (number | null)[] }) => ({
  scan: s, metrics: s.metrics!, points: pts(ranks),
  ...(prev ? { previous: { scan: prev.s, metrics: prev.s.metrics!, points: pts(prev.ranks) } } : {}),
});

const s1 = scan("a1", "ceramic coating naples", "2026-09-02", 22);
const s2 = scan("a2", "ceramic coating naples", "2026-10-20", 56, { previousId: "a1" });
const s3 = scan("a3", "ceramic coating naples", "2026-11-03", 90, { previousId: "a2" }); // after the month
const ppf = scan("b1", "ppf naples", "2026-10-10", 11);
const tint = scan("c1", "tint naples", "2026-10-11", 99);
const kw = (n: number) => scan(`k${n}`, `search ${n}`, "2026-10-12", 30 + n);

// --- picking -------------------------------------------------------------------------------------------------------------------------------
{
  const picked = pickGridKeywords([s1, s2, s3, ppf, tint, scan("f", "wrap naples", "2026-10-15", 80, { status: "failed", metrics: null }), ...[1, 2, 3, 4].map(kw)], "2026-10", ["ppf naples", "Ceramic  Coating Naples"]);
  assert.deepEqual(picked.map((s) => s.id), ["b1", "a2", "c1", "k4", "k3", "k2", "k1"], "main searches first (in the owner's order), then the best share; every grid of the month (FIX 21 item 2: no default cap of 4); the newest scan on or before the month's end; failed scans left out");
  assert.deepEqual(pickGridKeywords([s3], "2026-10"), [], "a scan after the month is not this report's");
  ok("which keywords are drawn: main first, at most 4, the newest scan of the month");
}

// --- a picture from a stored scan ---------------------------------------------------------------------------------------------------------
{
  const cells = cellsOf(3, [...pts([1, 5, null, 12, 2, 3, 8, null, 4]), { row: 0, col: 0, rank: 7, suspect: true }]);
  assert.deepEqual(cells[0], [null, 5, null], "a point the check failed on is not found; a spot has its place");
  const p = pictureFromDetail(detail(s2, [1, 1, 2, 3, 3, 4, 6, 9, 12], { s: s1, ranks: [null, 9, null, 12, 5, 3, 8, null, 4] }))!;
  assert.equal(p.keyword, "ceramic coating naples");
  assert.deepEqual([p.now.day, p.now.shareTop3, p.before?.day, p.before?.shareTop3], ["2026-10-20", 56, "2026-09-02", 22]);
  assert.equal(pictureFromDetail(detail(s2, [1, 1, 2, 3, 3, 4, 6, 9, 12]))!.before, null, "no scan before: one picture");
  assert.equal(pictureFromDetail({ ...detail(s2, []), points: [] }), null, "a scan with no spots is not drawn");
  ok("a stored scan becomes cells; the scan before it comes along; an empty scan is nothing");
}

// --- reading: every picture is one stored scan; one that cannot be read leaves only its own picture out ------------------------------------------
{
  const asked: string[] = [];
  const out = await readLocalInput(
    {
      grid: async () => ({ scans: [s1, s2, ppf, tint] }),
      gridScan: async (id) => {
        asked.push(id);
        if (id === "c1") throw new Error("gone");
        return id === "a2" ? detail(s2, [1, 1, 2, 3, 3, 4, 6, 9, 12], { s: s1, ranks: [null, 9, null, 12, 5, 3, 8, null, 4] }) : detail(ppf, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
      },
    },
    { month: "2026-10", main: ["ceramic coating naples"] },
  );
  assert.deepEqual(asked, ["a2", "c1", "b1"], "the main search is read first, then by share of the top 3");
  assert.deepEqual(out.gridPictures!.map((p) => p.keyword), ["ceramic coating naples", "ppf naples"], "a scan that cannot be read leaves its picture out, the rest stand");
  const none = await readLocalInput({ grid: async () => ({ scans: [s1] }), gridScan: async () => { throw new Error("down"); } }, { month: "2026-10" });
  assert.equal(none.gridPictures, undefined, "nothing readable: no pictures, the table stays");
  ok("the pictures are read one stored scan each; a failure leaves out only that picture");
}

// --- the section -------------------------------------------------------------------------------------------------------------------------
const pics: ReportGridPicture[] = [
  pictureFromDetail(detail(s2, [1, 1, 2, 3, 3, 4, 6, 9, 12], { s: s1, ranks: [null, 9, null, 12, 5, 3, 8, null, 4] }))!,
  pictureFromDetail(detail(ppf, [1, 2, 3, 4, 5, 6, 7, 8, 9]))!,
];
{
  const l = buildLocalSections({ grid: [s1, s2, ppf], gridPictures: pics }, "2026-10");
  assert.equal(l.grid!.pictures.length, 2);
  const html = renderLocalHtml(l);
  const t = visible(html);
  assert.match(html, /<table><thead>/, "the summary table is still there");
  assert.equal((html.match(/class="mini"/g) ?? []).length, 3, "two grids for the keyword with a scan before it, one for the keyword with a single scan");
  assert.equal((t.match(/dark green is the top 3/g) ?? []).length, 1, "the legend once");
  assert.match(t, /Scan before, Sep 2, 2026/);
  assert.match(t, /Newest scan, Oct 20, 2026/);
  assert.match(t, /Only scan so far, Oct 10, 2026/, "one scan: shown, labelled");
  assert.equal((t.match(/In the top 3 at \d+% of spots\./g) ?? []).length, 3, "under each grid");
  assert.match(t, /In the top 3 at 22% of spots\./);
  assert.match(t, /In the top 3 at 56% of spots\./);
  assert.ok(html.indexOf("Where the shop shows around the area") > html.indexOf("</table></div>"), "the pictures come after the summary table");
  assert.equal(buildLocalSections({ grid: [s1, s2, ppf] }, "2026-10").grid!.pictures.length, 0, "no scan read: no pictures, and none drawn");
  assert.ok(!/class="mini"/.test(renderLocalHtml(buildLocalSections({ grid: [s1, s2, ppf] }, "2026-10"))));
  const late = pictureFromDetail(detail(s3, [1, 1, 1, 1, 1, 1, 1, 1, 1]))!;
  assert.equal(buildLocalSections({ grid: [s1, s2], gridPictures: [late] }, "2026-10").grid!.pictures.length, 0, "a scan made after the month is never drawn");
  ok("the section: summary table kept, pictures after it, the legend once, 'In the top 3 at X% of spots.' under each, one scan labelled, none when nothing was read");
}

// --- the whole report, both brands; a report stored before pictures existed -----------------------------------------------------------------
{
  const input = { ...monthlyInput(), local: { grid: [s1, s2, ppf], gridPictures: pics } };
  const report = buildReport(input);
  for (const brand of [undefined, acmeBrand()]) {
    const html = renderReportHtml(report, brand);
    assert.equal((html.match(/class="mini"/g) ?? []).length, 3, "the pictures are in the report");
    assert.match(visible(html), /Where the shop shows around the area/);
    assert.match(html, /\.r1\{background:#2E7D4F/, "the cell colours are in the page");
    if (brand) assert.doesNotMatch(withoutBrandFurniture(html), /shop[\s._-]*positioner|#D61F26|Orbitron/i, "the agency's page carries nothing of Shop Positioner");
  }
  const old = JSON.parse(JSON.stringify(report));
  delete old.local.grid.pictures;
  const html = renderReportHtml(old);
  assert.match(html, /Visibility on the map/, "a stored report without pictures still opens");
  assert.ok(!/class="mini"/.test(html));
  assert.ok(!/class="mini"/.test(renderReportHtml(buildReport({ ...monthlyInput(), local: { grid: [], gridPictures: [] } }))), "no grid scans: no section, no pictures");
  ok("in the report, both brands; a stored report without pictures still opens; no scans, no section");
}

console.log("report_grid_pictures_check: all passed");
