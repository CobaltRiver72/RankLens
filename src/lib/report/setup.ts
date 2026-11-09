import { CALCULATION_VERSION } from './measurement.ts';
import type { ClientReport } from './monthly.ts';
import { gridSchedule } from '../grid/schedule.ts';
import { normalizeIdentity } from '../identity/classifier.ts';
import type { ReportLocalInput } from './local.ts';
/** Current configuration and period-specific results, never a claim that configuration happened this month. */
export function buildSetupInventory(p:any,tables:Record<string,any[]>,r:ClientReport,local?:ReportLocalInput):NonNullable<ClientReport['setup']>{
 const keywords=(tables.trackedKeyword??[]).filter(k=>k.projectId===p.id && k.status!=='retired' && k.track!==false);
 const core=(tables.servicePage??[]).filter(s=>s.projectId===p.id && s.core===true);
 const services=core.map(s=>{
  const accepted=new Set([s.mainKeyword,...(s.keywords??[])].filter(Boolean).map(normalizeIdentity));
  const rows=(r.rankings?.keywords??[]).filter(k=>accepted.has(normalizeIdentity(k.keyword)));
  const measured=rows.filter(k=>k.computerRead!==false||k.mapRead!==false);
  const best=[...measured].sort((a,b)=>(a.google.end??999)-(b.google.end??999))[0];
  return {name:s.name,url:s.url,queries:[...accepted],state:best?'Measured; best of the saved service searches':'Not checked in this period',...(best?{query:best.keyword,date:best.dates?.after??undefined}:{})};
 });
 const scans=(local?.grid??[]).filter(s=>s.status==='done' && new Date(s.finishedAt??s.startedAt).toISOString().slice(0,7)===r.month);
 const cohort=JSON.stringify({version:CALCULATION_VERSION,services:core.map(s=>({id:s.id,keywords:[...(s.keywords??[])].sort()})).sort((a,b)=>a.id.localeCompare(b.id)),keywords:keywords.map(k=>k.query).sort(),settings:p.reportSettings??null});
 return {asOf:r.builtOn??'',baselineOn:null,keywords:keywords.length,scheduledGrids:gridSchedule(p.mapGrid).length,completedScans:scans.length,prompts:(p.aiPrompts??[]).filter((q:any)=>q.on!==false).length,answers:r.ai?.runs??0,services,version:CALCULATION_VERSION,cohort};
}
