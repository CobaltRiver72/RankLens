import type { ClientReport } from './monthly.ts';
import {syncHeadlineNumbers} from './headlineNumbers.ts';
/** Old saved reports may carry desktop ranks. Never relabel those as phone ranks. */
export function phoneReport(r:ClientReport):ClientReport {
  let ranks=r.rankings;
  if (!ranks) return r;
  if(r.custom?.settings?.device && r.custom.settings.device!=="mobile")return {...r,headline:syncHeadlineNumbers(r.headline,r)};
  // FIX 21 item 4: a report whose own choices name the computer (selection.rankings.devices) is not converted back to phone rows
  if(r.custom?.selection?.rankings?.devices?.includes("desktop"))return {...r,headline:syncHeadlineNumbers(r.headline,r)};
  if (r.startedOn && r.startedOn.slice(0,7)>r.month && ranks.summary.sinceStart) {
    ranks={...ranks,summary:{...ranks.summary,sinceStart:undefined}};
    r={...r,rankings:ranks};
  }
  if (ranks.primaryDevice==='mobile') return {...r,headline:syncHeadlineNumbers(r.headline,r)};
  const toPhone=(rows:typeof ranks.keywords)=>rows.filter(k=>!!k.phone && (!k.phoneMeasurement || ["measured","checked-not-found"].includes(k.phoneMeasurement.state))).map(k=>{
    const phoneDay=k.checkedOn?.phone,at=phoneDay?Date.parse(phoneDay+'T12:00:00Z'):undefined;
    return {...k,google:{...k.phone!},comparable:false,googleComparable:false,since:undefined,startAt:null,dates:{before:null,after:phoneDay??null},measurements:{google:k.phoneMeasurement??{state:k.phone!.end==null?'checked-not-found' as const:'measured' as const,value:k.phone!.end,at},map:k.measurements?.map??{state:k.mapRead===false?'not-checked-in-period' as const:k.map.end==null?'checked-not-found' as const:'measured' as const,value:k.map.end}}};
  });
  const keywords=toPhone(ranks.keywords);
  const cohort=toPhone(ranks.cohortKeywords??ranks.keywords);
  if (!cohort.length) return {...r,rankings:null};
  const top=(n:number|null)=>n!=null&&n<=3, page=(n:number|null)=>n!=null&&n<=10;
  const mapCmp=cohort.filter(k=>k.mapComparable);
  const phoneSummary=!ranks.cohortKeywords ? ranks.summary.phone : undefined;
  const rosterTracked=ranks.summary.googleChecked===undefined ? (phoneSummary?.tracked??cohort.length) : ranks.summary.tracked;
  const converted={...r,rankings:{...ranks,primaryDevice:'mobile' as const,keywords,cohortKeywords:cohort,summary:{...ranks.summary,tracked:rosterTracked,...(ranks.summary.googleChecked===undefined?{}:{googleChecked:cohort.length,googleMissing:Math.max(0,rosterTracked-cohort.length)}),comparable:0,googlePage1Now:phoneSummary?.page1Now??cohort.filter(k=>page(k.google.end)).length,googleTop3Now:phoneSummary?.top3Now??cohort.filter(k=>top(k.google.end)).length,googlePage1Start:0,googleTop3Start:0,googlePage1ComparableNow:0,googleTop3ComparableNow:0,mapTop3Now:cohort.filter(k=>top(k.map.end)).length,mapComparable:mapCmp.length,mapTop3Start:mapCmp.filter(k=>top(k.map.start)).length,mapTop3ComparableNow:mapCmp.filter(k=>top(k.map.end)).length,sinceStart:undefined}}};
  return {...converted,headline:syncHeadlineNumbers(converted.headline,converted)};
}
