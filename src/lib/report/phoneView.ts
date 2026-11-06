import type { ClientReport } from './monthly.ts';
/** Old saved reports may carry desktop ranks. Never relabel those as phone ranks. */
export function phoneReport(r:ClientReport):ClientReport {
  let ranks=r.rankings;
  if (!ranks) return r;
  if(r.custom?.settings?.device && r.custom.settings.device!=="mobile")return r;
  if (r.startedOn && r.startedOn.slice(0,7)>r.month && ranks.summary.sinceStart) {
    ranks={...ranks,summary:{...ranks.summary,sinceStart:undefined}};
    r={...r,rankings:ranks};
  }
  if (ranks.primaryDevice==='mobile') return r;
  const keywords=ranks.keywords.filter(k=>!!k.phone).map(k=>{
    const phoneDay=k.checkedOn?.phone,at=phoneDay?Date.parse(phoneDay+'T12:00:00Z'):undefined;
    return {...k,google:{...k.phone!},comparable:false,googleComparable:false,since:undefined,startAt:null,dates:{before:null,after:phoneDay??null},measurements:{google:{state:k.phone!.end==null?'checked-not-found' as const:'measured' as const,value:k.phone!.end,at},map:k.measurements?.map??{state:k.mapRead===false?'not-checked-in-period' as const:k.map.end==null?'checked-not-found' as const:'measured' as const,value:k.map.end}}};
  });
  if (!keywords.length) return {...r,rankings:null};
  const top=(n:number|null)=>n!=null&&n<=3, page=(n:number|null)=>n!=null&&n<=10;
  const mapCmp=keywords.filter(k=>k.mapComparable);
  return {...r,rankings:{...ranks,primaryDevice:'mobile',keywords,summary:{...ranks.summary,tracked:keywords.length,comparable:0,googlePage1Now:keywords.filter(k=>page(k.google.end)).length,googleTop3Now:keywords.filter(k=>top(k.google.end)).length,googlePage1Start:0,googleTop3Start:0,googlePage1ComparableNow:0,googleTop3ComparableNow:0,mapTop3Now:keywords.filter(k=>top(k.map.end)).length,mapComparable:mapCmp.length,mapTop3Start:mapCmp.filter(k=>top(k.map.start)).length,mapTop3ComparableNow:mapCmp.filter(k=>top(k.map.end)).length,sinceStart:undefined}}};
}
