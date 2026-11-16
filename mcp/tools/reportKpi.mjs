// The numbers behind a report's chart / KPI blocks (src/lib/report/kpi.ts): each metric read for one month from what is STORED (the Share of market snapshots, the map grid
// scans, the AI answers, Search Console, Analytics). Nothing is bought and nothing is written. A month with no reading is null, never zero.
import { pickGridKeywords, selectScheduledGrids } from "../../src/lib/report/local.ts";
import { brandGrid, gridRulesOf } from "../../src/lib/report/gridRules.ts";
import { monthRange } from "../../src/lib/report/monthly.ts";
import { SHARE_PLACES } from "../../src/lib/market/share.ts";
import { buildKpi } from "../../src/lib/report/kpi.ts";
import { authedFetch } from "../vaultSource.mjs";
import { market } from "./competitors.mjs";

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** `ctx`: { p, shareAt(month) → snapshot|null, gscSummary(start, end) → totals|null, } */
export function kpiReader(ctx) {
  let gridScans;
  const scans = async () => (gridScans ??= (await market(`grid/scans?client=${encodeURIComponent(ctx.p.id)}&limit=1000`).catch(() => ({ scans: [] }))).scans ?? []);
  return async (metric, month) => {
    if (metric.startsWith("share.")) {
      const snap = await ctx.shareAt?.(month);
      if (!snap || snap.kind === "unavailable") return null;
      const place = metric.slice(6);
      if (place === "overall") return snap.overall?.share ?? null;
      if (!SHARE_PLACES.includes(place)) return null;
      const vals = (snap.markets ?? []).filter((m) => m.share != null).map((m) => m.cells?.[place]).filter((c) => c?.measured && c.value != null).map((c) => c.value * 100);
      return vals.length ? Math.round(mean(vals)) : null;
    }
    if (metric === "grid.top3" || metric === "grid.avgRank") {
      // FIX 23: the same grids the report draws (the scheduled ones of the month); a month with none keeps the old reading
      const all = await scans(), rules = gridRulesOf(ctx.p);
      const sched = selectScheduledGrids(all, month, rules).filter((s) => !brandGrid(s.keyword, rules.names, rules.cities));
      const picks = sched.length ? sched : pickGridKeywords(all, month, [], 999);
      const vals = picks.map((s) => (metric === "grid.top3" ? s.metrics.shareTop3 : s.metrics.avgRank)).filter((v) => v != null);
      return vals.length ? Math.round(mean(vals) * 10) / 10 : null;
    }
    if (metric === "ai.mention") {
      const res = await authedFetch(`/api/ai/report?client=${encodeURIComponent(ctx.p.id)}&month=${encodeURIComponent(month)}`);
      const body = await res.json().catch(() => null);
      const pl = body?.ok ? body.part?.platforms ?? [] : [];
      const of = pl.reduce((n, x) => n + x.named.of, 0);
      return of ? Math.round((pl.reduce((n, x) => n + x.named.hits, 0) / of) * 100) : null;
    }
    if (metric === "gsc.clicks" || metric === "gsc.impressions") {
      const r = monthRange(month);
      const t = await ctx.gscSummary?.(r.start, r.end);
      if (!t || (!t.clicks && !t.impressions)) return null;
      return metric === "gsc.clicks" ? t.clicks : t.impressions;
    }
    if (metric === "ga4.leads") {
      if (!ctx.p.ga4?.propertyId) return null;
      const res = await authedFetch(`/api/ga4/screens/snapshot?client=${encodeURIComponent(ctx.p.id)}&kind=month&month=${encodeURIComponent(month)}`);
      const body = await res.json().catch(() => null);
      const g = body?.ok && body.connected ? body.ga4 : null;
      return g?.leadEvents?.length ? g.google.leads : null;
    }
    return null;
  };
}

/** The results of every chart block of a draft. */
export async function kpiResults(specs, reportMonth, ctx) {
  const read = kpiReader(ctx);
  return Promise.all(specs.filter((k) => k.on).map((k) => buildKpi(k, reportMonth, read)));
}
