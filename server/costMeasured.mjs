// The costs RankLens measures by itself (docs/COSTS-PLAN.md §2): what its own stores already know, month by month, per feature and per client. No typing, no paid calls.
//
//   rank checks        serp_check rows that worked, counted, times the DataForSEO list price for that depth (the standard queue)
//   map pack / finder  the same, for the Maps and Local Finder checks
//   map grid           grid_scan.cost, the price reserved for the scan
//   shops nearby       area_pull.cost
//   search volumes     kw_task.cost (a task that failed is not counted)
//   result pictures    serp_shot.cost
//   AI visibility      ai_run.cost_usd and ai_mention.cost_usd (the provider's own figure where it gave one)
//   LinkMap            lm_result.cost_usd, as LinkMap reported it
//   links bought       the Link Plan: price plus fees on links ordered or later, by the month they are planned for
//
// Each item says how it was worked out. A store that cannot be read is reported in `problems` and left out: it never stops the others.

import { itemCost, isCommitted } from "../src/lib/placement/costs.ts";
import { localFinderCost, mapsCost } from "../src/lib/dataforseo/prices.ts";
import { serpCheckCost } from "../src/lib/serp/depth.ts";
import { addMonths, round2, upperCurrency } from "../src/lib/costs/model.ts";

const monthStartMs = (m) => Date.parse(`${m}-01T00:00:00Z`);
const MONTH_SQL = (col) => `strftime('%Y-%m', ${col} / 1000, 'unixepoch')`;
const usd = (n) => Math.round(n * 1e6) / 1e6;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * @param {{
 *   market?: { db: import("node:sqlite").DatabaseSync } | null | (() => { db: import("node:sqlite").DatabaseSync } | null),
 *   ai?: { db: import("node:sqlite").DatabaseSync } | null | (() => { db: import("node:sqlite").DatabaseSync } | null),
 *   vault?: { read(names: string[]): Promise<{ tables: Record<string, any[]> } | null> } | null,
 * }} o
 */
export function createCostMeasurer({ market: marketOf = null, ai: aiOf = null, vault = null }) {
  /** Every measured item in the months `from`..`to` (yyyy-mm, inclusive). @returns {Promise<{ items: object[], problems: string[] }>} */
  async function measured(from, to) {
    // The stores start after the server is listening, so they are looked up on every call.
    const market = typeof marketOf === "function" ? marketOf() : marketOf;
    const ai = typeof aiOf === "function" ? aiOf() : aiOf;
    const lo = monthStartMs(from);
    const hi = monthStartMs(addMonths(to, 1));
    const items = [];
    const problems = [];
    const add = (m, o) => {
      const amount = usd(o.amount);
      if (amount > 0) items.push({ month: m, currency: "USD", client: null, ...o, amount });
    };
    const attempt = async (name, fn) => {
      try {
        await fn();
      } catch (e) {
        problems.push(`${name} could not be read (${String(e?.message || e)})`);
      }
    };

    if (market?.db) {
      const db = market.db;
      await attempt("rank checks", () => {
        const rows = db.prepare(`SELECT project AS client, kind, depth, ${MONTH_SQL("checked_at")} AS m, COUNT(*) AS n FROM serp_check WHERE error IS NULL AND checked_at >= ? AND checked_at < ? GROUP BY project, kind, depth, m`).all(lo, hi);
        const acc = new Map();
        for (const r of rows) {
          const feature = r.kind === "maps" ? "rankings-maps" : r.kind === "finder" ? "rankings-finder" : "rankings";
          const each = r.kind === "maps" ? mapsCost(r.depth) : r.kind === "finder" ? localFinderCost(r.depth) : serpCheckCost(r.depth);
          const k = `${feature}|${r.client}|${r.m}`;
          const cur = acc.get(k) ?? { feature, client: r.client, m: r.m, n: 0, amount: 0 };
          cur.n += r.n;
          cur.amount += r.n * each;
          acc.set(k, cur);
        }
        for (const c of acc.values()) {
          add(c.m, { vendor: "DataForSEO", category: "data-apis", feature: c.feature, client: c.client, amount: c.amount, how: `${plural(c.n, "check")} that worked, at DataForSEO's list price for the depth read (standard queue). Counted, not billed.` });
        }
      });
      await attempt("map grid scans", () => {
        for (const r of db.prepare(`SELECT client, ${MONTH_SQL("started_at")} AS m, SUM(cost) AS usd, COUNT(*) AS n FROM grid_scan WHERE started_at >= ? AND started_at < ? AND cost > 0 GROUP BY client, m`).all(lo, hi)) {
          add(r.m, { vendor: "DataForSEO", category: "data-apis", feature: "grid", client: r.client, amount: r.usd, how: `${plural(r.n, "scan")}, at the price reserved for each when it started.` });
        }
      });
      await attempt("shops nearby", () => {
        for (const r of db.prepare(`SELECT client, ${MONTH_SQL("at")} AS m, SUM(cost) AS usd, COUNT(*) AS n FROM area_pull WHERE at >= ? AND at < ? AND cost > 0 GROUP BY client, m`).all(lo, hi)) {
          add(r.m, { vendor: "DataForSEO", category: "data-apis", feature: "area", client: r.client, amount: r.usd, how: `${plural(r.n, "pull")} of the shops in the area.` });
        }
      });
      await attempt("search volumes", () => {
        for (const r of db.prepare(`SELECT client, ${MONTH_SQL("posted_at")} AS m, SUM(cost) AS usd, COUNT(*) AS n FROM kw_task WHERE posted_at >= ? AND posted_at < ? AND status != 'failed' AND cost > 0 GROUP BY client, m`).all(lo, hi)) {
          add(r.m, { vendor: "DataForSEO", category: "data-apis", feature: "volumes", client: r.client, amount: r.usd, how: `${plural(r.n, "volume task")} posted.` });
        }
      });
      await attempt("result pictures", () => {
        for (const r of db.prepare(`SELECT client, ${MONTH_SQL("shot_at")} AS m, SUM(cost) AS usd, COUNT(*) AS n FROM serp_shot WHERE shot_at >= ? AND shot_at < ? AND cost > 0 GROUP BY client, m`).all(lo, hi)) {
          add(r.m, { vendor: "DataForSEO", category: "data-apis", feature: "screenshots", client: r.client, amount: r.usd, how: `${plural(r.n, "picture")} of a results page.` });
        }
      });
      await attempt("LinkMap jobs", () => {
        for (const r of db.prepare(`SELECT client, ${MONTH_SQL("scored_at")} AS m, SUM(cost_usd) AS usd, COUNT(*) AS n FROM lm_result WHERE scored_at >= ? AND scored_at < ? AND cost_usd > 0 GROUP BY client, m`).all(lo, hi)) {
          add(r.m, { vendor: "LinkMap", category: "ai", feature: "linkmap", client: r.client, amount: r.usd, how: `${plural(r.n, "result")}, at the cost LinkMap reported with each.` });
        }
      });
    } else {
      problems.push("the market store is not running, so rank checks, map grids, shops nearby, volumes, pictures and LinkMap are not counted");
    }

    if (ai?.db) {
      const db = ai.db;
      await attempt("AI visibility runs", () => {
        const acc = new Map();
        const bump = (client, m, usdValue, n, own) => {
          const k = `${client}|${m}`;
          const cur = acc.get(k) ?? { client, m, usd: 0, n: 0, own: 0 };
          cur.usd += usdValue;
          cur.n += n;
          cur.own += own;
          acc.set(k, cur);
        };
        for (const r of db.prepare(`SELECT client, ${MONTH_SQL("COALESCE(posted_at, created_at)")} AS m, SUM(cost_usd) AS usd, COUNT(*) AS n, SUM(cost_measured) AS own FROM ai_run WHERE COALESCE(posted_at, created_at) >= ? AND COALESCE(posted_at, created_at) < ? AND status IN ('posted','done') AND cost_usd > 0 GROUP BY client, m`).all(lo, hi)) {
          bump(r.client, r.m, r.usd, r.n, r.own);
        }
        for (const r of db.prepare(`SELECT client, ${MONTH_SQL("pulled_at")} AS m, SUM(cost_usd) AS usd, COUNT(*) AS n FROM ai_mention WHERE pulled_at >= ? AND pulled_at < ? AND cost_usd > 0 GROUP BY client, m`).all(lo, hi)) {
          bump(r.client, r.m, r.usd, r.n, r.n);
        }
        for (const c of acc.values()) {
          add(c.m, { vendor: "DataForSEO", category: "data-apis", feature: "ai-visibility", client: c.client, amount: c.usd, how: `${plural(c.n, "run")} sent to the AI platforms; ${c.own} at the provider's own reported cost, the rest at the estimate.` });
        }
      });
    }

    if (vault) {
      await attempt("the Link Plan", async () => {
        const tables = (await vault.read(["linkPlanItem"]))?.tables ?? {};
        const acc = new Map();
        for (const i of tables.linkPlanItem ?? []) {
          if (!i || !isCommitted(i) || !/^\d{4}-\d{2}$/.test(String(i.month ?? "")) || i.month < from || i.month > to) continue;
          const cost = itemCost(i);
          if (!(cost > 0)) continue;
          const currency = upperCurrency(i.currency);
          const vendor = String(i.vendorDomain || "(no vendor)");
          const k = `${i.projectId}|${i.month}|${vendor}|${currency}`;
          const cur = acc.get(k) ?? { client: i.projectId ?? null, m: i.month, vendor, currency, amount: 0, n: 0 };
          cur.amount += cost;
          cur.n += 1;
          acc.set(k, cur);
        }
        for (const c of acc.values()) {
          items.push({ month: c.m, vendor: c.vendor, category: "links", feature: "links", client: c.client, amount: round2(c.amount), currency: c.currency, how: `${plural(c.n, "link")} ordered or later on the Link Plan, price plus fees, by the month each is planned for.` });
        }
      });
    }
    return { items, problems };
  }

  return { measured };
}
