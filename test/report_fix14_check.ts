// Fix 14 (Kalraj, 2026-11-13): the problems found reading the two full October reports (808 Shine and Harco). One section per item; item 7 is Fix 13's.
// Made-up data only (a Level 1 shop with small, odd October numbers like 808's). Nothing is built for a real client, approved or sent.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_fix14_check.ts
import assert from "node:assert/strict";
import { buildReport, renderReportHtml, type ClientReport } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { dropKind, groupedHonest } from "../src/lib/report/numericResults.ts";
import { autoCards } from "../src/lib/report/cards.ts";
import { comparableScans, renderGridPictures, type PicScan, type ReportGridPicture } from "../src/lib/report/gridPicture.ts";
import { percentChange, pointChange, pointsText, percentText } from "../src/lib/report/change.ts";
import { canonicalPage, mergePageRows, pageLabels } from "../src/lib/report/pageUrl.ts";
import { FORM_SENT, isConfirmationPage, leadSources } from "../src/lib/report/leadPages.ts";
import { buildAnalytics } from "../src/lib/report/analytics.ts";
import { OUTLET_NAMES, knownOutletName, looksLikeDomain, outletDisplayName } from "../src/lib/pr/outletNames.ts";
import { OUTLET_LOGOS } from "../src/lib/pr/outletLogos.ts";
import { PREFERRED_PR_OUTLETS } from "../src/lib/pr/preferredOutlets.ts";
import { pressClientLine } from "../src/lib/pr/pressLine.ts";
import { publicationCampaigns } from "../src/lib/pr/publicationEvidence.ts";
import { pageName } from "../src/lib/report/brand/plain.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const text = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const section = (html: string, startsWith: string, until: string) => {
  const a = html.indexOf(startsWith);
  assert.ok(a >= 0, `section "${startsWith}" is in the page`);
  const b = html.indexOf(until, a + startsWith.length);
  return html.slice(a, b < 0 ? undefined : b);
};

// --- 808 Shine's October, in small: clicks 3 to 37, times shown 29 to 1,176 (so the click rate fell), no AI (Level 1) ---
const L1 = { client: "c", name: "808", aiInReport: false, aiInReportBasis: "package", packageId: "l1", packageName: "Level 1", startDate: "2026-01-01", state: "set" } as never;
const CLARITY = { client: "c", name: "Clarity client", aiInReport: true, aiInReportBasis: "package", packageId: "cl", packageName: "Clarity", startDate: "2026-01-01", state: "set" } as never;
const totals = (clicks: number, impressions: number, position: number) => ({ clicks, impressions, ctr: clicks / impressions, position });
const base = monthlyInput();
const shine = (pkg: unknown, extra: Partial<Parameters<typeof monthlyInput>[0]> = {}) => {
  const i = monthlyInput({
    gsc: {
      ...base.gsc!,
      totals: totals(37, 1176, 9.4),
      prevTotals: totals(3, 29, 12.1),
      pagesNow: [],
      pagesPrev: [],
      queriesNow: [{ query: "auto detailing hilo", clicks: 12, impressions: 600, position: 8, brandClass: "non-brand" }, { query: "808 shine", clicks: 25, impressions: 576, position: 1.4, branded: true }],
      queriesPrev: [{ query: "808 shine", clicks: 3, impressions: 29, position: 1.2, branded: true }],
    } as never,
    ...extra,
  });
  return { ...buildReport(i), clientPackage: pkg } as ClientReport;
};

// ======================================================================================================================================
// Item 5 first: the percentage stays. The PM's "up from 3 in September" is reverted.
// ======================================================================================================================================
{
  assert.equal(percentChange(37, 3), 1133.3, "clicks 3 to 37 is 1133.3%");
  assert.equal(percentChange(1176, 29), 3955.2, "times shown 29 to 1,176 is 3955.2%");
  assert.equal(percentChange(50, 100), -50);
  assert.equal(percentChange(5, 0), null, "nothing to divide by: no percentage, never infinity");
  assert.equal(percentChange(null, 4), null);
  for (const [a, b] of [[37, 3], [1176, 29], [412, 405], [7, 9], [100, 99], [1, 3], [19, 18], [250, 1000], [3, 7]] as const) {
    assert.equal(percentChange(a, b), Math.round(((a - b) / b) * 1000) / 10, `${a} vs ${b}: (new - old) / old, one decimal`);
  }
  // A RATE is told in points, never as a percent of a percent.
  assert.equal(pointChange(3.1, 10.3), -7.2, "click rate 10.3% to 3.1% is down 7.2 points");
  assert.equal(pointsText(pointChange(3.1, 10.3)), "down 7.2 points");
  assert.equal(pointsText(pointChange(53, 14)), "up 39 points");
  assert.equal(pointsText(pointChange(5, 4)), "up 1 point");
  assert.doesNotMatch(pointsText(pointChange(3.1, 10.3)), /%/, "points never carry a percent sign");
  assert.match(percentText(1133.3), /up 1,133\.3%/);
  assert.notEqual(percentChange(3.1, 10.3), pointChange(3.1, 10.3), "a rate's relative change and its points change are different numbers");
  assert.equal(pointChange(null, 4), null);

  const r = shine(L1);
  const html = renderReportHtml(r);
  assert.equal(r.search!.vsPrevious!.clicks, 1133.3);
  assert.equal(r.search!.vsPrevious!.impressions, 3955.2);
  const head = (r.headline ?? []).join(" ");
  assert.match(head, /up 1133\.3% compared with September/, "the headline shows the percentage again");
  assert.doesNotMatch(head, /up from 3 in September/);
  // The Shown-and-clicked tile says points (10.3% to 3.1%), not a percent of a percent.
  const tile = section(html, '<div class="lab">Shown and clicked', "</div></div>");
  assert.match(text(tile), /3\.1%/);
  assert.match(text(tile), /7\.2 points/);
  assert.doesNotMatch(text(tile), /69\.?\d*\s?%/, "the click rate's relative change is not printed as a percent");
  ok("5: percentages stay (3 to 37 = up 1133.3%), always (new - old) / old to 1 decimal; a rate change is points, never mixed with a percent change");
}

// ======================================================================================================================================
// Item 1 and 2: the honest part title names what dropped; no AI for a no-AI package; the Why is not a gain.
// ======================================================================================================================================
{
  // A drop the way cards.ts writes it: click rate (808) and a map grid whose keyword holds "ai" inside "detailing".
  const ctr = { title: "Shown and clicked: 3.1%, from 10.3%", why: "These readings do not tell us why this changed.", whatWeDo: "We will check the next reading and review the related work." };
  const map = { title: "auto detailing hilo, map top 3: 14%, from 53%", why: "These readings do not tell us why this changed.", whatWeDo: "We will check the next reading and review the related work." };
  const aiDrop = { title: "No longer named: best detailer in hilo", why: "AI answers can change between checks. The cause is not recorded.", whatWeDo: "We will check this question again and review the related page." };
  assert.deepEqual([ctr, map, aiDrop].map((d) => dropKind(d.title)), ["ctr", "map", "ai"], "a card is read by what it is about; 'detailing' is not AI");
  assert.equal(dropKind("ceramic coating in miami, map top 3: 10%, from 20%"), "map");
  assert.equal(dropKind("Clicks from Google: 3, down 40%"), "clicks");

  const r = shine(L1);
  const h = groupedHonest(r, [ctr, map]);
  assert.ok(h);
  assert.equal(h.title, "Click rate and map grids dipped in October.", "the title names what dropped");
  assert.doesNotMatch(`${h.title} ${h.why} ${h.whatWeDo}`, /\bAI\b|ChatGPT|Gemini|Perplexity|Copilot/);
  // A Level 1 report with an AI card among the drops: the AI card is dropped from the honest part, never named.
  const noAi = groupedHonest(r, [aiDrop, ctr]);
  assert.equal(noAi!.title, "Click rate dipped in October.");
  assert.doesNotMatch(`${noAi!.title} ${noAi!.why}`, /\bAI\b|named/);
  assert.equal(groupedHonest(r, [aiDrop]), null, "only an AI drop on a no-AI report: nothing to say");
  // A package that shows AI may name it.
  const withAi = groupedHonest(shine(CLARITY), [aiDrop, ctr]);
  assert.equal(withAi!.title, "AI mentions and click rate dipped in October.");
  // Three or more kinds, or one the code cannot name: the plain fallback.
  assert.equal(groupedHonest(r, [ctr, map, { title: "Clicks from Google: 3, down 40%", why: "", whatWeDo: "" }])!.title, "Some results dipped in October.");
  ok("1: the honest part title names what dropped (click rate, map grids), and never AI for Level 1-4");

  // 2: the Why. 808's old line: "Searches for your services brought 12 clicks, compared with 0 before."
  assert.doesNotMatch(h.why, /brought|compared with 0|Searches for your services/, "a gain is never the reason");
  assert.match(h.why, /shown 1,176 times, up from 29/, "it says what dropped and where");
  assert.match(h.why, /3\.1%, down from 10\.3%/);
  assert.match(h.why, /Clicks themselves went from 3 to 37/);
  assert.match(h.why, /On the map, auto detailing hilo: you are in the top 3 at 14% of the spots around the shop, from 53%/);
  // The page cause is only given when clicks really fell.
  const fell = shine(L1);
  fell.search = {
    ...fell.search!,
    totals: { clicks: 50, impressions: 100, ctr: 0.5, position: 3 },
    previous: { clicks: 100, impressions: 100, ctr: 1, position: 3 },
    previousPageRows: [{ page: "https://shop.invalid/", clicks: 90, impressions: 100, position: 3 }],
    pageRows: [{ page: "https://www.shop.invalid/?utm_source=x", clicks: 40, impressions: 100, position: 3 }],
    queryRows: [{ query: "shop", branded: true, clicks: 20, impressions: 20, position: 1 }, { query: "auto detailing", clicks: 20, impressions: 80, position: 5, brandClass: "non-brand" }],
    previousQueryRows: [{ query: "shop", branded: true, clicks: 20, impressions: 20, position: 1 }, { query: "auto detailing", clicks: 60, impressions: 80, position: 5, brandClass: "non-brand" }],
    watch: { pages: [] },
  };
  const real = groupedHonest(fell, [{ title: "Clicks from Google: 50, down 50%", why: "These readings do not tell us why this changed.", whatWeDo: "" }])!;
  assert.doesNotMatch(real.why, /Clicks from Google fell from 100 to 50/, "the card prints its own figures; the Why does not say them again (FIX 18 R4)");
  assert.match(real.why, /Most of the drop was on your home page/, "a URL variant of the home page still counts as the same page");
  assert.match(real.why, /Searches for your shop's name held steady/);
  assert.match(real.why, /Searches for your services fell from 60 to 20 clicks/);
  // A cause that is recorded on the card wins over a generated one.
  const stored = groupedHonest(r, [{ ...ctr, why: "Google changed how the page appears in results on October 12." }])!;
  assert.match(stored.why, /^Google changed how the page appears/);
  // End to end: the page the client reads.
  const html = renderReportHtml({ ...r, custom: { ...(r.custom ?? {}), drops: [ctr, map] } } as never);
  const honest = text(section(html, '<div class="down"', "</section>"));
  assert.match(honest, /Click rate and map grids dipped in October/);
  assert.doesNotMatch(honest, /\bAI\b/);
  assert.doesNotMatch(honest, /brought 12 clicks/);
  ok("2: the Why says what dropped and where (or the real page / shop-name cause when clicks fell); a gain is never the reason");
}

// ======================================================================================================================================
// Item 3: two scans of one month are never Before/After; only comparable grids from different months are compared.
// ======================================================================================================================================
{
  const cells = [[1, 2], [3, 4]];
  const scan = (day: string, share: number, o: Partial<PicScan> = {}): PicScan => ({ day, size: 7, spacingMiles: 1, shareTop3: share, foundAt: 90, cells, ...o });
  const pin = { lat: 19.7, lng: -155.08 };

  // 808: "Before · October 2026 Top 3: 53%" and "After · October 2026 Top 3: 14%".
  assert.equal(comparableScans(scan("2026-10-04", 53), scan("2026-10-28", 14)), false, "same month: not comparable");
  assert.equal(comparableScans(scan("2026-09-28", 53), scan("2026-10-28", 14)), true, "different months, same grid");
  assert.equal(comparableScans(scan("2026-11-02", 53), scan("2026-10-28", 14)), false, "the 'before' is never the later month");
  assert.equal(comparableScans(null, scan("2026-10-28", 14)), false);
  assert.equal(comparableScans(scan("2026-09-28", 53, { center: pin }), scan("2026-10-28", 14, { center: { lat: 19.9, lng: -155.08 } })), false, "a different pin is a different grid");
  assert.equal(comparableScans(scan("2026-09-28", 53, { center: pin }), scan("2026-10-28", 14, { center: { ...pin } })), true);
  assert.equal(comparableScans(scan("2026-09-28", 53, { size: 5 }), scan("2026-10-28", 14)), false, "another size");
  assert.equal(comparableScans(scan("2026-09-28", 53, { spacingMiles: 2 }), scan("2026-10-28", 14)), false, "another spacing");
  assert.equal(comparableScans(scan("2026-09-28", 53, { zoom: 14 }), scan("2026-10-28", 14, { zoom: 13 })), false, "another zoom");
  assert.equal(comparableScans(scan("2026-09-28", 53, { device: "desktop" }), scan("2026-10-28", 14, { device: "mobile" })), false, "another device");
  assert.equal(comparableScans(scan("2026-09-28", 53, { source: "brightlocal" }), scan("2026-10-28", 14)), false, "an import from another tool is never compared like for like");

  const sameMonth: ReportGridPicture = { keyword: "auto detailing hilo", now: scan("2026-10-28", 14), before: scan("2026-10-04", 53) };
  const acrossMonths: ReportGridPicture = { keyword: "ceramic coating hilo", now: scan("2026-10-28", 14), before: scan("2026-09-28", 53) };
  const withPins = (pic: ReportGridPicture): ReportGridPicture => pic;

  // The picture block (monthly report layout).
  const r = shine(L1, { local: { ...base.local!, grid: [] } as never });
  const withPics = (pics: ReportGridPicture[]): ClientReport => ({ ...r, local: { grid: { rows: [], pictures: pics, month: "2026-10", note: "" }, gbp: null, shots: [] } as never });
  const rawHtml = renderReportHtml(withPics([sameMonth, acrossMonths]));
  const card = (keyword: string) => text(rawHtml.split('<div class="gcard').find((c) => c.includes(`<h3>${keyword}</h3>`)) ?? "");
  const same = card("auto detailing hilo");
  assert.ok(same, "the October-only keyword has a picture");
  assert.doesNotMatch(same, /Before/, "two October scans are not Before/After");
  assert.match(same, /Starting point|First scan/); // (FIX 17 stage 6: "Starting point" only in the client's starting month)
  assert.match(same, /Top 3: 14%/);
  assert.doesNotMatch(same, /Top 3: 53%/, "the earlier same-month reading is not drawn as a before");
  const across = card("ceramic coating hilo");
  assert.match(across, /Before · September 2026 Top 3: 53%/);
  assert.match(across, /After · October 2026 Top 3: 14%/);
  // The other picture renderer.
  const old = text(renderGridPictures([sameMonth, withPins(acrossMonths)]));
  assert.equal((old.match(/Scan before/g) ?? []).length, 1, "only the cross-month pair is drawn as before and after");

  // The honest part and the drop cards never state the same-month drop as fact.
  const cards = autoCards(withPics([sameMonth]));
  assert.ok(!cards.drops.some((d) => /auto detailing hilo/.test(d.title)), "no map drop card from two scans of one month");
  const cross = autoCards(withPics([acrossMonths]));
  assert.ok(cross.drops.some((d) => /ceramic coating hilo, map top 3: 14%, from 53%/.test(d.title)), "a real cross-month drop is a card");
  const sameHtml = renderReportHtml({ ...withPics([sameMonth]), custom: undefined } as never);
  const honest = text(section(sameHtml, "The honest part", "Our next"));
  assert.doesNotMatch(honest, /53%/);
  ok("3: two scans of one month are never Before/After; only the same grid (pin, size, spacing, zoom, device) from different months is compared");
}

// ======================================================================================================================================
// Item 4: 'Google results by page' merges URL variants; two really different pages are named.
// ======================================================================================================================================
{
  const v = (path: string) => path;
  for (const same of ["https://808shine.invalid/", "http://808shine.invalid", "https://www.808shine.invalid/", "https://808shine.invalid/?utm_source=gbp", "https://808shine.invalid/#top", "https://808shine.invalid/index.html", "808shine.invalid/", "https://808SHINE.invalid//"]) {
    assert.equal(canonicalPage(same), "808shine.invalid", `${v(same)} is the home page`);
  }
  assert.equal(canonicalPage("https://x.invalid/ppf/?fbclid=1"), canonicalPage("http://www.x.invalid/ppf"));
  assert.notEqual(canonicalPage("https://x.invalid/?p=12"), canonicalPage("https://x.invalid/?p=13"), "a page id in the query is a different page");
  assert.notEqual(canonicalPage("https://x.invalid/ppf/"), canonicalPage("https://x.invalid/tint/"));

  const rows = [
    { page: "https://808shine.invalid/", clicks: 10, impressions: 300, position: 8 },
    { page: "https://808shine.invalid/?utm_source=gbp", clicks: 7, impressions: 100, position: 4 },
    { page: "http://www.808shine.invalid/index.html", clicks: 5, impressions: 100, position: 6 },
    { page: "https://808shine.invalid/#book", clicks: 1, impressions: 10, position: 9 },
    { page: "https://808shine.invalid/ceramic-coating/", clicks: 6, impressions: 80, position: 7 },
    { page: "https://808shine.invalid/services/ceramic-coating/", clicks: 2, impressions: 40, position: 11 },
  ];
  const merged = mergePageRows(rows);
  assert.equal(merged.length, 3);
  const home = merged.find((p) => canonicalPage(p.page) === "808shine.invalid")!;
  assert.equal(home.clicks, 23);
  assert.equal(home.impressions, 510);
  assert.equal(home.position, Math.round(((8 * 300 + 4 * 100 + 6 * 100 + 9 * 10) / 510) * 10) / 10, "the average place is weighted by times shown");
  assert.equal(home.page, "https://808shine.invalid/", "the address with the most clicks is kept");
  // Two different pages with one name are told apart.
  const names = pageLabels(merged.map((p) => p.page), (p) => pageName(p, { cap: true }));
  assert.equal(new Set(names).size, names.length, "no name is listed twice");
  assert.ok(names.includes("Home page"));
  assert.ok(names.some((n) => n === "Ceramic coating page (ceramic coating)") && names.some((n) => n === "Ceramic coating page (services, ceramic coating)"));

  // End to end: the table in the report, seven variants of the home page.
  const variants = ["https://808shine.invalid/", "https://808shine.invalid/?a=1", "https://www.808shine.invalid/", "http://808shine.invalid/", "https://808shine.invalid/#x", "https://808shine.invalid/index.php", "https://808shine.invalid/?gclid=z"];
  const r = shine(L1, {
    gsc: { ...base.gsc!, totals: totals(37, 1176, 9.4), prevTotals: totals(3, 29, 12.1), pagesNow: variants.map((page, n) => ({ page, clicks: 5 + n, impressions: 100 + n * 7, position: 8 + n })), pagesPrev: [] } as never,
  });
  assert.equal(r.search!.pageRows!.length, 1, "the report keeps one row for the home page");
  const table = text(section(renderReportHtml(r), "Google results by page", "</table>"));
  assert.equal((table.match(/Home page/g) ?? []).length, 1, "'Home page' is listed once");
  assert.match(table, /Home page 56 /, "with the summed clicks (5+6+...+11)");
  ok("4: URL variants (query, slash, http/www, fragment, index) are one page; pages that really differ are named apart");
}

// ======================================================================================================================================
// Item 6: PR outlet names are the outlet's display name, never a raw domain.
// ======================================================================================================================================
{
  const rows808: [string, string][] = [["azdailysun.com", "Arizona Daily Sun"], ["dailygazette.com", "The Daily Gazette"], ["galvnews.com", "The Daily News"], ["ktbs.com", "KTBS"], ["riponpress.com", "Ripon Press"], ["local3news.com", "Local 3 News"]];
  for (const [host, name] of rows808) {
    assert.equal(outletDisplayName(host, `https://www.${host}/story`), name, `${host} reads ${name}`);
    assert.equal(outletDisplayName("", `https://${host}/story`), name, "no saved name: the table's name");
    assert.equal(outletDisplayName(name, `https://${host}/story`), name, "a real saved name is kept");
  }
  assert.equal(outletDisplayName("news.azdailysun.com", "https://news.azdailysun.com/a"), "Arizona Daily Sun", "a subdomain of a known outlet");
  assert.equal(outletDisplayName("Custom Outlet Name", "https://azdailysun.com/a"), "Custom Outlet Name", "the owner's own name for an outlet is kept");
  assert.equal(looksLikeDomain("ktbs.com"), true);
  assert.equal(looksLikeDomain("https://www.ktbs.com/x"), true);
  assert.equal(looksLikeDomain("KTBS"), false);
  assert.equal(looksLikeDomain("Daily Gazette"), false);
  // A host the table does not know is never printed as an address.
  assert.equal(outletDisplayName("kxyz-news.com", "https://kxyz-news.com/a"), "Kxyz News");
  assert.equal(outletDisplayName("", "https://kxyz.com/a"), "KXYZ");
  assert.equal(outletDisplayName("", "https://the-example-courier.com/a"), "The Example Courier");

  // The table is complete: every outlet in the logo table and every preferred outlet has a name, and the two tables agree.
  for (const [name, logo] of Object.entries(OUTLET_LOGOS)) for (const host of logo.hosts) assert.equal(OUTLET_NAMES[host], name, `${host}: the name table and the logo table agree`);
  for (const host of PREFERRED_PR_OUTLETS) assert.ok(knownOutletName(host), `${host} (a preferred outlet) has a display name`);
  assert.equal(Object.keys(OUTLET_NAMES).length, Object.values(OUTLET_LOGOS).reduce((n, l) => n + l.hosts.length, 0));

  // 808's saved rows carry the domain as the outlet name (Harco's carry the display name): both read the same.
  const NOW = Date.parse("2026-11-13T20:00:00Z");
  const rel = { id: "r", projectId: "p", month: "2026-11", campaignMonth: "2026-10", version: 1, status: "draft", headline: "Protection for cars", focusService: "Coating" } as never;
  const row = (host: string, outletName: string) => ({ id: `s-${host}`, projectId: "p", prReleaseId: "r", url: `https://${host}/story`, outletName, linkPresent: true, statusCode: 200, firstSeenAt: NOW - 86_400_000, lastCheckedAt: NOW - 86_400_000 });
  const shine808 = publicationCampaigns("p", "2026-10", "2026-11-13", [rel], rows808.map(([h]) => row(h, h)) as never);
  const harco = publicationCampaigns("p", "2026-10", "2026-11-13", [rel], rows808.map(([h, n]) => row(h, n)) as never);
  const names808 = shine808.flatMap((c) => c.placements.map((p) => p.outlet)).sort();
  const namesHarco = harco.flatMap((c) => c.placements.map((p) => p.outlet)).sort();
  assert.deepEqual(names808, namesHarco, "808 reads like Harco");
  assert.ok(names808.length > 0 && !names808.some(looksLikeDomain), "no placement is named with a raw domain");
  // The plain press line.
  const line = pressClientLine({ focusService: "ceramic coating", focusCity: "Hilo" }, rows808.map(([h]) => ({ url: `https://${h}/story`, outlet: h })));
  assert.doesNotMatch(line, /\.com/, "the work line names outlets, not addresses");
  assert.match(line, /KTBS|Local 3 News|Arizona Daily Sun|The Daily Gazette/);
  ok("6: outlet display names (and logos) everywhere; 808's six outlets read like Harco's, no raw domains");
}

// ======================================================================================================================================
// Item 8: leads are credited to the visit's landing page; thank-you pages are never a source; unknown landing pages go under "Form sent".
// ======================================================================================================================================
{
  for (const page of ["shop.invalid/thank-you", "https://www.shop.invalid/contact/thank-you/", "shop.invalid/thanks", "shop.invalid/confirmation", "shop.invalid/booking-confirmed", "shop.invalid/success", "shop.invalid/form-sent.html", "shop.invalid/thank-you-for-your-request/", "shop.invalid/quote/submitted"]) {
    assert.equal(isConfirmationPage(page), true, `${page} is a confirmation page`);
  }
  for (const page of ["shop.invalid/", "shop.invalid/ceramic-coating", "shop.invalid/success-stories", "shop.invalid/blog/how-to-say-thanks", "shop.invalid/ppf/confirmed-quality"]) {
    assert.equal(isConfirmationPage(page), false, `${page} is a real page`);
  }
  const rows = [
    { page: "shop.invalid/ceramic-coating", visits: 40, leads: 6 },
    { page: "shop.invalid/ceramic-coating/?utm_source=gbp", visits: 10, leads: 2 },
    { page: "shop.invalid/thank-you", visits: 9, leads: 5 },
    { page: "shop.invalid/contact/thank-you/", visits: 3, leads: 1 },
    { page: "shop.invalid/(not set)", visits: 12, leads: 3 },
    { page: "shop.invalid/", visits: 100, leads: 4 },
    { page: "shop.invalid/ppf", visits: 30, leads: 0 },
  ];
  const out = leadSources(rows);
  assert.deepEqual(out.map((x) => [x.label ?? x.page, x.leads]), [["shop.invalid/ceramic-coating", 8], ["shop.invalid/", 4], [FORM_SENT, 9]]);
  assert.equal(out.find((x) => x.label === FORM_SENT)!.visits, null, "'Form sent' has no page visits of its own");
  assert.equal(out.find((x) => x.page === "shop.invalid/ceramic-coating")!.visits, 50, "variants are one row");
  assert.ok(!out.some((x) => isConfirmationPage(x.page)), "a thank-you page is never listed as a source");
  assert.equal(out.reduce((n, x) => n + x.leads, 0), 21, "no lead is lost or counted twice");
  assert.deepEqual(leadSources([{ page: "shop.invalid/thank-you", visits: 4, leads: 2 }]).map((x) => [x.label ?? x.page, x.leads]), [[FORM_SENT, 2]]);
  assert.deepEqual(leadSources([{ page: "shop.invalid/ppf", visits: 4, leads: 0 }]), [], "no leads, no rows");

  // The report's table, from a stored Analytics month.
  const ga = (topPages: unknown) => ({ source: "Google Analytics", day: "2026-10-01", period: { start: "2026-10-01", end: "2026-10-31" }, timeZone: "America/New_York", leadEvents: ["generate_lead"], google: { visits: 200, stayed: 0.5, leads: 21, leadRate: 0.1 }, all: { visits: 300, stayed: 0.5, leads: 21, leadRate: 0.07 }, topPages });
  const r0 = shine(L1, { analytics: { month: ga(rows) as never, previous: null } });
  assert.deepEqual(r0.analytics!.topPages.map((x) => x.label ?? x.page), ["shop.invalid/ceramic-coating", "shop.invalid/", FORM_SENT]);
  const html = renderReportHtml(r0);
  const table = text(section(html, "Pages that brought the leads", "</table>"));
  assert.doesNotMatch(table, /thank/i, "no thank-you page in the table");
  assert.match(table, /Form sent \(no page recorded\) – 9/, "the rest sits under 'Form sent', which says no page was recorded");
  assert.equal((table.match(/Home page/g) ?? []).length, 1);
  assert.equal(buildAnalytics({ month: ga([{ page: "shop.invalid/thank-you", visits: 4, leads: 2 }]) as never, previous: null })!.topPages.length, 1);
  ok("8: leads are credited to the landing page; thank-you / confirmation / success pages and unknown landing pages become 'Form sent'");
}

console.log("report fix 14: honest part (title, why), map before/after, page merge, percentages, outlet names, lead pages passed");
