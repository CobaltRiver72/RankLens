// Historical monthly renderer coverage. Approved v2 output is covered by report_layout_v2_check and report_layout_v2_server_check.
// The four sections Kalraj built the tool for, in every monthly client report and in both brands (docs/REPORT-BRAND.md): Where you rank on Google (computer, phone and
// map, against a month ago and the start), Your Google Business Profile, Showing up in AI search, AI answers for your main searches. Pure: from the stored reads' shapes.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_sections_check.ts
import assert from "node:assert/strict";
import { buildRankings as buildRankingsForDevice, tableKeywords, withTiers, type RankCheck } from "../src/lib/report/rankings";
import { renderRankingsHtml } from "../src/lib/report/rankingsHtml";
import { buildGbpPart } from "../src/lib/report/gbpPart";
import { buildAiKeywordsPart } from "../src/lib/report/aiSearch";
import { aiReportPart } from "../src/lib/ai/report";
import { buildReport, legacyRenderReportHtml as renderReportHtml } from "../src/lib/report/monthly";
import { JARGON } from "../src/lib/report/brand/plain";
import { withoutBrandFurniture } from "../src/lib/report/brand/skin";
import { CLIENT, acmeBrand, monthlyInput, monthlyReport } from "./lib/brandFixture";

// These fixtures compare Computer and Phone explicitly; default Phone is covered in report_fixes_device_check.
const buildRankings = (...args: Parameters<typeof buildRankingsForDevice>) => buildRankingsForDevice(args[0], args[1], args[2], args[3], { ...args[4], selection: { devices: ["desktop", "mobile"], ...args[4]?.selection } });

const ok = (m: string) => console.log(`  ✓ ${m}`);
const visible = (html: string) => html.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&middot;/g, "·").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/\s+/g, " ");
const hits = (text: string, terms: readonly string[]) => terms.filter((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(text));
const at = (d: string) => Date.parse(`${d}T10:00:00Z`);
const org = (kw: string, d: string, pos: number | null, device = "desktop"): RankCheck => ({ keyword: kw, location: "Naples, FL", device, checkedAt: at(d), items: pos ? [...Array.from({ length: pos - 1 }, (_, i) => ({ type: "organic", rankGroup: i + 1, domain: `o${i}.example` })), { type: "organic", rankGroup: pos, domain: "shop.example", url: "https://shop.example/x/" }] : [{ type: "organic", rankGroup: 1, domain: "other.example" }] });
const map = (kw: string, d: string, pos: number | null): RankCheck => ({ keyword: kw, location: "Naples, FL", device: "desktop", checkedAt: at(d), items: pos ? [...Array.from({ length: pos - 1 }, (_, i) => ({ type: "maps", rankGroup: i + 1, title: `R${i}`, cid: `r${i}` })), { type: "maps", rankGroup: pos, title: "The Shop Naples", cid: "me" }] : [{ type: "maps", rankGroup: 1, title: "R", cid: "r" }] });
const ID = { domain: "shop.example", cids: ["me"], names: ["The Shop Naples"] };

// --- 1. Where you rank on Google: the numbers ---------------------------------------------------------------------------------------------------------
{
  const organic = [
    org("ceramic coating", "2026-03-04", 31), org("ceramic coating", "2026-03-04", 40, "mobile"), org("ceramic coating", "2026-10-02", 14), org("ceramic coating", "2026-10-28", 3), org("ceramic coating", "2026-10-27", 5, "mobile"), org("ceramic coating", "2026-10-02", 20, "mobile"),
    org("window tint", "2026-10-02", 9), org("window tint", "2026-10-28", 12), org("window tint", "2026-10-27", null, "mobile"),
    org("tint near me", "2026-10-28", 6),
  ];
  const maps = [map("ceramic coating", "2026-03-04", 9), map("ceramic coating", "2026-10-02", 5), map("ceramic coating", "2026-10-28", 2), map("window tint", "2026-10-02", 1), map("window tint", "2026-10-28", 4)];
  const r = buildRankings(organic, maps, ID, "2026-10", { startedOn: "2026-03-02", selection: { devices: ["desktop", "mobile"] } })!;
  const by = (k: string) => r.keywords.find((x) => x.keyword === k)!;
  const c = by("ceramic coating");
  assert.deepEqual([c.google.start, c.google.end], [14, 3], "a computer: a month ago and now");
  assert.deepEqual([c.phone?.start, c.phone?.end], [20, 5], "a phone: from the checks made on a phone only");
  assert.deepEqual([c.map.start, c.map.end], [5, 2]);
  assert.deepEqual(c.since, { checked: true, google: 31, phone: 40, map: 9,googleChecked:true,mapChecked:true }, "where it stood when the work began (the check nearest the start date)");
  assert.equal(by("window tint").phone?.end, null, "a phone check that did not find it: not in the results, not a made-up place");
  assert.equal(by("tint near me").phone, undefined, "no phone check stored: no phone figure");
  assert.equal(by("tint near me").mapRead, false, "no map check stored: not checked, not 'not listed'");
  assert.equal(by("tint near me").since?.checked, false, "no check near the start: not checked");
  assert.deepEqual(r.summary.sinceStart, { checked: 1,googleChecked:1,mapChecked:1, page1: { start: 0, now: 1 }, top3: { start: 0, now: 1 }, mapTop3: { start: 0, now: 1 } }, "counts at the start over the searches checked then");
  assert.deepEqual([r.summary.googleTop3Start, r.summary.mapTop3Start, r.summary.phone?.tracked], [0, 1, 2]);
  assert.deepEqual(r.summary.moves!.up.map((m) => [m.keyword, m.from, m.to]), [["ceramic coating", 14, 3]]);
  assert.deepEqual(r.summary.moves!.down.map((m) => [m.keyword, m.from, m.to]), [["window tint", 9, 12]]);
  assert.equal(buildRankings(organic, maps, ID, "2026-10")!.keywords.every((k) => k.since === undefined), true, "no start date: no 'at the start'");
  // the table: main searches first, at most 15, the rest summed with how many of them are on page 1
  const many = Array.from({ length: 30 }, (_, i) => `search ${i}`);
  const big = buildRankings(many.flatMap((k, i) => [org(k, "2026-10-02", 30), org(k, "2026-10-28", i % 3 === 0 ? 7 : 25)]), [], ID, "2026-10")!;
  const tiered = withTiers(big, [{ query: "search 29", tier: "money" }, { query: "search 1", tier: "supporting" }]);
  const t = tableKeywords(tiered, 15);
  assert.equal(t.shown.length, 15);
  assert.equal(t.shown[0].keyword, "search 29", "a main (money) search is listed first");
  assert.equal(t.rest.count, 15);
  assert.equal(t.rest.page1, t.shown.length === 15 ? tiered.keywords.filter((k) => !t.shown.includes(k) && (k.google.end ?? 99) <= 10).length : -1);
  assert.equal(tableKeywords(withTiers(buildRankings(many.slice(0, 4).flatMap((k) => [org(k, "2026-10-02", 30), org(k, "2026-10-28", 8)]), [], ID, "2026-10")!, []), 15).rest.count, 0, "few searches: nothing summed");
  ok("rankings: computer and phone positions, the map, a month ago and the start; counts with their change; biggest moves; main searches first, at most 15, the rest summed");
}

// --- 1b. A computer and a phone side by side, each with the day it was checked; a search checked on one device says so --------------------------------------
{
  const organic = [
    org("car wrap fresno", "2026-10-02", 60), org("car wrap fresno", "2026-10-28", null), org("car wrap fresno", "2026-10-05", 9, "mobile"), org("car wrap fresno", "2026-10-26", 4, "mobile"),
    org("tint near me", "2026-10-02", 8), org("tint near me", "2026-10-28", 6),
    org("phone only search", "2026-10-02", 12, "mobile"), org("phone only search", "2026-10-26", 10, "mobile"),
  ];
  const r = buildRankings(organic, [], ID, "2026-10")!;
  const by = (k: string) => r.keywords.find((x) => x.keyword === k)!;
  const car = by("car wrap fresno");
  assert.deepEqual([car.google.end, car.phone?.end], [null, 4], "the two devices differ: not in the results on a computer, #4 on a phone");
  assert.deepEqual(car.checkedOn, { computer: "2026-10-28", phone: "2026-10-26" }, "each device carries the day of its own check");
  assert.equal(car.computerRead, true);
  assert.deepEqual(by("tint near me").checkedOn, { computer: "2026-10-28", phone: null }, "a computer-only search: no phone day");
  assert.equal(by("phone only search").computerRead, false, "a phone-only search was never checked on a computer");
  assert.equal(by("phone only search").google.end, null);
  const html = renderRankingsHtml(r, "October 2026");
  const text = visible(html.replace(/<strong>Appearances \(impressions\):<\/strong>/g, "<strong>Appearances:</strong>")); // Approved glossary label explains this word; the rest still passes the full guard.
  assert.match(text, /Position 4[^<]*?checked 26 Oct/, "the phone position with its day");
  assert.match(text, /Not showing[^<]*?checked 28 Oct/, "the computer's 'not showing' with its day");
  assert.match(text, /Computer check only/, "a computer-only search says so instead of a blank");
  assert.match(text, /Phone check only/, "a phone-only search says so instead of 'not showing'");
  assert.match(text, /A computer and a phone often show different places/, "the table says why there are two columns");
  // a part stored before these fields: renders as it did (no day, no 'phone check only')
  const old = JSON.parse(JSON.stringify(r)) as typeof r;
  for (const k of old.keywords) {
    delete (k as { checkedOn?: unknown }).checkedOn;
    delete (k as { computerRead?: unknown }).computerRead;
  }
  const oldText = visible(renderRankingsHtml(old, "October 2026"));
  assert.doesNotMatch(oldText, /checked \d+ Oct|Not checked on a computer/, "an old part has no days to show and reads as before");
  assert.match(oldText, /On Google, phone/);
  ok("rankings: computer and phone side by side with each one's check day; a search checked on one device says so; an older stored part still renders");
}

// --- 2. Your Google Business Profile: from the stored reads -----------------------------------------------------------------------------------------------
{
  const day = (d: string) => Date.parse(`${d}T00:00:00Z`);
  const row = (name: string, o: Partial<{ cov: string | null; reaches: boolean; oct: number | null; answered: number; unanswered: number }> = {}) => ({ name, total: 100, rating: 4.7, coverage: { from: o.cov === undefined ? day("2025-11-01") : o.cov === null ? null : day(o.cov), reachesStart: !!o.reaches }, months: o.oct == null ? [] : [{ month: "2026-10", count: o.oct }], reply: { answered: o.answered ?? 3, unanswered: o.unanswered ?? 1 } });
  const full = buildGbpPart(
    {
      race: { hasMaps: true, you: row("Me", { oct: 5 }), rivalRows: [row("Rival A", { oct: 9 }), row("Rival B", { cov: "2026-10-20", oct: 2 }), row("Rival C", { oct: null })] },
      posts: { you: { name: "Me", postsRead: true, months: [{ month: "2026-10", count: 0 }], last30: 0, photos: { added: 3, days: 28 } }, rivalRows: [{ name: "Rival A", postsRead: true, months: [{ month: "2026-10", count: 8 }], last30: 8, photos: { added: null, days: null } }, { name: "Rival B", postsRead: false }] },
      checklist: { youKnown: true, summary: { open: 1, done: 5, total: 6 }, items: [{ label: "Add the category X", state: "open", status: "lacks", count: 2, of: 3 }, { label: "Hours", state: "done", status: "have", count: 3, of: 3 }] },
      profile: { connected: true, taggedVisitsSeen: true, leadEvents: [], totals: { sessions: 40, leads: 0 }, previous: { totals: { sessions: 30, leads: 0 }, startsLater: "2026-10-01" } },
      spam: { checked: 20, findings: [{ name: "Spammy Tint Co", flags: [{ text: "Stuffed name." }], positionsText: "Place 2." }, { name: "Marked Fine", notSpam: { at: 1 }, flags: [] }] },
      history: [{ day: "2026-08-30", profile: { rating: 4.9, reviews: 80 } }, { day: "2026-09-29", profile: { rating: 4.8, reviews: 90 } }, { day: "2026-09-30", profile: { rating: 4.8, reviews: 91 } }, { day: "2026-10-29", profile: { rating: 4.6, reviews: 99 } }, { day: "2026-11-02", profile: { rating: 1, reviews: 1 } }],
    },
    "2026-10",
  )!;
  const me = full.businesses.find((b) => b.isYou)!;
  const get = (n: string) => full.businesses.find((b) => b.name === n)!;
  assert.deepEqual([me.newReviews, get("Rival A").newReviews], [null, null], "October review counts are withheld while the source data is repaired");
  assert.equal(get("Rival B").newReviews, null, "stored reviews that don't reach back to the month's start can't give a month's count");
  assert.equal(get("Rival C").newReviews, null, "no cell for the month: not a made-up zero");
  assert.deepEqual(me.replies, { answered: 3, of: 4 });
  assert.deepEqual(me.posts, { month: 0, last30: 0 }, "posts read and none in the month: a real zero (never read would be null)");
  assert.deepEqual([get("Rival A").posts, get("Rival B").posts], [{ month: 8, last30: 8 }, null], "posts never read: not a zero");
  assert.deepEqual(get("Rival A").photosAdded, null);
  assert.deepEqual(me.photosAdded, { count: 3, days: 28,from:null,to:null });
  assert.deepEqual(full.checklist, { done: 5, total: 6, open: [{ line: "Add the category X", topShops: "2 of 3" }] });
  assert.equal(full.visits?.leads, null, "no lead events chosen: leads are not counted, not zero");
  assert.equal(full.visits?.before, null, "Analytics starts later than the month before: nothing to compare");
  assert.deepEqual(full.spam!.listings.map((l) => l.name), ["Spammy Tint Co"], "a listing the owner marked 'Not spam' is left out");
  assert.deepEqual(full.history!.map((h) => [h.month, h.rating, h.reviews]), [["2026-08", 4.9, 80], ["2026-09", 4.8, 91], ["2026-10", 4.6, 99]], "the newest snapshot of each month up to the report's, never the future");
  // nothing behind a part: it is null
  assert.equal(buildGbpPart({}, "2026-10"), null);
  assert.equal(buildGbpPart({ race: { hasMaps: false } }, "2026-10"), null);
  assert.equal(buildGbpPart({ profile: { connected: true, taggedVisitsSeen: false, totals: { sessions: 0, leads: 0 } } }, "2026-10"), null, "the profile link was never seen tagged: no visits part");
  assert.equal(buildGbpPart({ history: [{ day: "2026-10-02", profile: { rating: 4 } }] }, "2026-10"), null, "one point is not a history");
  ok("Business Profile: new reviews only where the stored reviews reach the month, replies as 'X of Y', posts and photos never made up, checklist, visits only when tagged, 'Not spam' left out, history by month; no data: nothing");
}

// --- 3. AI: who the answers name, the pages they cite, the main searches ------------------------------------------------------------------------------------
{
  const run = (o: Partial<{ id: string; promptId: string; platform: string; cycleAt: number; mentioned: boolean; cited: boolean; citedUrls: string[]; competitors: { key: string; name: string; mentioned: boolean; rank: number | null; cited: boolean }[]; named: { name: string; who: string | null }[] }>) => ({ id: "x", promptId: "p1", platform: "chatgpt", sample: 1, at: at("2026-10-10"), cycleAt: at("2026-10-10"), kind: "cycle" as const, mentioned: false, rank: null, cited: false, citedUrls: [], competitors: [], sources: [], named: [], ...o });
  const rows = [
    run({ id: "a", mentioned: true, cited: true, citedUrls: ["https://shop.example/ceramic-coating/"], competitors: [{ key: "r1", name: "Rival One", mentioned: true, rank: 2, cited: false }], named: [{ name: "Naples Auto Spa", who: null }] }),
    run({ id: "b", promptId: "p2", competitors: [{ key: "r1", name: "Rival One", mentioned: true, rank: 1, cited: false }], named: [{ name: "Naples Auto Spa", who: null }, { name: "Rival One", who: "r1" }] }),
    run({ id: "c", cycleAt: at("2026-09-10"), at: at("2026-09-10"), mentioned: false }),
  ];
  const part = aiReportPart(rows as never, [{ id: "p1", text: "q1" }, { id: "p2", text: "q2" }], { month: "2026-10", clientDomain: "shop.example" })!;
  assert.deepEqual(part.platforms[0].named, { hits: 1, of: 2 });
  assert.equal(part.platforms[0].namedBefore,null,"changed prompt cohort is explicitly not comparable");
  assert.equal(part.cohortChanged,true);
  assert.equal(part.previousCycleAt,at("2026-09-10"));
  assert.equal(part.comparison,"previous-check");
  assert.match(part.notes.join(" "),/not comparable/);
  assert.deepEqual(part.competitors, [{ name: "Rival One", named: { hits: 2, of: 2 } }], "the competitors the answers named, in how many answers");
  assert.deepEqual(part.alsoNamed, [{ name: "Naples Auto Spa", named: { hits: 2, of: 2 } }], "others the answers named instead");
  assert.deepEqual(part.citedPages, [{ url: "https://shop.example/ceramic-coating", cited: { hits: 1, of: 2 } }], "the client's own pages the answers cited");
  // the keyword board
  const board = (rs: { keyword: string; hits: number; of: number; brand?: boolean; ov?: "shown" | "none" | "unread" | null; you?: boolean; others?: string[] }[]) => ({ rows: rs.map((r) => ({ keyword: r.keyword, id: `kw:${r.keyword}`, reads: { ai_overview: { platform: "ai_overview", runId: "r", at: 1, mentioned: !!r.you, rank: null, cited: false, named: [...(r.you ? [{ name: "Me", who: "client" }] : []), ...(r.others ?? []).map((name) => ({ name, who: null }))], sources: [], fromGoogleCheck: true } }, overview: r.ov ? { state: r.ov, at: 1, checkId: "c" } : null, named: { hits: r.hits, of: r.of }, cited: { hits: 0, of: r.of }, brand: !!r.brand })), named: { hits: 0, of: 0 }, platforms: ["ai_overview"] }) as never;
  const k = buildAiKeywordsPart(board([{ keyword: "ppf", hits: 1, of: 3, ov: "shown", you: true, others: ["Rival One"] }, { keyword: "tint", hits: 0, of: 3, ov: "none" }, { keyword: "my shop name", hits: 3, of: 3, brand: true }, { keyword: "unasked", hits: 0, of: 0 }]), board([{ keyword: "ppf", hits: 2, of: 3 }, { keyword: "tint", hits: 0, of: 0 }]), { month: "2026-10" })!;
  assert.deepEqual(k.rows.map((r) => r.keyword), ["ppf", "tint"], "a brand check and a search nobody answered are left out");
  assert.deepEqual([k.rows[0].named, k.rows[0].before, k.rows[0].overview, k.rows[0].instead], [{ hits: 1, of: 3 }, null, "shown-you", ["Rival One"]], "named by X of Y tools; an unmatched earlier platform sample is not a change comparison");
  assert.deepEqual([k.rows[1].before, k.rows[1].overview], [null, "none"], "no answer a month before: not asked, not a zero");
  assert.deepEqual([k.named, k.before], [{ hits: 1, of: 6 }, null]);
  assert.deepEqual(k.rows[0].previousObserved,{hits:2,of:3},"the unmatched earlier observation is retained separately");
  assert.equal(k.comparisonState,"cohort-changed");
  const unanswered=buildAiKeywordsPart(board([{ keyword:"x",hits:0,of:0 }]),null,{month:"2026-10"})!;
  assert.deepEqual(unanswered.rows,[],"unread searches are excluded from readable denominators");
  assert.equal(unanswered.unavailable?.[0].state,"not-checked-in-period","unavailable query coverage remains visible");
  assert.equal(unanswered.coverage?.unavailableSearches,1);
  ok("AI: per tool X of Y against the month before, the competitors and others named, the client's pages cited; per search named by X of Y, the month before, Google's AI box and who was named instead; brand checks and unanswered searches left out");
}

// --- 4. The sections in the report: both brands, plain words, left out without data ----------------------------------------------------------------------
{
  // Since 2026-11-09 a main search with fewer than 5 readable AI answers is not drawn (the section is dropped from a client page when every search is that thin), so this page uses 5 answers a search.
  const withSample = () => { const rep = monthlyReport(); rep.aiKeywords = { ...rep.aiKeywords!, rows: rep.aiKeywords!.rows.map((x) => ({ ...x, named: { hits: x.named.hits, of: 5 }, overviewCounts: { shown: 5, searches: 5, named: x.named.hits, readable: 5 } })) }; return rep; };
  const pages = { sp: renderReportHtml(withSample()), acme: renderReportHtml(withSample(), acmeBrand()) };
  for (const [name, html] of Object.entries(pages)) {
    const text = visible(html.replace(/<strong>Appearances \(impressions\):<\/strong>/g, "<strong>Appearances:</strong>")); // Approved glossary label explains this word; the rest still passes the full guard.
    for (const h of ["Where you rank on Google", "Your Google Business Profile", "Showing up in AI search", "AI answers for your main searches"]) assert.ok(text.toLowerCase().includes(h.toLowerCase()), `${name}: the section "${h}"`);
    assert.ok(!html.includes("—"), `${name}: no em dash`);
    assert.deepEqual(hits(text, JARGON), [], `${name}: none of the kit's banned words`);
    assert.doesNotMatch(text, /\b(SERP|CTR|cid|keyword|backlink|impression|GBP|API)s?\b/i, `${name}: no SERP, CTR, cid or other jargon in client text`);
    // computer, phone, map; a month ago and the start
    assert.match(text, /On Google, computer/);
    assert.match(text, /On Google, phone/);
    assert.match(text, /On the Google map/);
    assert.match(text, /At the start/);
    assert.match(text, /was 14/);
    assert.match(text, /\+\d+ more searches tracked; \d+ on page 1\./, "the long tail is summed");
    assert.match(text, /Biggest moves up/);
    assert.match(text, /Biggest moves down/);
    assert.equal((html.match(/main search<\/span>/g) ?? []).length, 2, `${name}: the two main searches are marked`);
    const sec = /<h2>Where you rank on Google<\/h2>[\s\S]*?<\/section>/.exec(html)![0];
    assert.equal((sec.match(/<tr><td>/g) ?? []).length, 15, `${name}: the table lists 15 searches`);
    const tbl = sec.slice(sec.indexOf("<table"));
    assert.ok(tbl.indexOf("main search</span>") < tbl.indexOf("detailing search 1"), `${name}: main searches first`);
    // Business Profile
    assert.match(text, /Reviews against the top 3 shops/);
    assert.match(text, /Reviews you replied to[\s\S]*70 of 132/);
    assert.match(text, /12 of 14/);
    assert.match(text, /Visits to your website from your Google listing/); // plain-words label (2026-11-09)
    assert.doesNotMatch(text, /Fake listings in your results/, "fake listings default off");
    assert.match(text, /Rating and reviews over time/);
    // AI: X of Y, never a bare percentage
    assert.match(text, /6 of 12/);
    assert.match(text, /Who the AI tools name instead/);
    assert.match(text, /14 of 24 answers/);
    assert.match(text, /Ceramic coating page[\s\S]*4 of 24 answers/, "the client's page the AI cites, by name");
    assert.match(text, /Google's AI box named you/);assert.match(text, /ceramic coating naples\s+2 of 5 answers\s+2 of 5 answers\s+Rival One/); // the AI-box answer is now a count column
    assert.doesNotMatch(text, /\d+(\.\d+)?%[^.]{0,40}(AI|named)|(AI|named)[^.]{0,40}\d+(\.\d+)?%/, `${name}: an AI number is never a bare percentage`);
    assert.doesNotMatch(withoutBrandFurniture(html), /Rival One<\/td>[^<]*<td class="n was">Not available/, "");
  }
  // the short version draws from them
  const r = monthlyReport();
  const heads = r.headline.join(" | ");
  assert.doesNotMatch(heads, /new Google reviews/, "unverified review counts are absent from the headline");
  assert.match(heads, /On your main searches, the AI tools named you in 3 of 6 answers|When we asked the AI tools/);
  assert.ok(r.headline.length <= 5);
  assert.doesNotMatch(pages.sp, /new Google reviews/, "the new-review stat is withheld too");
  // declines from these sections are paired with what is being done, on the honest part
  const honest = /<section class="honest">[\s\S]*?<\/section>/.exec(pages.sp)![0];
  assert.match(visible(honest), /Your Google rating went from 4\.9 to 4\.8|Your Google rating went from 4\.8 to 4\.6/);
  assert.match(visible(honest), /slipped off page 1[^.]*window tint naples/, "a search that moved down is named once, with what is being done");
  assert.match(visible(honest), /What we are doing about it/);
  // left out without data
  const bare = renderReportHtml(buildReport(monthlyInput({ gbp: null, aiKeywords: null, ai: null, rankings: null, local: undefined })));
  const t = visible(bare);
  assert.doesNotMatch(t, /Your Google Business Profile|Showing up in AI search|AI answers for your main searches|Where you rank on Google/, "no data: no empty section");
  assert.match(bare, /Section 3 &middot; The honest part/, "the numbering closes up around a section that is not there");
  // a part with no phone checks has no phone column; one with no start date has no start column
  const noPhone = monthlyInput();
  noPhone.rankings = { ...noPhone.rankings!, keywords: noPhone.rankings!.keywords.map(({ phone: _p, since: _s, ...k }) => k), summary: { ...noPhone.rankings!.summary, phone: undefined, sinceStart: undefined } };
  const t2 = visible(renderReportHtml(buildReport(noPhone)));
  assert.doesNotMatch(t2, /On Google, phone|At the start/);
  // a report stored before these parts: renders as it did
  const old = JSON.parse(JSON.stringify(monthlyReport())) as Record<string, any>;
  delete old.gbp;
  delete old.aiKeywords;
  old.rankings.keywords = old.rankings.keywords.slice(0, 25).map(({ phone: _p, since: _s, tier: _t, mapRead: _m, ...k }: any) => k);
  delete old.rankings.summary.moves;
  delete old.rankings.summary.phone;
  delete old.rankings.summary.sinceStart;
  delete old.ai.competitors;
  delete old.ai.alsoNamed;
  delete old.ai.citedPages;
  const oldHtml = renderReportHtml(old as never);
  assert.match(visible(oldHtml), /Where you rank on Google/);
  assert.match(visible(oldHtml), /Showing up in AI search/);
  assert.doesNotMatch(visible(oldHtml), /Reviews against the top|AI answers for your main searches|On Google, phone/);
  assert.match(visible(oldHtml), /Business Profile[\s\S]*next to the businesses it is compared with|businesses compared/, "an older report keeps its profile comparison table");
  ok("in the report (both brands): the four sections in the kit's order, computer/phone/map, X of Y wording, no SERP/CTR/cid or other jargon, no em dash; the short version, the stat row and the honest part draw from them; no data, no empty section; a report stored before them still renders");
}

void CLIENT;
console.log("report_sections_check: all passed");
