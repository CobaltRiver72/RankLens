import type { ClientReport } from './monthly.ts';
/** Old saved reports may carry desktop ranks. Never relabel those as phone ranks. */
export function phoneReport(r:ClientReport):ClientReport {
  let ranks=r.rankings;
  if (!ranks) return r;
  if (r.startedOn && r.startedOn.slice(0,7)>r.month && ranks.summary.sinceStart) {
    ranks={...ranks,summary:{...ranks.summary,sinceStart:undefined}};
    r={...r,rankings:ranks};
  }
  if (ranks.primaryDevice==='mobile') return r;
  const keywords=ranks.keywords.filter(k=>!!k.phone).map(k=>({...k,google:{...k.phone!}}));
  if (!keywords.length) return {...r,rankings:null};
  const top=(n:number|null)=>n!=null&&n<=3, page=(n:number|null)=>n!=null&&n<=10;
  const compared=keywords.filter(k=>k.comparable),since=keywords.filter(k=>k.since?.checked && (!r.startedOn || r.startedOn.slice(0,7)<=r.month));
  return {...r,rankings:{...ranks,primaryDevice:'mobile',keywords,summary:{...ranks.summary,tracked:keywords.length,comparable:compared.length,googlePage1Now:keywords.filter(k=>page(k.google.end)).length,googleTop3Now:keywords.filter(k=>top(k.google.end)).length,googlePage1Start:compared.filter(k=>page(k.google.start)).length,googleTop3Start:compared.filter(k=>top(k.google.start)).length,mapTop3Now:keywords.filter(k=>top(k.map.end)).length,mapTop3Start:compared.filter(k=>top(k.map.start)).length,...(since.length?{sinceStart:{checked:since.length,page1:{start:since.filter(k=>page(k.since!.phone)).length,now:since.filter(k=>page(k.google.end)).length},top3:{start:since.filter(k=>top(k.since!.phone)).length,now:since.filter(k=>top(k.google.end)).length},mapTop3:{start:since.filter(k=>top(k.since!.map)).length,now:since.filter(k=>top(k.map.end)).length}}}:{sinceStart:undefined})}}};
}
