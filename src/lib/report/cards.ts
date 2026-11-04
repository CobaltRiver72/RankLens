import { sameLayout } from "./gridPicture.ts";
import type { ClientReport } from "./monthly.ts";
import type { ReportCards, DropCard, WinCard } from "./custom.ts";

const pct = (n: number) => `${Math.round(Math.abs(n) * 10) / 10}%`;
/** Every comparison printed by the new layout has an honest, non-causal read. */
export function autoCards(r: ClientReport): Required<ReportCards> {
  const wins: WinCard[] = [], drops: DropCard[] = [];
  const gone = new Set([...(r.hidden ?? []), ...(r.custom?.hidden ?? [])]);
  const compare = (section: string, label: string, now: number | null | undefined, before: number | null | undefined, lower = false, unit = "", measuredChange?: number | null) => {
    if (gone.has(section) || now == null || before == null) return;
    const delta = measuredChange ?? (now - before);
    if (delta === 0) return;
    const better = lower ? delta < 0 : delta > 0;
    const title = measuredChange == null || unit === "%" ? `${label}: ${now}${unit}, from ${before}${unit}` : `${label}: ${now}${unit}, down ${lower ? `${Math.abs(measuredChange)} places` : pct(measuredChange)}`;
    if (better && (section === "ai" || label === "Clicks from Google")) wins.push({number:section === "ai" ? `${before} to ${now}` : measuredChange == null ? before ? pct((now - before) / before * 100) : String(now) : pct(measuredChange),title:label,sentence:section === "search" ? `${now}${unit} this month. The change is shown in the Google details.` : `${now}${unit} this month, from ${before}${unit} before.`});
    else if (!better) drops.push({title,why:"These readings do not tell us why this changed.",whatWeDo:"We will check the next reading and review the related work."});
  };
  const s = r.search;
  if (s) for (const [key,label,lower] of [["clicks","Clicks from Google",false],["impressions","Times shown in Google",false],["ctr","Shown and clicked",false],["position","Average place on Google",true]] as const) {
    const scale = key === "ctr" ? 100 : 1;
    const round = (v: number | null | undefined) => v == null ? v : Math.round(v * scale * 10) / 10;
    compare("search",label,round(s.totals[key]),round(s.previous?.[key]),lower,key === "ctr" ? "%" : "",s.vsPrevious?.[key]);
  }
  const a = r.analytics;
  if (a) for (const [key,label] of [["visits","Visits from Google"],["stayed","Stayed and looked around"],["leads","Leads from Google"],["leadRate","Leads per visit"]] as const) { const scale = ["stayed","leadRate"].includes(key) ? 100 : 1; const f = a[key]; compare("analytics",label,f ? Math.round(f.now*scale*(key==="stayed"?1:10))/(key==="stayed"?1:10) : null,f?.prev == null ? null : Math.round(f.prev*scale*(key==="stayed"?1:10))/(key==="stayed"?1:10),false,scale===100 ? "%" : "",f?.changePct); }
  const rank = r.rankings;
  if (rank) {
    compare("rankings","Page 1 on Google",rank.summary.googlePage1Now,rank.summary.comparable ? rank.summary.googlePage1Start : null);
    compare("rankings","Top 3 on Google",rank.summary.googleTop3Now,rank.summary.comparable ? rank.summary.googleTop3Start : null);
    compare("rankings","Top 3 on the Google map",rank.summary.mapTop3Now,rank.summary.sinceStart?.mapTop3.start ?? (rank.summary.comparable ? rank.summary.mapTop3Start : null));
  }
  for (const picture of r.local?.grid?.pictures??[]) if (picture.before && sameLayout(picture.before,picture.now)) compare("mapGrid",`${picture.keyword}, map top 3`,picture.now.shareTop3,picture.before.shareTop3,false,"%");
  const m = r.marketShare;
  if (m) {
    compare("marketShare","Search visibility",m.overall.share,m.overall.was);
  }
  if (r.ai) for (const p of r.ai.platforms) compare("ai",`${p.label} answers naming you`,p.named.hits,p.namedBefore?.hits);
  if (!gone.has("ai")) for (const question of r.ai?.lost ?? []) drops.push({title:`No longer named: ${question.prompt}`,why:"AI answers can change between checks. The cause is not recorded.",whatWeDo:"We will check this question again and review the related page."});
  const items = r.next.items.slice(0,3);
  const priorities = Array.from({length:3},(_,i) => ({text:items[i]?.title ?? "The next priority has not been set yet.",date:"Date to be agreed"}));
  return {wins:wins.slice(0,3),drops,priorities};
}
export function resolvedCards(r: ClientReport): Required<ReportCards> {
  const auto = autoCards(r);
  return {wins:r.custom?.wins ?? auto.wins,drops:r.custom?.drops ?? auto.drops,priorities:r.custom?.priorities ?? auto.priorities};
}
