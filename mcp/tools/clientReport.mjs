import { reportSources } from "../../src/lib/report/sources.ts";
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
import { measurable } from "../../src/lib/work/results.ts";
import { gatherReport } from "../../src/lib/report/gather.ts";
import { buildAuthorityPart } from "../../src/lib/report/authority.ts";
import { pickForResults } from "../../src/lib/report/workGroups.ts";
import { readLocalInput } from "../../src/lib/report/local.ts";
import { withTiers } from "../../src/lib/report/rankings.ts";
import { buildGbpPart } from "../../src/lib/report/gbpPart.ts";
import { buildMarketShare } from "../../src/lib/report/marketShare.ts";
import { gbpxRead } from "./gbpExtras.mjs";
import { kpiResults } from "./reportKpi.mjs";
import { fileLink } from "../filesSource.mjs";
import { market } from "./competitors.mjs";
import { buildReport, isReportableWork, prevMonth } from "../../src/lib/report/monthly.ts";
import { withoutAssets } from "../../src/lib/report/brand/skin.ts";
import { usableRange } from "../../src/lib/gsc/coverage.ts";
import { gsc, gscClientForProject, makeEnricher, excluderFor, excludedQueriesFor, summaryWithoutExcluded } from "../gscSource.mjs";
import { DRY_RUN, PROJECT, guarded, json, projectRef, resolveProject, resolveProjects } from "../toolkit.mjs";
import { computeWorkResults } from "./workResults.mjs";
import { issueAfterForMonth, readIssueEvents } from "./issues.mjs";
import { startedDay } from "../../src/lib/report/startDate.ts";

const MONTH = z.string().regex(/^\d{4}-\d{2}$/, "yyyy-mm").refine((s) => Number(s.slice(5, 7)) >= 1 && Number(s.slice(5, 7)) <= 12, "a real calendar month is required");
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "client";
const lastMonth = () => prevMonth(isoDay(Date.now()).slice(0, 7));
/** Most finished items given an early "did it work?" read per report (each is a series read). */
const RESULTS_CAP = 10;

const MAX_INLINE_PICTURE = 2 * 1024 * 1024;

/**
 * The map grid, Business Profile, AI answers and Google pictures the server holds for one client (whichever exist). The pictures are
 * put INTO the page (a saved report stays whole): a link from the file store is fetched here, a picture that can't be is left out.
 */
async function localFor(p, month, tracked = [], selection = null) {
  const id = encodeURIComponent(p.id);
  // The owner's main (money) searches are drawn first as map grid pictures (at most 4; each one stored scan, read free).
  const main = tracked.filter((k) => k.projectId === p.id && k.tier === "money" && k.status !== "retired").map((k) => String(k.query));
  const local = await readLocalInput(
    {
      grid: () => market(`grid/scans?client=${id}&limit=1000`),
      gbp: () => market(`gbp/compare?client=${id}`),
      shots: () => market(`shots?client=${id}`),
      gridScan: (scanId) => market(`grid/scan?client=${id}&id=${encodeURIComponent(scanId)}`),
    },
    { month, main, selection },
  );
  local.shots = (
    await Promise.all(
      (local.shots ?? []).slice(0, 6).map(async (s) => {
        try {
          const res = await fetch((await fileLink(s.sha256)).url);
          const type = res.headers.get("content-type") || "image/png";
          const bytes = Buffer.from(await res.arrayBuffer());
          if (!res.ok || !/^image\//.test(type) || bytes.length > MAX_INLINE_PICTURE) return null;
          return { ...s, dataUri: `data:${type};base64,${bytes.toString("base64")}` };
        } catch {
          return null;
        }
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
  return buildGbpPart({ race, posts, checklist, spam, profile, history }, month);
}

/** One client's report from the tables already read. */
export async function reportFor(p, { month, today, preparedBy, tables, withResults, share = null, hidden = [], selection = {}, kpis = [], shareAt = null }) {
  let reportSettings = p.reportSettings;
  if (!reportSettings) {
    const body = await soft(async () => (await authedFetch(`/api/reports/settings?client=${encodeURIComponent(p.id)}`)).json());
    reportSettings = body?.settings;
  }
  const settings = settingsOf({ settings: reportSettings });
  const sources = settings.sources;
  selection = { ...selection, rankings: { ...selection.rankings, devices: reportDevices(settings) } };
  hidden = [...new Set([...hidden, "authority", ...(!sources.ranks ? ["rankings", "marketChanges", "googleShots"] : []), ...(!sources.searchConsole ? ["search"] : []), ...(!sources.mapGrid ? ["mapGrid"] : []), ...(!sources.businessProfile ? ["gbp", "gbpTable"] : []), ...(!sources.aiAnswers ? ["ai"] : []), ...(!sources.analytics ? ["analytics"] : [])])];
  const gscClient = sources.searchConsole ? await gscClientForProject(p.id) : null;
  let readers = null;
  let gscNote;
  // Numbers only inside the stored, synced, settled history (lib/gsc/coverage.ts).
  const range = usableRange(gscClient, today);
  if (gscClient) {
    const ex = excluderFor(gscClient);
    const enrich = await makeEnricher(gscClient);
    readers = {
      // Excluded pages leave the totals too (audit #11), not only the lists.
      summary: async (s, e) => (await summaryWithoutExcluded(gscClient, s, e)).summary ?? {},
      pages: async (s, e) => ((await gsc.pages(gscClient, s, e, { limit: 500 })).rows || []).filter((r) => !(ex && ex(r.page))),
      queries: async (s, e) => {
        // A keyword whose every ranking page is excluded is hidden, as in the app (lib/gsc/clientSearchData.ts).
        const hidden = await excludedQueriesFor(gscClient, s, e);
        return ((await gsc.queries(gscClient, s, e, { limit: 1000 })).rows || []).filter((r) => !hidden.has(r.query)).map((r) => ({ query: r.query, clicks: r.clicks, impressions: r.impressions, position: r.position, branded: !!enrich(r).branded }));
      },
    };
  } else {
    gscNote = "This client isn't connected to Search Console (the user connects it on Imports), so the report has no traffic numbers.";
  }
  // "Did it work?" for the month's finished items: a few, read once each.
  let workNotes;
  if (gscClient && withResults && range.ok) {
    const all = (tables.workItem || []).filter((w) => w.projectId === p.id);
    const monthEnd = `${month}-${String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`;
    const picked = pickForResults(all, monthEnd, month, RESULTS_CAP, (w) => measurable(w).ok && isReportableWork(w));
    if (picked.length) {
      const { raw } = await computeWorkResults({ client: gscClient, picked, tables, all, today });
      workNotes = Object.fromEntries(raw.map((r) => [r.itemId, { verdict: r.verdict, note: r.note }]));
    }
  }
  const local = await localFor(p, month, tables.trackedKeyword || [], selection.mapGrid ?? null);
  // The tracked keywords at the start of the month against the end, and notable changes in Google's results (the market store; nothing when it isn't there).
  let rankings = null;
  let marketChanges = [];
  try {
    const d = await market(`report-data?client=${encodeURIComponent(p.id)}&month=${encodeURIComponent(month)}${selection.rankings ? `&sel=${encodeURIComponent(JSON.stringify(selection.rankings))}` : ""}`);
    rankings = d?.rankings ?? null;
    marketChanges = d?.market ?? [];
  } catch {
    /* no market store: no rankings section */
  }
  // Where the tracked keywords stand: the owner's main (money) searches come first in the report's table.
  if (rankings) rankings = withTiers(rankings, (tables.trackedKeyword || []).filter((k) => k.projectId === p.id));
  // The Business Profile against the top 3, from the stored reads (nothing when there is no Maps data: then no section).
  let gbp = null;
  try {
    gbp = await gbpFor(p, month);
  } catch {
    /* no Business Profile reads: no section */
  }
  // Each tracked search against the AI tools and Google's AI box (free reads of stored answers).
  let aiKeywords = null;
  try {
    const res = await authedFetch(`/api/ai/report-keywords?client=${encodeURIComponent(p.id)}&month=${encodeURIComponent(month)}`);
    const body = await res.json().catch(() => null);
    if (res.ok && body?.ok) aiKeywords = body.part ?? null;
  } catch {
    /* the tracker isn't there: no section */
  }
  // What the AIs said in the month, from the server's AI tracker (nothing when it has no answers for the month: then no section).
  let ai = null;
  try {
    const res = await authedFetch(`/api/ai/report?client=${encodeURIComponent(p.id)}&month=${encodeURIComponent(month)}`);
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
  if (p.ga4?.propertyId) {
    const read = async (m) => {
      const res = await authedFetch(`/api/ga4/screens/snapshot?client=${encodeURIComponent(p.id)}&kind=month&month=${encodeURIComponent(m)}`);
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) throw new Error(body?.message || `HTTP ${res.status}`);
      return body;
    };
    try {
      const cur = await read(month);
      if (cur.connected && cur.ga4) {
        // The month before: when Analytics does not cover it the report simply has nothing to compare with.
        const prev = await read(prevMonth(month)).catch(() => null);
        analytics = { month: cur.ga4, previous: prev?.connected && prev.ga4 ? prev.ga4 : null };
      } else if (cur.connected) analyticsNote = (cur.gaps ?? [])[0] ?? "Google Analytics has no visits stored for the month.";
    } catch (e) {
      analyticsNote = `Google Analytics could not be read (${String(e?.message || e).slice(0, 120)}).`;
    }
  }
  // Your share of the market: the stored snapshots of the month and the month before, handed in by the server (nothing is read or spent here).
  const marketShare = share ? buildMarketShare(share.now, share.before) : null;
  const input = await gatherReport(reportSources({ client: { id: p.id, name: p.name, domain: p.domain || undefined }, month, today, preparedBy, marketShare, hidden, readers, gscNote, tables: { ...tables, issueEvents }, workNotes, range, ai, local, rankings, authority, market: marketChanges, issueAfter, analytics, analyticsNote, gbp, aiKeywords }, settings));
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
  const report = buildReport({ ...input, gaps, ...(startDay ? { startedOn: startDay } : {}) });
  // The chart blocks: each metric read from what is stored for the two months (free).
  if (kpis.length) report.kpis = await kpiResults(kpis, month, { p, shareAt, gscSummary: readers ? (s, e) => readers.summary(s, e).catch(() => null) : null });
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
const stateOf = (r) => ({ brand: r.brand ?? null, status: r.status, builtAt: new Date(r.builtAt).toISOString(), builds: r.builds, approvedAt: r.approvedAt ? new Date(r.approvedAt).toISOString() : null, preparedBy: r.preparedBy ?? null, headlineEdited: !!r.headlineEdited, hasPrivateLink: !!r.hasShare || !!r.share });

export function registerClientReportTools(server) {
  server.registerTool(
    "client_report",
    {
      title: "A client's stored monthly report",
      description:
        "Read-only. The monthly report RankLens built for a client and month (it builds every client's by itself on the 4th as a draft): its status (draft = waiting for the owner's review, approved = locked), the headline, the report as data (Search Console traffic, Rankings (each tracked search on a computer, a phone and the Google map, a month ago and at the start of the work, with the biggest moves), the Business Profile against the top 3 (`gbp`: reviews, replies, posts, photos, checklist, visits from the profile, fake listings, rating over time), AI answers for the main searches (`aiKeywords`) and who the AI tools name, `marketShare` (\"Your share of the market\": per market the five places the client's reading, the change since last month or \"first month\", who leads each; places not measured are left out; `hidden` lists parts the owner took out of the page; `goals`: last month's goals against where the client landed and next month's goals; `custom`: the client's preferences and this draft's edits as laid on the page, with report_layout and the edit tools to change them), work completed in plain lines, did it work at 28 / 56 / 90 days, links and press, AI visibility, changes in Google's results, next month, notes on the numbers) and, with includeHtml, the printable page. Nothing is composed here: if none has been built for that month it says so (build a draft with build_client_report). Drafts are the owner's to review: do not describe a draft as final, and never send a report anywhere. Approving is the owner's click, never yours.",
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
      return json({ project: projectRef(p), month: m, stored: true, ...stateOf(r), headline: r.report?.headline ?? [], report: r.report, ...(includeHtml ? { html: withoutAssets(r.html) } : {}), note: r.status === "draft" ? "A DRAFT: the owner reviews, edits and approves it in the Reports screen. It has not been sent to anyone and never is automatically." : "Approved and locked. Sending it stays the owner's action." });
    }),
  );

  server.registerTool(
    "client_reports",
    {
      title: "Every client's stored report for a month",
      description:
        "Read-only (apart from writing files, if you ask). One line per active client for the month: whether its report is not built yet, a draft waiting for review, or approved, with the headline of the ones built. With `outDir`, the stored pages are written as self-contained HTML files (`<client>-<yyyy-mm>[-draft].html`) to that LOCAL folder (absolute path; created if needed; existing files with the same name are replaced). Nothing is composed or sent.",
      inputSchema: {
        month: MONTH.optional().describe("The report month (default: last month)."),
        projects: z.array(PROJECT).optional().describe("Only these clients (default: every client)."),
        outDir: z.string().max(1000).optional().describe("An absolute local folder to write the HTML files into."),
      },
    },
    guarded(async ({ month, projects, outDir }) => {
      if (outDir && !path.isAbsolute(outDir)) throw new Error("outDir must be an absolute path.");
      const m = month ?? lastMonth();
      if (outDir) {
        const resolved = path.resolve(outDir);
        const forbidden = [os.homedir() === resolved ? "your home folder itself" : null, resolved === path.parse(resolved).root ? "the disk root" : null].filter(Boolean);
        if (forbidden.length) throw new Error(`outDir can't be ${forbidden[0]}: pick a folder for the reports.`);
      }
      const want = projects?.length ? new Set((await resolveProjects(projects)).map((p) => p.id)) : null;
      const list = (await api("GET", `?month=${q(m)}`)).reports.filter((r) => !want || want.has(r.client));
      if (outDir) await fs.mkdir(outDir, { recursive: true });
      const nameCounts = new Map();
      for (const r of list) nameCounts.set(slug(r.name), (nameCounts.get(slug(r.name)) ?? 0) + 1);
      const rows = [];
      for (const r of list) {
        if (r.status === "none") {
          rows.push({ project: { id: r.client, name: r.name }, status: "none" });
          continue;
        }
        const full = (await api("GET", `/one?client=${q(r.client)}&month=${q(m)}`)).report;
        let file;
        if (outDir && full) {
          const sameName = (nameCounts.get(slug(r.name)) ?? 0) > 1;
          file = path.join(outDir, `${slug(r.name)}${sameName ? `-${slug(r.client)}` : ""}-${m}${full.status === "draft" ? "-draft" : ""}.html`);
          await fs.writeFile(file, full.html, "utf8");
        }
        rows.push({ project: { id: r.client, name: r.name }, ...(full ? stateOf(full) : { status: r.status }), headline: full?.report?.headline ?? [], ...(file ? { file } : {}) });
      }
      const count = (s) => rows.filter((r) => r.status === s).length;
      return json({ month: m, clients: rows.length, notBuilt: count("none"), drafts: count("draft"), approved: count("approved"), written: outDir ? rows.filter((r) => r.file).length : 0, outDir: outDir ?? null, reports: rows, next: "Drafts are for the owner to review and approve in the Reports screen. Nothing was sent." });
    }),
  );

  server.registerTool(
    "build_client_report",
    {
      title: "Build a client's draft report now",
      description:
        "Builds (or rebuilds) a client's monthly report as a DRAFT, from today's numbers (it also brings the Work Log up to date with what RankLens can prove first). The server does this by itself on the 4th of each month; use this only when asked for one now. The owner's own headline edits stay on a rebuild. Refused for a report the owner has approved (approved reports are locked). Costs nothing. It does NOT approve or send anything: approving is the owner's click in the Reports screen. dryRun says what it would do.",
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
      if (dryRun) return json({ project: projectRef(p), month: m, dryRun: true, wouldDo: cur ? "rebuild the draft (the owner's headline edits stay)" : "build a new draft", note: "Nothing was built." });
      const { report: r } = await api("POST", `/build?client=${q(p.id)}&month=${q(m)}`, { preparedBy });
      return json({ project: projectRef(p), month: m, ...stateOf(r), headline: r.report?.headline ?? [], note: "A DRAFT. The owner reviews and approves it in the Reports screen; nothing was sent." });
    }),
  );
}
