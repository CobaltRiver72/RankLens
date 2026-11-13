// The costs RankLens measures by itself (docs/COSTS-PLAN.md §2): what its own stores already know, month by month, per feature and per client. No typing, no paid calls.
//
//   rank checks        serp_check rows that were bought (they worked, or failed after DataForSEO took the task), counted, times the
//                      DataForSEO list price for that depth (the standard queue)
//   map pack / finder  the same, for the Maps and Local Finder checks
//   business profiles  gbp_profile, one stored read a business a day, at the profile read's list price
//   backlink pulls     bl_import rows pulled from DataForSEO's API, at its price for the rows that came back
//   map grid           grid_scan.cost, the price reserved for the scan
//   shops nearby       area_pull.cost
//   search volumes     kw_task.cost (a task that failed is not counted)
//   result pictures    serp_shot.cost
//   AI visibility      ai_run.cost_usd and ai_mention.cost_usd (the provider's own figure where it gave one)
//   LinkMap            lm_result.cost_usd, as LinkMap reported it
//   links bought       the Link Plan: price plus fees on links ordered or later (or cancelled after they were paid), by the month they are planned for
//   index checks       the placement monitor's monthly "is it indexed" read of each placement, the latest one each keeps
//
// Each item says how it was worked out. A store that cannot be read is reported in `problems` and left out: it never stops the others.

import { itemCost, isCommitted } from "../src/lib/placement/costs.ts";
import { BUSINESS_DATA, localFinderCost, mapsCost } from "../src/lib/dataforseo/prices.ts";
import { estimatePull } from "./backlinkPull.mjs";
import { INDEX_COST_USD } from "./placementMonitor.mjs";
import { serpCheckCost } from "../src/lib/serp/depth.ts";
import { addMonths, round2, upperCurrency } from "../src/lib/costs/model.ts";
import { costFeatureOf } from "../src/lib/spend/ledger.ts";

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
export function createCostMeasurer({ market: marketOf = null, ai: aiOf = null, slack: slackOf = null, vault = null, spend = null }) {
  /** Every measured item in the months `from`..`to` (yyyy-mm, inclusive). @returns {Promise<{ items: object[], problems: string[] }>} */
  async function measured(from, to) {
    // The stores start after the server is listening, so they are looked up on every call.
    const market = typeof marketOf === "function" ? marketOf() : marketOf;
    const ai = typeof aiOf === "function" ? aiOf() : aiOf;
    const lo = monthStartMs(from);
    const hi = monthStartMs(addMonths(to, 1));
    // From the day the spend ledger began, DataForSEO's cost is what it CHARGED, call by call (below); the counted figures stop where the ledger starts.
    const ledgerStart = spend?.startedAt?.() ?? null;
    const dfsHi = ledgerStart != null ? Math.min(hi, ledgerStart) : hi;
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
    if (slackOf) await attempt("Slack bot AI usage", () => {
      const slack = typeof slackOf === "function" ? slackOf() : slackOf;
      if (!slack) throw new Error("Slack usage store is not ready");
      const months = new Map();
      for (const row of slack.aiUsage()) {
        const m = row.day.slice(0,7);
        if(m < from || m > to) continue;
        const current = months.get(m) ?? {usd:0,calls:0};
        current.usd += row.usd; current.calls += row.calls; months.set(m,current);
      }
      for(const [m,total] of months) add(m,{vendor:"OpenAI",category:"ai",feature:"slack-bot",amount:total.usd,
        how:`${total.calls} AI calls at their recorded token rates, including cached input and reasoning. Pacific days. Calculated usage, not an invoice; Costs → AI costs shows unknown calls separately.`});
    });

    if (market?.db) {
      const db = market.db;
      await attempt("rank checks", () => {
        // A check that failed AFTER DataForSEO took its task (it has a task id: a standard task that timed out) was still paid for. Counted once per
        // task: the answer read back later by that id (rankScheduler collectOrganic) is the same purchase.
        const rows = db.prepare(`SELECT project AS client, kind, depth, ${MONTH_SQL("checked_at")} AS m, COUNT(DISTINCT COALESCE(task_id, id)) AS n FROM serp_check WHERE (error IS NULL OR task_id IS NOT NULL) AND checked_at >= ? AND checked_at < ? GROUP BY project, kind, depth, m`).all(lo, dfsHi);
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
          add(c.m, { vendor: "DataForSEO", category: "data-apis", feature: c.feature, client: c.client, amount: c.amount, how: `${plural(c.n, "check")} bought (including any that failed after DataForSEO took the task), at DataForSEO's list price for the depth read (standard queue). Counted, not billed.` });
        }
      });
      await attempt("map grid scans", () => {
        for (const r of db.prepare(`SELECT client, ${MONTH_SQL("started_at")} AS m, SUM(cost) AS usd, COUNT(*) AS n FROM grid_scan WHERE started_at >= ? AND started_at < ? AND cost > 0 GROUP BY client, m`).all(lo, dfsHi)) {
          add(r.m, { vendor: "DataForSEO", category: "data-apis", feature: "grid", client: r.client, amount: r.usd, how: `${plural(r.n, "scan")}, at the price reserved for each when it started.` });
        }
      });
      await attempt("shops nearby", () => {
        for (const r of db.prepare(`SELECT client, ${MONTH_SQL("at")} AS m, SUM(cost) AS usd, COUNT(*) AS n FROM area_pull WHERE at >= ? AND at < ? AND cost > 0 GROUP BY client, m`).all(lo, dfsHi)) {
          add(r.m, { vendor: "DataForSEO", category: "data-apis", feature: "area", client: r.client, amount: r.usd, how: `${plural(r.n, "pull")} of the shops in the area.` });
        }
      });
      await attempt("search volumes", () => {
        for (const r of db.prepare(`SELECT client, ${MONTH_SQL("posted_at")} AS m, SUM(cost) AS usd, COUNT(*) AS n FROM kw_task WHERE posted_at >= ? AND posted_at < ? AND status != 'failed' AND cost > 0 GROUP BY client, m`).all(lo, dfsHi)) {
          add(r.m, { vendor: "DataForSEO", category: "data-apis", feature: "volumes", client: r.client, amount: r.usd, how: `${plural(r.n, "volume task")} posted.` });
        }
      });
      await attempt("result pictures", () => {
        for (const r of db.prepare(`SELECT client, ${MONTH_SQL("shot_at")} AS m, SUM(cost) AS usd, COUNT(*) AS n FROM serp_shot WHERE shot_at >= ? AND shot_at < ? AND cost > 0 GROUP BY client, m`).all(lo, dfsHi)) {
          add(r.m, { vendor: "DataForSEO", category: "data-apis", feature: "screenshots", client: r.client, amount: r.usd, how: `${plural(r.n, "picture")} of a results page.` });
        }
      });
      await attempt("business profiles", () => {
        for (const r of db.prepare(`SELECT client, ${MONTH_SQL("at")} AS m, COUNT(*) AS n FROM gbp_profile WHERE at >= ? AND at < ? GROUP BY client, m`).all(lo, dfsHi)) {
          add(r.m, { vendor: "DataForSEO", category: "data-apis", feature: "gbp", client: r.client, amount: r.n * BUSINESS_DATA.myBusinessInfo.standard, how: `${plural(r.n, "profile read")} (one stored a business a day), at the list price. Reviews and posts reads are not counted.` });
        }
      });
      await attempt("backlink pulls", () => {
        for (const r of db.prepare(`SELECT project AS client, ${MONTH_SQL("started_at")} AS m, rows FROM bl_import WHERE source = 'api' AND tool = 'dataforseo' AND started_at >= ? AND started_at < ?`).all(lo, dfsHi)) {
          add(r.m, { vendor: "DataForSEO", category: "data-apis", feature: "backlinks", client: r.client, amount: estimatePull({ source: "dataforseo", limit: r.rows }).dataforseoUsd, how: `A pull of ${plural(r.rows, "competitor link")} from DataForSEO's API, at its price for the rows stored.` });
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
        for (const r of db.prepare(`SELECT client, ${MONTH_SQL("COALESCE(posted_at, created_at)")} AS m, SUM(cost_usd) AS usd, COUNT(*) AS n, SUM(cost_measured) AS own FROM ai_run WHERE COALESCE(posted_at, created_at) >= ? AND COALESCE(posted_at, created_at) < ? AND status IN ('posted','done','no-answer') AND cost_usd > 0 GROUP BY client, m`).all(lo, dfsHi)) {
          bump(r.client, r.m, r.usd, r.n, r.own);
        }
        for (const r of db.prepare(`SELECT client, ${MONTH_SQL("pulled_at")} AS m, SUM(cost_usd) AS usd, COUNT(*) AS n FROM ai_mention WHERE pulled_at >= ? AND pulled_at < ? AND cost_usd > 0 GROUP BY client, m`).all(lo, dfsHi)) {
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
          // A link paid for and then cancelled was still paid for: it used to drop to $0.
          const spent = isCommitted(i ?? {}) || (i?.status === "cancelled" && !!i.paidAt);
          if (!i || !spent || !/^\d{4}-\d{2}$/.test(String(i.month ?? "")) || i.month < from || i.month > to) continue;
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
          items.push({ month: c.m, vendor: c.vendor, category: "links", feature: "links", client: c.client, amount: round2(c.amount), currency: c.currency, how: `${plural(c.n, "link")} ordered or later (or paid, then cancelled) on the Link Plan, price plus fees, by the month each is planned for.` });
        }
      });
      await attempt("index checks", async () => {
        const tables = (await vault.read(["linkPlanItem", "syndication"]))?.tables ?? {};
        const acc = new Map();
        for (const r of [...(tables.linkPlanItem ?? []), ...(tables.syndication ?? [])]) {
          const ix = r?.indexed;
          // Only a read that got an answer: "unknown" is mostly no key or the ceiling, which cost nothing.
          if (!ix || ix.method !== "dataforseo-site-query" || (ix.status !== "indexed" && ix.status !== "not-indexed") || !(ix.checkedAt >= lo && ix.checkedAt < dfsHi)) continue;
          const m = new Date(ix.checkedAt).toISOString().slice(0, 7);
          const k = `${r.projectId ?? ""}|${m}`;
          const cur = acc.get(k) ?? { client: r.projectId ?? null, m, n: 0 };
          cur.n += 1;
          acc.set(k, cur);
        }
        for (const c of acc.values()) {
          add(c.m, { vendor: "DataForSEO", category: "data-apis", feature: "index-checks", client: c.client, amount: c.n * INDEX_COST_USD, how: `${plural(c.n, "placement")} checked for being indexed (monthly), at $${INDEX_COST_USD} each. Only the latest check of each placement is kept.` });
        }
      });
    }
    // What DataForSEO CHARGED, call by call, from the day the spend ledger began (server/spendLedger.mjs): the counted figures above stop there.
    if (spend && ledgerStart != null && hi > ledgerStart) {
      await attempt("the DataForSEO spend ledger", () => {
        const acc = new Map();
        for (const r of spend.chargedItems(Math.max(lo, ledgerStart), hi)) {
          const feature = costFeatureOf(r.feature);
          const client = r.client === "agency" ? null : r.client;
          const k = `${r.month}|${client}|${feature}`;
          const cur = acc.get(k) ?? { month: r.month, client, feature, charged: 0, expected: 0, calls: 0 };
          cur.charged += r.charged;
          cur.expected += r.expected;
          cur.calls += r.calls;
          acc.set(k, cur);
        }
        for (const c of acc.values()) {
          add(c.month, { vendor: "DataForSEO", category: "data-apis", feature: c.feature, client: c.client, amount: c.charged, charged: true, how: `${plural(c.calls, "call")}, at what DataForSEO charged for each (RankLens's list price for them: $${c.expected.toFixed(4)}). Read from DataForSEO's own answers, not counted.` });
        }
      });
    }
    return { items, problems };
  }

  return { measured };
}
