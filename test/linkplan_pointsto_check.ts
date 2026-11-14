// FIX 16 part 2: Google listing links vs website links. The address forms, the check by target (Google listing / Website / Both, another business flagged,
// short links followed), the counts, the work kind, and the monthly report never mixing the two. A fake fetch only: nothing leaves this machine.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/linkplan_pointsto_check.ts
import assert from "node:assert/strict";
import { cidFromFtid, classifyListing, hasOwnListing, listingTargetUrl, matchOwnListing, ownListingOf, parseListingUrl, pointsToCounts, pointsToOf } from "../src/lib/linkplan/gbpListing";
import { checkPlacementDetailed, type FetchedPage, type PageFetcher } from "../src/lib/placement/checkPlacement";
import { linkPlanTotals } from "../src/lib/linkplan/model";
import { resultSignature } from "../src/lib/placement/diff";
import { lines, reconcileEvidence, type EvidenceInput } from "../src/lib/report/evidence";
import { WORK_KINDS } from "../src/lib/work/types";
import { clientKindLabel } from "../src/lib/report/brand/plain";
import { defaultLine, groupOf, groupPhrase } from "../src/lib/report/workGroups";
import { buildReport, renderReportHtml } from "../src/lib/report/monthly";
import { monthlyInput } from "./lib/brandFixture";

const ok = (m: string) => console.log(`  ✓ ${m}`);

// Precision's listing: the cid, and the same listing as an ftid (its second half is the cid in hex).
const CID = "12345678901234567890";
const HEX = BigInt(CID).toString(16);
const FTID = `0x80c2c6b4d1f9a1e5:0x${HEX}`;
const PLACE_ID = "ChIJN1t_tDeuEmsRUsoyG83frY4abc";
const KG = "/g/11abc123de";
const OTHER_CID = "99999999999999999";

// --- 1. every address form ---------------------------------------------------------------------------------------
{
  assert.equal(cidFromFtid(FTID), CID);
  const forms: [string, Partial<ReturnType<typeof parseListingUrl>["ids"]>][] = [
    [`https://www.google.com/maps?cid=${CID}`, { cid: CID }],
    [`https://maps.google.com/?cid=${CID}`, { cid: CID }],
    [`https://google.com/maps?cid=${CID}&hl=en`, { cid: CID }],
    [`https://www.google.com/maps/place/Precision+Auto+Styling/@26.1,-80.2,17z/data=!3m1!4b1!4m6!3m5!1s${FTID}!8m2!3d26.1!4d-80.2`, { ftid: FTID, cid: CID }],
    [`https://www.google.com/maps?ftid=${FTID}`, { ftid: FTID, cid: CID }],
    [`https://www.google.com/search?kgmid=${KG}&q=precision`, { kgmid: KG }],
    [`https://www.google.com/maps/search/?api=1&query=Precision%20Auto%20Styling&query_place_id=${PLACE_ID}`, { placeId: PLACE_ID }],
    [`https://www.google.com/maps/search/?api=1&query=place_id:${PLACE_ID}`, { placeId: PLACE_ID }],
  ];
  for (const [url, want] of forms) {
    const p = parseListingUrl(url);
    assert.ok(p.isListing, url);
    assert.equal(p.needsResolve, false, url);
    for (const [k, v] of Object.entries(want)) assert.equal((p.ids as Record<string, string>)[k], v, `${k} in ${url}`);
  }
  assert.equal(parseListingUrl(`https://www.google.com/maps/place/Precision+Auto+Styling/@1,2,17z`).name, "Precision Auto Styling");
  for (const short of ["https://maps.app.goo.gl/AbCdEf123", "https://goo.gl/maps/AbCdEf123", "https://g.page/precision-auto-styling", "https://g.co/kgs/AbC123"]) {
    const p = parseListingUrl(short);
    assert.ok(p.isListing && p.needsResolve, short);
  }
  // Not listings.
  for (const no of ["https://precisionautostyling.com/ceramic-coating/", "https://www.google.com/", "https://www.facebook.com/precision", "mailto:a@b.co", "", null]) assert.equal(parseListingUrl(no).isListing, false, String(no));
  // Google's cookie-consent wrapper is read through.
  assert.equal(parseListingUrl(`https://consent.google.com/ml?continue=${encodeURIComponent(`https://www.google.com/maps?cid=${CID}`)}`).ids.cid, CID);
  ok("maps?cid, /maps/place (ftid in data), maps?ftid, search?kgmid, maps/search api=1 (query_place_id and place_id:), the short links, and a consent wrapper are all read; non-listing addresses are not");
}

// --- 2. the client's own listing, and what matches it ------------------------------------------------------------------------
const PROJECT = { id: "c1", name: "Precision Auto Styling", client: "https://precisionautostyling.com/", business: { hasMap: `https://www.google.com/maps?cid=${CID}` } };
{
  const own = ownListingOf(PROJECT as never);
  assert.equal(own.ids.cid, CID);
  assert.equal(hasOwnListing(own), true);
  assert.equal(listingTargetUrl(own), `https://www.google.com/maps?cid=${CID}`);
  assert.equal(hasOwnListing(ownListingOf({ id: "x", business: {} } as never)), false, "no listing saved");
  // The confirmed pin's ids count too.
  const pin = ownListingOf({ homePoint: { cid: CID, placeId: PLACE_ID }, business: {} } as never);
  assert.deepEqual([pin.ids.cid, pin.ids.placeId], [CID, PLACE_ID]);
  assert.equal(listingTargetUrl(pin), `https://www.google.com/maps?cid=${CID}`);
  // A short saved link carries no id until followed.
  const short = ownListingOf({ business: { hasMap: "https://maps.app.goo.gl/xyz" } } as never);
  assert.equal(short.savedNeedsResolve, true);
  assert.equal(hasOwnListing(short), true);
  // Matching: cid vs ftid (the ftid's cid), place id, kgmid; a different cid never matches.
  assert.equal(matchOwnListing({ cid: CID }, own.ids), "cid");
  assert.equal(matchOwnListing({ ftid: FTID }, own.ids), "cid", "an ftid names the same listing as its cid");
  assert.equal(matchOwnListing({ placeId: PLACE_ID }, { placeId: PLACE_ID }), "placeId");
  assert.equal(matchOwnListing({ kgmid: KG }, { kgmid: KG }), "kgmid");
  assert.equal(matchOwnListing({ cid: OTHER_CID }, own.ids), null);
  assert.equal(classifyListing("https://maps.app.goo.gl/x", `https://www.google.com/maps?cid=${OTHER_CID}`, own.ids)?.kind, "other");
  assert.equal(classifyListing("https://maps.app.goo.gl/x", `https://www.google.com/maps?cid=${CID}`, own.ids)?.kind, "own");
  ok("the client's own listing is its pin's ids plus its saved Maps link's; cid, ftid, place id and kgmid match; another cid does not");
}

// --- 3. the check by target ----------------------------------------------------------------------------------------------------
const DOMAIN = "precisionautostyling.com";
const TARGET = "https://precisionautostyling.com/ceramic-coating/";
const fetcherFor = (pages: Record<string, string>, redirects: Record<string, string> = {}): PageFetcher => async (url) => {
  const final = redirects[url] ?? url;
  const body = pages[final] ?? pages[url];
  const res: FetchedPage = { status: body === undefined ? 404 : 200, url: final, headers: { get: () => null }, text: async () => body ?? "" };
  return res;
};
const page = (...links: string[]) => `<html><body><p>Our stack.</p>${links.map((h, i) => `<a href="${h}">link ${i + 1}</a>`).join(" ")}</body></html>`;
const SITE_LINK = TARGET;
const LISTING_LINK = `https://www.google.com/maps?cid=${CID}`;
const SHORT = "https://maps.app.goo.gl/PrecisionShort";
const own = ownListingOf(PROJECT as never);
const check = (html: string, pointsTo: "website" | "listing" | "both", redirects: Record<string, string> = {}, over: Record<string, unknown> = {}) =>
  checkPlacementDetailed("https://blog.example/post", DOMAIN, { targetPage: pointsTo === "listing" ? LISTING_LINK : TARGET, pointsTo, ownListing: own, fetchImpl: fetcherFor({ "https://blog.example/post": html }, redirects), ...over }).then((d) => d.result);
{
  // Google listing: verified when a link resolves to the client's own listing.
  const v = await check(page(LISTING_LINK), "listing");
  assert.equal(v.outcome, "verified");
  assert.equal(v.listing?.found, true);
  assert.equal(v.listing?.matchedBy, "cid");
  assert.equal(v.pointsTo, "listing");
  // A short link is followed, and judged by where it lands.
  const shortOk = await check(page(SHORT), "listing", { [SHORT]: LISTING_LINK });
  assert.equal(shortOk.outcome, "verified", "a short link that lands on the client's listing counts");
  assert.equal(shortOk.listing?.resolvedUrl, LISTING_LINK);
  // Lost when the page has none.
  const lost = await check(page("https://example.org/"), "listing");
  assert.equal(lost.outcome, "lost");
  assert.equal(lost.listing?.found, false);
  // A website link alone is not a Google listing link.
  assert.equal((await check(page(SITE_LINK), "listing")).outcome, "lost");
  // A listing link to ANOTHER business: lost, and flagged.
  const wrong = await check(page(`https://www.google.com/maps?cid=${OTHER_CID}`, SHORT), "listing", { [SHORT]: `https://www.google.com/maps?cid=${OTHER_CID}` });
  assert.equal(wrong.outcome, "lost");
  assert.equal(wrong.listing?.otherBusiness?.length, 2, "both the direct link and the short one are flagged");
  assert.equal(wrong.listing?.found, false);
  // Both own and another: verified, and the other still flagged.
  const mixed = await check(page(LISTING_LINK, `https://www.google.com/maps?cid=${OTHER_CID}`), "listing");
  assert.equal(mixed.outcome, "verified");
  assert.equal(mixed.listing?.otherBusiness?.length, 1);
  // A client with no listing saved: cannot be judged, says why (never "verified").
  const none = await check(page(LISTING_LINK), "listing", {}, { ownListing: ownListingOf({ business: {} } as never) });
  assert.equal(none.outcome, "lost");
  assert.match(none.listing?.note ?? "", /No Google listing is saved/);
  ok("Google listing: verified on the client's own listing (direct, or a short link followed), lost otherwise, another business's listing flagged, no saved listing says so");
}
{
  // Website: exactly as before, and nothing new unless the page also links to the listing.
  const w = await check(page(SITE_LINK), "website");
  assert.equal(w.outcome, "verified");
  assert.equal(w.pointsTo, undefined);
  assert.equal(w.listing, undefined);
  assert.equal(w.detected, undefined);
  // ...and a page with both links tells you what it really links to (where a Points to is tagged from).
  const d = await check(page(SITE_LINK, LISTING_LINK), "website");
  assert.equal(d.outcome, "verified", "the website verdict does not change");
  assert.deepEqual(d.detected, { site: true, listing: true, suggestedPointsTo: "both" });
  assert.equal((await check(page(LISTING_LINK), "website")).outcome, "lost", "a website link needs a link to the website");
  assert.equal((await check(page(LISTING_LINK), "website")).detected?.suggestedPointsTo, "listing");
  ok("a website check is unchanged; the page's real links are reported beside it (suggestedPointsTo)");
}
{
  // Both: each side reported separately.
  const both = await check(page(SITE_LINK, LISTING_LINK), "both", {}, { targetPage: TARGET });
  assert.equal(both.outcome, "verified");
  assert.deepEqual([both.site?.found, both.site?.ok, both.listing?.found], [true, true, true]);
  const onlySite = await check(page(SITE_LINK), "both", {}, { targetPage: TARGET });
  assert.deepEqual([onlySite.site?.found, onlySite.listing?.found], [true, false]);
  assert.notEqual(onlySite.outcome, "verified", "one side missing is not verified");
  assert.equal(onlySite.outcome, "wrong-target");
  const onlyListing = await check(page(LISTING_LINK), "both", {}, { targetPage: TARGET });
  assert.deepEqual([onlyListing.site?.found, onlyListing.listing?.found], [false, true]);
  assert.equal(onlyListing.outcome, "wrong-target");
  const neither = await check(page("https://example.org/"), "both", {}, { targetPage: TARGET });
  assert.equal(neither.outcome, "lost");
  const wrongPage = await check(page("https://precisionautostyling.com/", LISTING_LINK), "both", {}, { targetPage: TARGET });
  assert.equal(wrongPage.site?.ok, false, "a website link to the wrong page is not the planned one");
  assert.notEqual(wrongPage.outcome, "verified");
  ok("Both reports the site link and the listing link separately; verified only when both are there");
}

// --- 4. the signature, the counts, the default -------------------------------------------------------------------------------
{
  assert.equal(pointsToOf({}), "website");
  assert.equal(pointsToOf({ pointsTo: "listing" }), "listing");
  assert.equal(pointsToOf({ pointsTo: "nonsense" as never }), "website");
  const items = [{ status: "planned" }, { pointsTo: "website", status: "verified" }, { pointsTo: "listing", status: "ordered" }, { pointsTo: "listing", status: "cancelled" }, { pointsTo: "both", status: "live" }];
  assert.deepEqual(pointsToCounts(items), { listing: 1, website: 2, both: 1 });
  assert.deepEqual(linkPlanTotals(items as never).byPointsTo, { listing: 1, website: 2, both: 1 });
  // A listing side coming or going changes the signature of a listing/both check, never a website one.
  const a = await check(page(SITE_LINK, LISTING_LINK), "both", {}, { targetPage: TARGET });
  const b = await check(page(SITE_LINK), "both", {}, { targetPage: TARGET });
  assert.notEqual(resultSignature(a), resultSignature(b));
  const w1 = await check(page(SITE_LINK), "website");
  const w2 = await check(page(SITE_LINK, LISTING_LINK), "website");
  assert.equal(resultSignature(w1), resultSignature(w2), "a website link's signature ignores the listing");
  ok("existing items default to Website page; split counts; a side change is a change for listing and both, not for website links");
}

// --- 5. the work kind -----------------------------------------------------------------------------------------------------------
{
  const k = WORK_KINDS.find((x) => x.key === "gbp-links");
  assert.ok(k, "the work kind exists");
  assert.equal(k!.label, "Google listing links");
  assert.equal(k!.area, "offpage");
  assert.ok(WORK_KINDS.some((x) => x.key === "link-purchase") && WORK_KINDS.some((x) => x.key === "cloud-links"), "the other two kinds are still there");
  const w = { id: "w", kind: "gbp-links", title: "t", subjectKind: "site" } as never;
  assert.equal(defaultLine(w), "Built links and trusted profiles that point to your Google listing.");
  assert.doesNotMatch(defaultLine(w), /\d/, "no count");
  assert.doesNotMatch(defaultLine(w), /\b(rank|guarantee|will|first|top)\b/i, "no promise");
  assert.notEqual(clientKindLabel("link-purchase", ""), clientKindLabel("gbp-links", ""), "website links keep their own line");
  assert.notEqual(groupOf("gbp-links").key, groupOf("link-purchase").key);
  assert.notEqual(groupOf("gbp-links").key, groupOf("cloud-links").key);
  assert.equal(groupPhrase("listing-links", 3), "3 links to your Google listing");
  ok("gbp-links is its own kind (Google listing links), its own report group, with the line 'Built links and trusted profiles that point to your Google listing.'");
}

// --- 6. work done by evidence: a listing link is a listing item, never a website one ----------------------------------------------
{
  const NOW = Date.UTC(2026, 10, 12, 12);
  const clock = { now: NOW, today: "2026-11-12", month: "2026-11" };
  const base = (o: Partial<EvidenceInput> = {}): EvidenceInput => ({ projectId: "c1", work: [], linkPlan: [], prReleases: [], syndication: [], gbp: null, redirects: {}, clock, ...o });
  const lp = (id: string, o: Record<string, unknown> = {}) => ({ id, projectId: "c1", month: "2026-11", targetPage: TARGET, anchorType: "branded", vendorDomain: "gazette.example", status: "verified", liveAt: "2026-11-06", liveUrl: "https://gazette.example/a", ...o }) as never;
  const w = reconcileEvidence(base({ linkPlan: [lp("a")] })).puts;
  assert.deepEqual([w.length, w[0].kind], [1, "link-purchase"], "a website link is unchanged");
  const g = reconcileEvidence(base({ linkPlan: [lp("b", { pointsTo: "listing", targetPage: LISTING_LINK })] })).puts;
  assert.deepEqual([g.length, g[0].kind, g[0].clientLine], [1, "gbp-links", "Got a link to your Google listing from gazette.example."]);
  assert.doesNotMatch(g[0].clientLine ?? "", /website|page/i);
  const both = reconcileEvidence(base({ linkPlan: [lp("c", { pointsTo: "both" })] })).puts;
  assert.deepEqual(both.map((x) => x.kind).sort(), ["gbp-links", "link-purchase"], "a link to both is one item of each kind");
  assert.equal(both.find((x) => x.kind === "link-purchase")!.clientLine, lines.placement({ vendorDomain: "gazette.example", targetPage: TARGET }));
  assert.equal(reconcileEvidence(base({ linkPlan: [lp("c", { pointsTo: "both" })], work: both })).puts.length, 0, "idempotent");
  ok("a verified listing link makes a Google listing links item with its own line; a link to both makes one of each; website links are unchanged");
}

// --- 7. the monthly report never mixes the two --------------------------------------------------------------------------------------
{
  const input = monthlyInput();
  const mk = (id: string, o: Record<string, unknown>) => ({ id, projectId: input.client.id, month: "2026-10", status: "verified", vendorDomain: `${id}.example`, targetPage: `https://${input.client.domain}/ceramic-coating/`, anchorText: `anchor ${id}`, price: 50, fees: 0, currency: "USD", liveAt: "2026-10-12", ...o });
  const withWebOnly = buildReport({ ...input, links: [mk("w1", {}), mk("w2", {})] as never });
  assert.equal(withWebOnly.links?.bySide?.listing.verified, 0);
  const html0 = renderReportHtml(withWebOnly);
  assert.doesNotMatch(html0, /Links to your Google listing/, "no listing links: no listing section");
  assert.ok(html0.includes("w1.example"), "the website links are in the report");

  const r = buildReport({ ...input, links: [mk("w1", {}), mk("g1", { pointsTo: "listing", targetPage: LISTING_LINK }), mk("g2", { pointsTo: "listing", targetPage: LISTING_LINK }), mk("b1", { pointsTo: "both" })] as never });
  assert.deepEqual(r.links?.bySide, { website: { planned: 2, live: 2, verified: 2 }, listing: { planned: 3, live: 3, verified: 3 } }, "a link to both counts on each side");
  const items = r.links!.items;
  assert.equal(items.find((i) => i.vendor === "g1.example")?.target, "Google listing", "a listing link never shows a website page");
  assert.equal(items.find((i) => i.vendor === "g1.example")?.pointsTo, "listing");
  assert.equal(items.find((i) => i.vendor === "w1.example")?.pointsTo, undefined);
  const html = renderReportHtml(r);
  const web = html.indexOf("Links to your website");
  const lst = html.indexOf("Links to your Google listing");
  assert.ok(web >= 0 && lst > web, "two sections");
  const webSection = html.slice(web, lst);
  const lstSection = html.slice(lst, html.indexOf("</section>", lst));
  assert.ok(webSection.includes("w1.example") && webSection.includes("b1.example") && !webSection.includes("g1.example"), "the website table has website links (and the both link), not the listing ones");
  assert.ok(lstSection.includes("g1.example") && lstSection.includes("g2.example") && lstSection.includes("b1.example") && !lstSection.includes("w1.example"), "the listing table has listing links (and the both link), not the website ones");
  assert.doesNotMatch(lstSection, /ceramic/i, "the listing table names no website page");
  ok("the report's links section is two tables, counts per side (the headline sentence names each kind when the month's top lines have room for it)");
}

console.log("\nlinkplan_pointsto_check: all passed");
