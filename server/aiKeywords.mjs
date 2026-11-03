// ---------------------------------------------------------------------------
// The keyword side of AI visibility, gathered from the two stores that hold it (docs/MARKET-PLAN-2.md §2): the AI store's keyword runs (AI Mode and
// the chat assistants, paid, per client switch) and the market store's Google checks (the AI Overview each check kept, free). One module so the AI
// Visibility "Keywords" tab, the MCP's ai_keyword_visibility and Market's "AI · keyword" place read the same thing.
//
// NOTHING HERE SPENDS and nothing writes.
// ---------------------------------------------------------------------------

import { projectDomain } from "../src/lib/projectDomain.ts";
import { rosterKey } from "../src/lib/rank/types.ts";
import { OVERVIEW_KEPT_FROM, identitiesFor, keywordBoard, overviewRead } from "../src/lib/ai/keywords.ts";

const DAY = 86_400_000;
/** How old a keyword answer may be and still stand for "now": a monthly cycle plus slack. */
export const KEYWORD_WINDOW = 45 * DAY;

/** The business name known for each competitor domain, from the newest map checks (the same source the scheduler reads answers with). */
export function namesFromMaps(marketStore, projectId) {
  const out = new Map();
  try {
    for (const c of marketStore?.latest(projectId, { items: 20, kind: "maps" }) ?? []) for (const it of c.items) if (it.domain && it.title && !out.has(it.domain)) out.set(it.domain, it.title);
  } catch {
    /* no map data: competitors are matched by domain */
  }
  return out;
}

/**
 * Everything the keyword answers of one client are made of, as of `at` (null: now).
 * @param {{ project: any, tracked: any[], aiStore: any, marketStore?: any, organic?: any[], at?: number | null, names?: Map<string, string> }} o
 *   `organic`: the newest good Google check per keyword already read (items included), when the caller has them (Market does); else they are read here.
 * @returns {{ client: any, competitors: any[], runs: any[], overviews: any[], tracked: any[] }}
 */
export function collectKeywordAi({ project, tracked, aiStore, marketStore = null, organic = null, at = null, names = null }) {
  const keywords = tracked.filter((k) => k && k.status !== "retired" && String(k.query ?? "").trim());
  const ids = identitiesFor({ name: project.name, domain: projectDomain(project) ?? null, aliases: project.aiAliases, competitorDomains: project.competitorDomains ?? [], tracked: keywords, names: names ?? namesFromMaps(marketStore, project.id) });
  const to = (at ?? Date.now()) + 1;
  let runs = [];
  try {
    runs = aiStore ? aiStore.keywordRows(project.id, { from: to - KEYWORD_WINDOW, to }) : [];
  } catch {
    runs = []; // the AI store is down: no paid keyword answers, never an error
  }
  const want = new Set(keywords.map((k) => rosterKey(k.query)));
  let checks = organic;
  if (!checks) {
    try {
      if (!marketStore) checks = [];
      else if (at != null && marketStore.checksBetween) {
        // As of a past day (a closed month's report): the newest good check per search up to THEN. `latest` is the newest of all, which on the
        // first days of the next month is a check made after `at`, dropped below, so every keyword lost its Google AI box.
        const newest = new Map();
        for (const c of marketStore.checksBetween(project.id, { from: OVERVIEW_KEPT_FROM, to, kind: "organic", items: 100 })) newest.set(`${c.keyword}|${c.location}|${c.device}`, c);
        checks = [...newest.values()];
      } else checks = marketStore.latest(project.id, { items: 100, kind: "organic" });
    } catch {
      checks = [];
    }
  }
  const overviews = checks
    .filter((c) => want.has(rosterKey(c.keyword)) && c.checkedAt >= OVERVIEW_KEPT_FROM && c.checkedAt <= to)
    .map((c) => overviewRead({ id: c.id, keyword: c.keyword, checkedAt: c.checkedAt, items: c.items ?? [] }, ids.client, ids.competitors));
  return { ...ids, runs, overviews, tracked: keywords };
}

/** The keyword × platform board for one client (the Keywords tab and the MCP). */
export function keywordBoardFor(args) {
  const d = collectKeywordAi(args);
  return { ...d, board: keywordBoard({ keywords: d.tracked, runs: d.runs, overviews: d.overviews, client: d.client, since: (args.at ?? Date.now()) - KEYWORD_WINDOW }) };
}
