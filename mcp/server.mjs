#!/usr/bin/env node
import {registerClientPackageTools} from './tools/clientPackages.mjs';
// RankLens MCP server — reads a project's data from the hosted RankLens (or
// exported files), and, against the hosted vault, WRITES the records Claude
// manages: work items, issues, the Game Plan, playbooks, annotations, tracked
// keywords, vendor status and the link plan. Writes go through mcp/vaultWrite.mjs,
// one record at a time, never a whole-vault upload (docs/ROADMAP-2026-09-25-seo-suite.md).
import { SERVER_INSTRUCTIONS } from "./instructions.mjs";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { opportunityEngine, scoreMatch, makeExcluder, reconcileBacklinks, BUCKET_LABEL } from "./engine.mjs";
import { loadFromVault, vaultConfigured, invalidateVaultCache, vaultCacheAge } from "./vaultSource.mjs";
import { gscStoreAvailable, gscClients, resolveGscClient, gsc, makeEnricher, excluderFor, excludedQueriesFor, summaryWithoutExcluded, withoutExcluded } from "./gscSource.mjs";
import { CURSOR, PAGE_SIZE, json, matchProject, paginate, refuseTrashedForWrites, resolveProject as resolveProjectRow } from "./toolkit.mjs";
import { anchorClassifier, linksWithQuarantine } from "./anchors.mjs";
import { ensureBacklinkRows } from "./linkRows.mjs";
import { readTables } from "./vaultWrite.mjs";
import { annotationsInRange, registerAnnotationTools } from "./tools/annotations.mjs";
import { registerWorkTools } from "./tools/work.mjs";
import { registerWorkAcrossTools } from "./tools/workAcross.mjs";
import { registerIssueTools } from "./tools/issues.mjs";
import { registerRankTools } from "./tools/rank.mjs";
import { registerBulkKeywordTools } from "./tools/bulkKeywords.mjs";
import { registerLocalTools } from "./tools/local.mjs";
import { registerMarketplaceTools } from "./tools/marketplace.mjs";
import { registerPlacementTools } from "./tools/placement.mjs";
import { registerPlacementVerifyTools } from "./tools/placementVerify.mjs";
import { registerSiteTools } from "./tools/site.mjs";
import { registerActivityTools } from "./tools/activity.mjs";
import { registerPrTools } from "./tools/pr.mjs";
import { registerGoogleUpdateTools } from "./tools/googleUpdates.mjs";
import { registerBackupTools } from "./tools/backups.mjs";
import { registerJobsTool } from "./tools/jobs.mjs";
import { registerSlackTraceTool } from "./tools/slackTrace.mjs";
import { registerPageWatchTools } from "./tools/pageWatch.mjs";
import { registerTimelineTools } from "./tools/timeline.mjs";
import { registerChangeResultsTools } from "./tools/changeResults.mjs";
import { registerGa4FunnelTools } from "./tools/ga4Funnel.mjs";
import { registerChangeLogTool } from "./tools/changeLog.mjs";
import { registerPlacementReportTools } from "./tools/placementReport.mjs";
import { registerWorkResultsTools } from "./tools/workResults.mjs";
import { registerWorkPlanDraftTools } from "./tools/workPlanDraft.mjs";
import { registerGbpPerformanceTools } from "./tools/gbpPerformance.mjs";
import { registerReportPolicyTools } from "./tools/reportPolicy.mjs";
import { registerClientReportTools } from "./tools/clientReport.mjs";
import { registerReportSnapshotTools } from "./tools/reportSnapshots.mjs";
import { registerReportBrandTools } from "./tools/reportBrand.mjs";
import { registerCompetitorTools } from "./tools/competitors.mjs";
import { registerSerpChangeTools } from "./tools/serpChanges.mjs";
import { registerLocalPointTools } from "./tools/localPoint.mjs";
import { registerGbpTools } from "./tools/gbp.mjs";
import { registerGridTools } from "./tools/grid.mjs";
import { registerAreaTools } from "./tools/area.mjs";
import { registerGbpExtrasTools } from "./tools/gbpExtras.mjs";
import { registerVolumeTools } from "./tools/volumes.mjs";
import { registerKeywordDifficultyTools } from "./tools/keywordDifficulty.mjs";
import { registerReportExtraTools } from "./tools/reportExtras.mjs";
import { registerSitePlanTools } from "./tools/sitePlan.mjs";
import { registerLinkmapTools } from "./tools/linkmap.mjs";
import { registerLinkmapDecisionTools } from "./tools/linkmapDecisions.mjs";
import { registerAiTools } from "./tools/ai.mjs";
import { registerClientTools } from "./tools/clients.mjs";
import { registerOnboardingTools } from "./tools/onboarding.mjs";
import { registerQualifyTools } from "./tools/qualify.mjs";
import { registerOnboardingReadTools } from "./tools/onboardingReads.mjs";
import { registerOnboardingNextTools } from "./tools/onboardingNext.mjs";
import { registerOnboardingProfileTools } from "./tools/onboardingProfile.mjs";
import { registerGridSizingTools } from "./tools/gridSizing.mjs";
import { registerPinnedLinkTools } from "./tools/pinnedLinks.mjs";
import { registerOwnListingTools } from "./tools/ownListing.mjs";
import { registerGscControlTools } from "./tools/gscControl.mjs";
import { registerGa4Tools } from "./tools/ga4.mjs";
import { registerHealthTools } from "./tools/health.mjs";
import { registerRunNowTools } from "./tools/runNow.mjs";
import { registerServicesTools } from "./tools/services.mjs";
import { registerReportAdminTools } from "./tools/reportAdmin.mjs";
import { registerReportCustomTools } from "./tools/reportCustom.mjs";
import { registerReportTemplateTools } from "./tools/reportTemplates.mjs";
import { registerSmallGapTools } from "./tools/smallGaps.mjs";
import { registerRecoverChecksTools } from "./tools/recoverChecks.mjs";
import { registerSerpAsideTools } from "./tools/serpAside.mjs";
import { registerCompetitorBacklinkTools } from "./tools/competitorBacklinks.mjs";
import { registerKeywordGapTools } from "./tools/keywordGap.mjs";
import { registerCompetitorResearchTools } from "./tools/competitorResearch.mjs";
import { registerFleetKeywordTools } from "./tools/fleetKeywords.mjs";
import { registerRankTableTools } from "./tools/rankTable.mjs";
import { registerKeywordOverviewTools } from "./tools/keywordOverview.mjs";
import { registerImportTools } from "./tools/imports.mjs";
import { registerCitationTools } from "./tools/citations.mjs";
import { registerActionQueueTools } from "./tools/actionQueue.mjs";
import { registerVendorTools } from "./tools/vendors.mjs";
import { registerLinkSpendTools } from "./tools/linkSpend.mjs";
import { registerCostTools } from "./tools/costs.mjs";
import { registerMarketTools } from "./tools/market.mjs";
import { registerGa4ChannelTools } from "./tools/ga4Channels.mjs";
import { registerTrackingHealthCheckTools } from "./tools/trackingHealthCheck.mjs";
import { registerRequestTools } from "./tools/requests.mjs";
import { DOMAIN_FILTER_SHAPE, LINK_FILTER_SHAPE, filterDomains, filterLinks, indexationOf, registerBacklinkTriageTools, sortDomains, sortLinks, usedFilters } from "./tools/backlinkTriage.mjs";

const DATA_DIR = process.argv[2] || process.env.RANKLENS_DATA_DIR;
if (!DATA_DIR && !vaultConfigured()) {
  console.error(
    "Usage: node server.mjs <data-dir>   (folder with ranklens-*.json exports)\n" +
      "   or: set RANKLENS_URL + RANKLENS_PASSWORD to read the hosted instance live.",
  );
  process.exit(1);
}

// --- data loading (re-read each call so re-exporting refreshes without restart) ---
function loadFromFiles() {
  let files = [];
  try {
    files = readdirSync(DATA_DIR).filter((f) => f.toLowerCase().endsWith(".json"));
  } catch {
    return [];
  }
  const out = [];
  for (const f of files) {
    try {
      const data = JSON.parse(readFileSync(join(DATA_DIR, f), "utf8"));
      if (data?.format === "ranklens-export" && data.project) out.push(data);
    } catch {
      /* skip unreadable/non-RankLens files */
    }
  }
  return out;
}

/**
 * Every project, from whichever source is configured.
 *
 * The hosted vault wins when credentials are present: it covers every client
 * with no export step, which is the difference between data that is current and
 * data that was current whenever someone last remembered to export it. The
 * folder remains the fallback so an offline/local setup is unaffected.
 */
async function loadProjects() {
  if (vaultConfigured()) return loadFromVault();
  return loadFromFiles();
}

async function resolveProject(name) {
  const projects = await loadProjects();
  if (projects.length === 0) {
    throw new Error(
      vaultConfigured()
        ? `The hosted vault returned no projects. Check RANKLENS_URL points at the site root.`
        : `No RankLens exports found in ${DATA_DIR}. Use "Export for MCP" in RankLens.`,
    );
  }
  if (!name) {
    if (projects.length === 1) return projects[0];
    const names = projects.map((p) => p.project.name).join(", ");
    throw new Error(`Multiple projects found — pass project. Available: ${names}`);
  }
  // Name, domain (any spelling) or id; ambiguous or unknown is refused, never guessed.
  const row = matchProject(
    projects.map((p) => p.project),
    name,
  );
  return projects.find((p) => p.project.id === row.id);
}

const sortKey = (s) => (s.rangeEnd ? Date.parse(s.rangeEnd) : s.importedAt || 0);
function latestSnapshotId(p) {
  const snaps = [...p.snapshots].sort((a, b) => sortKey(b) - sortKey(a));
  return snaps[0]?.id ?? null;
}
const rowsFor = (rows, snapId) => rows.filter((r) => r.snapshotId === snapId);

// What every connected Claude session is told up front (setup reads all stored data; spend, Search Console and delete rules): mcp/instructions.mjs.
const server = new McpServer({ name: "ranklens", version: "0.2.0" }, { instructions: SERVER_INSTRUCTIONS });
// Write and spend tools refuse a client in the trash (toolkit.mjs): before any tool is registered.
refuseTrashedForWrites(server);

// --- lifetime GSC store ------------------------------------------------------
// When the hosted server has it, every Search Console tool asks for ONE client
// and ONE date range and gets back only that (see gscSource.mjs), instead of
// downloading the whole vault. Any range works, back to the first day stored —
// which keeps growing past Google's 16 months. When it is absent (an older
// deploy, or a file-based setup), the tools read the latest snapshot as before.
const RANGE = {
  start: z.string().optional().describe("YYYY-MM-DD. Default: 28 days before end."),
  end: z.string().optional().describe("YYYY-MM-DD. Default: the last day with data."),
};

/**
 * The client to ask the store about, or null to use the snapshot path.
 * A named project is resolved like every other tool (name, domain or id) and
 * then matched to its store client by project id, so "acme.com" works here too.
 */
async function liveClient(project) {
  if (!(await gscStoreAvailable())) return null;
  if (!project) return resolveGscClient(project);
  const row = await resolveProjectRow(project);
  const c = (await gscClients()).find((x) => x.projectId === row.id);
  if (!c) throw new Error(`${row.name} is not registered with the Search Console store yet (open it once in RankLens so the browser pushes it).`);
  if (!c.gscProperty) throw new Error(`${row.name} has no Search Console property set in RankLens.`);
  return c;
}

/** Every keyword for the range, classified, with excluded-only keywords removed. */
async function liveQueries(client, start, end) {
  const [res, enrich, excluded] = await Promise.all([
    gsc.queries(client, start, end, { limit: 50000 }),
    makeEnricher(client),
    excludedQueriesFor(client, start, end),
  ]);
  return { res, rows: res.rows.filter((r) => !excluded.has(r.query)).map(enrich) };
}

/** What scales a range's totals to one month, as the app's monthlyFactor does. */
function perMonthOf(start, end) {
  const days = start && end ? Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1 : NaN;
  return days > 0 ? 30 / days : 1;
}

const rangeOf = (r) => ({ range: `${r.range.start} → ${r.range.end}`, storedHistory: r.stored.firstDay ? `${r.stored.firstDay} → ${r.stored.lastDay}` : "nothing fetched yet" });

server.registerTool(
  "list_projects",
  { title: "List projects", description: "List RankLens projects available in the data folder." },
  async () => {
    if (await gscStoreAvailable()) {
      return json(
        (await gscClients()).map((c) => ({
          name: c.name,
          domain: c.domain,
          gscProperty: c.gscProperty,
          gscHistory: c.stored?.firstDay ? `${c.stored.firstDay} → ${c.stored.lastDay} (${c.stored.daysWithData} days)` : null,
        })),
      );
    }
    const projects = await loadProjects();
    return json(
      projects.map((p) => ({
        name: p.project.name,
        client: p.project.client ?? null,
        gscProperty: p.project.gscProperty ?? null,
        snapshots: p.snapshots.length,
        keywords: p.queryRows.length,
        pages: p.pageRows.length,
      })),
    );
  },
);

server.registerTool(
  "list_snapshots",
  {
    title: "List snapshots / stored history",
    description:
      "What Search Console data is stored for a project. With the lifetime store: the first and last day held (any range inside it can be asked for). Otherwise: the imported snapshots.",
    inputSchema: { project: z.string().optional() },
  },
  async ({ project }) => {
    const c = await liveClient(project);
    if (c) {
      return json({
        project: c.name,
        gscProperty: c.gscProperty,
        stored: c.stored,
        note: "Stored day by day and summed on request, so every tool accepts any start/end inside this history. It grows by a day every day and is kept past Google's 16-month limit.",
      });
    }
    const p = await resolveProject(project);
    const snaps = [...p.snapshots].sort((a, b) => sortKey(b) - sortKey(a));
    return json(
      snaps.map((s) => ({
        id: s.id,
        label: s.label,
        source: s.sourceType,
        rangeStart: s.rangeStart,
        rangeEnd: s.rangeEnd,
        searchType: s.searchType ?? null,
        ...s.tables,
      })),
    );
  },
);

server.registerTool(
  "search_keywords",
  {
    title: "Search keywords",
    description:
      "Find keywords matching a query in the latest snapshot, ranked by closeness (typo-tolerant). all: true lists every keyword instead (most clicks, then impressions, first; query is ignored). offset pages through (with limit up to 5000): the answer then says total and nextOffset. countOnly: true answers only how many match.",
    inputSchema: {
      query: z.string(),
      project: z.string().optional(),
      limit: z.number().int().min(1).max(5000).optional(),
      ...RANGE,
      // Added 2026-10-19 (asked by the LinkMap PM). search_keywords is frozen for LinkMap: these are options only, and the answer gains
      // its paging fields only when one of them is passed, so a call without them answers exactly as before.
      all: z.boolean().optional().describe("Every keyword (query ignored), most clicks first."),
      offset: z.number().int().min(0).optional().describe("Skip this many (paging)."),
      countOnly: z.boolean().optional().describe("Only the count of matching keywords."),
    },
  },
  async ({ query, project, limit = 25, start, end, all, offset, countOnly }) => {
    const { computeOpp } = await opportunityEngine();
    const paging = !!(all || offset !== undefined || countOnly);
    const pick = (rows) =>
      all
        ? [...rows].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions || a.query.localeCompare(b.query))
        : rows
            .map((r) => ({ r, score: scoreMatch(query, r.query) }))
            .filter((x) => x.score > 0)
            .sort((a, b) => b.score - a.score)
            .map(({ r }) => r);
    const page = (matched, perMonth) => {
      const from = offset ?? 0;
      const slice = countOnly ? [] : matched.slice(from, from + limit).map((r) => fmtQuery({ ...r, ...computeOpp(r, perMonth) }));
      const next = from + slice.length;
      return { results: slice, ...(paging ? { total: matched.length, offset: from, returned: slice.length, nextOffset: !countOnly && next < matched.length ? next : null } : {}) };
    };
    const c = await liveClient(project);
    if (c) {
      const { res, rows } = await liveQueries(c, start, end);
      const perMonth = perMonthOf(res.range.start, res.range.end);
      if (!paging) {
        const results = pick(rows)
          .slice(0, limit)
          .map((r) => fmtQuery({ ...r, ...computeOpp(r, perMonth) }));
        return json({ project: c.name, ...rangeOf(res), query, results });
      }
      return json({ project: c.name, ...rangeOf(res), query, ...(all ? { all: true } : {}), ...page(pick(rows), perMonth) });
    }
    const p = await resolveProject(project);
    const ex = makeExcluder(p.project);
    const snapId = latestSnapshotId(p);
    const snap = p.snapshots.find((s) => s.id === snapId);
    const perMonth = perMonthOf(snap?.rangeStart, snap?.rangeEnd);
    const excludedQ = excludedQueries(p, snapId, ex);
    const rows = rowsFor(p.queryRows, snapId).filter((r) => !excludedQ.has(r.query));
    if (paging) return json({ project: p.project.name, query, ...(all ? { all: true } : {}), ...page(pick(rows), perMonth) });
    const ranked = pick(rows)
      .slice(0, limit)
      .map((r) => fmtQuery({ ...r, ...computeOpp(r, perMonth) }));
    return json({ project: p.project.name, query, results: ranked });
  },
);

server.registerTool(
  "top_opportunities",
  {
    title: "Top opportunities",
    description:
      "Ranked opportunities in the latest snapshot. preset: quickwins | lowctr | zeroclick | branded | local | all.",
    inputSchema: {
      project: z.string().optional(),
      preset: z.enum(["quickwins", "lowctr", "zeroclick", "branded", "local", "all"]).optional(),
      limit: z.number().int().min(1).max(5000).optional(),
      ...RANGE,
    },
  },
  async ({ project, preset = "quickwins", limit = 25, start, end }) => {
    const { computeOpp, PRESETS } = await opportunityEngine();
    const c = await liveClient(project);
    let scored, name, rangeInfo = {};
    if (c) {
      const { res, rows } = await liveQueries(c, start, end);
      const perMonth = perMonthOf(res.range.start, res.range.end);
      scored = rows.map((r) => ({ ...r, ...computeOpp(r, perMonth) }));
      name = c.name;
      rangeInfo = rangeOf(res);
    } else {
      const p = await resolveProject(project);
      const ex = makeExcluder(p.project);
      const snapId = latestSnapshotId(p);
      const snap = p.snapshots.find((s) => s.id === snapId);
      const perMonth = perMonthOf(snap?.rangeStart, snap?.rangeEnd);
      const excludedQ = excludedQueries(p, snapId, ex);
      scored = rowsFor(p.queryRows, snapId)
        .filter((r) => !excludedQ.has(r.query))
        .map((r) => ({ ...r, ...computeOpp(r, perMonth) }));
      name = p.project.name;
    }
    // The app's presets, each with its own sort ("local" is the app's "nearme"); "all" sorts by score.
    const app = PRESETS[preset === "local" ? "nearme" : preset];
    const pred = app ? app.predicate : () => true;
    const sortBy = app ? app.sortBy : (r) => -r.opportunityScore;
    const result = scored
      .filter(pred)
      .sort((a, b) => sortBy(a) - sortBy(b))
      .slice(0, limit)
      .map((r) => fmtQuery(r));
    return json({ project: name, ...rangeInfo, preset, count: result.length, results: result });
  },
);

server.registerTool(
  "pages_for_keyword",
  {
    title: "Pages for a keyword",
    description: "Pages a keyword ranks on (real query×page data from a GSC API sync).",
    inputSchema: { query: z.string(), project: z.string().optional(), ...RANGE },
  },
  async ({ query, project, start, end }) => {
    const c = await liveClient(project);
    if (c) {
      const res = await gsc.queryPages(c, start, end, { query: query.toLowerCase() });
      const ex = excluderFor(c);
      const pages = res.rows
        .filter((r) => !ex || !ex(r.page))
        .map((r) => ({ page: r.page, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }));
      return json({ project: c.name, ...rangeOf(res), query, hasJoinData: true, pages });
    }
    const p = await resolveProject(project);
    const ex = makeExcluder(p.project);
    const snapId = latestSnapshotId(p);
    const q = query.toLowerCase();
    const rows = rowsFor(p.queryPageRows, snapId)
      .filter((r) => r.query.toLowerCase() === q && !ex(r.page))
      .sort((a, b) => b.clicks - a.clicks)
      .map((r) => ({ page: r.page, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }));
    return json({ project: p.project.name, query, hasJoinData: rowsFor(p.queryPageRows, snapId).length > 0, pages: rows });
  },
);

server.registerTool(
  "keywords_for_page",
  {
    title: "Keywords for a page",
    description: "All keywords a page ranks for (real query×page data from a GSC API sync).",
    inputSchema: { page: z.string(), project: z.string().optional(), limit: z.number().int().min(1).max(5000).optional(), ...RANGE },
  },
  async ({ page, project, limit = 100, start, end }) => {
    const c = await liveClient(project);
    if (c) {
      const res = await gsc.queryPages(c, start, end, { page, limit });
      const keywords = res.rows.map((r) => ({ query: r.query, page: r.page, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }));
      return json({ project: c.name, ...rangeOf(res), page, keywords });
    }
    const p = await resolveProject(project);
    const snapId = latestSnapshotId(p);
    const needle = page.toLowerCase();
    const rows = rowsFor(p.queryPageRows, snapId)
      .filter((r) => r.page.toLowerCase().includes(needle))
      .sort((a, b) => b.clicks - a.clicks)
      .slice(0, limit)
      .map((r) => ({ query: r.query, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }));
    return json({ project: p.project.name, page, keywords: rows });
  },
);

// keywords_by_city moved to mcp/tools/local.mjs (round-6 rebuild) — it now
// runs on local_grid's own place-matching engine instead of the older,
// end-anchored parseLocation()/.geo path above. See registerLocalTools().

server.registerTool(
  "game_plan",
  {
    title: "Game plan",
    description: "The project's game-plan items ({project, archivedHidden, items}). Archived (removed) items are left out unless includeArchived; archivedHidden says how many.",
    inputSchema: { project: z.string().optional(), includeArchived: z.boolean().optional() },
  },
  async ({ project, includeArchived }) => {
    const p = await resolveProject(project);
    // Read the table itself, not the whole-vault copy: that copy was cached for
    // minutes (now re-checked on every read), so an item archived or added a moment ago (by update_game_plan_item,
    // or in the app) still showed its old state.
    const { tables } = await readTables(["gamePlanItem", "tag"]).catch(() => ({ tables: null }));
    // A keyword's ONE note (src/lib/notes/itemNote.ts): written in the Search Console drawer it lives on the tag record; shown here too.
    const tagNote = new Map((tables?.tag || []).filter((t) => t.projectId === p.project.id && t.note).map((t) => [`${t.kind}|${t.value}`, t.note]));
    const items = tables ? (tables.gamePlanItem || []).filter((g) => g.projectId === p.project.id) : (p.gamePlan ?? []);
    const archived = items.filter((g) => g.archivedAt).length;
    return json({
      project: { id: p.project.id, name: p.project.name },
      archivedHidden: includeArchived ? 0 : archived,
      items: items.filter((g) => includeArchived || !g.archivedAt).map((g) => ({
        id: g.id,
        kind: g.kind,
        value: g.value,
        targetPage: g.targetPage ?? null,
        targetPosition: g.targetPosition ?? null,
        priority: g.priority,
        status: g.status,
        notes: (tagNote.get(`${g.kind}|${g.value}`) || g.notes) ?? null,
        ...(g.archivedAt ? { archived: true } : {}),
      })),
    });
  },
);

server.registerTool(
  "summary",
  {
    title: "Project summary",
    description: "KPI totals (clicks, impressions, CTR, average position) for a date range — by default the last 28 days with data.",
    inputSchema: { project: z.string().optional(), ...RANGE },
  },
  async ({ project, start, end }) => {
    const c = await liveClient(project);
    if (c) {
      const [s, q, pg] = await Promise.all([
        // Without the excluded pages, as the keyword and page lists leave them out (audit #11).
        summaryWithoutExcluded(c, start, end),
        gsc.queries(c, start, end, { limit: 1 }),
        gsc.pages(c, start, end, { limit: 1 }),
      ]);
      return json({
        project: c.name,
        ...rangeOf(s),
        clicks: s.summary.clicks,
        impressions: s.summary.impressions,
        ctr: +s.summary.ctr.toFixed(4),
        avgPosition: s.summary.position == null ? null : +s.summary.position.toFixed(1),
        keywords: q.total,
        pages: pg.total,
      });
    }
    const p = await resolveProject(project);
    const snapId = latestSnapshotId(p);
    const snap = p.snapshots.find((s) => s.id === snapId);
    const dates = rowsFor(p.dateRows, snapId);
    // Excluded pages leave the totals as they leave the lists (audit #11): out of the daily totals by page, or as hidden keywords.
    const ex = makeExcluder(p.project);
    const hiddenQ = dates.length ? new Set() : excludedQueries(p, snapId, ex);
    const base = dates.length ? dates : rowsFor(p.queryRows, snapId).filter((r) => !hiddenQ.has(r.query));
    let clicks = 0, impressions = 0, posW = 0, w = 0;
    for (const r of base) {
      clicks += r.clicks;
      impressions += r.impressions;
      const ww = r.impressions > 0 ? r.impressions : 1;
      posW += r.position * ww;
      w += ww;
    }
    const t = dates.length ? withoutExcluded({ clicks, impressions, position: w ? posW / w : 0 }, rowsFor(p.pageRows, snapId), ex) : { clicks, impressions, position: w ? posW / w : 0 };
    return json({
      project: p.project.name,
      snapshot: snap?.label,
      range: snap ? `${snap.rangeStart} → ${snap.rangeEnd}` : null,
      clicks: t.clicks,
      impressions: t.impressions,
      ctr: t.impressions ? +(t.clicks / t.impressions).toFixed(4) : 0,
      avgPosition: t.position ? +t.position.toFixed(1) : 0,
      keywords: rowsFor(p.queryRows, snapId).length,
      pages: rowsFor(p.pageRows, snapId).length,
    });
  },
);

// keywords whose every associated page (via query×page) is excluded
function excludedQueries(p, snapId, ex) {
  const set = new Set();
  const qp = rowsFor(p.queryPageRows, snapId);
  if (!qp.length) return set;
  const byQ = new Map();
  for (const r of qp) {
    const e = byQ.get(r.query) ?? { total: 0, excl: 0 };
    e.total++;
    if (ex(r.page)) e.excl++;
    byQ.set(r.query, e);
  }
  for (const [q, c] of byQ) if (c.total > 0 && c.excl === c.total) set.add(q);
  return set;
}

/** One scored keyword row (scored by the app's computeOpp, per month). */
function fmtQuery(r) {
  return {
    query: r.query,
    clicks: r.clicks,
    impressions: r.impressions,
    ctr: +r.ctr.toFixed(4),
    position: +r.position.toFixed(1),
    intent: r.intent,
    geo: r.geo ?? null,
    branded: !!r.branded,
    opportunityScore: Math.round(r.opportunityScore),
  };
}

// --- Backlinks (read-only over the raw backlink layer in a v2 export) --------
//
// The export carries only the RAW backlink tables (backlinkImports /
// backlinkRows / verificationResults / linkActions) — the derived link/domain
// entities are intentionally omitted and RECOMPUTED here via reconcileBacklinks
// (a faithful, dependency-free port of the app's reconcile + classify engine
// that runs off the canonical keys already stamped on each row). A pre-v1 /
// GSC-only export has no backlink tables; these tools then report empty.
// Recomputed on every call (like the other tools) so a re-export refreshes
// results without a restart — a reconcile over one project is cheap.
function fmtLink(e) {
  // A link row from Search Console's "Latest links" names the linking page but
  // never the page it links to; one built from "Top linking sites" knows only
  // the domain. Say so in the row rather than leave a bare domain or a null
  // looking like data.
  const src = e.displayUrl || e.sourceUrlKey || "";
  const sourceUrlUnknown = !src || !/[/?]/.test(src.replace(/^https?:\/\//i, "").replace(/\/$/, ""));
  return {
    sourceUrl: sourceUrlUnknown ? null : src,
    ...(sourceUrlUnknown ? { sourceUrlUnknown: true, sourceUrlNote: "Only the linking domain is known (Search Console top linking sites)." } : {}),
    targetUrl: e.targetUrlKey ?? null,
    ...(e.targetUrlKey ? {} : { targetUrlUnknown: true }),
    domain: e.sourceDomainKey,
    anchor: e.anchor ?? null,
    bucket: e.bucket,
    bucketLabel: BUCKET_LABEL[e.bucket] ?? e.bucket,
    confidence: e.confidence,
    rel: e.nofollow ? "nofollow" : "dofollow",
    ugc: !!e.ugc,
    sponsored: !!e.sponsored,
    gsc: e.gsc,
    inAhrefs: !!e.inAhrefs,
    inSemrush: !!e.inSemrush,
    inMangools: !!e.inMangools,
    inDataforseo: !!e.inDataforseo,
    domainRating: e.domainRating ?? null,
    // Set when the export had no DR and the app's metrics cache supplied it.
    ...(e.domainRatingFrom ? { domainRatingFrom: e.domainRatingFrom } : {}),
    urlRating: e.urlRating ?? null,
    pageAscore: e.pageAscore ?? null,
    ...(e.domainTraffic != null ? { domainTraffic: e.domainTraffic } : {}),
    linkLive: e.linkLive,
    ...(e.lostBy?.length ? { reportedLostBy: e.lostBy } : {}),
    indexation: indexationOf(e),
    ...(e.verdict ? { verdict: e.verdict, verdictFrom: e.verdictFrom } : {}),
    firstSeen: e.firstSeen ?? null,
    lastSeen: e.lastSeen ?? null,
    reasons: e.reasons,
    ...(e.quarantined ? { quarantined: true, quarantineReason: e.quarantineReason } : {}),
    // "Looks like spam" (src/lib/spam/own.ts): the stricter rules on your own sites, suggested only. The link is NOT hidden or counted as spam.
    ...(e.suggestedSpam ? { looksLikeSpam: true, looksLikeSpamReason: e.suggestedSpam, looksLikeSpamWhy: e.suggestedSpamLabel } : {}),
  };
}

// Note in every backlink response: absence from GSC is NOT proof Google ignores a link.
const GSC_SAMPLING_NOTE =
  "GSC link exports are samples (tables cap at 1,000 rows; link exports at 100,000). 'Not in GSC export' means absent from the sample, NOT that Google ignores the link. 'Not indexed' only appears for verified page-index checks.";

/** Reconciled links with the app's quarantine marked; the file-export setup has no flags to read and marks by Ahrefs/verdicts only. */
async function quarantinedLinks(p) {
  try {
    return await linksWithQuarantine(p);
  } catch {
    await ensureBacklinkRows(p).catch(() => {});
    const r = reconcileBacklinks(p);
    return { ...r, links: r.links.map((l) => ({ ...l, quarantined: false, quarantineReason: null })) };
  }
}

const BACKLINK_PAGE = {
  cursor: CURSOR,
  pageSize: PAGE_SIZE,
  limit: z.number().int().min(1).max(500).optional().describe("Same as pageSize (kept for older callers)."),
  excludeQuarantined: z.boolean().optional().describe("Hide links from domains the app quarantines as spam (default true)."),
};

server.registerTool(
  "list_backlinks",
  {
    title: "List backlinks",
    description:
      "Reconciled backlinks for a project (GSC × Ahrefs × Semrush × Mangools × DataForSEO), spam-quarantined domains hidden by default, paged with cursor. Optional filters (all combine): bucket (confirmed | gsc-only | crawler-unverified | crawler-indexed | crawler-not-indexed), tool (gsc | ahrefs | semrush | mangools | dataforseo = present in that tool), rel (dofollow | nofollow | ugc | sponsored), target (page URL substring); minDr/maxDr, minUr/maxUr, minTraffic/maxTraffic (the linking site's), anchorContains, referringDomain, live (live | lost | unknown), reportedLostBy (a tool), lostBefore (reported lost and last seen by this day), firstSeenFrom/To, lastSeenFrom/To, verdict (not-reviewed | reviewed | alive | unclaimed | removed | 404 | dead | toxic), indexation, spamFlag (Ahrefs' flag). A link whose site only LOOKS like spam (a template network, an SEO-sales anchor, a throwaway or site-checker name: the stricter rules, suggested only) is NOT hidden and carries looksLikeSpam, looksLikeSpamReason and looksLikeSpamWhy. sort: confidence (default) | dr | ur | traffic | first_seen | last_seen | domain, with order. Each link carries your verdict when there is one. To judge links: set_link_verdict; to move a whole site: set_domain_flag.",
    inputSchema: {
      project: z.string().optional(),
      bucket: z.enum(["confirmed", "gsc-only", "crawler-unverified", "crawler-indexed", "crawler-not-indexed"]).optional(),
      tool: z.enum(["gsc", "ahrefs", "semrush", "mangools", "dataforseo"]).optional(),
      rel: z.enum(["dofollow", "nofollow", "ugc", "sponsored"]).optional(),
      target: z.string().optional(),
      ...LINK_FILTER_SHAPE,
      ...BACKLINK_PAGE,
    },
  },
  async ({ project, bucket, tool, rel, target, cursor, pageSize, limit, excludeQuarantined = true, ...more }) => {
    const p = await resolveProject(project);
    const { links, hasData, gscTruncated } = await quarantinedLinks(p);
    let out = excludeQuarantined ? links.filter((e) => !e.quarantined) : links;
    if (bucket) out = out.filter((e) => e.bucket === bucket);
    if (tool === "gsc") out = out.filter((e) => e.gsc !== "none");
    else if (tool === "ahrefs") out = out.filter((e) => e.inAhrefs);
    else if (tool === "semrush") out = out.filter((e) => e.inSemrush);
    else if (tool === "mangools") out = out.filter((e) => e.inMangools);
    else if (tool === "dataforseo") out = out.filter((e) => e.inDataforseo);
    if (rel === "dofollow") out = out.filter((e) => !e.nofollow);
    else if (rel === "nofollow") out = out.filter((e) => e.nofollow);
    else if (rel === "ugc") out = out.filter((e) => e.ugc);
    else if (rel === "sponsored") out = out.filter((e) => e.sponsored);
    if (target) out = out.filter((e) => (e.targetUrlKey ?? "").toLowerCase().includes(target.toLowerCase()));
    out = filterLinks(out, more);
    // Default: most-confirmed first (confirmed → gsc-only → …), then higher DR.
    out = sortLinks(out, more);
    const page = paginate(out, cursor, pageSize ?? limit ?? 100);
    return json({
      project: p.project.name,
      hasBacklinkData: hasData,
      gscTruncated,
      totalLinks: links.length,
      quarantinedHidden: excludeQuarantined ? links.filter((e) => e.quarantined).length : 0,
      filters: { bucket: bucket ?? null, tool: tool ?? null, rel: rel ?? null, target: target ?? null, ...usedFilters(more, LINK_FILTER_SHAPE) },
      matched: page.total,
      returned: page.returned,
      nextCursor: page.nextCursor,
      links: page.rows.map(fmtLink),
      note: GSC_SAMPLING_NOTE,
    });
  },
);

server.registerTool(
  "backlink_gaps",
  {
    title: "Backlink gaps (force-index candidates)",
    description:
      "Links that crawlers found but Google likely can't see yet: bucket crawler-not-indexed (linking page verified not indexed) plus dofollow crawler-unverified (not in the GSC export, index status unknown). These are the force-index / follow-up candidates. Spam-quarantined domains hidden by default. Paged with cursor. Absence from GSC is not proof Google ignores a link — verify unverified ones before acting.",
    inputSchema: { project: z.string().optional(), ...BACKLINK_PAGE },
  },
  async ({ project, cursor, pageSize, limit, excludeQuarantined = true }) => {
    const p = await resolveProject(project);
    const { links, hasData, gscTruncated } = await quarantinedLinks(p);
    const gaps = links.filter(
      (e) => (!excludeQuarantined || !e.quarantined) && (e.bucket === "crawler-not-indexed" || (e.bucket === "crawler-unverified" && !e.nofollow)),
    );
    // Not-indexed (verified gaps) first, then by DR desc.
    const rank = { "crawler-not-indexed": 0, "crawler-unverified": 1 };
    gaps.sort((a, b) => (rank[a.bucket] ?? 9) - (rank[b.bucket] ?? 9) || (b.domainRating ?? -1) - (a.domainRating ?? -1));
    const page = paginate(gaps, cursor, pageSize ?? limit ?? 100);
    return json({
      project: p.project.name,
      hasBacklinkData: hasData,
      gscTruncated,
      count: gaps.length,
      notIndexed: gaps.filter((e) => e.bucket === "crawler-not-indexed").length,
      unverifiedDofollow: gaps.filter((e) => e.bucket === "crawler-unverified").length,
      returned: page.returned,
      nextCursor: page.nextCursor,
      links: page.rows.map(fmtLink),
      note: GSC_SAMPLING_NOTE,
    });
  },
);

server.registerTool(
  "anchor_report",
  {
    title: "Anchor text report",
    description:
      "What the backlinks pointing at a client say. Returns the anchor profile (share of links that are branded / naked URL / exact match / partial match / generic / empty-image / other), the top anchors with referring domains, links, dofollow share, best DR, target pages and which tools found them, and each target page's anchor mix with its exact-match share (for spotting over-optimised pages). Same classification as RankLens → Backlinks → Anchors: exact/partial use the client's non-branded Search Console keywords plus service terms. Spam-quarantined domains are excluded by default, as in the app. Optional: target (page URL substring), type (one anchor type), limit.",
    inputSchema: {
      project: z.string().optional(),
      target: z.string().optional(),
      type: z.enum(["branded", "naked", "exact", "partial", "generic", "empty", "other"]).optional(),
      limit: z.number().int().min(1).max(5000).optional(),
      excludeQuarantined: z.boolean().optional().describe("Default true: leave out links from quarantined (spam) domains."),
    },
  },
  async ({ project, target, type, limit = 50, excludeQuarantined = true }) => {
    const p = await resolveProject(project);
    const [{ links: all, hasData }, cls] = await Promise.all([quarantinedLinks(p), anchorClassifier(p)]);
    const { A, classify, brandTerms, keywordFrom, keywords } = cls;
    const pr = p.project;
    const links = excludeQuarantined ? all.filter((l) => !l.quarantined) : all;

    const t = target?.toLowerCase();
    const scoped = (t ? links.filter((l) => (l.targetUrlKey ?? "").toLowerCase().includes(t)) : links).map((l) => ({
      ...l,
      targetDisplayUrl: l.targetUrlKey,
    }));
    const profile = A.anchorProfile(scoped, classify);
    const anchors = A.aggregateAnchors(scoped, classify).filter((r) => !type || r.type === type);
    const targets = A.aggregateTargets(scoped, classify);
    const pct = (n, d) => (d ? +((n / d) * 100).toFixed(1) : 0);
    return json({
      project: pr.name,
      hasBacklinkData: hasData,
      scope: t ? `links to pages containing "${target}"` : "all links",
      quarantine: excludeQuarantined
        ? { excluded: true, linksHidden: all.length - links.length, domainsHidden: new Set(all.filter((l) => l.quarantined).map((l) => l.sourceDomainKey)).size }
        : { excluded: false },
      totals: { links: profile.links, referringDomains: profile.domains, distinctAnchors: profile.anchors },
      profile: Object.fromEntries(
        A.ANCHOR_TYPES.map(({ type: ty, label }) => [
          ty,
          { label, sharePct: pct(profile.byType[ty].links, profile.links), links: profile.byType[ty].links, domains: profile.byType[ty].domains, anchors: profile.byType[ty].anchors },
        ]),
      ),
      classification: { brandTerms, keywordSource: keywordFrom, keywords: keywords.length, serviceTerms: (pr.serviceTerms ?? []).length },
      anchors: anchors.slice(0, limit).map((r) => ({
        anchor: r.anchor || "(no text)",
        type: r.type,
        referringDomains: r.domains,
        links: r.links,
        dofollowPct: pct(r.dofollow, r.links),
        bestDr: r.bestDr,
        topTargets: r.targets.slice(0, 3),
        tools: r.tools,
        lost: r.lost,
        firstSeen: r.firstSeen,
        lastSeen: r.lastSeen,
      })),
      matchedAnchors: anchors.length,
      targets: targets.slice(0, 25).map((r) => ({
        page: r.url,
        referringDomains: r.domains,
        links: r.links,
        distinctAnchors: r.anchors,
        exactMatchPct: pct(r.exactShare, 1),
        topAnchors: r.topAnchors.slice(0, 3),
      })),
    });
  },
);

server.registerTool(
  "links_to_page",
  {
    title: "Links to a page",
    description:
      "Every known backlink that reaches one of a client's pages: links naming the exact URL, links naming another spelling of it (letter case, a query string, /index.html), and links naming a URL that a redirect check traced to it. Returns a summary (referring domains, links, dofollow, new in the last 90 days, lost, per-tool counts, and Search Console's own incoming-link count when a Top target pages export is imported), the other URLs counted as this page, one row per referring domain, the links (paged), the anchor mix, and the Link Plan items aimed at the page. Same rules as RankLens → Backlinks → Links to a page. Spam-quarantined domains are left out unless includeSpam.",
    inputSchema: {
      project: z.string().optional(),
      page: z.string().min(1).describe('A full URL, or a path on the client\'s site like "/ceramic-coating/".'),
      includeSpam: z.boolean().optional().describe("Also count links from quarantined (spam) domains. Default false."),
      domainLimit: z.number().int().min(1).max(1000).optional().describe("Referring-domain rows to return. Default 50."),
      ...BACKLINK_PAGE,
    },
  },
  async ({ project, page, includeSpam = false, domainLimit = 50, cursor, pageSize, limit }) => {
    const p = await resolveProject(project);
    const L = await import("../src/lib/backlinks/linksToPage.ts");
    const { projectDomain } = await import("../src/lib/projectDomain.ts");
    const site = projectDomain(p.project);
    const pageKey = L.pageKeyFor(page, site);
    if (!pageKey) {
      throw new Error(page.trim().startsWith("/") && !site ? `A path needs the client's domain, and ${p.project.name} has none set. Pass the full URL.` : `Cannot read "${page}" as a web address.`);
    }
    const [{ links, hasData }, cls, extra] = await Promise.all([
      quarantinedLinks(p),
      anchorClassifier(p).catch(() => null),
      readTables(["redirectResult", "linkPlanItem"]).catch(() => ({ tables: {} })),
    ]);
    // Google's own count: the newest "Top target pages" export.
    const gscImport = (p.backlinkImports ?? [])
      .filter((i) => i.reportType === "gsc_top_target_pages")
      .sort((a, b) => String(b.asOf).localeCompare(String(a.asOf)) || b.importedAt - a.importedAt)[0];
    await ensureBacklinkRows(p);
    const gscTargets = gscImport ? (p.backlinkRows ?? []).filter((r) => r.importId === gscImport.id) : [];
    const result = L.linksToPage({
      pageKey,
      links,
      redirects: extra.tables.redirectResult ?? [],
      planItems: (extra.tables.linkPlanItem ?? []).filter((i) => i.projectId === p.project.id),
      gscTargets,
      classify: cls?.classify,
      excludeQuarantined: !includeSpam,
    });
    const pct = (n, d) => (d ? +((n / d) * 100).toFixed(1) : 0);
    const pageOfLinks = paginate(result.links, cursor, pageSize ?? limit ?? 100);
    return json({
      project: p.project.name,
      hasBacklinkData: hasData,
      page: pageKey,
      summary: { ...result.summary, ...(gscImport ? { gscAsOf: gscImport.asOf } : {}) },
      ...(result.summary.links === 0
        ? {
            note:
              result.summary.gscIncomingLinks
                ? `No imported export names a link to this page, but Search Console counts ${result.summary.gscIncomingLinks} incoming links: import a links export that names target pages (Ahrefs, Semrush).`
                : "No imported export names a link to this URL, another spelling of it, or a URL that redirects to it.",
          }
        : {}),
      ...(result.redirectsTo ? { redirectsTo: { ...result.redirectsTo, note: "This URL itself redirects: its links now count for that page. Ask links_to_page for it." } } : {}),
      otherForms: result.otherForms,
      anchorMix: result.anchors
        ? Object.fromEntries(Object.entries(result.anchors.byType).filter(([, t]) => t.links).map(([ty, t]) => [ty, { sharePct: pct(t.links, result.anchors.links), links: t.links, domains: t.domains }]))
        : null,
      domains: result.domains.slice(0, domainLimit),
      domainsTotal: result.domains.length,
      matchedLinks: pageOfLinks.total,
      returned: pageOfLinks.returned,
      nextCursor: pageOfLinks.nextCursor,
      links: pageOfLinks.rows.map((l) => ({ ...fmtLink(l), reaches: l.match, ...(l.via ? { via: l.via } : {}), ...(l.reportedLost ? { reportedLost: true } : {}) })),
      planned: result.planned.map((i) => ({ id: i.id, month: i.month, status: i.status, vendor: i.vendorDomain ?? null, anchorType: i.anchorType ?? null, anchorText: i.anchorText ?? null, liveUrl: i.liveUrl ?? null, lastCheck: i.lastCheck?.outcome ?? null })),
      samplingNote: GSC_SAMPLING_NOTE,
    });
  },
);

server.registerTool(
  "refdomain_summary",
  {
    title: "Referring-domain summary",
    description:
      "Per referring-domain rollup recomputed from the export: presence per tool (GSC / Ahrefs / Semrush / Mangools / DataForSEO), link counts, best Domain Rating / Authority Score, traffic, your verdict on the site, the domain's best (most-confirmed) bucket, and looksLikeSpam / looksLikeSpamReason / looksLikeSpamWhy on a site the stricter spam rules only suggest (not hidden). Optional filters (all combine): bucket, tool, minDr/maxDr, minTraffic/maxTraffic, minLinks/maxLinks, referringDomain, verdict (not-reviewed | reviewed | alive | unclaimed | removed | 404 | dead | toxic), firstSeenFrom/To, lastSeenFrom/To; sort dr (default) | traffic | links | first_seen | last_seen | domain, with order. Spam-quarantined sites hidden by default (set_domain_flag moves a site).",
    inputSchema: {
      project: z.string().optional(),
      bucket: z.enum(["confirmed", "gsc-only", "crawler-unverified", "crawler-indexed", "crawler-not-indexed"]).optional(),
      ...DOMAIN_FILTER_SHAPE,
      ...BACKLINK_PAGE,
    },
  },
  async ({ project, bucket, cursor, pageSize, limit, excludeQuarantined = true, ...more }) => {
    const p = await resolveProject(project);
    const { domains, hasData, gscTruncated, reasonByDomain } = await quarantinedLinks(p);
    let out = bucket ? domains.filter((d) => d.bucket === bucket) : domains;
    if (excludeQuarantined && reasonByDomain) out = out.filter((d) => !reasonByDomain.has(d.domainKey));
    out = sortDomains(filterDomains(out, more), more);
    const page = paginate(out, cursor, pageSize ?? limit ?? 100);
    return json({
      project: p.project.name,
      hasBacklinkData: hasData,
      gscTruncated,
      filters: usedFilters(more, DOMAIN_FILTER_SHAPE),
      total: domains.length,
      matched: page.total,
      returned: page.returned,
      nextCursor: page.nextCursor,
      domains: page.rows.map((d) => ({
        domain: d.regDomain || d.domainKey,
        domainKey: d.domainKey,
        bucket: d.bucket,
        bucketLabel: BUCKET_LABEL[d.bucket] ?? d.bucket,
        confidence: d.confidence,
        inGsc: d.inGsc,
        inAhrefs: d.inAhrefs,
        inSemrush: d.inSemrush,
        inDataforseo: !!d.inDataforseo,
        inMangools: !!d.inMangools,
        counts: {
          links: d.linkCount,
          followed: d.followedLinkCount,
          nofollow: d.nofollowLinkCount,
          gsc: d.gscLinkCount ?? null,
          ahrefs: d.ahrefsLinkCount ?? null,
          semrush: d.semrushLinkCount ?? null,
          dataforseo: d.dataforseoLinkCount ?? null,
        },
        bestDomainRating: d.bestDomainRating ?? null,
        ...(d.domainRatingFrom ? { domainRatingFrom: d.domainRatingFrom } : {}),
        bestAscore: d.bestAscore ?? null,
        ...(d.domainTraffic != null ? { domainTraffic: d.domainTraffic } : {}),
        firstSeen: d.firstSeen ?? null,
        lastSeen: d.lastSeen ?? null,
        ...(d.verdict ? { verdict: d.verdict } : {}),
        ...(reasonByDomain?.has(d.domainKey) ? { quarantined: true, quarantineReason: reasonByDomain.get(d.domainKey) } : {}),
        ...(d.suggestedSpam ? { looksLikeSpam: true, looksLikeSpamReason: d.suggestedSpam, looksLikeSpamWhy: d.suggestedSpamLabel } : {}),
      })),
      note: GSC_SAMPLING_NOTE,
    });
  },
);

// --- work plan / campaigns (tables the file-export era never carried) ---------

const KIND_AREA_NOTE =
  "doneOn and observed are entered by the operator, not measured. They are a record of " +
  "the agency's own work — useful for lining interventions up against rank movement, but " +
  "not independent evidence. State that when reporting them to a client.";

/**
 * Work items read from the table itself, as game_plan does. The whole-vault copy was then up to 5 minutes old, so an item Claude (or the
 * app) added or finished a moment ago was missing from work_plan, work_log and campaign_status (2026-10-09). Falls back to the
 * cached copy only when the table can't be read.
 */
async function freshWorkItems(p) {
  const { tables } = await readTables(["workItem"]).catch(() => ({ tables: null }));
  return tables ? (tables.workItem || []).filter((i) => i.projectId === p.project.id) : (p.workItems ?? []);
}

server.registerTool(
  "work_log",
  {
    title: "Work log",
    description:
      "Completed work for a project, newest first, with the date it was done and what was observed after. " +
      "The dated record of interventions.",
    inputSchema: { project: z.string().optional(), since: z.string().optional(), limit: z.number().int().min(1).max(5000).optional() },
  },
  async ({ project, since, limit = 100 }) => {
    const p = await resolveProject(project);
    const items = (await freshWorkItems(p))
      .filter((i) => i.status === "done" && i.doneOn && (!since || i.doneOn >= since))
      .sort((a, b) => (b.doneOn || "").localeCompare(a.doneOn || ""));
    return json({
      project: p.project.name,
      total: items.length,
      note: KIND_AREA_NOTE,
      items: items.slice(0, limit).map((i) => ({
        id: i.id,
        doneOn: i.doneOn,
        area: i.area,
        kind: i.kind,
        title: i.title,
        subject: i.subjectValue ?? null,
        observed: i.observed ?? null,
        notes: i.notes ?? null,
      })),
    });
  },
);

server.registerTool(
  "work_plan",
  {
    title: "Work plan",
    description: "Open (planned / doing, which the app calls In progress) work for a project, grouped by the month it is planned for, each with its due day when it has one.",
    inputSchema: { project: z.string().optional() },
  },
  async ({ project }) => {
    const p = await resolveProject(project);
    const open = (await freshWorkItems(p)).filter((i) => i.status === "planned" || i.status === "doing");
    const byMonth = {};
    for (const i of open) {
      const m = i.plannedFor || "unscheduled";
      (byMonth[m] ??= []).push({
        id: i.id,
        area: i.area,
        kind: i.kind,
        title: i.title,
        subject: i.subjectValue ?? null,
        status: i.status,
        priority: i.priority,
        dueOn: i.dueOn ?? null,
      });
    }
    return json({ project: p.project.name, openTotal: open.length, byMonth });
  },
);

server.registerTool(
  "campaign_status",
  {
    title: "Campaign status",
    description:
      "Cross-client campaign progress: for a playbook and month, which clients have finished which steps, " +
      "and how many are still outstanding per step. Answers 'who have I not sent the report to yet'.",
    inputSchema: { month: z.string().optional(), playbook: z.string().optional() },
  },
  async ({ month, playbook }) => {
    const projects = await loadProjects();
    // Fresh tables (see freshWorkItems), as game_plan reads them.
    const fresh = await readTables(["workItem", "playbook"]).catch(() => null);
    const itemsOf = (p) => (fresh ? (fresh.tables.workItem || []).filter((i) => i.projectId === p.project.id) : (p.workItems ?? []));
    // An archived playbook is the app's "deleted" (it is archived, never
    // removed, so the vault cannot resurrect it): it must not answer here as if
    // it were still running.
    const books = ((fresh ? fresh.tables.playbook : projects[0]?.playbooks) ?? []).filter((b) => !b.archivedAt);
    if (books.length === 0) return json({ error: "No playbooks found.", playbooks: [] });
    // A name that matches no playbook (or several) is said, never answered for another playbook.
    const named = playbook ? playbook.toLowerCase() : null;
    const exact = named ? books.filter((b) => b.id === playbook || b.name.toLowerCase() === named) : [];
    const hits = exact.length || !named ? exact : books.filter((b) => b.name.toLowerCase().includes(named));
    if (named && hits.length !== 1)
      return json({ error: hits.length ? `"${playbook}" matches ${hits.length} playbooks: pass one name exactly.` : `No playbook matches "${playbook}".`, playbooks: (hits.length ? hits : books).map((b) => ({ id: b.id, name: b.name })) });
    const book = named ? hits[0] : books[0];

    // Default to the month with the most items, so the tool is useful with no args.
    const months = new Set();
    for (const p of projects)
      for (const i of itemsOf(p)) if (i.playbookId === book.id && i.plannedFor) months.add(i.plannedFor);
    const target = month || [...months].sort().reverse()[0];
    if (!target) return json({ playbook: book.name, error: "This playbook has not been applied to any month yet." });

    // Retired steps are columns the operator removed; the app keeps them only so
    // re-adding the same kind can revive its key.
    const steps = (book.steps ?? [])
      .filter((st) => !st.retired)
      .map((st) => ({ key: st.key, label: st.title || st.kind, kind: st.kind }));
    const rows = [];
    const outstanding = Object.fromEntries(steps.map((st) => [st.label, 0]));
    for (const p of projects) {
      const mine = itemsOf(p).filter((i) => i.playbookId === book.id && i.plannedFor === target);
      if (mine.length === 0) continue;
      const byStep = {};
      for (const st of steps) {
        const it = mine.find((i) => i.stepKey === st.key);
        byStep[st.label] = it ? it.status : "not-applied";
        if (it && it.status !== "done" && it.status !== "dropped") outstanding[st.label] += 1;
      }
      rows.push({ client: p.project.name, steps: byStep });
    }
    return json({
      playbook: book.name,
      month: target,
      clients: rows.length,
      outstandingPerStep: outstanding,
      rows,
    });
  },
);

server.registerTool(
  "gsc_history",
  {
    title: "Search Console history",
    description:
      "Day-by-day clicks, impressions, CTR and position for a whole site, one exact keyword, or one exact page URL, over any range in the stored history (which reaches past Google's 16 months), plus the client's annotations (launches, redirects, algorithm updates…) inside the range. Needs the lifetime store on the hosted server.",
    inputSchema: { project: z.string().optional(), query: z.string().optional(), page: z.string().optional(), ...RANGE },
  },
  async ({ project, query, page, start, end }) => {
    const c = await liveClient(project);
    if (!c) return json({ error: "The lifetime GSC store is not available on this RankLens server yet." });
    const res = await gsc.series(c, start, end, { query: query?.toLowerCase(), page });
    // What happened in the range (launches, redirects, algorithm updates…), so
    // a drop can be lined up against its cause without a second call.
    const annotations = vaultConfigured() ? await annotationsInRange(c.projectId, res.range.start, res.range.end).catch(() => []) : [];
    return json({ project: c.name, ...rangeOf(res), subject: query ? { query } : page ? { page } : "whole site", annotations, days: res.rows });
  },
);

server.registerTool(
  "top_pages",
  {
    title: "Top pages",
    description: "Pages by clicks (or impressions) for a date range, with excluded URLs hidden. Needs the lifetime store on the hosted server.",
    inputSchema: { project: z.string().optional(), limit: z.number().int().min(1).max(5000).optional(), order: z.enum(["clicks", "impressions"]).optional(), search: z.string().optional(), ...RANGE },
  },
  async ({ project, limit = 50, order = "clicks", search, start, end }) => {
    const c = await liveClient(project);
    if (!c) return json({ error: "The lifetime GSC store is not available on this RankLens server yet." });
    const ex = excluderFor(c);
    const res = await gsc.pages(c, start, end, { limit: ex ? 50000 : limit, order, search });
    const rows = (ex ? res.rows.filter((r) => !ex(r.page)) : res.rows).slice(0, limit);
    return json({ project: c.name, ...rangeOf(res), total: res.total, pages: rows.map((r) => ({ page: r.page, clicks: r.clicks, impressions: r.impressions, ctr: +r.ctr.toFixed(4), position: +r.position.toFixed(1) })) });
  },
);

server.registerTool(
  "refresh_data",
  {
    title: "Refresh data",
    description:
      "Drop the cached copy of the hosted vault and fetch it again now. Rarely needed: every read already checks whether anything was saved since (in the app or by a tool) and fetches what changed. If the host is rate-limiting, says so with how long to wait instead of failing on the next call. No effect on file-based setups.",
  },
  async () => {
    const age = vaultCacheAge();
    invalidateVaultCache();
    if (!vaultConfigured()) return json({ source: "files", refreshed: false });
    try {
      const projects = await loadFromVault();
      return json({ source: "hosted-vault", previousCacheAgeMs: age, refreshed: true, projects: projects.length });
    } catch (e) {
      if (e?.retryAfterS) {
        return json({ source: "hosted-vault", refreshed: false, rateLimited: true, retryAfterS: e.retryAfterS, message: `Rate-limited by the host: retry after ${e.retryAfterS} s. The cache was cleared, so the next call after that fetches fresh data.` });
      }
      throw e;
    }
  },
);

registerWorkTools(server);
registerWorkAcrossTools(server);
registerIssueTools(server);
registerAnnotationTools(server);
registerRankTools(server);
registerBulkKeywordTools(server);
registerLocalTools(server);
registerMarketplaceTools(server);
registerPlacementTools(server);
registerPlacementVerifyTools(server);
registerGoogleUpdateTools(server);
registerBackupTools(server);
registerJobsTool(server);
registerSlackTraceTool(server);
registerPageWatchTools(server);
registerTimelineTools(server);
registerChangeResultsTools(server);
registerGa4FunnelTools(server);
registerChangeLogTool(server);
registerPlacementReportTools(server);
registerWorkResultsTools(server);
registerWorkPlanDraftTools(server);
registerClientReportTools(server);
registerGbpPerformanceTools(server);
registerReportPolicyTools(server);
registerReportSnapshotTools(server);
registerReportBrandTools(server);
registerCompetitorTools(server);
registerSerpChangeTools(server);
registerLocalPointTools(server);
registerGbpTools(server);
registerGridTools(server);
registerAreaTools(server);
registerGbpExtrasTools(server);
registerVolumeTools(server);
registerKeywordDifficultyTools(server);
registerReportExtraTools(server);
registerSitePlanTools(server);
registerLinkmapTools(server);
registerLinkmapDecisionTools(server);
registerAiTools(server);
registerCompetitorBacklinkTools(server, { resolveExp: resolveProject, quarantinedLinks, anchorClassifier });
registerKeywordGapTools(server);
registerCompetitorResearchTools(server);
registerFleetKeywordTools(server);
registerBacklinkTriageTools(server, { resolveExp: resolveProject, quarantinedLinks });
registerVendorTools(server);
registerRankTableTools(server);
registerKeywordOverviewTools(server);
registerImportTools(server);
registerCitationTools(server, { resolveExp: resolveProject, quarantinedLinks });
registerActionQueueTools(server, { resolveExp: resolveProject, quarantinedLinks });
registerLinkSpendTools(server);
registerCostTools(server);
registerMarketTools(server);
registerGa4ChannelTools(server);
registerTrackingHealthCheckTools(server);
registerRequestTools(server);
registerSiteTools(server);
registerActivityTools(server);
registerPrTools(server);
registerClientTools(server);
registerOnboardingTools(server);
registerQualifyTools(server);
registerOnboardingReadTools(server);
registerOnboardingNextTools(server);
registerOnboardingProfileTools(server);
registerGridSizingTools(server);
registerPinnedLinkTools(server);
registerOwnListingTools(server);
registerGscControlTools(server);
registerGa4Tools(server);
registerHealthTools(server);
registerRunNowTools(server);
registerServicesTools(server);
registerReportAdminTools(server);
registerReportCustomTools(server);
registerReportTemplateTools(server);
registerClientPackageTools(server);
registerSmallGapTools(server);
registerRecoverChecksTools(server);
registerSerpAsideTools(server);

export { server };

// Run on stdio when started as a program; stay quiet when imported (tests
// connect their own transport).
const isMain = (() => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(
    vaultConfigured()
      ? `RankLens MCP server running. Live source: ${process.env.RANKLENS_URL}`
      : `RankLens MCP server running. Data dir: ${DATA_DIR}`,
  );
}
