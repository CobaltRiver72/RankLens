// FIX 18 batch 2: R3-R13 in the engine (one rule for all reports). Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_fix18_check.ts
import assert from "node:assert/strict";
import { buildReport, renderReportHtml } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { consistencyFindings, printedLines, storyFindings } from "../src/lib/report/consistency.ts";
import { cleanPriorities, plainStep, taskOf, stageOf, repeatsFinishedWork } from "../src/lib/report/clientCopy.ts";
import { visitsUp, searchDecline, groupedHonest, unknownCause } from "../src/lib/report/numericResults.ts";
import { autoCards } from "../src/lib/report/cards.ts";
import { mergeRivals, sameShop } from "../src/lib/report/rivalNames.ts";
import { isOwnServiceIdea, isOffTradeCategory, isAttributeIdea } from "../src/lib/report/gbpPart.ts";
import { isSystemPage, pageLabels } from "../src/lib/report/pageUrl.ts";
import { dropEmptyColumns } from "../src/lib/report/neverEmpty.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const has = (fs: { where: string; what: string }[], re: RegExp) => fs.some((f) => re.test(`${f.where} ${f.what}`));

// --- R5/R6: plain words, and a NEW step ---
{
  const say = (t: string) => cleanPriorities([{ text: t }], { done: ["Developed a new services structure for your Google listing.", "Mapped out your Google posts for the coming month.", "Benchmarked your Google listing against the leading shops near you."], clientName: "Shop" }).cards.map((c) => c.text).join(" | ");
  assert.equal(plainStep("Review your Google listing against the services you offer."), "Add the services you offer that are still missing from your Google listing.");
  assert.equal(plainStep("Weekly updates: Prepare Google listing posts about Boat Detailing & Coating."), "Publish a new post on your Google listing every week about Boat Detailing & Coating.");
  assert.equal(plainStep("Compare your listing with real competing shops."), "Use what we found about the top shops to close the gaps on your Google listing.");
  const buffalo = say("Review hidden business and service information on your paint protection page. Choose fitting new types. Check technical issues before making fixes Prepare an SEO blog and a location page for your website.");
  assert.equal(buffalo, "Add the behind-the-scenes business details Google reads to your paint protection page. Fix the technical problems we found on your website. Write a new blog post and a page for a nearby area you serve.");
  assert.doesNotMatch(buffalo, /hidden|fitting|SEO blog|schema/i);
  const rochester = say("Fix technical issues for your services and point your old blog addresses to the new ones. Show the right author details on your blog posts. Prepare a blog post and a location page for your website.");
  assert.doesNotMatch(rochester, /blog addresses|Prepare a blog post and a location page/);
  assert.match(rochester, /make sure links to your old blog posts reach the right pages/);
  const html = say("Google listing and posts. Review your Google listing against the services you offer. Weekly updates: Prepare Google listing posts about ceramic coating.");
  assert.equal(storyFindings(["Developed a new services structure for your Google listing.", "Mapped out your Google posts for the coming month.", html], []).length, 0, "none of the three story_check repeats is left: " + html);
  // the owner's own cards are untouched
  assert.equal(cleanPriorities([{ text: "Review hidden business and service information. Choose fitting new types." }], { done: [], owner: true }).cards[0].text, "Review hidden business and service information. Choose fitting new types.");
  ok("R5/R6: a next priority is plain words and a new step (owner cards stay as written)");
}

// --- R4: the honest part's facts ---
{
  const base = buildReport(monthlyInput());
  const withS = (clicks: number, prev: number, vs: number, up: number) => ({ ...base, analytics: { ...base.analytics!, visits: { now: 200, prev: 100, changePct: up } }, search: { ...base.search!, totals: { ...base.search!.totals, clicks }, previous: { ...base.search!.totals, clicks: prev }, vsPrevious: { ...base.search!.vsPrevious!, clicks: vs }, queryRows: [], previousQueryRows: [], pageRows: [], previousPageRows: [], watch: { pages: [] } } }) as typeof base;
  // Saints: clicks ROSE 36%, visits rose 77.8%, only the times shown dipped: never "fewer clicks"
  const saints = visitsUp(withS(136, 100, 36, 77.8), ["impressions"], ["Times shown in Google: 6,947, down 7.8%"]);
  assert.doesNotMatch(saints, /fewer clicks/);
  assert.match(saints, /Clicks from Google search rose 36%, and visits from Google rose 77\.8% in Google Analytics\. The times your site was shown dipped \(clicks did not\)\./);
  assert.match(visitsUp(withS(70, 100, -30, 50), ["clicks"], []), /so this is fewer clicks from Google search/, "when clicks did fall");
  // brand math: a segment bigger than the site is not said; "Together" is the sum of the parts said
  const seg = (now: [number, number], before: [number, number], total: [number, number]) => ({ ...withS(total[1], total[0], 0, 0), search: { ...withS(total[1], total[0], 0, 0).search!, queryRows: [{ query: "shop", branded: true, clicks: now[0], impressions: 1, position: 1 }, { query: "tint", clicks: now[1], impressions: 1, position: 1, brandClass: "non-brand" }], previousQueryRows: [{ query: "shop", branded: true, clicks: before[0], impressions: 1, position: 1 }, { query: "tint", clicks: before[1], impressions: 1, position: 1, brandClass: "non-brand" }] } }) as typeof base;
  assert.equal(searchDecline(seg([60, 30], [100, 40], [196, 130])).why, "Searches for your shop's name fell from 100 to 60 clicks. Searches for your services fell from 40 to 30 clicks. These are the searches Search Console lists by name; it leaves some out, so they are not all of your clicks.", "parts that fit inside the site's own clicks are said");
  const eclipse = searchDecline(seg([35, 60], [57, 59], [154, 136])).why;
  assert.match(eclipse, /That is 22 clicks, more than the 18 the whole site lost, because other searches gained 4\./, eclipse);
  assert.doesNotMatch(searchDecline(seg([200, 14], [260, 28], [196, 130])).why, /fell from 260/, "a segment bigger than the whole site is a different count: not said");
  assert.equal(searchDecline(seg([27, 14], [61, 28], [196, 130])).why, "", "Alta Mere: Search Console lists 45% of last month's clicks and 32% of this month's: two different samples are not compared");
  ok("R4: 'fewer clicks' only when clicks fell; a part is never bigger than the whole; Together is the sum of the parts");
  // tiny changes are not dips
  const dips = (r: typeof base) => autoCards(r).drops.map((d) => d.title);
  const pos = (now: number, was: number) => ({ ...base, search: { ...base.search!, totals: { ...base.search!.totals, position: now }, previous: { ...base.search!.totals, position: was }, vsPrevious: { ...base.search!.vsPrevious!, position: now - was } } }) as typeof base;
  assert.ok(!dips(pos(22.5, 21.9)).some((t) => /Average place/.test(t)), "0.6 places is not a dip");
  assert.ok(dips(pos(25.5, 21.9)).some((t) => /Average place/.test(t)), "3.6 places is");
  // the Why does not say "we do not know" with the figures again
  const h = groupedHonest(withS(70, 100, -30, 0), [{ title: "Clicks from Google: 70, down 30%", why: "", whatWeDo: "" }])!;
  assert.doesNotMatch(h.why, /do not know|fell from 100 to 70/);
  assert.match(h.why, /We checked /);
  assert.equal(unknownCause(["clicks"], true).includes("found no single change"), false);
  ok("R4: tiny changes are not dips; the Why says what was checked, not 'we do not know' and the figures again");
  // a map-rank card is not "map grids"
  const t = groupedHonest(base, [{ title: "Stayed and looked around: 69%, from 81%", why: "", whatWeDo: "" }, { title: "Top 3 on the Google map (of the 84 searches read at both times): 18, from 21", why: "", whatWeDo: "" }])!.title;
  assert.equal(t, "Time on your site and Google map rankings dipped in October.");
  ok("R4: 'map grids dipped' is said only for a grid; the searches' top-3 count is 'Google map rankings'");
}

// --- R7 / R12 / R13 on a drawn page ---
{
  const gbp = (visits: { visits: number; before: number | null; leads: number; leadsBefore: number | null } | null, checklistOpen: { line: string; topShops: string | null }[] = []) => buildReport({ ...monthlyInput(), gbp: { month: "2026-10", businesses: [{ name: "Demo Shop", isYou: true, newReviews: null, rating: 4.8, totalReviews: 120, replies: { answered: 90, of: 120 }, posts: null, photosAdded: null }, { name: "Alpha Auto Spa", isYou: false, newReviews: null, rating: 4.6, totalReviews: 80, replies: { answered: 10, of: 20 }, posts: null, photosAdded: null }, { name: "Beta Detail Co", isYou: false, newReviews: null, rating: 4.5, totalReviews: 10, replies: null, posts: null, photosAdded: null }], checklist: { done: 5, total: 9, open: checklistOpen }, visits, spam: null, history: null } as never });
  const r = gbp({ visits: 72, before: 10, leads: 7, leadsBefore: 1 });
  const g = r.analytics!.visits.now;
  const lines = printedLines(renderReportHtml(r));
  // R7: the listing's visits and leads are bigger than the Google ones: not "a part"
  if (72 > g) {
    assert.ok(!lines.some((l) => /They are a part of your Google visits and leads/.test(l)), "not said to be a part");
    assert.ok(lines.some((l) => /not a part of those totals/.test(l)));
    assert.ok(!lines.includes("Leads from those visits"), "the part-label is not used");
  }
  assert.deepEqual(storyFindings(lines, []).filter((f) => /bigger than the whole/.test(f.what)), []);
  // R12: a rival with no reply figures says "Not checked", no cell is empty
  const gl = lines.slice(lines.findIndex((l) => l === "Business"));
  const beta = gl.indexOf("Beta Detail Co");
  assert.equal(gl[beta + 3], "–", "the replies cell of the rival with none is a line of its own (no shifted row): " + gl.slice(beta, beta + 5).join("|"));
  // R12: ideas
  const ideas = gbp(null, [{ line: "Main category: Window tinting service", topShops: "2 of 3" }, { line: "Extra category: Window treatment store", topShops: "1 of 3" }, { line: "Extra category: Auto glass shop", topShops: "1 of 3" }, { line: "Wheelchair accessible entrance", topShops: "2 of 3" }]);
  ideas.setup = { ...(ideas.setup ?? {}), services: [{ name: "Window Tinting" }] } as never;
  const il = printedLines(renderReportHtml(ideas));
  const at = il.indexOf("Ideas from the top shops");
  assert.ok(at >= 0 && il.slice(at, at + 3).some((l) => /Auto glass shop: 1 of 3 shops\./.test(l)), "a real category idea stays");
  assert.ok(!il.some((l) => /Window treatment store/.test(l)), "no off-trade category");
  assert.ok(!il.some((l) => /Main category: Window tinting service/.test(l)), "the shop's own core service is not an idea (Window Tinting is one of its services)");
  assert.ok(il.includes("Details the top shops list on their profile") && il.some((l) => /^Wheelchair accessible entrance: 2 of 3 shops\.$/.test(l)));
  assert.ok(il.indexOf("Details the top shops list on their profile") > il.findIndex((l) => /^Only add categories/.test(l)), "the attribute sits after the category caution, not under it");
  assert.equal(isOwnServiceIdea("Extra category: Boat detailing service", ["Boat Detailing & Coating"]), true);
  assert.equal(isOffTradeCategory("Extra category: Window treatment store"), true);
  assert.equal(isAttributeIdea("Wheelchair accessible restroom"), true);
  ok("R7/R12: a listing part bigger than its whole is not called a part; no empty cell; no own service, attribute or off-trade category as a category idea");

  // R13: system pages, addresses in words, "No change", search operators
  assert.equal(isSystemPage("https://x.com/crm-privacy-policy/"), true);
  assert.equal(isSystemPage("https://x.com/terms-conditions"), true);
  assert.equal(isSystemPage("https://x.com/window-tinting"), false);
  const names = pageLabels(["x.com/ceramic-coating", "x.com/services/ceramic-coating"], () => "Ceramic coating page");
  assert.deepEqual(names, ["Ceramic coating page (ceramic coating)", "Ceramic coating page (services, ceramic coating)"]);
  assert.ok(has(consistencyFindings({ headline: [], client: { name: "x" }, month: "2026-10" } as never, `<html><head><title>x</title></head><body><section><div class="ey">5 · Visits and leads</div><p>Window tinting page (/elkhart-in/window-tinting)</p><p>site:shop.com</p><p>0 places better</p></section></body></html>`), /web address/));
  ok("R13: system pages, an address in copy, a search operator and a change of nothing are gone or flagged");
}

// --- the gate's story rules are rules on the data, not word matches (PM, 14 Nov) ---
{
  const f = (lines: string[], head: string[] = []) => storyFindings(lines, head).map((x) => x.what);
  // done vs next: by TASK and STAGE, whatever the words
  assert.equal(taskOf("Developed a new services structure for your Google listing."), "listing-services");
  assert.equal(taskOf("Review your Hilo listing, services and business details against competing shops."), "listing-competitors");
  assert.equal(stageOf("Review your Google listing against the services you offer."), "plan");
  assert.equal(stageOf("Add the services you offer that are still missing from your Google listing."), "do");
  assert.ok(repeatsFinishedWork("Review your Hilo listing, services and business details against competing shops.", ["Benchmarked your Google listing against the leading shops near you."]));
  assert.equal(repeatsFinishedWork("Use what we found about the top shops to close the gaps on your Google listing.", ["Benchmarked your Google listing against the leading shops near you."]), null, "a new step is not a repeat");
  assert.equal(repeatsFinishedWork("Publish a new post on your Google listing every week.", ["Mapped out your Google posts for the coming month."]), null);
  const page = ["2 · Our work", "Benchmarked your Google listing against the leading shops near you. October 2026", "3 · Next", "Review your Hilo listing against competing shops."];
  assert.ok(f(page).some((x) => /same task, at the same stage/.test(x)));
  // the automatic card turns the repeat into the new step
  assert.equal(cleanPriorities([{ text: "Review your Hilo listing, services and business details against competing shops." }], { done: ["Benchmarked your Google listing against the leading shops near you."] }).cards[0].text, "Use what we found about the top shops to close the gaps on your Google listing.");
  // "local TV news sites": by the stations the press section lists
  const press = (outlets: string) => ["Our work", "It went live on AP News and local TV news sites.", "10 · Press release and links", "Your press release appeared on", outlets];
  assert.ok(f(press("AP News Published November 2026 WBOC Published November 2026")).some((x) => /lists 1 TV station/.test(x)));
  assert.deepEqual(f(press("AP News Published November 2026 WBOC Published November 2026 KTEN Published November 2026")).filter((x) => /TV/.test(x)), [], "two stations: true");
  // two totals: named sets are fine, two unnamed totals are not
  assert.deepEqual(f(["21 of the 29 searches with a Google map reading are in the top 3. This table lists 9 of the 34 searches we track."]), []);
  assert.ok(f(["21 of your 29 searches are in the top 3; 9 of your 34 searches are listed."]).some((x) => /two totals/.test(x)));
  // a map note is checked against the table's own rows
  assert.deepEqual(f(["10 · Google results", "window tint naples (Naples)", "#1", "11 · The map", "window tint naples", "In the Google results table this search is the top shop on the map."]), []);
  assert.ok(f(["10 · Google results", "other search here (Naples)", "11 · The map", "window tint naples", "In the Google results table this search is the top shop on the map."]).some((x) => /not a row of that table/.test(x)));
  // a number that is only a number is not a redirect code
  assert.deepEqual(f(["Clicks", "301 clicks from Google"]), []);
  assert.ok(f(["Redirect 301 pages"]).some((x) => /internal wording/.test(x)));
  // first results: the page says they were checked in a later month and prints this month's
  const late = ["Test Shop · October 2026 SEO report", "Your first tracked results were checked November 2026. They are below.", "window tint (Naples)", "checked 30 Oct"];
  assert.ok(consistencyFindings({ headline: [], client: { name: "Test Shop" }, month: "2026-10" } as never, `<html><head><title>${late[0]}</title></head><body><p>${late[1]}</p><p>${late[3]}</p></body></html>`).some((x) => /first tracked results were checked in November 2026/.test(x.what)));
  ok("gate: story rules read the task, the stations, the sets and the rows, not the words");
}

// --- R7: pages against the site totals ---
{
  const search = (extra: string) => `<html><head><title>x</title></head><body><section><div class="ey">5 · Google search</div><div class="tile"><div class="lab">Clicks</div><div class="num">100</div><div class="small">x</div></div><div class="tile"><div class="lab">Times shown</div><div class="num">1,000</div><div class="small">x</div></div><h3>Google results by page</h3><table><thead><tr><th>Page</th><th>Clicks</th><th>Times shown</th><th>Clicked</th><th>Average place</th></tr></thead><tbody><tr><td>Home page</td><td>70</td><td>900</td><td>7%</td><td>3</td></tr><tr><td>Other page</td><td>40</td><td>300</td><td>13%</td><td>5</td></tr></tbody></table>${extra}</section></body></html>`;
  const g = (h: string) => consistencyFindings({ headline: [], client: { name: "x" }, month: "2026-10" } as never, h).map((f) => f.what);
  assert.ok(g(search("")).some((x) => /pages add up to 110 clicks and the site total is 100/.test(x)));
  assert.deepEqual(g(search('<p class="small">Search Console counts each page on its own, so the pages can add up to more than the whole site.</p>')).filter((x) => /pages add up/.test(x)), []);
  assert.ok(g(search("").replace("<td>900</td>", "<td>1,200</td>")).some((x) => /is shown 1,200 times, more than the whole site \(1000\)|more than the whole site/.test(x)));
  ok("R7: pages that add up to more than the site need the line that says so; a page shown more than the whole site is a finding");
}

// --- R14: leads rows make the whole; a visit can bring two leads ---
{
  const { fitToTotals } = await import("../src/lib/report/leadPages.ts");
  const fit = fitToTotals([{ page: "a.com/", visits: 20, leads: 6 }, { page: "a.com/b", visits: 1, leads: 2 }], { leads: 11, visits: 100 });
  assert.equal(fit.rows.reduce((n, r) => n + r.leads, 0), 11, "rows add up to the tile");
  assert.equal(fit.rows[fit.rows.length - 1].label, "Other pages");
  assert.match(fit.note, /A visit can bring more than one lead/);
  ok("R14: the leads table adds up to the tile; 2 leads from 1 visit is explained");
}

// --- R9: an earlier release is its own block, never one mixed list ---
{
  const r = buildReport(monthlyInput());
  const pl = (outlet: string, host: string) => ({ outlet, url: `https://${host}/story`, indexing: [] });
  r.pr = { releases: [{ headline: "News", status: "published", placements: 3, live: 3, independentSources: 3 }], spend: "", summary: "" };
  r.publicationCampaigns = [
    { releaseId: "aug", campaignMonth: "2026-08", headline: "Shop Offers Tint in August", placements: [pl("USA Today", "usatoday.com"), pl("Telegraph Herald", "thmedia.com")], indexing: [] },
    { releaseId: "nov", campaignMonth: "2026-10", headline: "Shop Opens Second Location", placements: [pl("AP News", "apnews.com"), pl("StreetInsider", "streetinsider.com")], indexing: [] },
  ] as never;
  const l = printedLines(renderReportHtml(r));
  const press = l.slice(l.findIndex((x) => /· Press release and links$/.test(x)));
  const at = (re: RegExp) => press.findIndex((x) => re.test(x));
  assert.ok(at(/^Your press release appeared on$/) >= 0 && at(/^Earlier release \(August 2026\)$/) > at(/^Your press release appeared on$/), "the newest release first, the earlier one in its own block");
  const cur = press.slice(at(/^Your press release appeared on$/), at(/^Earlier release/)).join(" ");
  const earlier = press.slice(at(/^Earlier release/)).join(" ");
  assert.ok(/AP News/.test(cur) && !/USA Today|Telegraph/.test(cur) && /USA Today/.test(earlier) && !/AP News|StreetInsider/.test(earlier.split("Google Business")[0]), "each release has its own outlets");
  assert.ok(/Shop Opens Second Location/.test(cur) && /Shop Offers Tint in August/.test(earlier));
  ok("R9: the current release first; an earlier release in its own 'Earlier release (August 2026)' block with its own outlets");
}

// --- R8, option B (Kalraj 14 Nov): a client whose first tracked results are dated after the month prints no result of the month ---
{
  const base = buildReport(monthlyInput());
  assert.ok(base.rankings, "fixture: the report has October ranks");
  const withRanks = printedLines(renderReportHtml(base));
  assert.ok(withRanks.some((l) => /^\d+ · Google results$/.test(l)), "without the rule the ranks print");
  const held = { ...base, firstLook: { firstAt: Date.parse("2026-11-03"), searches: 2, ranks: [{ keyword: "window tint naples", google: { rank: 4, depth: 20, at: Date.parse("2026-11-03") }, map: { rank: 1, depth: 100, at: Date.parse("2026-11-03") } }], ai: [] } } as typeof base;
  const html = renderReportHtml(held), lines = printedLines(html);
  assert.ok(lines.some((l) => /^First look \(checked November 2026\)$/.test(l)), "the first look prints (also without AI)");
  assert.ok(lines.some((l) => /^Your first tracked results were checked November 2026\./.test(l)));
  for (const re of [/^\d+ · Google results$/, /^\d+ · The map$/, /^\d+ · Search results$/, /^\d+ · Your services$/, /checked \d+ Oct/, /^Map grid for /, /^(?:Top shop on the Google map|Top 3 on the Google map|First page of Google) /, /search visibility/i]) assert.ok(!lines.some((l) => re.test(l)), `no ${re} for a client under the rule`);
  assert.deepEqual(consistencyFindings(held, html).filter((f) => /count as setup/.test(f.what)), [], "the gate is quiet when nothing of the month prints");
  // and the gate asks when something does
  const leaky = html.replace("</main>", `<section><div class="ey">9 · Google results</div><p>checked 30 Oct</p></section></main>`);
  assert.ok(consistencyFindings(held, leaky).some((f) => /count as setup, and it still prints a Google results table/.test(f.what)));
  // a client NOT under the rule is unchanged
  assert.deepEqual(printedLines(renderReportHtml({ ...base, firstLook: undefined })), withRanks);
  ok("R8/B: a first-look client prints no result of the month (rows, service ranks, grids, wins, score); the gate checks it; other clients are unchanged");
}

// --- the work list's press line names the stations, whatever the stored client line says ---
{
  const { namedPressLines } = await import("../src/lib/report/layoutV2.ts");
  const r = buildReport(monthlyInput());
  const pl = (outlet: string, host: string) => ({ outlet, url: `https://${host}/story`, indexing: [] });
  r.publicationCampaigns = [{ releaseId: "x", campaignMonth: "2026-10", headline: "Shop Opens", placements: [pl("AP News", "apnews.com"), pl("StreetInsider", "streetinsider.com"), pl("WBOC", "wboc.com")], indexing: [] }] as never;
  r.workGroups = [{ area: "off", label: "Off", items: [{ id: "pr", line: "Wrote and sent your press release about ceramic coating in York. It went live on AP News, StreetInsider, WBOC and local TV news sites.", doneOn: "2026-10-20", kind: "pr" }] }] as never;
  const fixed = namedPressLines(r).workGroups[0].items[0].line;
  assert.equal(fixed, "Wrote and sent your press release about ceramic coating in York. It went live on AP News, StreetInsider and WBOC.");
  assert.ok(!printedLines(renderReportHtml(r)).some((l) => /local TV news sites/.test(l)));
  assert.equal(r.workGroups[0].items[0].line.includes("local TV"), true, "the stored report is not changed");
  // schema-speak in an automatic priority is plain words
  assert.equal(cleanPriorities([{ text: "Website technical work. We are correcting the hidden business details on your website so Google sees the right phone number and city." }], { done: [] }).cards[0].text, "Website technical work. We are correcting the behind-the-scenes business details on your website so Google sees the right phone number and city.");
  assert.doesNotMatch(cleanPriorities([{ text: "Review your paint protection page's hidden business and service information. Add suitable schema types and fix confirmed technical issues." }], { done: [] }).cards[0].text, /schema|hidden/i);
  ok("the work list's press line names the stations from the press data; automatic priorities carry no schema-speak");
}


{
  assert.ok(sameShop("Greeley Auto Spa", "Greeley Auto Spa / Sun Stoppers") && sameShop("Foss Audio & Tint", "Foss Audio and Tint") && sameShop("T.C. Detailing", "TC Detailing LLC") && sameShop("Ceramic Pro", "Ceramic Pro Vancouver"));
  assert.ok(!sameShop("Pro", "Ceramic Pro") && !sameShop("Atomic Auto Spa", "Atlanta Auto Aesthetics"));
  const rows = mergeRivals([{ name: "Atomic Auto Spa", named: { hits: 9, of: 100 } }, { name: "Atomic Auto Spa LLC", named: { hits: 4, of: 100 } }, { name: "Other", named: { hits: 2, of: 100 } }]);
  assert.deepEqual(rows.map((x) => [x.name, x.named.hits]), [["Atomic Auto Spa", 9], ["Other", 2]]);
  ok("R10: a shop is one row however its name is written");
}

// --- R11: one Weakest, one Strongest; the map card says average ---
{
  const lines = printedLines(renderReportHtml(buildReport(monthlyInput())));
  assert.ok(lines.filter((l) => l === "Weakest").length <= 1 && lines.filter((l) => l === "Strongest").length <= 1);
  assert.ok(!lines.some((l) => /^of map spots in the top 3$/.test(l)), "the map grids card says it is an average over the grids");
  ok("R11: labels are one each; the map-spots card is labelled as an average");
}

// --- the dropped empty-column helper stays right ---
assert.match(dropEmptyColumns(`<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>x</td><td>1</td></tr></tbody></table>`), /<td>1<\/td>/);
console.log("report_fix18_check: ok");
