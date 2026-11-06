import { safeLine } from './evidence.ts';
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
  const child=(w:PriorityGroupWork):PriorityGroupChild=>({id:w.id,kind:w.kind,title:w.title,...(w.clientLine!==undefined?{clientLine:w.clientLine}:{}),displayTitle:safeLine(w.clientLine||w.title,'Work recorded in the plan.'),status:w.status as 'planned'|'doing',plannedFor:w.plannedFor!,...(w.dueOn!==undefined?{dueOn:w.dueOn}:{}),...(w.owner!==undefined?{owner:w.owner}:{}),...(w.planStatus!==undefined?{planStatus:w.planStatus}:{}),...(w.cadence!==undefined?{cadence:w.cadence}:{}),...(w.dueRule!==undefined?{dueRule:w.dueRule}:{})});
  return [
    {id:'google-profile',title:'Google listing and posts',items:profile.map(child)},
    {id:'website-technical',title:'Website technical work',items:site.map(child)},
    {id:'links-citations',title:'Cloud links and citations',items:links.map(child)},
  ];
}
/** Counts appear only in the original saved wording. Dates/status are displayed per real child. */
export function priorityGroupCards(groups:readonly NativePriorityGroup[]):PriorityCard[]{
  return groups.map(group=>{
    const dates=[...new Set(group.items.flatMap(item=>item.dueOn?[item.dueOn]:[]))];
    return {text:`${group.title}. ${group.items.map(item=>`${item.planStatus==='proposed'?'Proposed: ':''}${item.displayTitle} (${item.status}; ${item.owner||'Unassigned agency role'}; saved plan ${item.plannedFor}${item.dueOn?`; original due ${item.dueOn}`:''}${item.planStatus?`; ${item.planStatus} plan`:'; plan approval not recorded'}${item.cadence?`; ${item.cadence}`:''})`).join(' ')}`,date:dates.length?`Original due dates: ${dates.join(', ')}`:'No agreed due dates recorded'};
  });
}
