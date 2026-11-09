import type {ClientReport} from '../report/monthly.ts';
import {SECTION_IDS} from '../report/custom.ts';
import {packageAllows} from './model.ts';
/** A presentation projection; owner edits and native work stay in their original records. */
export function packageReport(r:ClientReport):ClientReport {
 const p=r.clientPackage;if(p?.state!=='set'||!p.effective)return r;
 const terms=p.effective;
 const allowed=terms.reportSections??(terms.reportType==='short'?['overview','onpageWork','baselineSetup','wins','honest','next']:null);
 const hidden=allowed?SECTION_IDS.filter(s=>!allowed.includes(s)):[];
 const custom=r.custom?{...r.custom,hidden:[...new Set([...(r.custom.hidden??[]),...hidden])],blocks:(r.custom.blocks??[]).filter(b=>!allowed||allowed.includes(b.after)||b.after==='short'),kpis:(r.custom.kpis??[]).filter(k=>!allowed||allowed.includes(k.after)||k.after==='short')}:r.custom;
 const filter=(w:{kind?:string})=>!w.kind||packageAllows(w.kind,p);
 return {...r,hidden:[...new Set([...(r.hidden??[]),...hidden])],custom,next:{...r.next,items:r.next.items.filter(filter),groups:r.next.groups?.map(g=>({...g,items:g.items.filter(filter)})).filter(g=>g.items.length),backlog:r.next.backlog?.filter(filter)}};
}
