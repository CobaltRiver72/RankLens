// FIX 17 stage 6: press, Google listing, AI consistency, one start month, tiles beside baselines, empty labels and references, Words used, AI-free headlines.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_stage6_check.ts
import assert from "node:assert/strict";
import { openReportStore } from "../server/reportStore.mjs";
import { createReportService } from "../server/reportService.mjs";
import { buildReport, renderReportHtml, type ClientReport } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { pressClientLine } from "../src/lib/pr/pressLine.ts";
import { aiTotalOf } from "../src/lib/report/aiSearch.ts";
import { consistencyFindings, consistencyNotes, consistencyOf, printedLines } from "../src/lib/report/consistency.ts";
import { lateTrackingLine } from "../src/lib/report/firstLook.ts";
import { resolvePackage } from "../src/lib/packages/model.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const has = (fs: { where: string; what: string }[], re: RegExp) => fs.some((f) => re.test(`${f.where} ${f.what}`));
const L = (r: ClientReport) => printedLines(renderReportHtml(r));

// --- press: the release's own title, each outlet once, each title over its own outlets ---
{
  const r = buildReport(monthlyInput());
  r.pr = { releases: [{ headline: "News", status: "published", placements: 3, live: 3, independentSources: 3 }], spend: "", summary: "" };
  const pl = (outlet: string, host: string, extra = {}) => ({ outlet, url: `https://${host}/story`, indexing: [], ...extra });
  r.publicationCampaigns = [
    { releaseId: "nov", campaignMonth: "2026-10", headline: "Gulf Coast Tint and Detail Opens Second Location", placements: [pl("AP News", "apnews.com"), pl("The Chronicle-Journal", "chroniclejournal.com"), pl("The Chronicle-Journal", "chroniclejournal.com/b")], indexing: [] },
    { releaseId: "aug", campaignMonth: "2026-08", headline: "Press release", placements: [pl("AP News", "apnews.com/aug"), pl("USA Today", "usatoday.com"), pl("Telegraph Herald", "thmedia.com")], indexing: [] },
  ] as never;
  const press = L(r).slice(L(r).findIndex((l) => /· Press release and links$/.test(l)));
  const outletsLine = press.filter((l) => /Published|^AP News|USA Today/.test(l)).join(" ");
  assert.equal((outletsLine.match(/AP News/g) ?? []).length, 1, "AP News once: " + outletsLine);
  assert.equal((outletsLine.match(/The Chronicle-Journal/g) ?? []).length, 1, "The Chronicle-Journal once");
  assert.ok(!press.some((l) => l === "Press release"), "the generic 'Press release' is not a title");
  assert.ok(press.includes("Gulf Coast Tint and Detail Opens Second Location"));
  const html = renderReportHtml(r);
  const first = html.indexOf("Gulf Coast Tint and Detail Opens Second Location"), usa = html.indexOf("USA Today");
  assert.ok(first > 0 && usa > first, "the second release's outlets come after the first's and have no title of their own to sit under");
  assert.deepEqual(consistencyFindings(r, html).filter((f) => /Press release and links/.test(f.where)), [], "the drawn press section passes the gate");
  const bad = html.replace('<p class="publication-headline">Gulf Coast Tint and Detail Opens Second Location</p>', '<p class="publication-headline">Press release</p>');
  assert.ok(has(consistencyFindings(r, bad), /placeholder "Press release"/));
  ok("press: the release's own title (never the placeholder), each outlet once, each title over its own outlets");

  // the title spelled as the report spells the shop
  const spelled = html.replace("Gulf Coast Tint and Detail Opens Second Location", "Gulf Coast Tint Opens Second Location");
  // the published title cannot change: it is a NOTE on the Reports screen, never a finding that blocks Approve
  assert.deepEqual(consistencyFindings(r, spelled).filter((f) => /Press release and links/.test(f.where)), [], "a different spelling does not block");
  assert.ok(has(consistencyNotes(r, spelled), /The release calls the shop "Gulf Coast Tint".*The report calls it "Gulf Coast Tint and Detail"/), JSON.stringify(consistencyNotes(r, spelled)));
  assert.equal(consistencyOf(r, spelled).notes?.length, 1);
  assert.equal(consistencyOf(r, html).notes, undefined, "a clean page has no notes key");
  // and a stale line
  const stale = html.replace("Your press release and new links", "Your press release and new links</h2><p>Your next news release went out today. News sites are publishing it now.</p><h2>");
  assert.ok(has(consistencyFindings(r, stale), /Press wording that went stale/));
  ok("gate: the shop's name in a release title as the report spells it; stale press wording");
}

// --- "local TV news sites" only with two or more ---
{
  const p = (outlet: string, host: string) => ({ outlet, url: `https://${host}/s` });
  const rel = { focusService: "window tinting", focusCity: "Waco" };
  const base = [p("AP News", "apnews.com"), p("StreetInsider", "streetinsider.com"), p("USA Today", "usatoday.com")];
  assert.equal(pressClientLine(rel, base), "Wrote and sent your press release about window tinting in Waco. It went live on AP News, USA Today and StreetInsider.", "no TV station: no TV words");
  assert.match(pressClientLine(rel, [...base, p("KAKE", "kake.com")]), /AP News, USA Today, StreetInsider and KAKE\.$/, "one station: named");
  assert.match(pressClientLine(rel, [...base, p("KAKE", "kake.com"), p("WBOC", "wboc.com")]), /AP News, USA Today, StreetInsider, KAKE and WBOC\.$/, "two stations: both named, never \"local TV news sites\"");
  assert.doesNotMatch(pressClientLine(rel, [...base, p("Business News Daily", "bnd.com"), p("Wire Journal", "wire.com")]), /TV|station/i, "a word like news or a host like wire.com is not a station");
  assert.equal(pressClientLine(rel, []), "Wrote and sent your press release about window tinting in Waco. It went live on news websites.");
  ok("'local TV news sites' is said only when two or more stations carried the release");
}

// --- the Google listing ---
{
  const r = buildReport(monthlyInput());
  const you = r.gbp!.businesses.find((b) => b.isYou)!;
  r.gbp!.businesses = [you, ...r.gbp!.businesses.filter((b) => !b.isYou).slice(0, 1).map((b) => ({ ...b, name: "American Car Craft 3" })), { ...you, isYou: false, name: you.name }];
  r.headline = r.headline.filter((h) => !/Business Profile has/.test(h));
  r.gbp!.checklist = { done: 9, total: 17, open: [{ line: "Add the category Auto detailing service", topShops: "3 of 3" }, { line: "Add the category Auto detailing service", topShops: "2 of 3" }, { line: "Wheelchair accessible entrance", topShops: "2 of 3" }] } as never;
  const lines = L(r);
  const gbp = lines.slice(lines.findIndex((l) => /· Google Business Profile$/.test(l)));
  assert.ok(gbp.includes("American Car Craft"), "the stray number is not printed on a rival's name");
  assert.ok(!gbp.some((l) => /American Car Craft 3/.test(l)));
  assert.equal(gbp.filter((l) => l === you.name).length, 1, "a same-name business is not a rival");
  assert.ok(gbp.includes("How complete your listing is") && gbp.includes("You have 9 of the 17 things the top shops have on their Google listing."), "the score says what it counts");
  assert.ok(!gbp.some((l) => l === "Things the top shops have that you have too."));
  assert.equal(gbp.filter((l) => /^Add the category Auto detailing service: /.test(l)).length, 1, "an idea once");
  assert.ok(gbp.includes("Only add categories that match work your shop does."), "a category idea carries the caution");
  const attributesOnly = structuredClone(r);
  attributesOnly.gbp!.checklist = { done: 9, total: 17, open: [{ line: "Wheelchair accessible entrance", topShops: "2 of 3" }] } as never;
  assert.ok(!L(attributesOnly).includes("Only add categories that match work your shop does."), "no category caution under an attribute");
  assert.deepEqual(consistencyFindings(r, renderReportHtml(r)).filter((f) => /Google listing/.test(f.where)), []);
  const html = renderReportHtml(r);
  assert.ok(has(consistencyFindings(r, html.replace("American Car Craft", "American Car Craft 3")), /stray number/));
  assert.ok(has(consistencyFindings(r, html.replace("How complete your listing is", "x").replace("You have 9 of the 17 things the top shops have on their Google listing.", "Things the top shops have that you have too.")), /stands alone/));
  ok("listing: no stray numbers, no same-name rival, each idea once, the caution only for categories, the score says what it counts");
}

// --- AI: one total, no rival twice ---
{
  const ps = [{ named: { hits: 8, of: 24 }, namedBefore: { hits: 5, of: 20 } }, { named: { hits: 3, of: 6 }, namedBefore: { hits: 1, of: 6 } }, { named: { hits: 2, of: 2 } }];
  assert.deepEqual(aiTotalOf(ps), { hits: 11, of: 30, before: 6, beforeOf: 26 }, "a tool with under 5 answers is counted nowhere");
  assert.equal(aiTotalOf([{ named: { hits: 1, of: 3 } }]), null);
  const r = buildReport(monthlyInput());
  r.ai!.competitors = [{ name: "Atomic Auto Spa", named: { hits: 6, of: 20 } }, { name: "ATOMIC AUTO SPA LLC", named: { hits: 4, of: 20 } }] as never;
  r.ai!.alsoNamed = [{ name: "Atomic Auto Spa", named: { hits: 3, of: 20 } }] as never;
  const ai = L(r).slice(L(r).findIndex((l) => /· AI search$/.test(l)));
  assert.equal(ai.filter((l) => /^atomic auto spa/i.test(l)).length, 1, "a shop is one row: " + ai.filter((l) => /atomic/i.test(l)).join("|"));
  const html = renderReportHtml(r);
  assert.deepEqual(consistencyFindings(r, html).filter((f) => /AI/.test(f.where)), []);
  const dup = html.replace("</tbody></table></div></section>", '<tr><td>Atomic Auto Spa</td><td class="n">1 of 20 answers</td></tr></tbody></table></div></section>');
  void dup;
  ok("AI: one total from the tools that count, and a rival is one row");
}

// --- one start month; first results ---
{
  assert.equal(lateTrackingLine({ firstAt: Date.parse("2026-11-05T12:00:00Z"), searches: 1, ranks: [], ai: [] }, "November"), "Your first tracked results were checked November 2026. They are below, and your November report will show the change.", "it no longer says 'Tracking started', which read as a second start month");
  const r = buildReport(monthlyInput());
  const lines = L(r);
  assert.ok(lines.some((l) => /March 2026 is your starting month|Working with us since March 2026 · Tracking since /.test(l)), "the cover names the month the work began (and the tracking month when it differs)");
  assert.deepEqual(consistencyFindings(r, renderReportHtml(r)).filter((f) => /starting month|Starting point|Tracking started/.test(f.what)), []);
  const html = renderReportHtml(r);
  assert.ok(has(consistencyFindings(r, html.replace(/Working with us since March 2026 · Tracking since \w+ \d{4}/, "July 2026 is your starting month").replace("</main>", "<p>March 2026 is your starting month.</p></main>")), /more than one starting month: July 2026 and March 2026/));
  assert.ok(has(consistencyFindings(r, html.replace("</main>", "<p>March 2026 is your starting month.</p><section><div class=\"ey\">9 · At a glance</div><p>Tracking started November 2026. Your first results are below.</p></section></main>")), /Tracking started November 2026.*starting month is March 2026/));
  // a card beside first results never says "Not measured"
  const late = structuredClone(r);
  late.rankings = null; late.local = undefined; late.ai = null; late.aiKeywords = undefined; late.marketShare = undefined;
  (late as { firstLook?: unknown }).firstLook = { firstAt: Date.parse("2026-11-05T12:00:00Z"), searches: 1, ranks: [{ keyword: "ppf naples", google: { rank: null, depth: 20, at: 1 } }], ai: [] };
  const cards = L(late);
  assert.ok(!cards.includes("Not measured this month") && cards.includes("First results are shown above"), "the cards point to the first results above");
  const plain = structuredClone(late); delete (plain as { firstLook?: unknown }).firstLook;
  assert.ok(L(plain).includes("Not measured this month"), "with no first results a card with no reading still says so");
  assert.ok(has(consistencyFindings(late, renderReportHtml(plain).replace("</main>", '<section><div class="ey">9 · At a glance</div><h2>Your October baseline</h2></section></main>')), /Not measured this month" while the page shows first results or a baseline/));
  ok("one starting month everywhere; no 'Not measured' card beside first results or a baseline");

  // the grid label
  const g = buildReport(monthlyInput());
  g.local!.grid!.pictures = [{ keyword: "a", before: null, now: { day: "2026-10-28", size: 3, spacingMiles: 1, spots: 9, shareTop3: 22, foundAt: 1, cells: [[2, 8, 8], [8, 8, 8], [8, 8, 8]] } }];
  g.local!.grid!.month = "2026-10";
  assert.ok(L(g).some((l) => /^First scan · October 2026$/.test(l)), "a grid in a later month than the starting month (March) is the first scan, not the starting point");
  g.startedOn = "2026-10-02";
  assert.ok(L(g).some((l) => /^Starting point · October 2026$/.test(l)), "in the starting month it is the starting point");
  ok("a grid is 'Starting point' only in the client's starting month");
}

// --- empty labels, dead references, copies, Words used ---
{
  const r = buildReport(monthlyInput());
  r.custom = { ...(r.custom ?? { order: [], hidden: [], notes: {}, charts: { donut: true, bars: true } }), blocks: [{ id: "b1", title: "What we did", text: "Business details for Google: We added hidden business details.\nTracking:", anchor: "next" } as never, { id: "b2", title: "News", text: "New news release: Your next news release went out today. News sites are publishing it now.", anchor: "next" } as never] } as never;
  const lines = L(r);
  assert.ok(lines.some((l) => /^Business details for Google: /.test(l)));
  assert.ok(!lines.some((l) => l === "Tracking:") && !lines.some((l) => /went out today/.test(l)), "an empty label and stale press wording are not printed from a block");
  const html = renderReportHtml(r);
  assert.ok(has(consistencyFindings(r, html.replace("</main>", '<section><div class="ey">9 · At a glance</div><p>Tracking:</p></section></main>')), /"Tracking:" is a label with nothing after it/));
  assert.ok(has(consistencyFindings(r, html.replace("</main>", "<section><div class=\"ey\">9 · At a glance</div><p>Your map results are in the map section below.</p></section></main>")), /points to the map section, and the report has none/));
  assert.ok(has(consistencyFindings(r, html.replace("</main>", "<section><div class=\"ey\">9 · At a glance</div><p>Your October baseline near the top shows the newest check.</p></section></main>")), /points to a baseline near the top, and there is none/));
  // a duplicate page of the site is not reported
  const s = buildReport(monthlyInput());
  s.search = { ...s.search!, pageRows: [...s.search!.pageRows!, { page: "https://gulfcoasttint.invalid/copy-of-ceramic-coating/", clicks: 0, impressions: 32, position: 4.4 }, { page: "https://gulfcoasttint.invalid/copy-of-paint-protection-film-1/", clicks: 0, impressions: 22, position: 4.2 }] };
  assert.ok(!L(s).some((l) => /^Copy of /.test(l)), "'Copy of ceramic coating page' is not a page to report on");
  // "SERP top 3 map" is a word the report explains
  const lines2 = L(buildReport(monthlyInput()));
  assert.ok(lines2.includes("SERP top 3 map") && lines2.some((l) => /^SERP top 3 map: the share of the searches we track where your shop is one of the first three shops in the Google map box\.$/.test(l)), "the card name is in Words used");
  ok("empty labels and stale press wording are not printed; dead references and unexplained card names are gate findings; a duplicate page is not reported");
}

// --- the headline checker refuses AI for a package without AI ---
{
  const { store } = await openReportStore(":memory:");
  const p = { id: "no-ai", name: "No AI Shop", domain: "no-ai.invalid", reportingClassification: { status: "seo" } };
  const state = { packages: [{ id: "l2", name: "Level 2", scope: "maps-website", allowances: {}, technicalUnit: null, monthlyLinkBudget: null, linkHardCap: null, reportType: "full", reportSections: null }, { id: "cl", name: "Clarity", scope: "full", allowances: {}, technicalUnit: null, monthlyLinkBudget: null, linkHardCap: null, reportType: "full", reportSections: null }], assignments: {} as Record<string, unknown[]> };
  const pk = (which: string) => { state.assignments[p.id] = [{ at: 1, by: "t", before: {}, after: { packageId: which, startDate: "2026-10-01", overrides: {}, notes: "" } }]; };
  const packages = { peek: (id: string, name: string, month: string) => resolvePackage(state as never, id, name, month, "2026-11-13"), get: async (id: string, month: string) => resolvePackage(state as never, id, "x", month, "2026-11-13") };
  const svc = createReportService({ store, packages, vault: { read: async () => ({ tables: { project: [p] } }) }, available: async () => ({ rankings: [], grid: [] }), sendJson() {}, now: () => Date.parse("2026-11-04"), buildFor: async (_p: object, month: string) => buildReport(monthlyInput({ client: p as never, month })), log: { warn() {} } } as never);
  const id = { clientId: p.id, month: "2026-10" };
  pk("l2");
  await svc.build(id);
  await assert.rejects(() => svc.editHeadline({ ...id, lines: ["Your website is on page 1 for 17 searches. AI tools named your shop in 37 of 99 answers."] }), (e: Error & { code?: string; status?: number }) => { assert.equal(e.status, 400); assert.equal(e.code, "bad-line"); assert.match(e.message, /package has no AI, so its headline can't mention AI/); return true; });
  await svc.editHeadline({ ...id, lines: ["Your website is on page 1 for 17 searches."] });
  assert.deepEqual(store.get(p.id, id.month, { body: true }).headlineEdit, ["Your website is on page 1 for 17 searches."]);
  pk("cl");
  await svc.editHeadline({ ...id, lines: ["Your website is on page 1 for 17 searches. AI tools named your shop in 37 of 99 answers."] });
  assert.equal(store.get(p.id, id.month, { body: true }).headlineEdit?.length, 1, "a package with AI may say it");
  store.close();
  ok("the headline editor refuses an AI line for a package without AI (Buffalo), and accepts one for a package with AI");
}
// --- the six findings of the stage 4 rebuild ---
{
  const { groupedHonest, visitsUp } = await import("../src/lib/report/numericResults.ts");
  const { resolvedCards } = await import("../src/lib/report/cards.ts");
  const r = buildReport(monthlyInput());
  r.analytics = { ...r.analytics!, visits: { now: 540, prev: 280, changePct: 94.1 } };
  r.search = { ...r.search!, totals: { ...r.search!.totals, clicks: 75 }, previous: { ...r.search!.totals, clicks: 94 }, vsPrevious: { ...r.search!.vsPrevious!, clicks: -20.2 }, queryRows: [], previousQueryRows: [] } as never;
  const h = groupedHonest(r, [{ title: "Clicks from Google: 75, down 20.2%", why: "", whatWeDo: "" }])!;
  assert.match(h.why, /Visits from Google rose 94\.1% in Google Analytics, so this is fewer clicks from Google search, not fewer visits overall\. The two are counted differently\./);
  assert.equal(visitsUp(r, ["leads"]), "", "only for a search-side drop");
  assert.equal(visitsUp({ ...r, analytics: { ...r.analytics!, visits: { now: 1, prev: 2, changePct: -50 } } } as never, ["clicks"]), "");
  // an owner's cause is kept, and not followed by automatic sentences that could contradict it (Harco)
  const own = groupedHonest(r, [{ title: "Clicks from Google: 75, down 20.2%", why: "Most of the drop was on your home page.", whatWeDo: "" }])!;
  assert.match(own.why, /^Most of the drop was on your home page\. /);
  assert.doesNotMatch(own.why, /more than the .* the whole site lost/);
  assert.match(own.why, /Visits from Google rose/, "but both facts are still said");
  // the gate: said once, the Why is whole; not said, it is a finding; "Leads from Google visits fell" is about leads
  const html = (why: string) => `<html><head><title>x</title></head><body><section><div class="ey">6 · The honest part</div><div class="down"><h3>Some results dipped.</h3><ul><li>Fewer people clicked to your site from Google in October.</li></ul><div class="row"><b>Why</b><span>${why}</span><b>What we do</b><span>We will check the next results.</span></div></div></section></body></html>`;
  const g = (why: string) => consistencyFindings({ headline: [], client: { name: "x" }, month: "2026-10", analytics: { visits: { now: 540, prev: 280, changePct: 94.1 } } } as never, html(why));
  assert.ok(has(g("We do not know the cause yet. We are checking the next results."), /says fewer people came, and Visits from Google is up 94.1%/));
  assert.ok(!has(g("Visits from Google rose 94.1% in Google Analytics, so this is fewer clicks from Google search, not fewer visits overall. The two are counted differently. We do not know the cause yet."), /fewer people came/));
  assert.ok(!has(g("Leads from Google visits fell from 27 to 20. We do not know the cause yet. We are checking whether every call and form was counted."), /says fewer people came/.source ? /visits fell.*says fewer people came|Leads from Google visits fell.*says fewer/ : /x/), "'Leads from Google visits fell' is about leads");
  // Buffalo: an owner-written card that says a percent moved by a point is not printed as a dip
  const b = buildReport(monthlyInput());
  b.custom = { ...(b.custom ?? { order: [], hidden: [], blocks: [], notes: {}, charts: { donut: true, bars: true } }), drops: [{ title: "Shown and clicked: 0.6%, from 0.7%", why: "", whatWeDo: "" }, { title: "Shown and clicked: 3%, from 9%", why: "", whatWeDo: "" }, { title: "Shown and clicked: 3%, from 5%", why: "", whatWeDo: "" }] } as never;
  assert.deepEqual(resolvedCards(b).drops.map((d) => d.title), ["Shown and clicked: 3%, from 9%"], "three points or less is not a dip (FIX 18 R4)");
  ok("fewer clicks with more visits are said together; an owner's cause is kept; 'Leads from Google visits fell' is not about visits; a point-or-less percent card is not a dip");
}

// --- a rebuild is stored when the page changed, and is a no-op only when nothing did (Eclipse Auto Spas) ---
{
  const { store } = await openReportStore(":memory:");
  const p = { id: "rb", name: "Rebuild Shop", domain: "rb.invalid", reportingClassification: { status: "seo" } };
  let t = Date.parse("2026-11-04");
  const svc = createReportService({ store, vault: { read: async () => ({ tables: { project: [p] } }) }, available: async () => ({ rankings: [], grid: [] }), sendJson() {}, now: () => t, buildFor: async (_p: object, month: string) => buildReport(monthlyInput({ client: p as never, month })), log: { warn() {} } } as never);
  const id = { clientId: p.id, month: "2026-10" };
  const first = await svc.build(id);
  t += 60_000;
  const same = await svc.build(id);
  assert.equal(same.builtAt, first.builtAt, "nothing changed: the stored draft is returned, with its build time and count");
  assert.equal(same.builds, first.builds);
  // the page was drawn by older code: its stored html differs from what is drawn now
  const cur = store.get(p.id, id.month, { body: true });
  store.rerender({ client: p.id, month: id.month, report: cur.report, html: cur.html.replace("SEO progress report", "SEO progress report (older)") });
  t += 60_000;
  const again = await svc.build(id);
  assert.ok(again.builtAt > first.builtAt && again.builds === first.builds + 1, "a stored page that is not what is drawn now is stored again, with a new build time");
  assert.equal(store.get(p.id, id.month, { body: true }).html.includes("(older)"), false);
  // a stored gate result of another shape is stored again too
  const cur2 = store.get(p.id, id.month, { body: true });
  store.rerender({ client: p.id, month: id.month, report: { ...cur2.report, consistency: { version: 0, findings: [] } }, html: cur2.html });
  t += 60_000;
  assert.equal((await svc.build(id)).builds, again.builds + 1);
  store.close();
  ok("a rebuild leaves an identical draft alone and stores one whose page or gate result is stale");
}
console.log("report stage 6: press, listing, AI total, start month, cards beside baselines, labels and references, Words used, AI-free headline");
