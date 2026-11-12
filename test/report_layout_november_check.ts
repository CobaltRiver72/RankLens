import assert from "node:assert/strict";
import { buildReport, renderReportHtml } from "../src/lib/report/monthly.ts";
import { renderGbpHtml, gbpHeadline } from "../src/lib/report/gbpPart.ts";
import { renderGridPictures, type ReportGridPicture } from "../src/lib/report/gridPicture.ts";
import { normalisePrefs, resolveCustom, EMPTY_EDITS } from "../src/lib/report/custom.ts";
import { monthlyInput } from "./lib/brandFixture.ts";

const gbp = { month: "2026-11", businesses: [{ name: "Shop", isYou: true, newReviews: 42, rating: 4.9, totalReviews: 176, replies: null, posts: null, photosAdded: null }], checklist: null, visits: null, spam: { checked: 2, listings: [{ name: "Unrelated shop", signs: [], places: null }] }, history: null };
for (const month of ["2026-10", "2026-11"]) {
  const g = { ...gbp, month };
  assert.doesNotMatch(renderGbpHtml(g), /New reviews|Fake listings|Unrelated shop/);
  assert.match(renderGbpHtml(g), /4.9/);
  assert.match(renderGbpHtml(g), /176/);
  assert.deepEqual(gbpHeadline(g), []);
  const input = monthlyInput({ month, gbp: g, work: [{ id: "reply", kind: "gbp-replies", title: "Review replies", status: "done", doneOn: `${month}-02`, clientLine: "Replied to 4 customer reviews on Google in October." }] });
  const report = buildReport(input);
  assert.equal(report.work.total, 0);
  assert.doesNotMatch(renderReportHtml(report), /Replied to 4 customer reviews|42 new Google reviews/);
  const prefs = normalisePrefs({ settings: { fakeListings: true } });
  report.custom = resolveCustom(prefs, EMPTY_EDITS)!;
  assert.match(renderReportHtml(report), /Fake listings in your results/);
}
assert.doesNotMatch(renderGbpHtml({ ...gbp, month: "2026-12" }), /New reviews/, "future months stay hidden until the review data repair is verified");
const now = { day: "2026-11-02", size: 2, spacingMiles: 1, shareTop3: 75, foundAt: 100, cells: [[1, 2], [3, 4]] };
const pics: ReportGridPicture[] = [{ keyword: "tint", now, before: null }, { keyword: "ppf", now, before: { ...now, day: "2026-10-02", shareTop3: 25 } }];
const html = renderGridPictures(pics, "small");
assert.match(html, /gpics gsmall/);
assert.equal((html.match(/gcard/g) ?? []).length, 2);
assert.match(html, /gcard gcompare/);
assert.ok(html.indexOf("Scan before") < html.indexOf("Newest scan"));
assert.match(html, /Top 3 at <strong>25%<\/strong> of spots then, <strong>75%<\/strong> now/);
assert.equal((renderGridPictures([{ ...pics[1], before: { ...now, size: 3 } }]).match(/class="mini"/g) ?? []).length, 1);
console.log("report layout: November review suppression, fake listings opt-in, compact and paired grids passed");

const waiting=renderGridPictures([{keyword:"ppf",now:{...now,day:"2026-10-29"},before:null}],"small","2026-11");
assert.match(waiting,/gcard gcompare/);assert.match(waiting,/After: next scan not available/);
assert.doesNotMatch(waiting,/0% now|75% now/);

const {BRAND_CSS}=await import("../src/lib/report/brand/skin.ts");
assert.match(BRAND_CSS,/gpics\.gsmall\{[^}]*grid-auto-flow:row dense/);
