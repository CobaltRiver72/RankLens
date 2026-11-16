const firstLookSoft=async f=>{try{return await f();}catch{return null;}};
import {seoReport} from '../../src/lib/report/sharedUpdates.ts';
import { analyticsSourceState } from "../../src/lib/report/health.ts";
import { buildSetupInventory } from "../../src/lib/report/setup.ts";
import { identityClassifier, IDENTITY_VERSION } from "../../src/lib/identity/classifier.ts";
import { reportSources, reportMetricAllowed } from "../../src/lib/report/sources.ts";
import { settingsOf, reportDevices } from "../../src/lib/report/settings.ts";
// The monthly client report (roadmap §3.6; src/lib/report/monthly.ts, docs/REPORTS-PLAN.md).
// The SERVER builds every client's report by itself on the 4th of each month, as a DRAFT the owner reviews and approves
// (server/reportService.mjs). These tools read what is stored; they no longer compose anything, and they never approve:
// approving (which locks a report) is the owner's click in the Reports screen. Nothing is ever sent to a client.
//   client_report        the stored report for a client and month: its status (draft or approved), headline, data and page.
//   client_reports       every client's stored report state for a month; optionally written to a local folder as HTML files.
//   build_client_report  build (or rebuild) a client's DRAFT now. Refused for an approved report.
// `reportFor` below is what the server's builder runs.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { authedFetch } from "../vaultSource.mjs";
import { isoDay } from "../../src/lib/placement/results.ts";
import { gatherReport } from "../../src/lib/report/gather.ts";
import { buildAuthorityPart } from "../../src/lib/report/authority.ts";
import { readLocalInput } from "../../src/lib/report/local.ts";
import { gridRulesOf } from "../../src/lib/report/gridRules.ts";
import { withTiers } from "../../src/lib/report/rankings.ts";
import { buildGbpPart, profileTaggingInstruction } from "../../src/lib/report/gbpPart.ts";
import { buildMarketShare } from "../../src/lib/report/marketShare.ts";
import { gbpxRead } from "./gbpExtras.mjs";
import { kpiResults } from "./reportKpi.mjs";
import { fileLink } from "../filesSource.mjs";
import { inlineReportImage } from "../reportImage.mjs";
import { market } from "./competitors.mjs";
import { buildReport, prevMonth } from "../../src/lib/report/monthly.ts";
import { withoutAssets } from "../../src/lib/report/brand/skin.ts";
import { usableRange } from "../../src/lib/gsc/coverage.ts";
import { gsc, gscClientForProject, makeEnricher, excluderFor, excludedQueriesFor, summaryWithoutExcluded } from "../gscSource.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject, resolveProjects } from "../toolkit.mjs";
import { issueAfterForMonth, readIssueEvents } from "./issues.mjs";
import { startedDay } from "../../src/lib/report/startDate.ts";
import { clientZone } from "../../src/lib/report/clientZone.ts";

const MONTH = z.string().regex(/^\d{4}-\d{2}$/, "yyyy-mm").refine((s) => Number(s.slice(5, 7)) >= 1 && Number(s.slice(5, 7)) <= 12, "a real calendar month is required");
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "client";
const lastMonth = () => prevMonth(isoDay(Date.now()).slice(0, 7));
/** Most finished items given an early "did it work?" read per report (each is a series read). */


/**
 * The map grid, Business Profile, AI answers and Google pictures the server holds for one client (whichever exist). The pictures are
 * put INTO the page (a saved report stays whole): a link from the file store is fetched here, a picture that can't be is left out.
 */
/** The client's own time zone (FIX 21 item 1): the same one the server's rankings read uses. */
const zoneOfClient = (p, tracked = []) => clientZone({ ga4: p.ga4, homePoint: p.homePoint, locations: [...tracked.filter((k) => k.projectId === p.id && k.status === "active" && k.track !== false).map((k) => k.location), ...(p.cities ?? [])] }).zone;

async function localFor(p, month, tracked = [], selection = null, searches = null) {
  const id = encodeURIComponent(p.id);
  // The owner's main (money) searches are drawn first as map grid pictures (at most 4; each one stored scan, read free).
  const main = tracked.filter((k) => k.projectId === p.id && k.tier === "money" && k.status !== "retired").map((k) => String(k.query));
  // FIX 21 item 1: the month is cut in the client's own time zone (the same one the server's rankings read uses).
  const zone = zoneOfClient(p, tracked);
  const local = await readLocalInput(
    {
      grid: () => market(`grid/scans?client=${id}&limit=1000`),
      gbp: () => market(`gbp/compare?client=${id}`),
      shots: () => market(`shots?client=${id}`),
      gridScan: (scanId) => market(`grid/scan?client=${id}&id=${encodeURIComponent(scanId)}`),
    },
    // FIX 23: the default grids are the client's scheduled ones (a saved selection still wins); the shop's own name is never a grid
    { month, main, selection, zone, rules: gridRulesOf(p), searches },
  );
  local.shots = (
    await Promise.all(
      (local.shots ?? []).slice(0, 6).map(async (s) => {
        const image=await inlineReportImage(s,{linkFor:fileLink});
        if(image.reason)(local.notes??=[]).push(`Google result picture for "${s.keyword}": ${image.reason} The stored search measurements are retained.`);
        return image.shot;
      }),
    )
  ).filter(Boolean);
  return local;
}

/**
 * The Business Profile part of the report: the review race, posts and photos, the checklist, the fake-listing finder, the profile's visits from Analytics and its
 * daily history: every one a free read of what is stored. A read that fails or has nothing leaves that part out; none of them is ever bought here.
 */
async function gbpFor(p, month, enc = encodeURIComponent) {
  const id = enc(p.id);
  const soft = async (f) => {
    try {
      return await f();
    } catch {
      return null;
    }
  };
  const [race, posts, checklist, spam] = await Promise.all([soft(() => gbpxRead(`race?client=${id}`)), soft(() => gbpxRead(`posts?client=${id}`)), soft(() => gbpxRead(`checklist?client=${id}`)), soft(() => gbpxRead(`spam?client=${id}`))]);
  let profile = null;
  if (p.ga4?.propertyId) {
    const [y, m] = month.split("-").map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    profile = await soft(async () => {
      const res = await authedFetch(`/api/ga4/channels/profile?client=${id}&start=${month}-01&end=${month}-${String(last).padStart(2, "0")}`);
      const body = await res.json().catch(() => null);
      return res.ok && body?.ok && body.connected ? body : null;
    });
  }
  const cid = race?.you?.cid;
  const history = cid ? (await soft(() => market(`gbp/history?client=${id}&cid=${enc(cid)}`)))?.snapshots ?? null : null;
  const performance = await soft(async()=>{const res=await authedFetch(`/api/reports/gbp-performance?client=${id}&month=${enc(month)}`);const body=await res.json();return res.ok&&body.ok?body.part:null;}) ?? {version:"2026-11-06-gbp-performance-v1",month,period:{start:`${month}-01`,end:new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10)},state:"unread",reason:"Native profile performance could not be read. An authorized Google account/location mapping, business.manage permission and Google Business Profile API approval are required for API activation; a dated native export can be imported instead.",metrics:{},discovery:[]};
  const instruction=profileTaggingInstruction(p);
  const attribution={state:profile?.connected ? profile.taggedVisitsSeen ? "measured" : "not-checked-in-period" : p.ga4?.propertyId ? "unread" : "disconnected",reason:profile?.connected ? profile.taggedVisitsSeen ? "Website sessions and recorded lead events attributed to the profile link." : "No tagged profile sessions were observed. This does not prove there was no profile traffic." : p.ga4?.propertyId ? "Analytics is configured, but profile-link attribution could not be read for this period." : "Google Analytics is not connected for profile-link attribution.",linkToUse:instruction.url,period:profile?.range,timeZone:profile?.timeZone,leadEvents:profile?.leadEvents};
  return buildGbpPart({ race, posts, checklist, spam, profile, history, performance, attribution }, month);
}

/** One client's report from the tables already read. */
export async function reportFor(p, { month, today, preparedBy, tables, withResults, share = null, hidden = [], selection = {}, kpis = [], shareAt = null, aiInReport = true, reportSearches = null }) {
  let reportSettings = p.reportSettings;
  if (!reportSettings) {
    const body = await soft(async () => (await authedFetch(`/api/reports/settings?client=${encodeURIComponent(p.id)}`)).json());
    reportSettings = body?.settings;
  }
  // A client whose package shows no AI data (Fix 11) is built without AI at all: its AI sources are off for this report only; the saved settings are not changed.
  const settings = aiInReport ? settingsOf({ settings: reportSettings }) : (() => { const s = settingsOf({ settings: reportSettings }); return { ...s, sources: { ...s.sources, aiAnswers: false, aiOverview: false } }; })();
  const sources = settings.sources;
  // FIX 21 item 4: the report's own devices choice (selection.rankings.devices) stands; the client's saved device setting is only the default.
  selection = { ...selection, rankings: { ...selection.rankings, devices: selection.rankings?.devices?.length ? selection.rankings.devices : reportDevices(settings) } };
  hidden = [...new Set([...hidden, "authority", ...(!sources.ranks ? ["rankings", "marketChanges", "googleShots"] : []), ...(!sources.searchConsole ? ["search"] : []), ...(!sources.mapGrid ? ["mapGrid"] : []), ...(!sources.businessProfile ? ["gbp", "gbpTable"] : []), ...(!sources.aiAnswers ? ["ai"] : []), ...(!sources.analytics ? ["analytics"] : [])])];
  const gscClient = sources.searchConsole ? await gscClientForProject(p.id) : null;
  let readers = null;
  let gscNote;
  // Numbers only inside the stored, synced, settled history (lib/gsc/coverage.ts).
  const range = usableRange(gscClient, today);
  if (gscClient) {
    const ex = excluderFor(gscClient);
    const classify = identityClassifier({...p,brandTerms:p.brandTerms??gscClient.rules?.brandTerms});
    readers = {
      // Excluded pages leave the totals too (audit #11), not only the lists.
      summary: async (s, e) => (await summaryWithoutExcluded(gscClient, s, e)).summary ?? {},
      pages: async (s, e) => ((await gsc.pages(gscClient, s, e, { limit: 500 })).rows || []).filter((r) => !(ex && ex(r.page))),
      queries: async (s, e) => {
        // A keyword whose every ranking page is excluded is hidden, as in the app (lib/gsc/clientSearchData.ts).
        const hidden = await excludedQueriesFor(gscClient, s, e);
        return ((await gsc.queries(gscClient, s, e, { limit: 1000 })).rows || []).filter((r) => !hidden.has(r.query)).map((r) => ({ query: r.query, clicks: r.clicks, impressions: r.impressions, position: r.position, branded: classify(r.query)==="brand", brandClass:classify(r.query) }));
      },
    };
  } else {
    gscNote = "This client isn't connected to Search Console (the user connects it on Imports), so the report has no traffic numbers.";
  }
  // The monthly report's rank outcomes use the same device as its rankings and market share.
  let workNotes;
  const local = await localFor(p, month, tables.trackedKeyword || [], selection.mapGrid ?? null, reportSearches);
  // The tracked keywords at the start of the month against the end, and notable changes in Google's results (the market store; nothing when it isn't there).
  let rankings = null, firstLook = null;
  let marketChanges = [];
  try {
    const d = await market(`report-data?client=${encodeURIComponent(p.id)}&month=${encodeURIComponent(month)}${selection.rankings ? `&sel=${encodeURIComponent(JSON.stringify(selection.rankings))}` : ""}`);
    rankings = d?.rankings ?? null;
    if(sources.ranks && seoReport(p))firstLook=d?.firstLook??null;
    workNotes = sources.ranks && withResults ? d?.workRankNotes ?? undefined : undefined;
    marketChanges = d?.market ?? [];
  } catch {
    /* no market store: no rankings section */
  }
  // Where the tracked keywords stand: the owner's main (money) searches come first in the report's table.
  if (rankings) rankings = withTiers(rankings, (tables.trackedKeyword || []).filter((k) => k.projectId === p.id));
  // FIX 18 (Kalraj, 14 Nov 2026, option B): a client whose first tracked results are dated AFTER the report month (the first-look rule in server/marketApi.mjs: Eclipse Auto Pros,
  // Eco Wash Hawaii and Portland Window Tinting ENM in 2026-10) treats the month's own rank checks as setup: no result of that month is printed. The rank rows, the service
  // ranks, the map grids and everything built from them are left out; the first look is the only place ranks appear, and its numbers are its own.
  const heldAsSetup = !!firstLook;
  if (heldAsSetup) { rankings = null; marketChanges = []; workNotes = undefined; if (local) { local.grid = []; local.gridPictures = []; local.shots = []; } }
  // The Business Profile against the top 3, from the stored reads (nothing when there is no Maps data: then no section).
  let gbp = null;
  try {
    gbp = await gbpFor(p, month);
  } catch {
    /* no Business Profile reads: no section */
  }
  // Each tracked search against the AI tools and Google's AI box (free reads of stored answers).
  let aiKeywords = null;
  if (aiInReport) try {
    const res = await authedFetch(`/api/ai/report-keywords?client=${encodeURIComponent(p.id)}&month=${encodeURIComponent(month)}&zone=${encodeURIComponent(zoneOfClient(p, tables.trackedKeyword || []))}`);
    const body = await res.json().catch(() => null);
    if (res.ok && body?.ok) aiKeywords = body.part ?? null;
  } catch {
    /* the tracker isn't there: no section */
  }
  // What the AIs said in the month, from the server's AI tracker (nothing when it has no answers for the month: then no section).
  let ai = null;
  if (aiInReport) try {
    const res = await authedFetch(`/api/ai/report?client=${encodeURIComponent(p.id)}&month=${encodeURIComponent(month)}&zone=${encodeURIComponent(zoneOfClient(p, tables.trackedKeyword || []))}${selection?.ai?.cycle ? `&cycle=${encodeURIComponent(selection.ai.cycle)}` : ""}`);
    const body = await res.json().catch(() => null);
    if (res.ok && body?.ok) ai = body.part ?? null;
  } catch {
    /* the tracker isn't there: no AI section */
  }
  // Domain Rating and traffic against the competitors, from the research store (what the owner's paid reads stored; nothing is bought here). No section when it holds nothing.
  let authority = null;
  try {
    const res = await authedFetch(`/api/research/authority?client=${encodeURIComponent(p.id)}`);
    const body = await res.json().catch(() => null);
    if (res.ok && body?.ok) authority = buildAuthorityPart(body, month);
  } catch {
    /* no research store: no authority section */
  }
  // The month's issues: the register's history (found, fixed, still open, set aside) and what Google did after earlier fixes (src/lib/issues/month.ts).
  const issueRows = (tables.issue || []).filter((i) => i.projectId === p.id);
  let issueEvents = [];
  let issueAfter;
  if (issueRows.length) {
    issueEvents = (await readIssueEvents(p.id)).events;
    if (gscClient && withResults && range.ok) {
      try {
        issueAfter = await issueAfterForMonth({ project: p, issues: issueRows, events: issueEvents, tables, month, today });
      } catch {
        /* the readings are left out; the rest of the report stands */
      }
    }
  }
  // Visits and leads from Google (Google Analytics): the month and the month before, only for a client that has it connected.
  let analytics;
  let analyticsNote;
  let analyticsSnapshot=null;
  let analyticsError;
  if (sources.analytics && p.ga4?.propertyId) {
    const read = async (m) => {
      const res = await authedFetch(`/api/ga4/screens/snapshot?client=${encodeURIComponent(p.id)}&kind=month&month=${encodeURIComponent(m)}`);
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) throw new Error(body?.message || `HTTP ${res.status}`);
      return body;
    };
    try {
      const cur = await read(month);
      analyticsSnapshot=cur;
      if (cur.connected && cur.ga4) {
        // The month before: when Analytics does not cover it the report simply has nothing to compare with.
        const prev = await read(prevMonth(month)).catch(() => null);
        analytics = { month: cur.ga4, previous: prev?.connected && prev.ga4 ? prev.ga4 : null };
      } else if (cur.connected) analyticsNote = (cur.gaps ?? [])[0] ?? "Google Analytics has no visits stored for the month.";
    } catch (e) {
      analyticsNote = `Google Analytics could not be read (${String(e?.message || e).slice(0, 120)}).`;
      analyticsError=analyticsNote;
    }
  }
  // Your share of the market: the stored snapshots of the month and the month before, handed in by the server (nothing is read or spent here).
  const marketShare = share && !heldAsSetup ? buildMarketShare(share.now, share.before, { aiFree: !aiInReport }) : null;
  const dataStates={analytics:analyticsSourceState(analyticsSnapshot,{enabled:sources.analytics,configured:!!p.ga4?.propertyId,error:analyticsError})};
  if(!analytics&&sources.analytics)analyticsNote=dataStates.analytics.reason;
  const gatherInput=reportSources({ client: { id: p.id, name: p.name, domain: p.domain || undefined, cities:p.cities??[], knownQueryAreas:(tables.project??[]).flatMap(x=>x.cities??[]) }, month, today, preparedBy, marketShare, hidden, readers, gscNote, tables: { ...tables, issueEvents }, workNotes, range, ai, local, rankings, authority, market: marketChanges, issueAfter, analytics, analyticsNote, gbp, aiKeywords }, settings);
  let input;
  try{input=await gatherReport(gatherInput);}catch(e){
    // A source read failure must not discard the client's other stored evidence.
    const reason=`Google Search Console could not be read (${String(e?.message||e).slice(0,160)}).`;
    input=await gatherReport({...gatherInput,readers:null,gscNote:reason});
    dataStates.search={state:'unread',reason};
  }
  if(!dataStates.search)dataStates.search=!sources.searchConsole?{state:'not-applicable',reason:'Search Console is excluded by this client\'s saved report source settings.'}:input.gsc?{state:'measured',reason:`${input.gsc.period.start} to ${input.gsc.period.end}; Pacific source calendar days; all recorded devices.`}:!gscClient?{state:'disconnected',reason:input.gscNote??gscNote??'No authorized Search Console property is connected for this client.'}:{state:'insufficient-sample',reason:input.gscNote??gscNote??'Stored Search Console days do not cover the requested reporting period.'};
  dataStates.ai=!sources.aiAnswers?{state:"not-applicable",reason:"AI question answers are excluded by saved source settings."}:ai?.runs?{state:"measured",reason:"Stored readable question answers; unread attempts are counted separately."}:ai?.unread?{state:"unread",reason:`${ai.unread} stored attempts have no readable answer in this month; none enters the mention or citation denominator.`}:{state:"not-checked-in-period",reason:"No stored question answer or attempt in this month."};
  dataStates.gbpPerformance=!sources.businessProfile?{state:'not-applicable',reason:'Business Profile is excluded by this client\'s saved report source settings.'}:{state:gbp?.performance?.state??'unread',reason:gbp?.performance?.reason??(gbp?.performance?`${gbp.performance.period.start} to ${gbp.performance.period.end}; ${gbp.performance.timeZone??'source time zone not recorded'}`:'No native profile performance source was available.')};
  dataStates.gbpAttribution=!sources.businessProfile?{state:'not-applicable',reason:'Business Profile is excluded by this client\'s saved report source settings.'}:{state:gbp?.visitsStatus?.state??'disconnected',reason:gbp?.visitsStatus?.reason??'Profile-link website attribution is unavailable; this does not establish zero profile traffic.'};
  // For the person reviewing the report: why a part is not in it (never printed in the page).
  const tracked = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id && k.status !== "retired").length;
  const gaps = [];
  if (!rankings) gaps.push(tracked ? `${tracked} keywords are tracked, but no Google check of them is stored for ${month}: no "Where you rank on Google".` : 'No keywords are tracked for this client: no "Where you rank on Google".');
  if (!gbp) gaps.push('No Business Profile data is stored (no Google Maps checks of this client, or no reads of reviews, posts or its profile): no "Your Google Business Profile".');
  if (!ai) gaps.push(`No AI answer was read in ${month}: no "Showing up in AI search".`);
  if (!marketShare) gaps.push('No market share is stored for this month (no tracked searches read in two or more places yet): no "Your share of the market".');
  if (!aiKeywords) gaps.push('No AI answer for a tracked search is stored (AI keyword tracking is off, or nothing was read): no "AI answers for your main searches".');
  const startDay = startedDay(p);
  if (!startDay) gaps.push('No start date is set for this client (Client → Business): the cover has no "SEO work began" line and the rankings have no "At the start" column.');
  if (!readers) gaps.push("Search Console is not connected for this client: no traffic numbers.");
  // Why a choice of the report was not drawn (for the reviewer, never printed).
  for (const n of local.notes ?? []) gaps.push(n);
  const report = buildReport({ ...input, dataStates, gaps, ...(startDay ? { startedOn: startDay } : {}) });
  report.client.seo=seoReport(p);
  if(firstLook){
    if(sources.aiAnswers){const aiFirst=await firstLookSoft(async()=>{const res=await authedFetch(`/api/ai/first-look?client=${encodeURIComponent(p.id)}`);const body=await res.json();if(!res.ok||!body.ok)throw Error('First AI results unavailable');return body.readings??[];});firstLook.ai=(aiFirst??[]).filter(a=>new Date(a.at).toLocaleDateString('en-CA',{timeZone:'America/Los_Angeles'}).slice(0,7)>month);}
    if(firstLook.ai.length)firstLook.firstAt=Math.min(firstLook.firstAt,...firstLook.ai.map(a=>a.at));
    report.firstLook=firstLook;
  }
  report.setup=buildSetupInventory(p,tables,report,local);
  // The chart blocks: each metric read from what is stored for the two months (free).
  if (kpis.length) report.kpis = await kpiResults(kpis.filter((k) => reportMetricAllowed(k.metric, settings)), month, { p, shareAt, gscSummary: readers ? (s, e) => readers.summary(s, e).catch(() => null) : null });
  return report;
}

const out = async (res) => {
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ok) throw new Error(body?.message || `Reports: HTTP ${res.status}${body?.code ? ` (${body.code})` : ""}`);
  return body;
};
const api = async (method, pathAndQuery, body) => out(await authedFetch(`/api/reports${pathAndQuery}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined }));
const q = encodeURIComponent;
/** What a stored report says about itself (never its private link: that is the owner's to hand out). */
const stateOf = (r) => ({ approvedVersions: (r.approvedVersions ?? []).map(v => ({ ...v, approvedAt: v.approvedAt == null ? null : new Date(v.approvedAt).toISOString(), reopenedAt: new Date(v.reopenedAt).toISOString() })), brand: r.brand ?? null, status: r.status, builtAt: new Date(r.builtAt).toISOString(), builds: r.builds, approvedAt: r.approvedAt ? new Date(r.approvedAt).toISOString() : null, preparedBy: r.preparedBy ?? null, headlineEdited: !!r.headlineEdited, hasPrivateLink: !!r.hasShare || !!r.share, consistency: r.report?.consistency ?? r.consistency ?? null });

export function registerClientReportTools(server) {
  server.registerTool(
    "client_report",
    {
      title: "A client's stored monthly report",
      description: "Read-only. Read a client's stored monthly draft or approved report, real data and optional HTML. Drafts use approved monthly layout v2: cover, CEO note, Part 1 overview/work/wins/honest cards/priorities, Part 2 details, final-text glossary, closing. Phone ranks and Google map badges share one table. Missing sections retain honest empty states; check-origin locations and new-review counts are not printed. Sent/published releases and live/verified links only, never sample rows. report_layout discovers all copy IDs and auto/effective wins, drops and priorities. Existing data, edits, settings, selections and owner headline are preserved. PDF downloads use headless Chrome on Letter paper. Also returns `consistency` ({version, findings:[{where, what}]}): where the draft's sections disagree (a number that differs between sections, a wrong rank, AI wording in a package without AI, banned wording). Approve is refused while `findings` lists anything. An optional `notes` list ({where, what}) holds things worth a look that do not stop Approve (a published release title that spells the shop's name differently; an owner's priority line that repeats this month's work). Never approve or send; only Kalraj can do that.",
      inputSchema: {
        project: PROJECT,
        month: MONTH.optional().describe("The report month (default: last month)."),
        includeHtml: z.boolean().optional().describe("Include the printable HTML page (default true)."),
      },
    },
    guarded(async ({ project, month, includeHtml = true }) => {
      const p = await resolveProject(project);
      const m = month ?? lastMonth();
      const { report: r } = await api("GET", `/one?client=${q(p.id)}&month=${q(m)}`);
      if (!r) return json({ project: projectRef(p), month: m, stored: false, note: "No report has been built for this client and month yet. RankLens builds them by itself on the 4th of each month; build a draft now with build_client_report." });
      return json({ project: projectRef(p), month: m, stored: true, ...stateOf(r), headline: r.report?.headline ?? [], report: r.report, ...(includeHtml ? { html: withoutAssets(r.html) } : {}), note: r.status === "draft" ? (r.approvedVersions?.length ? "A DRAFT again. Earlier approvals and reopen dates are in approvedVersions. The private link shows the last approved version until the owner approves again." : "A DRAFT: the owner reviews, edits and approves it in the Reports screen. It has not been sent to anyone and never is automatically.") : "Approved and locked. Sending it stays the owner's action." });
    }),
  );

  server.registerTool(
    "client_reports",
    {
      title: "Every client's stored report for a month",
      description: "Read-only apart from requested local exports. List active clients' monthly report states and headlines. With outDir, export self-contained stored pages as HTML by default. Optional formats:[html,pdf] exports both; pdf uses headless Chrome, Letter size, embedded fonts and approved print rules. Output rows retain file for HTML and add pdf for PDF. Draft exports use approved layout v2 with honest empty states and real sent/live publication data. Each row also has `consistency` (where the draft's sections disagree). Each row also has `starred` (true/false): the owner's own mark, good to send, for that client and month. It is read-only here (there is no tool to set it), it is not an approval, and it stays through rebuilds, reopens and approval. No paid checks, approval, sending or email.",
      inputSchema: {
        month: MONTH.optional().describe("The report month (default: last month)."),
        projects: z.array(PROJECT).optional().describe("Only these clients (default: every client)."),
        outDir: z.string().max(1000).optional().describe("An absolute local folder for exported reports."),
        formats:z.array(z.enum(["html","pdf"])).min(1).max(2).optional().describe("With outDir: html (default), pdf, or both. PDF uses headless Chrome, Letter size, exact print colors. Nothing is approved or sent."),
      },
    },
    guarded(async ({ month, projects, outDir, formats = ["html"] }) => {
      if (outDir && !path.isAbsolute(outDir)) throw new Error("outDir must be an absolute path.");
      const m = month ?? lastMonth();
      if (outDir) {
        const resolved = path.resolve(outDir);
        const forbidden = [os.homedir() === resolved ? "your home folder itself" : null, resolved === path.parse(resolved).root ? "the disk root" : null].filter(Boolean);
        if (forbidden.length) throw new Error(`outDir can't be ${forbidden[0]}: pick a folder for the reports.`);
      }
      const want = projects?.length ? new Set((await resolveProjects(projects)).map((p) => p.id)) : null;
      const fleet = await api("GET", `?month=${q(m)}`);
      const list = fleet.reports.filter((r) => !want || want.has(r.client));
      const excluded = (fleet.excluded ?? []).filter(r => !want || want.has(r.client)).map(r => ({project:{id:r.client,name:r.name}, status:r.status, reason:r.eligibility?.reason}));
      if (outDir) await fs.mkdir(outDir, { recursive: true });
      const nameCounts = new Map();
      for (const r of list) nameCounts.set(slug(r.name), (nameCounts.get(slug(r.name)) ?? 0) + 1);
      const rows = [];
      for (const r of list) {
        if (r.status === "none") {
          rows.push({ project: { id: r.client, name: r.name }, status: "none", starred: r.starred === true });
          continue;
        }
        const full = (await api("GET", `/one?client=${q(r.client)}&month=${q(m)}`)).report;
        let file, pdf;
        if (outDir && full) {
          const sameName = (nameCounts.get(slug(r.name)) ?? 0) > 1;
          file = path.join(outDir, `${slug(r.name)}${sameName ? `-${slug(r.client)}` : ""}-${m}${full.status === "draft" ? "-draft" : ""}.html`);
          if (formats.includes("html")) await fs.writeFile(file, full.html, "utf8");
          if (formats.includes("pdf")) {
            const response=await authedFetch(`/api/reports/pdf?client=${q(r.client)}&month=${q(m)}`);
            if (!response.ok) throw new Error(`PDF export failed: HTTP ${response.status}. ${(await response.json().catch(()=>({}))).message??""}`);
            const bytes=Buffer.from(await response.arrayBuffer());
            if(bytes.subarray(0,5).toString()!=="%PDF-")throw new Error("PDF export did not return a PDF.");
            pdf=file.replace(/\.html$/,".pdf");await fs.writeFile(pdf,bytes);
          }
          if(!formats.includes("html"))file=undefined;
        }
        rows.push({ project: { id: r.client, name: r.name }, ...(full ? stateOf(full) : { status: r.status }), starred: r.starred === true, headline: full?.report?.headline ?? [], ...(file ? { file } : {}), ...(pdf ? {pdf} : {}) });
      }
      const count = (s) => rows.filter((r) => r.status === s).length;
      return json({ month: m, clients: rows.length, notBuilt: count("none"), drafts: count("draft"), approved: count("approved"), written: outDir ? rows.filter((r) => r.file || r.pdf).length : 0, outDir: outDir ?? null, reports: rows, excluded, next: "Drafts are for the owner to review and approve in the Reports screen. Nothing was sent." });
    }),
  );

  server.registerTool(
    "build_client_report",
    {
      title: "Build a client's draft report now",
      description: "Build or rebuild one monthly DRAFT using stored inputs and current saved work evidence, without paid scans, AI runs or volume pulls. Uses approved v2 layout; retains owner headline, card overrides, copy edits, notes, blocks, KPI blocks, order, hidden sections and selections. Empty sections say why. The server also builds monthly drafts on the 4th. Refuses approved reports. Does not approve, send or email; approval stays Kalraj's click.",
      inputSchema: {
        project: PROJECT,
        month: MONTH.optional().describe("The report month (default: last month)."),
        preparedBy: z.string().max(120).optional().describe("Printed as 'prepared by …' (the user's agency name: never added on its own)."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ project, month, preparedBy, dryRun }) => {
      const p = await resolveProject(project);
      const m = month ?? lastMonth();
      const { report: cur } = await api("GET", `/one?client=${q(p.id)}&month=${q(m)}`);
      if (cur?.status === "approved") throw new Error("That report is approved and locked: an approved report stays exactly as it was.");
      if (dryRun) { const preview = await api("POST", `/build?client=${q(p.id)}&month=${q(m)}`, {dryRun:true}); return json({ project: projectRef(p), ...preview, note: "Nothing was built." }); }
      const { report: r } = await api("POST", `/build?client=${q(p.id)}&month=${q(m)}`, { preparedBy });
      return json({ project: projectRef(p), month: m, ...stateOf(r), headline: r.report?.headline ?? [], note: "A DRAFT. The owner reviews and approves it in the Reports screen; nothing was sent." });
    }),
  );
}
