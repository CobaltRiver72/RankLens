// ---------------------------------------------------------------------------
// Recommended competitors per service (docs/PROMPT-COMP-RECOMMEND.md): the collector. It reads what the stores already hold (the market store's
// SERP checks, Google Maps checks and map grid scans, the AI store's answers through the Market overview's own collector, the vault's keywords
// and services) and hands plain data to the pure scorer in src/lib/market/recommend.ts. It is the ONE function behind
// GET /api/market/recommend and the MCP's recommend_competitors.
//
// NOTHING HERE SPENDS and nothing writes: no paid call, and nothing is chosen. Every source is optional.
// ---------------------------------------------------------------------------

import { latestCycle } from "../src/lib/ai/metrics.ts";
import { CONSISTENCY_CHECKS, recommendCompetitors } from "../src/lib/market/recommend.ts";
import { rosterKey } from "../src/lib/rank/types.ts";
import { volumeFor } from "../src/lib/volumes/volumes.ts";
import { clientCid } from "../src/lib/client/listingId.ts";

const DAY = 86_400_000;
const TTL = 60_000;
/** The checks the consistency reads come from the last month. */
const HISTORY_DAYS = 30;
/** The keyword answers (AI Mode, the assistants, Google's AI Overview) older than this are not "now". */
const KEYWORD_AI_DAYS = 45;
/** What RankLens's own map grid scans carry in `source`; anything else is an imported scan. */
const OWN_SOURCES = ["manual", "schedule", "claude"];

/**
 * @param {{ store: any, overview: () => Promise<any>, readTables: (names: string[]) => Promise<Record<string, any[]>>, now?: () => number }} o
 */
export function createRecommend({ store, overview, readTables, now = Date.now }) {
  const cache = new Map();

  /** Everything the scorer needs, from the stores. */
  async function inputs(clientId) {
    const o = await overview();
    if (!o?.collect) throw Object.assign(new Error("The Market overview isn't available on this server."), { status: 503, code: "market-overview-unavailable" });
    // The Market overview's own slim collector: the project, the tracked keywords, the newest checks, the AI answers, the volumes.
    const base = await o.collect(clientId, { slim: true });
    const tables = await readTables(["servicePage"]).catch(() => ({}));
    const services = (tables.servicePage ?? [])
      .filter((s) => s && s.projectId === clientId)
      .map((s) => ({ name: s.name, keywords: s.keywords ?? [], mainKeyword: s.mainKeyword ?? undefined, synonyms: s.synonyms ?? [], core: !!s.core }));

    const t = now();
    const keywords = (base.keywords ?? []).filter((k) => k && k.status !== "retired").map((k) => ({
      query: k.query,
      location: k.location,
      tier: k.tier,
      priority: k.priority,
      tags: k.tags,
      volume: volumeFor(base.volumes, { query: k.query, location: k.location }, rosterKey)?.volume ?? null,
      competitors: (k.competitors ?? []).map((c) => ({ domain: c.domain })),
      mapCompetitors: (k.mapCompetitors ?? []).map((c) => ({ cid: c.cid, domain: c.domain ?? null })),
    }));

    // The newest checks of each keyword and the few before them (how steady a business is). A keyword with none in the last month keeps its newest.
    const checks = (kind, fallback) => {
      const out = [];
      for (const k of keywords) {
        const mine = store
          .history(clientId, k.query, { from: t - HISTORY_DAYS * DAY, to: t, items: 100, limit: 80, kind })
          .filter((r) => !r.error && !r.suspect)
          .sort((a, b) => b.checkedAt - a.checkedAt)
          .slice(0, CONSISTENCY_CHECKS)
          .map((r) => ({ keyword: r.keyword, checkedAt: r.checkedAt, items: r.items ?? [] }));
        if (mine.length) out.push(...mine);
        else out.push(...fallback.filter((c) => rosterKey(c.keyword) === rosterKey(k.query)).map((c) => ({ keyword: c.keyword, checkedAt: c.checkedAt, items: c.items ?? [] })));
      }
      return out;
    };

    // The map grid: the newest finished scan of each keyword that RankLens ran, and the newest one imported from another tool (its competitor table).
    const wanted = new Set(keywords.map((k) => rosterKey(k.query)));
    const grid = [];
    const seen = new Set();
    for (const s of store.scansOf(clientId, { limit: 300 })) {
      if (!["done", "partial"].includes(s.status) || !wanted.has(rosterKey(s.keyword))) continue;
      const imported = !!s.imported || (!!s.source && !OWN_SOURCES.includes(s.source));
      const key = `${rosterKey(s.keyword)}|${imported}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (imported) {
        const meta = store.importedMeta?.(s.id) ?? null;
        grid.push({ keyword: s.keyword, startedAt: s.startedAt, points: [], businesses: {}, source: s.source, competitors: (meta?.competitors ?? []).map((c) => ({ name: c.name, averageRank: c.averageRank ?? null })) });
      } else {
        const { points, businesses } = store.scanPoints(s.id);
        if (points.length) grid.push({ keyword: s.keyword, startedAt: s.startedAt, points, businesses, source: s.source });
      }
    }

    // AI: the prompts' newest settled cycle, and the newest answer to each keyword on each assistant (as the Market overview reads them).
    const promptRuns = latestCycle(base.aiRuns ?? []).rows;
    const newest = new Map();
    for (const r of base.aiKeywordRuns ?? []) {
      if (r.at < t - KEYWORD_AI_DAYS * DAY || r.at > t) continue;
      const k = `${rosterKey(r.keyword)}|${r.platform}`;
      const cur = newest.get(k);
      if (!cur || r.at > cur.at) newest.set(k, r);
    }

    return {
      client: { domain: base.project.domain, names: base.project.names, cid: clientCid(base.project) },
      services,
      keywords,
      organic: checks("organic", base.organic ?? []),
      maps: checks("maps", base.maps ?? []),
      grid,
      aiPrompts: (base.aiPrompts ?? []).map((p) => ({ id: p.id, text: p.text, keyword: p.keyword ?? null, active: p.active !== false })),
      aiRuns: promptRuns,
      aiKeywordRuns: [...newest.values()],
      chosen: base.project.competitorDomains ?? [],
      _client: { id: base.project.id, name: base.project.name },
    };
  }

  /** The recommendations for a client, every service and "all services" (kept for a minute: the page, its panel and the MCP share one read). */
  async function recommend(clientId) {
    const hit = cache.get(clientId);
    if (hit && now() - hit.at < TTL) return hit.value;
    const { _client, ...i } = await inputs(clientId);
    const value = { asOf: new Date(now()).toISOString(), client: _client, ...recommendCompetitors(i) };
    cache.set(clientId, { at: now(), value });
    return value;
  }

  return { recommend, inputs };
}
