#!/usr/bin/env node
// RankLens MCP server — exposes a project's exported GSC data (read-only) to any
// MCP client. Point it at the folder where you saved RankLens "Export for MCP" files.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { computeOpp, scoreMatch, makeExcluder } from "./engine.mjs";

const DATA_DIR = process.argv[2] || process.env.RANKLENS_DATA_DIR;
if (!DATA_DIR) {
  console.error("Usage: node server.mjs <data-dir>   (folder with ranklens-*.json exports)");
  process.exit(1);
}

// --- data loading (re-read each call so re-exporting refreshes without restart) ---
function loadProjects() {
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

function resolveProject(name) {
  const projects = loadProjects();
  if (projects.length === 0) throw new Error(`No RankLens exports found in ${DATA_DIR}. Use "Export for MCP" in RankLens.`);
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
    const projects = loadProjects();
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
    const p = resolveProject(project);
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
    inputSchema: { query: z.string(), project: z.string().optional(), limit: z.number().optional() },
  },
  async ({ query, project, limit = 25 }) => {
    const p = resolveProject(project);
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
      limit: z.number().optional(),
    },
  },
  async ({ project, preset = "quickwins", limit = 25 }) => {
    const p = resolveProject(project);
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
    const p = resolveProject(project);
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
    inputSchema: { page: z.string(), project: z.string().optional(), limit: z.number().optional() },
  },
  async ({ page, project, limit = 100 }) => {
    const p = resolveProject(project);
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
    const p = resolveProject(project);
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
    const p = resolveProject(project);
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
    const p = resolveProject(project);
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

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("RankLens MCP server running. Data dir:", DATA_DIR);
