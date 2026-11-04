// A fixture client for the report brand checks: one shop with Search Console, rank checks, the map, a Business Profile, AI answers,
// Analytics, links, work and a baseline, enough to draw every branded section. Every name is made up (`.invalid` domains).
import { buildAuthorityPart } from "../../src/lib/report/authority.ts";
import { buildRankings, withTiers, type RankCheck } from "../../src/lib/report/rankings.ts";
import { buildGbpPart } from "../../src/lib/report/gbpPart.ts";
import { buildAiKeywordsPart } from "../../src/lib/report/aiSearch.ts";
import type { KeywordBoard, KeywordBoardRow } from "../../src/lib/ai/keywords.ts";
import { assemble, type Snapshot } from "../../src/lib/report/snapshot.ts";
import { buildReport, type ReportInput } from "../../src/lib/report/monthly.ts";
import { buildSinceReport } from "../../src/lib/report/since.ts";
import { buildYearReport } from "../../src/lib/report/year.ts";
import { resolveBrand, type ReportAgency } from "../../src/lib/report/brand/brands.ts";

export const CLIENT = { id: "c-gct", name: "Gulf Coast Tint and Detail", domain: "gulfcoasttint.invalid" };
const at = (d: string) => Date.parse(`${d}T10:00:00Z`);
const T = (d: string) => Date.parse(`${d}T12:00:00Z`);
const org = (kw: string, d: string, pos: number | null, device = "desktop"): RankCheck => ({ keyword: kw, location: "Naples, FL", device, checkedAt: at(d), items: [...(pos ? Array.from({ length: pos - 1 }, (_, i) => ({ type: "organic", rankGroup: i + 1, domain: `other${i}.example` })) : []), ...(pos ? [{ type: "organic", rankGroup: pos, domain: CLIENT.domain, url: `https://${CLIENT.domain}/x/` }] : [{ type: "organic", rankGroup: 1, domain: "other.example" }])] });
const map = (kw: string, d: string, pos: number | null): RankCheck => ({ keyword: kw, location: "Naples, FL", device: "desktop", checkedAt: at(d), items: [...(pos ? Array.from({ length: pos - 1 }, (_, i) => ({ type: "maps", rankGroup: i + 1, title: `Rival ${i}`, cid: `r${i}` })) : []), ...(pos ? [{ type: "maps", rankGroup: pos, title: CLIENT.name, cid: "c-you" }] : [{ type: "maps", rankGroup: 1, title: "Rival", cid: "r" }])] });
const ID = { domain: CLIENT.domain, cids: ["c-you"], names: [CLIENT.name] };

const totals = (clicks: number, impressions: number, position: number) => ({ clicks, impressions, ctr: clicks / impressions, position });

/** The October 2026 monthly report's input: everything on, one decline (a page that lost clicks, a search that slipped off page 1). */
export function monthlyInput(o: Partial<ReportInput> = {}): ReportInput {
  // Four named searches (two of them the owner's money searches) and a long tail, so the table shows 15 and sums the rest; computer and phone checks, and checks at the start of the work.
  const named: [string, number | null, number | null, number | null, number | null, number | null][] = [
    // keyword, computer start-of-month, computer end, phone end, map start, map end
    ["ceramic coating naples", 14, 3, 5, 5, 2],
    ["window tint naples", 9, 12, 14, 3, 1],
    ["ppf naples", null, 8, 11, null, null],
    ["car detailing naples", null, 6, null, null, null],
  ];
  const tail = Array.from({ length: 16 }, (_, n): [string, number | null, number | null, number | null, number | null, number | null] => [`detailing search ${n + 1}`, 30 - n, n % 4 === 0 ? 9 : 22 - n, null, null, null]);
  const rows = [...named, ...tail];
  const organic: RankCheck[] = [];
  const mapsChecks: RankCheck[] = [];
  for (const [kw, a, b, ph, ma, mb] of rows) {
    if (kw !== "car detailing naples") organic.push(org(kw, "2026-10-02", a));
    organic.push(org(kw, "2026-10-28", b));
    if (ph != null) organic.push(org(kw, "2026-10-27", ph, "mobile"));
    if (ma != null) mapsChecks.push(map(kw, "2026-10-02", ma));
    if (mb != null) mapsChecks.push(map(kw, "2026-10-28", mb));
    // where each stood when the work began (March 3)
    if (kw === "ceramic coating naples") (organic.push(org(kw, "2026-03-03", 31)), organic.push(org(kw, "2026-03-03", 40, "mobile")), mapsChecks.push(map(kw, "2026-03-03", 9)));
    if (kw === "window tint naples") organic.push(org(kw, "2026-03-03", 6));
  }
  const rankings = withTiers(buildRankings(organic, mapsChecks, ID, "2026-10", { startedOn: "2026-03-02", selection: { devices: ["desktop", "mobile"] } })!, [{ query: "ceramic coating naples", tier: "money" }, { query: "window tint naples", tier: "money" }]);
  const authority = buildAuthorityPart(
    {
      domain: CLIENT.domain,
      competitors: ["rival-one.example", "rival-two.example"],
      rows: [
        { domain: CLIENT.domain, source: "ahrefs", month: "2025-10", dr: 14, orgTraffic: 180 },
        { domain: CLIENT.domain, source: "ahrefs", month: "2026-10", dr: 21, orgTraffic: 410 },
        { domain: "rival-one.example", source: "ahrefs", month: "2025-10", dr: 44, orgTraffic: 1900 },
        { domain: "rival-one.example", source: "ahrefs", month: "2026-10", dr: 46, orgTraffic: 2100 },
        { domain: "rival-two.example", source: "ahrefs", month: "2025-10", dr: 30, orgTraffic: 700 },
        { domain: "rival-two.example", source: "ahrefs", month: "2026-10", dr: 31, orgTraffic: null },
      ] as never,
      reads: [{ domain: CLIENT.domain, at: Date.parse("2026-10-12T10:00:00Z"), status: "ok" }],
      switch: { source: "ahrefs" },
    },
    "2026-10",
  );
  const ga = (visits: number, leads: number) => ({ source: "Google Analytics", day: "2026-10-01", period: { start: "2026-10-01", end: "2026-10-31" }, timeZone: "America/New_York", leadEvents: ["generate_lead"], google: { visits, stayed: 0.58, leads, leadRate: leads / visits }, all: { visits: visits * 2, stayed: 0.5, leads, leadRate: leads / (visits * 2) }, topPages: [{ page: `${CLIENT.domain}/ceramic-coating/`, visits: 120, leads: 9 }, { page: `${CLIENT.domain}/window-tint/`, visits: 90, leads: 6 }] });
  const row = (name: string, isYou: boolean, rating: number, reviews: number) => ({ name, isYou, rating, reviews, photos: 40, categories: ["Car detailer"], primaryCategory: "Auto detailing service" });
  const scan = (id: string, keyword: string, day: string, share: number, previousId?: string) => ({ id, keyword, size: 7, spacingMiles: 1, startedAt: T(day), finishedAt: T(day), status: "done", metrics: { points: 49, avgRank: 4.2, avgTotalRank: 9.1, shareTop3: share, foundAt: 88 }, ...(previousId ? { previousId } : {}) });
  const day = (d: string) => Date.parse(`${d}T00:00:00Z`);
  const raceRow = (name: string, total: number, rating: number, oct: number | null, answered: number, unanswered: number, from = "2025-11-01") => ({ name, total, rating, coverage: { from: day(from), reachesStart: true }, months: oct == null ? [{ month: "2026-09", count: 3 }] : [{ month: "2026-09", count: 3 }, { month: "2026-10", count: oct }], reply: { answered, unanswered } });
  const postsRow = (name: string, month: number, last30: number, added: number | null) => ({ name, postsRead: true, months: [{ month: "2026-10", count: month }], last30, photos: { added, days: added == null ? null : 28 } });
  const gbp = buildGbpPart(
    {
      race: { hasMaps: true, you: raceRow(CLIENT.name, 132, 4.8, 6, 70, 62), rivalRows: [raceRow("Rival One", 410, 4.9, 14, 380, 30), raceRow("Rival Two", 90, 4.5, 4, 40, 50), raceRow("Rival Three", 60, 4.7, null, 10, 50)] },
      posts: { you: postsRow(CLIENT.name, 0, 0, 2), rivalRows: [postsRow("Rival One", 12, 11, 19), postsRow("Rival Two", 2, 2, null), { name: "Rival Three", postsRead: false }] },
      checklist: { youKnown: true, summary: { open: 2, done: 12, total: 14 }, items: [{ label: "Add the category Auto detailing service", state: "open", status: "lacks", count: 3, of: 3 }, { label: "Add 10 more photos", state: "open", status: "lacks", count: 2, of: 3 }, { label: "Opening hours filled in", state: "done", status: "have", count: 3, of: 3 }] },
      profile: { connected: true, taggedVisitsSeen: true, leadEvents: ["generate_lead"], totals: { sessions: 88, leads: 7 }, previous: { totals: { sessions: 61, leads: 4 }, startsLater: null } },
      spam: { checked: 24, findings: [{ name: "Best Cheap Tint Naples Fl", level: "likely", flags: [{ text: "The name is stuffed with search words." }], positionsText: "Holds place 2 on window tint naples." }, { name: "Fine Shop LLC", notSpam: { at: 1 }, flags: [] }] },
      history: ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"].map((m, n) => ({ day: `${m}-28`, profile: { rating: n === 5 ? 4.8 : 4.9, reviews: 100 + n * 6 } })),
    },
    "2026-10",
  );
  const aiRow = (keyword: string, hits: number, of: number, overview: "shown" | "none" | "unread" | null, you: boolean, others: string[]): KeywordBoardRow => ({ keyword, id: `kw:${keyword}`, reads: { ai_overview: { platform: "ai_overview", runId: "r", at: 1, mentioned: you, rank: you ? 1 : null, cited: false, named: others.map((name) => ({ name, who: "rival" })), sources: [], fromGoogleCheck: true }, chatgpt: { platform: "chatgpt", runId: "r2", at: 1, mentioned: hits > 1, rank: null, cited: false, named: [{ name: "Rival One", who: "rival" }], sources: [], fromGoogleCheck: false } }, overview: overview ? { state: overview, at: 1, checkId: "c" } : null, named: { hits, of }, cited: { hits: 0, of }, brand: false });
  const board = (rows: KeywordBoardRow[]): KeywordBoard => ({ rows, named: { hits: rows.reduce((n, r) => n + r.named.hits, 0), of: rows.reduce((n, r) => n + r.named.of, 0) }, platforms: ["ai_overview", "chatgpt"] });
  const aiKeywords = buildAiKeywordsPart(board([aiRow("ceramic coating naples", 2, 2, "shown", true, ["Rival One"]), aiRow("window tint naples", 0, 2, "shown", false, ["Rival One", "Rival Two"]), aiRow("ppf naples", 1, 2, "none", false, [])]), board([aiRow("ceramic coating naples", 1, 2, "none", false, []), aiRow("window tint naples", 1, 2, "none", false, [])]), { month: "2026-10", clientKey: "client" });
  return {
    client: CLIENT,
    month: "2026-10",
    today: "2026-11-05",
    startedOn: "2026-03-02",
    gsc: {
      period: { start: "2026-10-01", end: "2026-10-31" },
      prevPeriod: { start: "2026-09-01", end: "2026-09-30" },
      totals: totals(412, 9800, 14.2),
      prevTotals: totals(405, 7600, 15.8),
      yoyTotals: null,
      pagesNow: [{ page: `https://${CLIENT.domain}/ceramic-coating/`, clicks: 210, impressions: 3100, position: 8 }, { page: `https://${CLIENT.domain}/ppf/`, clicks: 70, impressions: 1500, position: 12 }, { page: `https://${CLIENT.domain}/window-tint/`, clicks: 60, impressions: 2100, position: 15 }],
      pagesPrev: [{ page: `https://${CLIENT.domain}/ceramic-coating/`, clicks: 120, impressions: 2100, position: 11 }, { page: `https://${CLIENT.domain}/ppf/`, clicks: 20, impressions: 400, position: 19 }, { page: `https://${CLIENT.domain}/window-tint/`, clicks: 150, impressions: 2400, position: 9 }],
      queriesNow: [{ query: "ceramic coating naples", clicks: 90, impressions: 1800, position: 3.4 }, { query: "gulf coast tint and detail", clicks: 80, impressions: 300, position: 1.1, branded: true }, { query: "ppf naples fl", clicks: 33, impressions: 900, position: 8.2 }],
      queriesPrev: [{ query: "ceramic coating naples", clicks: 40, impressions: 1100, position: 12 }, { query: "gulf coast tint and detail", clicks: 70, impressions: 280, position: 1.2, branded: true }],
    },
    work: [
      { id: "w1", kind: "redirect", title: "internal", status: "done", doneOn: "2026-10-05", clientLine: "Combined your old Estero page into your Naples page and redirected it, so Google sees one strong page instead of two.", doneBy: "evidence", proof: { source: "redirect", at: "2026-10-05", after: "/estero/ → /naples/" } },
      { id: "w2", kind: "title-meta", title: "internal 2", status: "done", doneOn: "2026-10-06", subjectKind: "page", subjectValue: `https://${CLIENT.domain}/ceramic-coating/` },
      { id: "w3", kind: "schema", title: "internal 3", status: "done", doneOn: "2026-10-09", subjectKind: "page", subjectValue: `https://${CLIENT.domain}/` },
      { id: "w4", kind: "link-purchase", title: "internal 4", status: "done", doneOn: "2026-10-12", clientLine: "Got a link to your ceramic coating page from naplesnews.example.", doneBy: "evidence", proof: { source: "placement", at: "2026-10-12" } },
      { id: "w5", kind: "gmb-photos", title: "internal 5", status: "done", doneOn: "2026-10-14", clientLine: "Added 19 photos to your Google Business Profile.", doneBy: "evidence", proof: { source: "gbp-change", at: "2026-10-14", before: "12", after: "31" } },
      { id: "w6", kind: "gmb-post", title: "next 1", status: "planned", plannedFor: "2026-11", clientLine: "Post about winter ceramic coating offers on your Google Business Profile." },
      { id: "w7", kind: "internal-links", title: "next 2", status: "planned", plannedFor: "2026-11", subjectKind: "page", subjectValue: `https://${CLIENT.domain}/window-tint/` },
    ],
    workNotes: { w2: { verdict: "improved", note: "Up after the work (28 days; the rest of the site moved +2% in the same days)." } },
    links: [{ id: "l1", projectId: CLIENT.id, month: "2026-10", status: "verified", vendorDomain: "naplesnews.example", targetPage: `https://${CLIENT.domain}/ceramic-coating/`, anchorText: "ceramic coating in Naples", price: 120, fees: 0, currency: "USD", liveUrl: "https://naplesnews.example/a", liveAt: "2026-10-12" }, { id: "l2", projectId: CLIENT.id, month: "2026-10", status: "live", vendorDomain: "swfldirectory.example", targetPage: `https://${CLIENT.domain}/`, anchorText: "Gulf Coast Tint and Detail", price: 60, fees: 0, currency: "USD", liveAt: "2026-10-20" }] as never,
    prReleases: [],
    syndication: [],
    issues: [{ status: "open", severity: "high", firstSeen: "2026-09-20" }, { status: "open", severity: "low", firstSeen: "2026-09-21" }],
    rankings,
    gbp,
    aiKeywords,
    authority,
    analytics: { month: ga(540, 31) as never, previous: ga(470, 22) as never },
    local: { grid: [scan("a1", "ceramic coating naples", "2026-10-02", 20), scan("a2", "ceramic coating naples", "2026-10-26", 41, "a1")] as never, gbp: { asOf: T("2026-10-27"), hasPaid: false, rows: [row(CLIENT.name, true, 4.8, 132), row("Rival One", false, 4.9, 410), row("Rival Two", false, 4.5, 90)] as never } },
    ai: {
      month: "2026-10",
      cycleAt: T("2026-10-20"),
      runs: 24,
      platforms: [
        { platform: "chatgpt", label: "ChatGPT", apiAnswer: false, named: { hits: 6, of: 12 }, cited: { hits: 3, of: 12 }, avgRank: 2.4, changePoints: 8, namedBefore: { hits: 5, of: 12 } },
        { platform: "perplexity", label: "Perplexity", apiAnswer: true, named: { hits: 2, of: 12 }, cited: { hits: 1, of: 12 }, avgRank: null, changePoints: null },
      ],
      competitors: [{ name: "Rival One", named: { hits: 14, of: 24 } }, { name: "Rival Two", named: { hits: 6, of: 24 } }],
      alsoNamed: [{ name: "Naples Auto Spa", named: { hits: 5, of: 24 } }],
      citedPages: [{ url: `https://${CLIENT.domain}/ceramic-coating/`, cited: { hits: 4, of: 24 } }],
      lost: [{ prompt: "Who does ceramic coating in Naples?", platform: "ChatGPT", before: { hits: 2, of: 3 }, now: { hits: 0, of: 3 } }],
      gained: [],
      topSources: [{ domain: "yelp.com", citations: 9 }],
      sentiment: null,
      notes: ["Claude and Perplexity answers come from the providers' APIs: they may differ from what the apps show a person.", "AI answers change from one run to the next, so each number says how many answers it is made of."],
    } as never,
    market: [{ keyword: "ceramic coating near me", day: "2026-10-12", text: "Google now shows more directories for \"ceramic coating near me\"." }],
    ...o,
  };
}
export const monthlyReport = (o: Partial<ReportInput> = {}) => buildReport(monthlyInput(o));

// --- start against now ------------------------------------------------------------------------------------------------------------
const cells = (rows: (number | null)[][]) => rows;
function snap(kind: "start" | "month" | "now", when: string, o: { clicks: number; impressions: number; kw: number | null; kw2: number | null; reviews: number; grid: number; ai: [number, number]; domains: number; work: number }): Snapshot {
  const spec = kind === "month" ? ({ kind, month: when } as const) : ({ kind, day: when } as const);
  const day = kind === "month" ? `${when}-15` : when;
  return assemble(
    spec,
    CLIENT,
    {
      search: { source: "Google Search Console", day, period: { start: day, end: day }, clicks: o.clicks, impressions: o.impressions, ctr: o.clicks / o.impressions, position: 14 },
      rankings: { source: "Google rank checks from the shop's area", day, tracked: 2, googleRead: 2, googlePage1: [o.kw, o.kw2].filter((p) => p != null && p <= 10).length, googleTop3: [o.kw, o.kw2].filter((p) => p != null && p <= 3).length, mapRead: 0, mapTop3: 0, keywords: [{ keyword: "ceramic coating naples", location: null, google: { pos: o.kw, day }, map: { pos: o.kw && o.kw < 8 ? 2 : 6, day } }, { keyword: "window tint naples", location: null, google: { pos: o.kw2, day }, map: { pos: null, day: null } }] },
      mapGrid: { source: "Google Maps scan from a grid of spots around the shop", day, scans: [{ scanId: `g-${when}`, keyword: "ceramic coating naples", day, size: 5, spacingMiles: 1, points: 25, shareTop3: o.grid, foundAt: 100, avgRank: 5, cells: cells(Array.from({ length: 5 }, (_, r) => Array.from({ length: 5 }, (_, c) => (((r + c) * 7 + (o.grid > 20 ? 0 : 9)) % 13) + 1 > 14 - o.grid / 8 ? ((r + c) % 9) + 4 : ((r * c) % 3) + 1))) }] },
      ai: { source: "AI answers (ChatGPT, Gemini, Google's AI) to the questions customers ask", day, roundId: 1, runs: o.ai[1], named: { hits: o.ai[0], of: o.ai[1] }, platforms: [{ platform: "chatgpt", label: "ChatGPT", apiAnswer: false, named: { hits: o.ai[0], of: o.ai[1] }, cited: { hits: 0, of: o.ai[1] }, avgRank: null }] as never, answers: [{ promptId: "p1", platform: "chatgpt", label: "ChatGPT", prompt: "Who is the best for ceramic coating in Naples?", named: o.ai[0] > 2, excerpt: o.ai[0] > 2 ? "Gulf Coast Tint and Detail is a well reviewed shop in Naples." : "Rival One and Rival Two are the usual picks." }] as never },
      gbp: { source: "Google Maps listing", day, name: CLIENT.name, rating: 4.8, reviews: o.reviews },
      links: { source: "our link records", day, referringDomains: o.domains, undated: 0, planLive: 1, planVerified: 1 },
      work: { source: "Our work records", day, doneToDate: o.work },
      issues: { source: "Our issue records and their history", day, totals: { found: 9, fixed: kind === "start" ? 0 : 6, open: kind === "start" ? 9 : 3, openHighOrCritical: 1, setAside: 0 }, byCategory: [{ category: "technical", label: "Technical", found: 6, fixed: 4 }, { category: "content", label: "Content", found: 3, fixed: 2 }] as never },
    },
    1,
  );
}
export const baseline = () => snap("start", "2026-03-02", { clicks: 280, impressions: 6000, kw: 14, kw2: 8, reviews: 50, grid: 4, ai: [1, 8], domains: 100, work: 2 });
export const nowSnap = () => snap("now", "2026-11-05", { clicks: 520, impressions: 11200, kw: 3, kw2: 12, reviews: 132, grid: 41, ai: [6, 12], domains: 131, work: 31 });
export function sinceReport() {
  return buildSinceReport({ client: CLIENT, startedOn: "2026-03-02", baselineId: 1, baseline: baseline(), now: nowSnap(), work: monthlyInput().work.map((w) => ({ ...w, status: w.status })) as never });
}
export function yearReport(months = 12) {
  const ms = Array.from({ length: months }, (_, i) => snap("month", `2026-${String(i + 1).padStart(2, "0")}`, { clicks: 300 + i * 40, impressions: 6500 + i * 400, kw: Math.max(3, 14 - i), kw2: 8 + (i > 8 ? 4 : 0), reviews: 50 + i * 7, grid: 4 + i * 3, ai: [1 + Math.floor(i / 2), 12], domains: 100 + i * 3, work: 2 + i * 2 }));
  return buildYearReport({ client: CLIENT, startedOn: "2026-03-02", baseline: baseline(), summaries: ms });
}

// --- a custom agency for the second brand ---------------------------------------------------------------------------------------------------
/** A sample logo (a blue mark and "ACME MARKETING"), small, as the app would keep it. */
export const ACME_LOGO = "data:image/png;base64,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";
export const ACME: ReportAgency = { id: "ag-acme", name: "Acme Marketing", website: "https://www.AcmeMarketing.example/about", logo: ACME_LOGO, accent: "#1d4ed8", createdAt: 1, updatedAt: 1 };
export const acmeBrand = () => resolveBrand({ kind: "agency", agencyId: ACME.id }, [ACME]);

// --- reports shaped like the two live ones Kalraj printed (September 2026) ---------------------------------------------------------------------------------
/** A rich report the way NVS Customs' is: two web addresses of the home page, searches for the business name, seven finished fixes with early readings, planned work of a few kinds
 * (five "get a link noticed", two directory listings), changes in Google's results (some on images and discussions, one repeated), and most of the tracked searches showing nowhere. */
export function nvsLikeInput(): ReportInput {
  const base = monthlyInput();
  const home = (www: boolean) => `https://${www ? "www." : ""}${CLIENT.domain}/`;
  const work = [
    ...base.work.filter((w) => w.status === "done"),
    ...Array.from({ length: 7 }, (_, n) => ({ id: `fix${n}`, kind: "schema", title: `fix ${n}`, status: "done", doneOn: "2026-10-05", subjectKind: "page", subjectValue: `https://${CLIENT.domain}/service-${n}/` })),
    ...Array.from({ length: 5 }, (_, n) => ({ id: `fi${n}`, kind: "force-index", title: `index ${n}`, status: "planned", plannedFor: "2026-11" })),
    ...Array.from({ length: 2 }, (_, n) => ({ id: `ci${n}`, kind: "citation", title: `listing ${n}`, status: "planned", plannedFor: "2026-11" })),
    { id: "soc", kind: "socials", title: "socials", status: "planned", plannedFor: "2026-11" },
    { id: "pl1", kind: "gmb-post", title: "post", status: "planned", plannedFor: "2026-11", clientLine: "Post about winter ceramic coating offers on your Google Business Profile." },
  ];
  const verdicts = ["flat", "declined", "flat", "flat", "declined", "flat", "improved"] as const;
  const workNotes = Object.fromEntries(verdicts.map((v, n) => [`fix${n}`, { verdict: v, note: `${v === "improved" ? "Up" : v === "declined" ? "Down" : "No clear change"} after the work (28 days; the rest of the site moved -98.8% in the same days). Indicative, not proof: other changes happened in the window (4 Google updates, 63 changes on record, 104 other pieces of work).`, basis: 28 }]));
  return {
    ...base,
    gsc: {
      ...base.gsc!,
      pagesNow: [{ page: home(false), clicks: 36, impressions: 900, position: 9 }, { page: home(true), clicks: 20, impressions: 400, position: 11 }, ...base.gsc!.pagesNow],
      pagesPrev: [{ page: home(false), clicks: 77, impressions: 1200, position: 8 }, { page: home(true), clicks: 59, impressions: 800, position: 9 }, ...base.gsc!.pagesPrev],
      queriesNow: [...base.gsc!.queriesNow, { query: "gulf coast tint", clicks: 14, impressions: 90, position: 1.3, branded: true }, { query: "gulfcoasttint.invalid", clicks: 5, impressions: 30, position: 1, branded: true }],
    },
    work,
    workNotes: { ...base.workNotes, ...workNotes },
    market: [
      { keyword: "window tint naples", day: "2026-10-04", kind: "feature-appear", who: "images", text: "Google now shows images for this keyword." },
      { keyword: "window tint naples", day: "2026-10-04", kind: "feature-appear", who: "images", text: "Google now shows images for this keyword." },
      { keyword: "tint near me", day: "2026-10-09", kind: "feature-appear", who: "discussions_and_forums", text: "Google now shows discussions and forums for this keyword." },
      { keyword: "ppf naples", day: "2026-10-12", kind: "feature-appear", who: "ai_overview", text: "Google now shows AI overview for this keyword." },
      { keyword: "ceramic coating naples", day: "2026-10-13", kind: "feature-gone", who: "local_pack", text: "Google no longer shows the local pack for this keyword." },
    ],
  };
}
/** A thin report the way Precision Tint GA's was: Google traffic only, no rankings, no profile, no AI, no start date. */
export function thinInput(): ReportInput {
  const base = monthlyInput();
  return { client: { id: "c-thin", name: "Thin Tint GA", domain: "thintint.invalid" }, month: "2026-10", today: "2026-11-05", gsc: base.gsc, work: [], links: [], prReleases: [], syndication: [], issues: [] };
}
