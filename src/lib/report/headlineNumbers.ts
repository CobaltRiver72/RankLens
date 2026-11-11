import type { ClientReport } from "./monthly.ts";
/** Refresh the recognized numeric claims without throwing away the editor's prose. */
export function syncHeadlineNumbers(lines: string[], r: ClientReport): string[] {
  const s = r.rankings?.summary;
  const clicks = r.search?.totals.clicks.toLocaleString("en-US");
  const impressions = r.search?.totals.impressions.toLocaleString("en-US");
  const aiHits = r.ai?.platforms.reduce((n,p)=>n+p.named.hits,0);
  const aiOf = r.ai?.platforms.reduce((n,p)=>n+p.named.of,0);
  const refreshed = lines.map(line => line
    .replace(/\b[\d,]+( people clicked through to your site from Google)/gi, (all,end)=>clicks == null ? all : clicks+end)
    .replace(/(You appeared in Google )[\d,]+( times)/gi, (all,start,end)=>impressions == null ? all : start+impressions+end)
    .replace(/(they named [^.]*? in )\d+( of )\d+( answers this month)/gi, (all,start,of,end)=>aiHits == null ? all : start+aiHits+of+aiOf+end));
  if (!s) return refreshed;
  return refreshed.map(line => {
    if (/page 1/i.test(line) && s.sinceStart) line = line.replace(/\(\d+( at the start)\)/gi, `(${s.sinceStart.page1.start}$1)`);
    if (/map's top 3/i.test(line) && s.sinceStart) line = line.replace(/(map's top 3 \(\d+ searches, )\d+( at the start\))/gi, `$1${s.sinceStart.mapTop3.start}$2`);
    line=line
    .replace(/\b\d+( of (?:the )?)\d+( searches we track are(?: now)? on page 1)/gi, `${s.googlePage1Now}$1${s.tracked}$2`)
    .replace(/\b\d+( of (?:the )?)\d+( (?:tracked )?searches[^.]*?page 1)/gi, `${s.googlePage1Now}$1${s.tracked}$2`)
    .replace(/(map's top 3 \()\d+( searches)/gi, `$1${s.mapTop3Now}$2`)
    .replace(/(top 3 on )\d+( of the searches we track)/gi, `$1${s.mapTop3Now}$2`)
    .replace(/(top 3 on (?:the )?Google map[^.]*?\b)\d+( searches)/gi, `$1${s.mapTop3Now}$2`);
    return explainRankingCoverage(line,s);

  });
}
export function headlineNumberWarnings(r: ClientReport): string[] {
  if (!r.builtHeadline) return [];
  const synced = syncHeadlineNumbers(r.headline,r);
  return r.headline.flatMap((line,i) => {
    const s=r.rankings?.summary,mixed=!!s&&s.comparable>0&&s.comparable<s.tracked&&/page 1 of Google(?: \((?:phone|computer)\))?, against \d+ of \d+ at the start of the month/.test(line);
    return [...(line===synced[i]?[]:[`Headline line ${i+1} has stale ranking numbers. Current page 1: ${s?.googlePage1Now} of ${s?.tracked}; map top 3: ${s?.mapTop3Now}. Use edit_report_draft resyncNumbers:true or revise it.`]),...(mixed?[`Headline line ${i+1} compares the full current roster with a smaller earlier sample. Keep the current count separate from the matched comparison.`]:[])];
  });
}

/** A missing check is not a ranking position. Preserve the full roster and say how much was read. */
export function explainRankingCoverage(line:string,s:NonNullable<ClientReport['rankings']>['summary']):string {
 if (!s.googleMissing || s.googleChecked == null) return line;
 const phrase=/\b\d+\s+of\s+(?:the\s+)?\d+\s+(?:tracked\s+)?searches(?: we track)?\s+(?:are(?: now)? |were )?on page 1(?: of Google(?: \((?:phone|computer)\))?)?/i;
 return line.replace(phrase,()=>s.googleChecked===0?`No usable Google ranking readings were saved for the ${s.tracked} tracked searches`:`${s.googlePage1Now} of the ${s.tracked} tracked searches were found on page 1 among ${s.googleChecked} checked; ${s.googleMissing} had no usable reading`);
}
