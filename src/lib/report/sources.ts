import type { ReportSettings } from "./settings.ts";
/** Filter evidence before building headlines, honest notes and sections. Does not change stored data. */
export function reportSources<T extends Record<string, any>>(input: T, settings: ReportSettings): T {
  const i: Record<string, any> = { ...input, local: input.local ? { ...input.local } : undefined, authority: null };
  const s = settings.sources;
  if (!s.ranks) { i.rankings = null; i.market = []; if (i.local) i.local.shots = []; }
  if (!s.searchConsole) { i.readers = null; i.gsc = null; }
  if (!s.mapGrid && i.local) { i.local.grid = []; i.local.gridPictures = []; }
  if (!s.businessProfile) { i.gbp = null; if (i.local) i.local.gbp = null; }
  if (!s.aiAnswers) i.ai = null;
  if (!s.analytics) i.analytics = undefined;
  if (i.aiKeywords) {
    const box = s.aiOverview && s.ranks;
    if (!s.aiAnswers && !box) i.aiKeywords = null;
    else if (!box) i.aiKeywords = { ...i.aiKeywords, overviewOn: false, answersOn: true, rows: i.aiKeywords.rows.map((r: any) => ({ ...r, overview: null, overviewCounts: undefined })) };
    else if (!s.aiAnswers) i.aiKeywords = { ...i.aiKeywords, overviewOn: true, answersOn: false, tools: [], named: { hits: 0, of: 0 }, before: null, rows: i.aiKeywords.rows.map((r: any) => ({ ...r, named: { hits: 0, of: 0 }, before: null, sufficient: false, instead: [] })) };
  }
  return i as T;
}

export function reportMetricAllowed(metric: string, settings: ReportSettings): boolean {
  const source = metric.startsWith("gsc.") ? "searchConsole" : metric.startsWith("ga4.") ? "analytics" : metric.startsWith("grid.") || metric === "share.grid" ? "mapGrid" : metric.startsWith("ai.") || metric === "share.ai" ? "aiAnswers" : metric === "share.aiOverview" ? "aiOverview" : metric === "share.organic" || metric === "share.mapPack" ? "ranks" : null;
  return !source || settings.sources[source];
}
