import type {ClientReport} from '../report/monthly.ts';
import {SECTION_IDS} from '../report/custom.ts';
import {packageAllows,packagePlan,type ClientPackage} from './model.ts';
/** Current contract controls presentation; saved owner plans and completed facts remain intact. */
export function packageReport(r:ClientReport):ClientReport {
 const p=r.clientPackage,n=r.nextClientPackage??p;
 if(p?.state!=='set'&&n?.state!=='set')return r;
 const terms=p?.state==='set'?p.effective:null;
 const allowed=terms?.reportSections??(terms?.reportType==='short'?['overview','onpageWork','baselineSetup','wins','honest','next']:null);
 const hidden=allowed?SECTION_IDS.filter(s=>s!=='honest'&&!allowed.includes(s)):[];
 const custom={order:[],hidden:[],blocks:[],notes:{},charts:{donut:true,bars:true},...r.custom};
 custom.hidden=[...new Set([...(custom.hidden??[]),...hidden])];
 custom.blocks=custom.blocks.filter(b=>(!allowed||allowed.includes(b.after)||b.after==='short')&&!(n?.state==='set'&&b.after==='next'&&/priorit|next|monthly plan|planned work/i.test(b.title)));
 custom.kpis=custom.kpis?.filter(k=>!allowed||allowed.includes(k.after)||k.after==='short');
 if(n?.state==='set'&&n.effective){
  const drafts=packagePlan(n,r.next.month).drafts;
  const phrases:Record<string,string>={cloudLinks:'cloud links',citations:'business listings',pressReleases:'press releases',gbpPostsPerWeek:'Google posts each week',technical:`${n.effective.technicalUnit??''} of schema and technical work`,contentPieces:'content pieces'};
  const groups=[['gbpPostsPerWeek'],['technical','contentPieces'],['cloudLinks','citations'],['pressReleases']];
  custom.priorities=groups.flatMap(keys=>{const selected=drafts.filter(d=>keys.includes(d.key));return selected.length?[{text:selected.map(d=>`${d.quantity} ${d.quantity===1?phrases[d.key].replace(/links\b/,'link').replace(/listings\b/,'listing').replace(/releases\b/,'release').replace(/posts\b/,'post').replace(/hours\b/,'hour').replace(/tasks\b/,'task').replace(/pieces\b/,'piece'):phrases[d.key]}`).join('; ')+'.',date:`In ${r.next.monthLabel}`}]:[];});
  for(const field of ['content','clientContent','draftContent'] as const)if(custom[field])custom[field]=Object.fromEntries(Object.entries(custom[field]!).filter(([id])=>!/^next\/div\.steps(?:\/|$)/.test(id)));
 }
 const filter=(w:{title:string;kind?:string})=>!w.kind||!n||packageAllows(w.kind,n as ClientPackage);
 return {...r,hidden:[...new Set([...(r.hidden??[]),...hidden])],custom,next:{...r.next,items:r.next.items.filter(filter),groups:r.next.groups?.map(g=>({...g,items:g.items.filter(filter)})).filter(g=>g.items.length)}};
}
