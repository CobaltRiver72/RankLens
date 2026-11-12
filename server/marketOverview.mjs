import { eligibleLatest } from "./eligibleLatest.mjs";
// ---------------------------------------------------------------------------
// The Market overview's collector (docs/MARKET-PLAN.md): reads the stores (the market store's checks, grid scans, volumes and backlink
// summaries; the AI store's runs; the vault's keywords, issues and vendors; the learn data's timeline and playbook) and hands plain data to the
// pure builder in src/lib/market/overview.ts. It is the ONE function behind GET /api/market/overview, GET /api/market/fleet,
// GET /api/v1/clients/:id/market and the MCP's market_overview / market_fleet.
//
// NOTHING HERE SPENDS and nothing writes. Every source is optional: one that is not there (the AI store down, no backlink data) leaves its part
// of the page "not measured", never a made-up number. Every LinkMap-visible text passes lmGuard in the /api/v1 route.
// ---------------------------------------------------------------------------

import { settingsOf, primaryDevice } from "../src/lib/report/settings.ts";
import { eligibleChecks } from "../src/lib/rank/checkEligibility.ts";
import fsp from "node:fs/promises";
import nodePath from "node:path";
import { createHash } from "node:crypto";
import { clientIdentity, isBrandPrompt } from "../src/lib/ai/identity.ts";
import { sourceLeaderboard } from "../src/lib/ai/metrics.ts";
import { collectKeywordAi } from "./aiKeywords.mjs";
import { normalizeDomain, projectDomain } from "../src/lib/projectDomain.ts";
import { rosterKey } from "../src/lib/rank/types.ts";
import { mapsPositionOf } from "../src/lib/market/competitorsView.ts";
import { fleetRow, statusMap, buildOverview } from "../src/lib/market/overview.ts";
import { marketIdOf } from "../src/lib/market/markets.ts";
import { positionOf } from "../src/lib/rank/competitors.ts";
import { clientCid } from "../src/lib/client/listingId.ts";

const DAY = 86_400_000;
const TTL = 60_000;
/**
 * An overview older than TTL but younger than this is served at once while it is rebuilt behind it. 12 hours (was 30 minutes, 2026-10-22): a
 * Market page opened after a quiet spell waited the whole ~10 s build; now it shows the last copy at once and the fresh one a minute later.
 */
const STALE_MS = 12 * 60 * 60_000;
const AI_WINDOW = 120 * DAY;
const HISTORY_DAYS = 90;
const MILES_PER_DEG = 69;

const live = (p) => p && !p.trashedAt && !p.deletedAt;
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};
const miles = (a, b) => {
  const dLat = (a.lat - b.lat) * MILES_PER_DEG;
  const dLng = (a.lng - b.lng) * MILES_PER_DEG * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot(dLat, dLng);
};

/**
 * @param {{
 *   store: any,
 *   ai?: () => any,
 *   readTables: (names: string[]) => Promise<Record<string, any[]>>,
 *   learn?: () => Promise<any>,
 *   base?: () => any,
 *   history?: () => any,
 *   costs?: () => any,
 *   gapTools?: { computeBacklinkGap: Function, storeMarketData: Function, linksWithQuarantine: Function, anchorClassifier: Function, clearTableCache: Function, gbpGap: Function } | null,
 *   now?: () => number,
 * }} o
 */
export function createMarketOverview({ store, ai = () => null, readTables, learn = async () => null, base = () => null, gapTools = null, history = () => null, costs = () => null, now = Date.now, cacheDir = null, reportPrefs = () => null, searchImpressions = async () => [] }) {
  const cache = new Map();
  const fail = (status, code, message) => Object.assign(new Error(message), { status, code });

  /** `checkedFrom` is { kind, label } ("city-center", "Naples (city center)"), or an older plain string: the label is the words, the kind says whether it was the shop's pin. */
  const fromOf = (f) => (f && typeof f === "object" ? { label: typeof f.label === "string" ? f.label : null, kind: typeof f.kind === "string" ? f.kind : null } : { label: typeof f === "string" && f ? f : null, kind: null });
  const toCheck = (r) => {
    const f = fromOf(r.checkedFrom);
    return { id: r.id, keyword: r.keyword, location: r.location, device: r.device, checkedAt: r.checkedAt, depth: r.depth, from: f.label, fromKind: f.kind, items: r.items ?? [] };
  };

  /** The newest good check of each tracked keyword as of `at` (null: now). */
  function newestChecks(clientId, kind, queries, at, project, tracked) {
    if (at == null) {
      const want = new Set(queries.map(rosterKey));
      return eligibleLatest(store, project, tracked, { items: 100, kind }).filter((r) => want.has(rosterKey(r.keyword))).map(toCheck);
    }
    const out = [];
    for (const q of queries) {
      const rows = eligibleChecks(store.history(clientId, q, { from: at - 45 * DAY, to: at, items: 100, limit: 800, kind }), project, tracked);
      for (const device of ["mobile", "desktop"]) {
        const r = rows.filter((c) => c.device === device).at(-1);
        if (r) out.push(toCheck(r));
      }
    }
    return out;
  }

  /** The newest finished scan of each keyword as of `at`, with its points. */
  function scansAt(clientId, at) {
    const seen = new Set();
    const out = [];
    for (const s of store.scansOf(clientId, { limit: 300 })) {
      if (seen.has(s.keyword) || !["done", "partial"].includes(s.status) || (at != null && s.startedAt > at)) continue;
      seen.add(s.keyword);
      const { points, businesses } = store.scanPoints(s.id);
      if (points.length) out.push({ id: s.id, keyword: s.keyword, startedAt: s.startedAt, size: s.size, spacingMiles: s.spacingMiles, ...(s.imported ? { source: s.source } : {}), points, businesses });
    }
    return out;
  }

  /** The AI runs the numbers are made of: the last four months, brand checks left out (as ai_visibility does). */
  function aiRunsOf(p, at) {
    const s = ai();
    if (!s) return [];
    const c = clientIdentity({ name: p.name, domain: projectDomain(p), aliases: p.aiAliases?.client });
    const brand = new Set((p.aiPrompts ?? []).filter((x) => isBrandPrompt(x, c)).map((x) => x.id));
    return s.rows(p.id, { from: (at ?? now()) - AI_WINDOW, to: (at ?? now()) + 1 }).filter((r) => !brand.has(r.promptId));
  }

  /** The backlink gap as one cause line: the keywords whose target page has fewer linking domains than the median competitor's. */
  async function backlinkDigest(p, marketOf) {
    const b = base();
    if (!gapTools || !b) return null;
    try {
      const h = { resolveExp: async () => b.expFor(p), quarantinedLinks: (exp) => gapTools.linksWithQuarantine(exp), anchorClassifier: (exp) => gapTools.anchorClassifier(exp) };
      const r = await gapTools.computeBacklinkGap(h, p.id, { data: gapTools.storeMarketData(store, p.id), maxGapSites: 0 });
      const behind = (r.keywords ?? []).filter((k) => (k.behind?.pageLinkingDomains ?? 0) > 0);
      if (!behind.length) return null;
      const marketIds = [...new Set(behind.map((k) => marketOf(k.keyword)).filter(Boolean))];
      const worst = [...behind].sort((a, c) => (c.behind.pageLinkingDomains ?? 0) - (a.behind.pageLinkingDomains ?? 0))[0];
      return { title: "The target pages have fewer linking domains than the competitors'", evidence: `${behind.length} of ${r.keywords.length} keywords: e.g. "${worst.keyword}" is ${worst.behind.pageLinkingDomains} linking domains behind the median competitor`, marketIds };
    } catch {
      return null; // no competitors chosen, or no link data stored: no cause, never an error
    } finally {
      try {
        gapTools.clearTableCache();
      } catch {
        /* nothing cached */
      }
    }
  }

  /** The Google Business Profile gap as one cause line: what the chosen map competitors list that the client does not. */
  function gbpDigest(p, tracked, marketOf) {
    if (!gapTools) return null;
    const lines = [];
    const marketIds = new Set();
    for (const k of tracked.filter((x) => x.tier === "money" && (x.mapCompetitors ?? []).length)) {
      try {
        const g = gapTools.gbpGap(store, p, tracked, k.query);
        const missing = (g?.gap?.lines ?? []).filter((l) => l.clientHas === false);
        if (missing.length) {
          marketIds.add(marketOf(k.query));
          for (const l of missing.slice(0, 2)) lines.push(l.text);
        }
      } catch {
        /* the profile gap needs map checks and chosen competitors: none, no line */
      }
    }
    if (!lines.length) return null;
    return { title: "The Google Business Profile lacks what the map competitors have", evidence: [...new Set(lines)].slice(0, 3).join("; ").slice(0, 300), marketIds: [...marketIds] };
  }

  /** Everything the pure builder needs, as of `at` (null: now). `slim` skips what a status-only read does not use. */
  async function collect(clientId, { at = null, slim = false } = {}) {
    if (!store) throw fail(503, "market-store-unavailable", "The market store isn't available on this server.");
    const t = await readTables(["project", "trackedKeyword", "servicePage", ...(slim ? [] : ["issue", "workItem", "linkVendor"])]);
    const p = (t.project ?? []).find((x) => x && x.id === clientId && live(x));
    if (!p) throw fail(404, "not-found", "No such client.");
    const tracked = (t.trackedKeyword ?? []).filter((k) => k && k.projectId === clientId && k.status !== "retired");
    const queries = tracked.map((k) => k.query);
    const domain = projectDomain(p) ?? null;
    const asOf = at ?? now();
    const marketOf = (kw) => marketIdOf(kw, p.cities ?? [], tracked.find((k) => rosterKey(k.query) === rosterKey(kw))?.location);

    const organic = newestChecks(clientId, "organic", queries, at, p, tracked);
    const maps = newestChecks(clientId, "maps", queries, at, p, tracked);
    const grid = scansAt(clientId, at);
    const aiRows = aiRunsOf(p, at);
    const volumes = store.volumesOf(clientId);

    // The miles from each keyword's own check point to the shop (only when both are known).
    const distanceMiles = {};
    if (p.homePoint?.lat != null) {
      for (const k of tracked) {
        const f = k.checkFrom;
        if (f?.lat != null && f?.lng != null) distanceMiles[rosterKey(k.query)] = Math.round(miles(f, p.homePoint) * 10) / 10;
      }
    }

    const inputs = {
      now: asOf,
      project: { id: p.id, reportSettings: settingsOf(reportPrefs(p.id)), name: p.name, domain, names: [p.business?.gmbName, p.business?.legalName, p.name].filter(Boolean), cities: p.cities ?? [], homePoint: p.homePoint ?? null, competitorDomains: p.competitorDomains ?? [], rankSchedule: p.rankSchedule ?? null, mapsSchedule: p.mapsSchedule ?? null, mapGrid: p.mapGrid ?? null, aiTracking: p.aiTracking ?? null, keywordVolumes: p.keywordVolumes ?? null },
      coreServices: (t.servicePage ?? []).filter((s) => s.projectId === p.id && s.core).map((s) => s.name),
      gscImpressions: await searchImpressions(p, asOf).catch(() => []),
      keywords: tracked,
      aiPrompts: p.aiPrompts ?? [],
      organic,
      maps,
      grid,
      aiRuns: aiRows,
      aiKeywordRuns: [],
      aiKeywordOverviews: [],
      volumes,
      distanceMiles,
      issues: [],
      cannibalisation: [],
      aiSources: null,
      backlinkGap: null,
      gbpGap: null,
      refDomains: {},
      playbook: [],
      citationUnitUsd: null,
      history: { organic: [], maps: [], grid: [] },
      changes: [],
      volumesAt: volumes.length ? Math.max(...volumes.map((v) => v.fetchedAt ?? 0)) : null,
      gridAt: grid.length ? Math.max(...grid.map((g) => g.startedAt)) : null,
      measuredPrices: Object.fromEntries(Object.entries(ai()?.measuredPrices?.() ?? {}).map(([k, v]) => [k, v.usd])),
    };
    // --- AI for the keyword as typed: the paid runs (AI Mode, the chat assistants) and Google's AI Overview read out of the Google checks ---
    // A keyword naming the client is a brand check: left out, as the prompts' brand checks are.
    try {
      const kw = collectKeywordAi({ project: p, tracked, aiStore: ai(), marketStore: store, at: asOf, names: null });
      const brand = new Set(kw.tracked.filter((k) => isBrandPrompt({ text: k.query }, kw.client)).map((k) => rosterKey(k.query)));
      inputs.aiKeywordRuns = [...kw.runs.filter((r) => !brand.has(rosterKey(r.keyword))), ...kw.overviews.map((v) => v.run).filter(Boolean)];
      inputs.aiKeywordOverviews = kw.overviews.map((v) => ({ keyword: v.keyword, state: v.state, at: v.at, checkId: v.checkId }));
    } catch {
      /* the keyword answers are optional: without them the cell is "not measured" */
    }
    if (slim) return inputs;

    // --- the history for the timelines ---
    const from = asOf - HISTORY_DAYS * DAY;
    for (const q of queries) {
      for (const c of store.history(clientId, q, { from, to: asOf, items: 30, limit: HISTORY_DAYS + 10, kind: "organic" })) {
        if (!eligibleChecks([c], p, tracked).length) continue;
        if ((c.device ?? "desktop") !== primaryDevice(settingsOf(reportPrefs(p.id)))) continue;
        inputs.history.organic.push({ keyword: c.keyword, at: c.checkedAt, position: domain ? positionOf(c.items ?? [], domain) : null });
      }
      for (const c of store.history(clientId, q, { from, to: asOf, items: 20, limit: HISTORY_DAYS + 10, kind: "maps" })) {
        if (!eligibleChecks([c], p, tracked).length) continue;
        inputs.history.maps.push({ keyword: c.keyword, at: c.checkedAt, position: mapsPositionOf(c.items ?? [], domain ?? "", inputs.project.names, "maps", clientCid(p)) });
      }
    }
    for (const s of store.scansOf(clientId, { limit: 300 })) {
      if (!["done", "partial"].includes(s.status) || s.startedAt < from) continue;
      const { points } = store.scanPoints(s.id);
      const used = points.filter((x) => !x.suspect);
      if (used.length) inputs.history.grid.push({ keyword: s.keyword, at: s.startedAt, shareTop3: Math.round((used.filter((x) => x.rank != null && x.rank <= 3).length / used.length) * 100) });
    }

    // --- issues, cannibalisation, who is chosen, what the AIs cite ---
    const myIssues = (t.issue ?? []).filter((i) => i && i.projectId === clientId && ["open", "verified", "in-progress"].includes(i.status));
    const isCannibal = (i) => String(i.id).includes("|cannibal:");
    // A crawl-found issue's affected pages (the history store keeps LinkMap's examples: each page and, for a link finding, the page it links to).
    const pagesOf = (i) => {
      try {
        const r = i.rule ? history()?.pages(i.id) : null;
        return r ? { count: r.total, pages: (r.items ?? []).map((x) => ({ url: x.url, target: x.target ?? null })) } : null;
      } catch {
        return null;
      }
    };
    inputs.issues = myIssues.filter((i) => !isCannibal(i)).map((i) => {
      const pg = pagesOf(i);
      return { id: i.id, title: i.title, category: i.category, severity: i.severity, status: i.status, url: i.url, subject: i.subject, sourceTool: i.sourceTool, evidence: i.evidence, ...(i.count != null ? { count: i.count } : {}), ...(pg ? { count: pg.count, pages: pg.pages } : {}) };
    });
    inputs.cannibalisation = myIssues.filter(isCannibal).map((i) => ({ keyword: String(i.id).split("|cannibal:")[1] ?? i.subject ?? "", pages: i.url ? [i.url] : [], url: i.url, subject: i.subject, evidence: i.evidence, issueId: i.id }));
    const items = new Map((t.workItem ?? []).filter((w) => w && w.projectId === clientId).map((w) => [w.id, w]));
    inputs.plannedIssueIds = new Set(myIssues.filter((i) => (i.linkedWorkItemIds ?? []).some((id) => items.get(id) && items.get(id).status !== "done" && items.get(id).status !== "dropped")).map((i) => i.id));
    const sources = sourceLeaderboard(aiRows, domain);
    inputs.aiSources = aiRows.length ? { runs: aiRows.filter((r) => r.platform !== "ai_overview").length, clientCitedRuns: aiRows.filter((r) => r.platform !== "ai_overview" && r.cited).length, uncited: sources.filter((s) => !s.clientCited).slice(0, 40).map((s) => ({ domain: s.domain, citations: s.citations })) } : null;
    inputs.refDomains = Object.fromEntries(store.competitorSummaries(clientId).map((s) => [normalizeDomain(s.competitor) ?? s.competitor, s.referringDomains]));
    inputs.backlinkGap = await backlinkDigest(p, marketOf);
    inputs.gbpGap = gbpDigest(p, tracked, marketOf);

    // --- vendors' prices (a placement's cost), what_works, and the dated changes ---
    const prices = (t.linkVendor ?? []).filter((v) => v && v.status !== "rejected" && (!v.priceCurrency || v.priceCurrency === "USD")).map((v) => v.avgPrice ?? v.minPrice).filter((n) => Number.isFinite(n) && n > 0);
    inputs.citationUnitUsd = median(prices);
    // The web team's hourly rate: a cost setting the owner enters; none means the fixes are priced in hours, never in made-up dollars.
    try {
      const rate = Number(costs()?.setting?.("webTeamHourlyUsd", null));
      inputs.webTeamHourlyUsd = Number.isFinite(rate) && rate > 0 ? rate : null;
    } catch {
      inputs.webTeamHourlyUsd = null;
    }
    const l = await learn().catch(() => null);
    if (l) {
      try {
        inputs.playbook = (await l.playbook(clientId))?.rows ?? [];
      } catch {
        inputs.playbook = [];
      }
      try {
        const ev = await l.events(clientId, { from: new Date(from).toISOString().slice(0, 10) });
        inputs.changes = (ev?.events ?? []).filter((e) => e.source !== "google-update" && e.kind !== "algorithm-update").map((e) => ({ at: Date.parse(`${e.day}T12:00:00Z`), kind: e.source === "patch" ? "patch" : e.kind, title: e.title, ref: e.ref ? Object.values(e.ref)[0] ?? null : null, keywords: e.keywords, url: e.url }));
      } catch {
        inputs.changes = [];
      }
    }
    return inputs;
  }

  // Stale while it rebuilds: a fresh copy (under TTL) is served as is; an older one (under STALE_MS) is served at once while a
  // rebuild runs in the background, so the page never waits the ~6 s build twice; past STALE_MS the caller waits. One build per key
  // at a time.
  const building = new Map();
  const build = (key, fn) => {
    if (!building.has(key)) {
      building.set(
        key,
        fn().then(
          (value) => {
            const entry = { at: now(), value };
            cache.set(key, entry);
            saveCopy(key, entry);
            building.delete(key);
            return value;
          },
          (e) => {
            building.delete(key);
            throw e;
          },
        ),
      );
    }
    return building.get(key);
  };
  // A copy of each overview on disk (cacheDir), so a restart (every deploy) serves the last one at once while the fresh one builds behind
  // it, instead of the first visitor waiting the whole build. Best effort: a missing or broken file is simply a cold build.
  const fileOf = (key) => nodePath.join(cacheDir, `${createHash("sha256").update(key).digest("hex")}.json`);
  function saveCopy(key, entry) {
    if (!cacheDir) return;
    const file = fileOf(key);
    void fsp
      .mkdir(cacheDir, { recursive: true })
      .then(() => fsp.writeFile(`${file}.tmp`, JSON.stringify(entry)))
      .then(() => fsp.rename(`${file}.tmp`, file))
      .catch(() => {});
  }
  async function loadCopy(key) {
    if (!cacheDir || cache.has(key)) return;
    try {
      const entry = JSON.parse(await fsp.readFile(fileOf(key), "utf8"));
      if (entry && typeof entry.at === "number" && entry.value && !cache.has(key)) cache.set(key, entry);
    } catch {
      /* no copy yet */
    }
  }
  const cached = async (key, fn) => {
    await loadCopy(key);
    const hit = cache.get(key);
    if (hit && now() - hit.at < TTL) return hit.value;
    if (hit && now() - hit.at < STALE_MS) {
      build(key, fn).catch(() => {});
      return hit.value;
    }
    return build(key, fn);
  };

  /** One client's overview. */
  const overview = (clientId) => cached(`o|${clientId}|${JSON.stringify(settingsOf(reportPrefs(clientId)))}`, async () => buildOverview(await collect(clientId)));

  /** One row per client: markets won or lost, per service, with this week's changes. */
  const fleet = () =>
    cached("fleet", async () => {
      const projects = ((await readTables(["project"])).project ?? []).filter(live);
      const clients = [];
      for (const p of projects) {
        try {
          // Statuses and coverage need none of the causes, moves, timelines or gaps: the slim read is a few queries per client.
          const o = buildOverview(await collect(p.id, { slim: true }));
          if (!o.markets.length) continue;
          const before = statusMap(buildOverview(await collect(p.id, { at: now() - 7 * DAY, slim: true })));
          clients.push(fleetRow(o, before));
        } catch {
          /* a client that cannot be read leaves the fleet row out, not the fleet */
        }
        await new Promise((r) => setImmediate(r));
      }
      clients.sort((a, b) => b.markets - a.markets || a.client.name.localeCompare(b.client.name));
      return { asOf: new Date(now()).toISOString(), clients };
    });

  /**
   * One client's overview as of `at` (ms; null: now), for the Share of market snapshots (src/lib/market/share.ts). Slim: the places, markets, who is ahead
   * and the coverage, none of the causes, moves or timelines. A read of what is stored: nothing here spends. Not cached (a snapshot is taken once).
   */
  const overviewAt = async (clientId, at = null) => buildOverview(await collect(clientId, { at, slim: true }));

  return { overview, fleet, collect, overviewAt };
}
