// ---------------------------------------------------------------------------
// A custom chart / KPI block for a monthly report: Claude or Kalraj picks a METRIC, a period and a comparison, and the block draws one KPI card with a small SVG chart
// (two bars: the comparison month and the period) and a caption in plain words. Built only from stored data: the numbers are read for the two months by the caller
// (mcp/tools/reportKpi.mjs, server side), never bought. A month with no reading says so; it is never drawn as zero.
//
// The block is placed after a section like a text block (src/lib/report/custom.ts), switched off and never deleted. A title or caption of its own passes the
// plain-words check. Pure.
// ---------------------------------------------------------------------------

import { esc } from "./brand/parts.ts";
import type { BrandSpec } from "./brand/brands.ts";
import { chartPalette } from "./marketCharts.ts";
import { clientTextProblem, isAnchor, SECTION_IDS } from "./custom.ts";

export interface Metric {
  label: string;
  /** "%": a share 0..100; "": a count or a place. */
  unit: "%" | "";
  /** A smaller number is the good direction (an average place). */
  lowerIsBetter?: boolean;
  /** Where the number comes from, in the words the owner knows. */
  from: string;
}
export const METRICS: Record<string, Metric> = {
  "share.overall": { label: "Your overall search visibility", unit: "%", from: "the monthly Search visibility" },
  "share.organic": { label: "Your share of Google results", unit: "%", from: "the monthly Search visibility" },
  "share.mapPack": { label: "Your share of the Google map", unit: "%", from: "the monthly Search visibility" },
  "share.grid": { label: "Your share of the map grid", unit: "%", from: "the monthly Search visibility" },
  "share.ai": { label: "Your share of AI answers", unit: "%", from: "the monthly Search visibility" },
  "share.aiOverview": { label: "Your share of Google's AI box", unit: "%", from: "the monthly Search visibility" },
  "grid.top3": { label: "Map grid: spots where you are in the top 3", unit: "%", from: "the map grid scans" },
  "grid.avgRank": { label: "Map grid: your average place", unit: "", lowerIsBetter: true, from: "the map grid scans" },
  "ai.mention": { label: "AI answers that name you", unit: "%", from: "the AI answers we read" },
  "gsc.clicks": { label: "Clicks from Google", unit: "", from: "Google's search data" },
  "gsc.impressions": { label: "Times you appeared in Google", unit: "", from: "Google's search data" },
  "ga4.leads": { label: "Leads from Google", unit: "", from: "your website visits data" },
};
export const METRIC_IDS = Object.keys(METRICS);

export type KpiCompare = { vs: "previous-month" | "year-ago" } | { month: string };
export interface KpiSpec {
  id: string;
  metric: string;
  title?: string;
  caption?: string;
  /** The month the number is for (default: the report's month). */
  period?: string;
  /** What it is compared with (default: the month before the period). */
  compare?: KpiCompare;
  /** A section id or "short". */
  after: string;
  on: boolean;
}
export interface KpiResult {
  id: string;
  metric: string;
  period: string;
  against: string;
  value: number | null;
  was: number | null;
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const prev = (m: string) => (m.slice(5) === "01" ? `${Number(m.slice(0, 4)) - 1}-12` : `${m.slice(0, 4)}-${String(Number(m.slice(5)) - 1).padStart(2, "0")}`);
const monthName = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const short = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });

/** A chart block from a form or a tool (a new one when `old` is null). Throws a sentence a person can act on. */
export function normaliseKpi(raw: unknown, old: KpiSpec | null, usedIds: readonly string[]): KpiSpec {
  if (!raw || typeof raw !== "object") throw new Error("A chart block is { metric, after, period?, compare?, title?, caption? }.");
  const r = raw as Record<string, unknown>;
  const out: KpiSpec = old ? { ...old } : { id: `k${usedIds.reduce((n, id) => Math.max(n, Number(/^k(\d+)$/.exec(id)?.[1] ?? 0)), 0) + 1}`, metric: "", after: "", on: true };
  if (r.metric !== undefined) {
    if (!METRIC_IDS.includes(String(r.metric))) throw new Error(`Unknown metric "${r.metric}". Metrics: ${METRIC_IDS.join(", ")}.`);
    out.metric = String(r.metric);
  }
  if (!out.metric) throw new Error(`A chart block needs a metric: ${METRIC_IDS.join(", ")}.`);
  if (r.after !== undefined) {
    if (!isAnchor(r.after)) throw new Error(`"${r.after}" is not a section to place the chart after. Use "short" or one of: ${SECTION_IDS.join(", ")}.`);
    out.after = String(r.after);
  }
  if (!out.after) throw new Error('A chart block needs the section it follows (or "short").');
  if (r.period !== undefined) {
    if (r.period === null) delete out.period;
    else if (!MONTH_RE.test(String(r.period))) throw new Error("period is a month, yyyy-mm.");
    else out.period = String(r.period);
  }
  if (r.compare !== undefined) {
    if (r.compare === null) delete out.compare;
    else {
      const c = r.compare as Record<string, unknown>;
      if (c && c.vs !== undefined) {
        if (c.vs !== "previous-month" && c.vs !== "year-ago") throw new Error("compare.vs: use previous-month or year-ago.");
        out.compare = { vs: c.vs };
      } else if (c && MONTH_RE.test(String(c.month))) out.compare = { month: String(c.month) };
      else throw new Error("compare is { vs: previous-month | year-ago } or { month: yyyy-mm }.");
    }
  }
  for (const k of ["title", "caption"] as const) {
    if (r[k] === undefined) continue;
    if (r[k] === null || r[k] === "") delete out[k];
    else {
      const bad = clientTextProblem(r[k], { label: `The chart's ${k}`, max: k === "title" ? 80 : 300 });
      if (bad) throw new Error(bad);
      out[k] = String(r[k]).replace(/\s+/g, " ").trim();
    }
  }
  if (r.on !== undefined) out.on = !!r.on;
  const p = out.period ?? "9999-12";
  const against = out.compare ? ("month" in out.compare ? out.compare.month : out.compare.vs === "year-ago" ? `${Number(p.slice(0, 4)) - 1}${p.slice(4)}` : prev(p)) : prev(p);
  if (out.period && against >= out.period) throw new Error("The comparison month must be earlier than the period.");
  return out;
}

/** The two months a block reads: its period (default the report's month) and what it is compared with. */
export function kpiMonths(spec: KpiSpec, reportMonth: string): { period: string; against: string } {
  const period = spec.period ?? reportMonth;
  const c = spec.compare;
  return { period, against: c ? ("month" in c ? c.month : c.vs === "year-ago" ? `${Number(period.slice(0, 4)) - 1}${period.slice(4)}` : prev(period)) : prev(period) };
}

/** A block's numbers from a reader of stored data (`read(metric, month)` returns null when the month has no reading). */
export async function buildKpi(spec: KpiSpec, reportMonth: string, read: (metric: string, month: string) => Promise<number | null>): Promise<KpiResult> {
  const { period, against } = kpiMonths(spec, reportMonth);
  const safe = async (m: string) => {
    try {
      const v = await read(spec.metric, m);
      return v != null && Number.isFinite(v) ? v : null;
    } catch {
      return null;
    }
  };
  const [value, was] = await Promise.all([safe(period), safe(against)]);
  return { id: spec.id, metric: spec.metric, period, against, value, was };
}

const num = (n: number, unit: string) => `${Math.round(n * 10) / 10 === Math.round(n) ? Math.round(n).toLocaleString("en-US") : (Math.round(n * 10) / 10).toLocaleString("en-US")}${unit}`;

/** The caption in plain words: the number, the month, and the change against the comparison month. */
export function kpiCaption(spec: KpiSpec, r: KpiResult): string {
  const m = METRICS[spec.metric];
  if (spec.caption) return spec.caption;
  if (r.value == null) return `${m.label}: we have no reading for ${monthName(r.period)} yet, so there is no number to show.`;
  const head = `${m.label}: ${num(r.value, m.unit)} in ${monthName(r.period)}`;
  if (r.was == null) return `${head}. We have no reading for ${monthName(r.against)}, so there is nothing to compare with.`;
  const d = r.value - r.was;
  if (Math.abs(d) < (m.unit === "%" ? 0.5 : m.lowerIsBetter ? 0.05 : 0.5)) return `${head}, about the same as ${num(r.was, m.unit)} in ${monthName(r.against)}.`;
  const better = m.lowerIsBetter ? d < 0 : d > 0;
  const how = m.unit === "%" || m.lowerIsBetter ? `${num(Math.abs(d), "")} ${m.unit === "%" ? "points" : "places"}` : r.was > 0 ? `${Math.round((Math.abs(d) / r.was) * 100)}%` : num(Math.abs(d), "");
  return `${head}, ${m.lowerIsBetter ? (better ? "better by" : "worse by") : better ? "up" : "down"} ${how} from ${num(r.was, m.unit)} in ${monthName(r.against)}.`;
}

/** The block: a heading, the KPI card, the two-bar chart and the caption. Both bars are drawn from zero; a month with no reading has no bar and says so. */
export function renderKpiHtml(spec: KpiSpec, r: KpiResult, brand?: BrandSpec | null): string {
  const m = METRICS[spec.metric];
  const pal = chartPalette(brand);
  const title = spec.title ?? m.label;
  const caption = kpiCaption(spec, r);
  const vals = [r.was, r.value];
  const top = Math.max(1, ...vals.filter((v): v is number => v != null));
  const W = 260;
  const H = 120;
  const base = 96;
  const bar = (v: number | null, x: number, colour: string, label: string) => {
    if (v == null) return `<text x="${x + 30}" y="${base - 10}" text-anchor="middle" font-size="10" font-family="Arial,Helvetica,sans-serif" fill="${pal.grey}">No reading</text><text x="${x + 30}" y="${base + 14}" text-anchor="middle" font-size="11" font-family="Arial,Helvetica,sans-serif" fill="${pal.ink}">${esc(label)}</text>`;
    const h = Math.max(2, ((base - 14) * v) / top);
    return `<rect x="${x}" y="${base - h}" width="60" height="${h}" fill="${colour}"/><text x="${x + 30}" y="${base - h - 4}" text-anchor="middle" font-size="11" font-weight="700" font-family="Arial,Helvetica,sans-serif" fill="${pal.ink}">${esc(num(v, m.unit))}</text><text x="${x + 30}" y="${base + 14}" text-anchor="middle" font-size="11" font-family="Arial,Helvetica,sans-serif" fill="${pal.ink}">${esc(label)}</text>`;
  };
  const svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="width:100%;max-width:70mm;height:auto" role="img" aria-labelledby="kpi-${esc(spec.id)}-t kpi-${esc(spec.id)}-d"><title id="kpi-${esc(spec.id)}-t">${esc(title)}</title><desc id="kpi-${esc(spec.id)}-d">${esc(caption)}</desc><line x1="0" x2="${W}" y1="${base}" y2="${base}" stroke="#D9D9D9"/>${bar(r.was, 50, pal.grey, short(r.against))}${bar(r.value, 150, pal.accent, short(r.period))}</svg>`;
  const card = `<div class="kpis"><div class="kpi"><div class="kv">${r.value == null ? "No reading" : esc(num(r.value, m.unit))}</div><div class="kl">${esc(m.label)}, ${esc(monthName(r.period))}</div></div></div>`;
  return `<section class="keep"><h2>${esc(title)}</h2>${card}<figure class="chart" style="margin:3mm 0 0">${svg}</figure><p class="sub">${esc(caption)} From ${esc(m.from)}.</p></section>`;
}
