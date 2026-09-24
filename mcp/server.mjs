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

const server = new McpServer({ name: "ranklens", version: "0.1.0" });

server.registerTool(
  "list_projects",
  { title: "List projects", description: "List RankLens projects available in the data folder." },
  async () => {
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
  { title: "List snapshots", description: "Snapshots (date ranges) for a project.", inputSchema: { project: z.string().optional() } },
  async ({ project }) => {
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
    inputSchema: { query: z.string(), project: z.string().optional(), limit: z.number().int().min(1).max(5000).optional() },
  },
  async ({ query, project, limit = 25 }) => {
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
    },
  },
  async ({ project, preset = "quickwins", limit = 25 }) => {
    const p = await resolveProject(project);
    const ex = makeExcluder(p.project);
    const snapId = latestSnapshotId(p);
    const excludedQ = excludedQueries(p, snapId, ex);
    const scored = rowsFor(p.queryRows, snapId)
      .filter((r) => !excludedQ.has(r.query))
      .map((r) => ({ ...r, ...computeOpp(r) }));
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
    return json({ project: p.project.name, preset, count: result.length, results: result });
  },
);

server.registerTool(
  "pages_for_keyword",
  {
    title: "Pages for a keyword",
    description: "Pages a keyword ranks on (real query×page data from a GSC API sync).",
    inputSchema: { query: z.string(), project: z.string().optional() },
  },
  async ({ query, project }) => {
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
    inputSchema: { page: z.string(), project: z.string().optional(), limit: z.number().int().min(1).max(5000).optional() },
  },
  async ({ page, project, limit = 100 }) => {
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
    inputSchema: { project: z.string().optional(), city: z.string().optional() },
  },
  async ({ project, city }) => {
    const p = await resolveProject(project);
    const ex = makeExcluder(p.project);
    const snapId = latestSnapshotId(p);
    const excludedQ = excludedQueries(p, snapId, ex);
    const rows = rowsFor(p.queryRows, snapId).filter((r) => r.geo && !excludedQ.has(r.query));
    if (city) {
      const c = city.toLowerCase();
      const kws = rows.filter((r) => r.geo.toLowerCase().includes(c)).map(fmtQuery);
      return json({ project: p.project.name, city, keywords: kws });
    }
    const byCity = {};
    for (const r of rows) {
      const g = (byCity[r.geo] ??= { geo: r.geo, keywords: 0, clicks: 0, impressions: 0 });
      g.keywords++;
      g.clicks += r.clicks;
      g.impressions += r.impressions;
    }
    return json({ project: p.project.name, cities: Object.values(byCity).sort((a, b) => b.clicks - a.clicks) });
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
  { title: "Project summary", description: "KPI totals for the latest snapshot.", inputSchema: { project: z.string().optional() } },
  async ({ project }) => {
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
