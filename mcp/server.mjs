#!/usr/bin/env node
// RankLens MCP server — exposes a project's exported GSC data (read-only) to any
// MCP client. Point it at the folder where you saved RankLens "Export for MCP" files.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { computeOpp, scoreMatch, makeExcluder, reconcileBacklinks, BUCKET_LABEL } from "./engine.mjs";
import { loadFromVault, vaultConfigured, invalidateVaultCache, vaultCacheAge } from "./vaultSource.mjs";
import { gscStoreAvailable, gscClients, resolveGscClient, gsc, makeEnricher, excluderFor, excludedQueriesFor } from "./gscSource.mjs";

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
  const n = name.toLowerCase();
  const hit =
    projects.find((p) => p.project.name.toLowerCase() === n) ||
    projects.find((p) => p.project.name.toLowerCase().includes(n)) ||
    projects.find((p) => p.project.id === name);
  if (!hit) throw new Error(`Project "${name}" not found. Available: ${projects.map((p) => p.project.name).join(", ")}`);
  return hit;
}

const sortKey = (s) => (s.rangeEnd ? Date.parse(s.rangeEnd) : s.importedAt || 0);
function latestSnapshotId(p) {
  const snaps = [...p.snapshots].sort((a, b) => sortKey(b) - sortKey(a));
  return snaps[0]?.id ?? null;
}
const rowsFor = (rows, snapId) => rows.filter((r) => r.snapshotId === snapId);
const json = (obj) => ({ content: [{ type: "text", text: JSON.stringify(obj, null, 2) }] });

const server = new McpServer({ name: "ranklens", version: "0.2.0" });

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

/** The client to ask the store about, or null to use the snapshot path. */
async function liveClient(project) {
  return (await gscStoreAvailable()) ? resolveGscClient(project) : null;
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
    description: "Find keywords matching a query in the latest snapshot, ranked by closeness (typo-tolerant).",
    inputSchema: { query: z.string(), project: z.string().optional(), limit: z.number().int().min(1).max(5000).optional(), ...RANGE },
  },
  async ({ query, project, limit = 25, start, end }) => {
    const c = await liveClient(project);
    if (c) {
      const { res, rows } = await liveQueries(c, start, end);
      const results = rows
        .map((r) => ({ r, score: scoreMatch(query, r.query) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map(({ r }) => fmtQuery(r));
      return json({ project: c.name, ...rangeOf(res), query, results });
    }
    const p = await resolveProject(project);
    const ex = makeExcluder(p.project);
    const snapId = latestSnapshotId(p);
    const excludedQ = excludedQueries(p, snapId, ex);
    const rows = rowsFor(p.queryRows, snapId).filter((r) => !excludedQ.has(r.query));
    const ranked = rows
      .map((r) => ({ r, score: scoreMatch(query, r.query) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ r }) => fmtQuery(r));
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
    const c = await liveClient(project);
    let scored, name, rangeInfo = {};
    if (c) {
      const { res, rows } = await liveQueries(c, start, end);
      scored = rows.map((r) => ({ ...r, ...computeOpp(r) }));
      name = c.name;
      rangeInfo = rangeOf(res);
    } else {
      const p = await resolveProject(project);
      const ex = makeExcluder(p.project);
      const snapId = latestSnapshotId(p);
      const excludedQ = excludedQueries(p, snapId, ex);
      scored = rowsFor(p.queryRows, snapId)
        .filter((r) => !excludedQ.has(r.query))
        .map((r) => ({ ...r, ...computeOpp(r) }));
      name = p.project.name;
    }
    const pred = {
      quickwins: (r) => r.striking && r.opportunityScore >= 5,
      lowctr: (r) => r.position <= 10 && r.impressions >= 100 && r.ctr < r.expectedCtr * 0.6,
      zeroclick: (r) => r.impressions >= 100 && (r.clicks === 0 || r.ctr < 0.003),
      branded: (r) => r.branded,
      local: (r) => r.intent === "local" || !!r.geo,
      all: () => true,
    }[preset];
    const result = scored
      .filter(pred)
      .sort((a, b) => b.opportunityScore - a.opportunityScore)
      .slice(0, limit)
      .map(fmtQuery);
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

server.registerTool(
  "keywords_by_city",
  {
    title: "Keywords by city",
    description: "Local keywords grouped by detected city (geo). Pass city to filter to one.",
    inputSchema: { project: z.string().optional(), city: z.string().optional(), ...RANGE },
  },
  async ({ project, city, start, end }) => {
    const c = await liveClient(project);
    let rows, name, rangeInfo = {};
    if (c) {
      const live = await liveQueries(c, start, end);
      rows = live.rows.filter((r) => r.geo);
      name = c.name;
      rangeInfo = rangeOf(live.res);
    } else {
      const p = await resolveProject(project);
      const ex = makeExcluder(p.project);
      const snapId = latestSnapshotId(p);
      const excludedQ = excludedQueries(p, snapId, ex);
      rows = rowsFor(p.queryRows, snapId).filter((r) => r.geo && !excludedQ.has(r.query));
      name = p.project.name;
    }
    if (city) {
      const c = city.toLowerCase();
      const kws = rows.filter((r) => r.geo.toLowerCase().includes(c)).map(fmtQuery);
      return json({ project: name, ...rangeInfo, city, keywords: kws });
    }
    const byCity = {};
    for (const r of rows) {
      const g = (byCity[r.geo] ??= { geo: r.geo, keywords: 0, clicks: 0, impressions: 0 });
      g.keywords++;
      g.clicks += r.clicks;
      g.impressions += r.impressions;
    }
    return json({ project: name, ...rangeInfo, cities: Object.values(byCity).sort((a, b) => b.clicks - a.clicks) });
  },
);

server.registerTool(
  "game_plan",
  { title: "Game plan", description: "The project's game-plan items.", inputSchema: { project: z.string().optional() } },
  async ({ project }) => {
    const p = await resolveProject(project);
    return json(
      (p.gamePlan ?? []).map((g) => ({
        kind: g.kind,
        value: g.value,
        targetPage: g.targetPage ?? null,
        targetPosition: g.targetPosition ?? null,
        priority: g.priority,
        status: g.status,
        notes: g.notes ?? null,
      })),
    );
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
        gsc.summary(c, start, end),
        gsc.queries(c, start, end, { limit: 1 }),
        gsc.pages(c, start, end, { limit: 1 }),
      ]);
      return json({
        project: c.name,
        ...rangeOf(s),
        clicks: s.summary.clicks,
        impressions: s.summary.impressions,
        ctr: +s.summary.ctr.toFixed(4),
        avgPosition: +s.summary.position.toFixed(1),
        keywords: q.total,
        pages: pg.total,
      });
    }
    const p = await resolveProject(project);
    const snapId = latestSnapshotId(p);
    const snap = p.snapshots.find((s) => s.id === snapId);
    const dates = rowsFor(p.dateRows, snapId);
    const base = dates.length ? dates : rowsFor(p.queryRows, snapId);
    let clicks = 0, impressions = 0, posW = 0, w = 0;
    for (const r of base) {
      clicks += r.clicks;
      impressions += r.impressions;
      const ww = r.impressions > 0 ? r.impressions : 1;
      posW += r.position * ww;
      w += ww;
    }
    return json({
      project: p.project.name,
      snapshot: snap?.label,
      range: snap ? `${snap.rangeStart} → ${snap.rangeEnd}` : null,
      clicks,
      impressions,
      ctr: impressions ? +(clicks / impressions).toFixed(4) : 0,
      avgPosition: w ? +(posW / w).toFixed(1) : 0,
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

function fmtQuery(r) {
  const o = computeOpp(r);
  return {
    query: r.query,
    clicks: r.clicks,
    impressions: r.impressions,
    ctr: +r.ctr.toFixed(4),
    position: +r.position.toFixed(1),
    intent: r.intent,
    geo: r.geo ?? null,
    branded: !!r.branded,
    opportunityScore: o.opportunityScore,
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
  return {
    sourceUrl: e.displayUrl,
    targetUrl: e.targetUrlKey ?? null,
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
    domainRating: e.domainRating ?? null,
    urlRating: e.urlRating ?? null,
    pageAscore: e.pageAscore ?? null,
    linkLive: e.linkLive,
    firstSeen: e.firstSeen ?? null,
    lastSeen: e.lastSeen ?? null,
    reasons: e.reasons,
  };
}

// Note in every backlink response: absence from GSC is NOT proof Google ignores a link.
const GSC_SAMPLING_NOTE =
  "GSC link exports are samples (tables cap at 1,000 rows; link exports at 100,000). 'Not in GSC export' means absent from the sample, NOT that Google ignores the link. 'Not indexed' only appears for verified page-index checks.";

server.registerTool(
  "list_backlinks",
  {
    title: "List backlinks",
    description:
      "Reconciled backlinks for a project, recomputed from the exported raw rows (GSC × Ahrefs × Semrush). Optional filters: bucket (confirmed | gsc-only | crawler-unverified | crawler-indexed | crawler-not-indexed), tool (gsc | ahrefs | semrush = present in that tool), rel (dofollow | nofollow | ugc | sponsored).",
    inputSchema: {
      project: z.string().optional(),
      bucket: z.enum(["confirmed", "gsc-only", "crawler-unverified", "crawler-indexed", "crawler-not-indexed"]).optional(),
      tool: z.enum(["gsc", "ahrefs", "semrush"]).optional(),
      rel: z.enum(["dofollow", "nofollow", "ugc", "sponsored"]).optional(),
      limit: z.number().int().min(1).max(5000).optional(),
    },
  },
  async ({ project, bucket, tool, rel, limit = 200 }) => {
    const p = await resolveProject(project);
    const { links, hasData, gscTruncated } = reconcileBacklinks(p);
    let out = links;
    if (bucket) out = out.filter((e) => e.bucket === bucket);
    if (tool === "gsc") out = out.filter((e) => e.gsc !== "none");
    else if (tool === "ahrefs") out = out.filter((e) => e.inAhrefs);
    else if (tool === "semrush") out = out.filter((e) => e.inSemrush);
    if (rel === "dofollow") out = out.filter((e) => !e.nofollow);
    else if (rel === "nofollow") out = out.filter((e) => e.nofollow);
    else if (rel === "ugc") out = out.filter((e) => e.ugc);
    else if (rel === "sponsored") out = out.filter((e) => e.sponsored);
    // Most-confirmed first (confirmed → gsc-only → …), then higher DR.
    const rank = { confirmed: 0, "gsc-only": 1, "crawler-indexed": 2, "crawler-unverified": 3, "crawler-not-indexed": 4 };
    out = [...out].sort((a, b) => rank[a.bucket] - rank[b.bucket] || (b.domainRating ?? -1) - (a.domainRating ?? -1));
    return json({
      project: p.project.name,
      hasBacklinkData: hasData,
      gscTruncated,
      total: links.length,
      matched: out.length,
      filters: { bucket: bucket ?? null, tool: tool ?? null, rel: rel ?? null },
      links: out.slice(0, limit).map(fmtLink),
      note: GSC_SAMPLING_NOTE,
    });
  },
);

server.registerTool(
  "backlink_gaps",
  {
    title: "Backlink gaps (force-index candidates)",
    description:
      "Links that crawlers found but Google likely can't see yet: bucket crawler-not-indexed (linking page verified not indexed) plus dofollow crawler-unverified (not in the GSC export, index status unknown). These are the force-index / follow-up candidates. Absence from GSC is not proof Google ignores a link — verify unverified ones before acting.",
    inputSchema: { project: z.string().optional(), limit: z.number().int().min(1).max(5000).optional() },
  },
  async ({ project, limit = 200 }) => {
    const p = await resolveProject(project);
    const { links, hasData, gscTruncated } = reconcileBacklinks(p);
    const gaps = links.filter(
      (e) => e.bucket === "crawler-not-indexed" || (e.bucket === "crawler-unverified" && !e.nofollow),
    );
    // Not-indexed (verified gaps) first, then by DR desc.
    const rank = { "crawler-not-indexed": 0, "crawler-unverified": 1 };
    gaps.sort((a, b) => (rank[a.bucket] ?? 9) - (rank[b.bucket] ?? 9) || (b.domainRating ?? -1) - (a.domainRating ?? -1));
    return json({
      project: p.project.name,
      hasBacklinkData: hasData,
      gscTruncated,
      count: gaps.length,
      notIndexed: gaps.filter((e) => e.bucket === "crawler-not-indexed").length,
      unverifiedDofollow: gaps.filter((e) => e.bucket === "crawler-unverified").length,
      links: gaps.slice(0, limit).map(fmtLink),
      note: GSC_SAMPLING_NOTE,
    });
  },
);

server.registerTool(
  "anchor_report",
  {
    title: "Anchor text report",
    description:
      "What the backlinks pointing at a client say. Returns the anchor profile (share of links that are branded / naked URL / exact match / partial match / generic / empty-image / other), the top anchors with referring domains, links, dofollow share, best DR, target pages and which tools found them, and each target page's anchor mix with its exact-match share (for spotting over-optimised pages). Same classification as RankLens → Backlinks → Anchors: exact/partial use the client's non-branded Search Console keywords plus service terms. Optional: target (page URL substring), type (one anchor type), limit.",
    inputSchema: {
      project: z.string().optional(),
      target: z.string().optional(),
      type: z.enum(["branded", "naked", "exact", "partial", "generic", "empty", "other"]).optional(),
      limit: z.number().int().min(1).max(5000).optional(),
    },
  },
  async ({ project, target, type, limit = 50 }) => {
    const p = await resolveProject(project);
    const { links, hasData } = reconcileBacklinks(p);
    // The app's own classifier and brand matcher, loaded directly (type-only imports).
    const A = await import("../src/lib/backlinks/anchors.ts");
    const { makeBrandMatcher, deriveBrandTerms } = await import("../src/lib/engine/enrich.ts");
    const pr = p.project;
    const brandTerms = pr.brandTerms?.length ? pr.brandTerms : deriveBrandTerms(pr.name, pr.client);
    const isBranded = makeBrandMatcher(brandTerms);

    // Keywords: every stored day from the lifetime store when it has this
    // client, else the newest snapshot's keyword rows.
    let queries = [];
    let keywordFrom = "none";
    const c = (await gscStoreAvailable()) ? await resolveGscClient(pr.name).catch(() => null) : null;
    if (c?.stored?.firstDay) {
      queries = (await gsc.queries(c, c.stored.firstDay, c.stored.lastDay, { limit: 50000 })).rows;
      keywordFrom = `lifetime store ${c.stored.firstDay} → ${c.stored.lastDay}`;
    } else if (p.snapshots?.length) {
      const snapId = latestSnapshotId(p);
      queries = rowsFor(p.queryRows, snapId);
      keywordFrom = "newest snapshot";
    }
    const keywords = A.keywordsForAnchors(queries, isBranded, pr.serviceTerms ?? []);
    const classify = A.makeAnchorClassifier({ isBranded, keywords });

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
      note: "Spam is NOT excluded here (the app's quarantine flags are not read by the MCP); the app's Anchors tab hides quarantined domains by default.",
    });
  },
);

server.registerTool(
  "refdomain_summary",
  {
    title: "Referring-domain summary",
    description:
      "Per referring-domain rollup recomputed from the export: presence per tool (GSC / Ahrefs / Semrush), link counts, best Domain Rating / Authority Score, and the domain's best (most-confirmed) bucket.",
    inputSchema: {
      project: z.string().optional(),
      bucket: z.enum(["confirmed", "gsc-only", "crawler-unverified", "crawler-indexed", "crawler-not-indexed"]).optional(),
      limit: z.number().int().min(1).max(5000).optional(),
    },
  },
  async ({ project, bucket, limit = 200 }) => {
    const p = await resolveProject(project);
    const { domains, hasData, gscTruncated } = reconcileBacklinks(p);
    let out = bucket ? domains.filter((d) => d.bucket === bucket) : domains;
    out = [...out].sort((a, b) => (b.bestDomainRating ?? -1) - (a.bestDomainRating ?? -1) || b.linkCount - a.linkCount);
    return json({
      project: p.project.name,
      hasBacklinkData: hasData,
      gscTruncated,
      total: domains.length,
      matched: out.length,
      domains: out.slice(0, limit).map((d) => ({
        domain: d.regDomain || d.domainKey,
        domainKey: d.domainKey,
        bucket: d.bucket,
        bucketLabel: BUCKET_LABEL[d.bucket] ?? d.bucket,
        confidence: d.confidence,
        inGsc: d.inGsc,
        inAhrefs: d.inAhrefs,
        inSemrush: d.inSemrush,
        counts: {
          links: d.linkCount,
          followed: d.followedLinkCount,
          nofollow: d.nofollowLinkCount,
          gsc: d.gscLinkCount ?? null,
          ahrefs: d.ahrefsLinkCount ?? null,
          semrush: d.semrushLinkCount ?? null,
        },
        bestDomainRating: d.bestDomainRating ?? null,
        bestAscore: d.bestAscore ?? null,
        firstSeen: d.firstSeen ?? null,
        lastSeen: d.lastSeen ?? null,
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
    const items = (p.workItems ?? [])
      .filter((i) => i.status === "done" && i.doneOn && (!since || i.doneOn >= since))
      .sort((a, b) => (b.doneOn || "").localeCompare(a.doneOn || ""));
    return json({
      project: p.project.name,
      total: items.length,
      note: KIND_AREA_NOTE,
      items: items.slice(0, limit).map((i) => ({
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
    description: "Open (planned/doing) work for a project, grouped by the month it is planned for.",
    inputSchema: { project: z.string().optional() },
  },
  async ({ project }) => {
    const p = await resolveProject(project);
    const open = (p.workItems ?? []).filter((i) => i.status === "planned" || i.status === "doing");
    const byMonth = {};
    for (const i of open) {
      const m = i.plannedFor || "unscheduled";
      (byMonth[m] ??= []).push({
        area: i.area,
        kind: i.kind,
        title: i.title,
        subject: i.subjectValue ?? null,
        status: i.status,
        priority: i.priority,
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
    // An archived playbook is the app's "deleted" (it is archived, never
    // removed, so the vault cannot resurrect it): it must not answer here as if
    // it were still running.
    const books = (projects[0]?.playbooks ?? []).filter((b) => !b.archivedAt);
    if (books.length === 0) return json({ error: "No playbooks found.", playbooks: [] });
    const book =
      (playbook && books.find((b) => b.id === playbook || b.name.toLowerCase().includes(playbook.toLowerCase()))) ||
      books[0];

    // Default to the month with the most items, so the tool is useful with no args.
    const months = new Set();
    for (const p of projects)
      for (const i of p.workItems ?? []) if (i.playbookId === book.id && i.plannedFor) months.add(i.plannedFor);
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
      const mine = (p.workItems ?? []).filter((i) => i.playbookId === book.id && i.plannedFor === target);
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
      "Day-by-day clicks, impressions, CTR and position for a whole site, one exact keyword, or one exact page URL, over any range in the stored history (which reaches past Google's 16 months). Needs the lifetime store on the hosted server.",
    inputSchema: { project: z.string().optional(), query: z.string().optional(), page: z.string().optional(), ...RANGE },
  },
  async ({ project, query, page, start, end }) => {
    const c = await liveClient(project);
    if (!c) return json({ error: "The lifetime GSC store is not available on this RankLens server yet." });
    const res = await gsc.series(c, start, end, { query: query?.toLowerCase(), page });
    return json({ project: c.name, ...rangeOf(res), subject: query ? { query } : page ? { page } : "whole site", days: res.rows });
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
    description: "Drop the cached copy of the hosted vault so the next call refetches. No effect on file-based setups.",
  },
  async () => {
    const age = vaultCacheAge();
    invalidateVaultCache();
    return json({
      source: vaultConfigured() ? "hosted-vault" : "files",
      previousCacheAgeMs: age,
      refreshed: vaultConfigured(),
    });
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(
  vaultConfigured()
    ? `RankLens MCP server running. Live source: ${process.env.RANKLENS_URL}`
    : `RankLens MCP server running. Data dir: ${DATA_DIR}`,
);
