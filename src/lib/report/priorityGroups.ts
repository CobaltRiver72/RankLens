import { safeLine } from './evidence.ts';
import { kindNextLine } from '../work/kindLines.ts';
import type { PriorityCard } from './custom.ts';
export interface PriorityGroupWork {
  id:string;projectId?:string;kind:string;title:string;clientLine?:string;status:string;plannedFor?:string;dueOn?:string;owner?:string;planStatus?:string;cadence?:string;dueRule?:string;
  active?:boolean;archivedAt?:unknown;deletedAt?:unknown;trashedAt?:unknown;
}
export interface PriorityGroupChild {
  id:string;kind:string;title:string;clientLine?:string;displayTitle:string;status:'planned'|'doing';plannedFor:string;dueOn?:string;owner?:string;planStatus?:string;cadence?:string;dueRule?:string;
}
export interface NativePriorityGroup {id:'google-profile'|'website-technical'|'links-citations';title:string;items:PriorityGroupChild[]}
const listing=new Set(['gmb-categories','gmb-services','gmb-hours']);
const technical=new Set(['schema','schema-sameas','technical','technical-seo','canonical','indexing','sitemap','speed','redirect']);
const citations=new Set(['citation','citations','citations-campaign','local-citations']);
const combinedCloud=(w:PriorityGroupWork)=>citations.has(w.kind)&&/\b[1-9]\d*\s+(?:new\s+)?cloud[- ]links?\b/i.test(`${w.title} ${w.clientLine??''}`);
/** Group only a complete saved plan. Never creates tasks, targets, dates, ownership or approval. */
export function nativePriorityGroups(clientId:string,throughMonth:string,work:readonly PriorityGroupWork[]):NativePriorityGroup[]|undefined {
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(throughMonth))return;
  const seen=new Set<string>();
  const eligible=work.filter(w=>w.projectId===clientId && !!w.id && !seen.has(w.id) && (seen.add(w.id),true) && (w.status==='planned'||w.status==='doing') && w.active!==false && !w.archivedAt && !w.deletedAt && !w.trashedAt && /^\d{4}-(0[1-9]|1[0-2])$/.test(w.plannedFor??'') && (w.plannedFor??'')<=throughMonth);
  const profile=eligible.filter(w=>listing.has(w.kind)||w.kind==='gmb-post');
  const site=eligible.filter(w=>technical.has(w.kind));
  const links=eligible.filter(w=>w.kind==='cloud-links'||citations.has(w.kind));
  // Requiring both saved subthemes preserves older/sparse plans and avoids inventing missing work.
  if(!profile.some(w=>listing.has(w.kind))||!profile.some(w=>w.kind==='gmb-post')||!site.length||!links.some(w=>w.kind==='cloud-links'||combinedCloud(w))||!links.some(w=>citations.has(w.kind)))return;
  const child=(w:PriorityGroupWork):PriorityGroupChild=>({id:w.id,kind:w.kind,title:w.title,...(w.clientLine!==undefined?{clientLine:w.clientLine}:{}),displayTitle:safeLine(w.clientLine||kindNextLine(w.kind)||'Work recorded in the plan.','Work recorded in the plan.'),status:w.status as 'planned'|'doing',plannedFor:w.plannedFor!,...(w.dueOn!==undefined?{dueOn:w.dueOn}:{}),...(w.owner!==undefined?{owner:w.owner}:{}),...(w.planStatus!==undefined?{planStatus:w.planStatus}:{}),...(w.cadence!==undefined?{cadence:w.cadence}:{}),...(w.dueRule!==undefined?{dueRule:w.dueRule}:{})});
  return [
    {id:'google-profile',title:'Google listing and posts',items:profile.map(child)},
    {id:'website-technical',title:'Website technical work',items:site.map(child)},
    {id:'links-citations',title:'Cloud links and citations',items:links.map(child)},
  ];
}
/** Current-month client copy only; all child provenance and original dates remain in the model. */
export function priorityGroupCards(groups:readonly NativePriorityGroup[],month?:string):PriorityCard[]|undefined{
  const target=month??groups.flatMap(g=>g.items.map(item=>item.plannedFor)).sort().slice(-1)[0];
  if(!target||!/^\d{4}-(0[1-9]|1[0-2])$/.test(target)||groups.length!==3)return;
  const current=groups.map(group=>({...group,items:group.items.filter(item=>item.plannedFor===target&&(item.status==='planned'||item.status==='doing'))}));
  const profile=current.find(g=>g.id==='google-profile')?.items??[],site=current.find(g=>g.id==='website-technical')?.items??[],links=current.find(g=>g.id==='links-citations')?.items??[];
  if(!profile.some(w=>listing.has(w.kind))||!profile.some(w=>w.kind==='gmb-post')||!site.length||!links.some(w=>w.kind==='cloud-links'||combinedCloud(w))||!links.some(w=>citations.has(w.kind)))return;
  const label=new Date(target+'-01T00:00:00Z').toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'});
  return current.map(group=>{
    const seen=new Set<string>();
    const lines=group.items.flatMap(item=>{
      const words=item.displayTitle.trim(),weekly=item.cadence==='weekly'&&!/\b(?:weekly|each week|every week)\b/i.test(words)?'Weekly updates: ':'';
      const qualifier='';
      const line=qualifier+weekly+words,key=line.toLocaleLowerCase().replace(/\s+/g,' ');
      if(seen.has(key))return[];seen.add(key);return /[.!?]$/.test(line)?[line]:[line+'.'];
    });
    return {text:`${group.title}. ${lines.join(' ')}`,date:`In ${label}`};
  });
}

export interface PriorityBacklogRow {id:string;title:string;kind?:string;status:string;plannedFor?:string;dueOn?:string}
interface PriorityPlan {month:string;groups?:NativePriorityGroup[];items:readonly {id?:string;title:string;kind?:string;status?:string;plannedFor?:string;dueOn?:string}[];backlog?:readonly PriorityBacklogRow[]}
/** Older work stays visible even when a cached report previously selected it as a primary card. */
export function groupedPriorityBacklog(plan:PriorityPlan):PriorityBacklogRow[]{
  if(!plan.groups||!priorityGroupCards(plan.groups,plan.month))return [...(plan.backlog??[])];
  const rows=new Map((plan.backlog??[]).map(row=>[row.id,{...row}]));
  const candidates=[...plan.items,...plan.groups.flatMap(g=>g.items.map(item=>({...item,title:item.displayTitle})))];
  for(const item of candidates)if(item.id&&item.plannedFor&&item.plannedFor<plan.month&&(item.status==='planned'||item.status==='doing')&&!rows.has(item.id))rows.set(item.id,{id:item.id,title:item.title,...(item.kind?{kind:item.kind}:{}),status:item.status,plannedFor:item.plannedFor,...(item.dueOn?{dueOn:item.dueOn}:{})});
  return [...rows.values()];
}
