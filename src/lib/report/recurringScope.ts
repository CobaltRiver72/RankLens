import {packagePlan,type ClientPackage} from '../packages/model.ts';
import { buildWorkItem, type Clock } from '../work/model.ts';
import type { WorkItem } from '../work/types.ts';
export const WORK_SCOPE_VERSION='2026-11-06-monthly-scope-v3';
export interface ScopeProject {id:string;name:string;business?:{gbpPrimaryCategory?:string;gbpAdditionalCategories?:string[]};reportScope?:{off?:boolean;owner?:string;postingCadence?:string;exceptions?:string[]}}
export interface ScopeService {id:string;projectId:string;name:string;url?:string;keywords?:string[];core?:boolean;nameConfirmed?:boolean}
export interface ScopeContext {
  clientPackage?:ClientPackage;
  serviceGaps?:{serviceId:string;reason:string}[];
  /** Name retained for the saved owner-copy catalog. `approved` must be explicit; ordinary copy is only recorded. */
  approvedPriorities?:{id?:string;text:string;date?:string;dueOn?:string;owner?:string;approved?:boolean;source?:string}[];
}
const normalized=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const samePage=(a:string|undefined,b:string|undefined)=>{
  if(!a||!b)return false;
  const key=(raw:string)=>{try{const u=new URL(raw);return `${u.hostname.toLowerCase().replace(/^www\./,'')}${u.pathname.replace(/\/$/,'')}${u.search}`;}catch{return raw.trim();}};
  return key(a)===key(b);
};
const specificKinds=new Set(['faq','copy','service-page','new-page','headings','title-meta']);
const live=(w:WorkItem)=>['planned','doing'].includes(w.status);
/** Only internal plans. They cannot publish, claim work done, set a numerical goal or overwrite an older due date. */
export function recurringScopeCandidates(p:ScopeProject, month:string, services:readonly ScopeService[], work:readonly WorkItem[], clock:Clock, context:ScopeContext={}) {
  if(context.clientPackage){
    const pkg=context.clientPackage,plan=packagePlan(pkg,month,work);
    const puts=plan.drafts.filter(d=>!d.existingId).map(d=>({...buildWorkItem({projectId:p.id,kind:d.kind,title:d.line,subjectKind:'site',status:'planned',plannedFor:month,dedupeKey:d.dedupeKey,source:'client-package',createdBy:'report-policy',reason:`${pkg.packageName}: ${d.quantity} ${d.unit}`},`wi|package|${p.id}|${d.dedupeKey}`,clock),packageId:pkg.packageId,packageQuantity:d.quantity,packageUnit:d.unit,...(d.unit==='per week'?{cadence:'weekly'}:{}),owner:p.reportScope?.owner||'Unassigned agency role',planStatus:'proposed' as const,clientLine:d.line}));
    return {puts,reused:plan.drafts.flatMap(d=>d.existingId?[d.existingId]:[]),exceptions:plan.warnings.map((message,index)=>({id:`package:${p.id}:${index}`,message,action:'Review the client package in Client → Package.'}))};
  }
  if(p.reportScope?.off)return {puts:[] as WorkItem[],exceptions:[] as {id:string;message:string;action:string}[],reused:[] as string[]};
  const mine=work.filter(w=>w.projectId===p.id),own=services.filter(s=>s.projectId===p.id&&s.core&&s.nameConfirmed!==false);
  const exceptions:{id:string;message:string;action:string}[]=[],puts:WorkItem[]=[],reused:string[]=[];
  const owner=p.reportScope?.owner||'Unassigned agency role';
  const servicesText=own.map(s=>s.name).join(', ');
  const planned=mine.filter(w=>live(w)&&!!w.plannedFor&&w.plannedFor<=month);
  const authored=(context.approvedPriorities??[]).map((priority,index)=>({priority,index,service:own.find(s=>normalized(priority.text).includes(normalized(s.name)) || (s.url && priority.text.includes(s.url)))})).find(x=>x.service && /\b(add|improve|write|prepare|update|revise|answer|build|continue)\b/i.test(x.priority.text) && !/\b(test|broken|form|outage|troubleshoot)\b/i.test(x.priority.text));
  if(authored){
    const {priority,service,index}=authored;
    const sourceId=priority.id||`${month}:${index}`;
    const key=`scope:authored:${sourceId}`;
    const existing=mine.find(w=>live(w)&&specificKinds.has(w.kind)&&w.subjectKind==='page'&&samePage(w.subjectValue,service!.url)) || mine.find(w=>w.dedupeKey===key || (w.source==='report-draft-priority'&&samePage(w.subjectValue,service!.url)&&live(w)));
    if(existing)reused.push(existing.id);
    else {
      const row=buildWorkItem({projectId:p.id,kind:'service-page',title:priority.text,subjectKind:service!.url?'page':'site',subjectValue:service!.url,status:'planned',plannedFor:month,dedupeKey:key,source:'report-draft-priority',reason:'Carried from the saved report priority; no completion or agreed date is inferred.',createdBy:'report-policy',evidence:`report-priority:${p.id}:${sourceId}`},`wi|priority|${p.id}|${sourceId}`,clock);
      const due=priority.dueOn||(/^\d{4}-\d{2}-\d{2}$/.test(priority.date||'')?priority.date:undefined);
      puts.push({...row,owner:priority.owner||owner,planStatus:priority.approved===true?'approved':'recorded',targetService:service!.name,policyVersion:WORK_SCOPE_VERSION,clientLine:priority.text,...(due&&due.slice(0,7)===month?{dueOn:due}:{})});
    }
  }
  // An owner's client priority may be citations or another off-page task, not only a service-page edit.
  const nonRecurringSpecific=(w:WorkItem)=>!w.source?.startsWith('monthly-standard') && !['gmb-services','gmb-categories','gmb-hours','gmb-post'].includes(w.kind);
  const ownerSpecific=planned.find(w=>nonRecurringSpecific(w) && (context.approvedPriorities??[]).some(p=>normalized(p.text)===normalized(w.clientLine||w.title)))
    ?? planned.find(w=>nonRecurringSpecific(w)&&w.priority==='high'&&w.plannedFor===month);
  const existingSpecific=ownerSpecific ?? [...planned,...puts].find(w=>nonRecurringSpecific(w) && specificKinds.has(w.kind)&&w.subjectKind==='page'&&w.subjectValue);
  const gap=context.serviceGaps?.find(g=>own.some(s=>s.id===g.serviceId));
  const chosen=(gap&&own.find(s=>s.id===gap.serviceId))||own.find(s=>s.url&&s.keywords?.length)||own.find(s=>s.url)||own[0];
  const specs=[
    {slot:'listing',kind:'gmb-services',title:'Review your Google listing against the services you offer.',reason:`Keep the listing accurate for ${servicesText||'your confirmed services'}. Existing primary and additional categories stay unchanged until the owner decides.`,subjectKind:'site' as const,targetService:servicesText,cadence:'monthly',dueRule:'During the planned month, after review'},
    {slot:'posts',kind:'gmb-post',title:`Prepare Google listing posts about ${chosen?.name||'your confirmed services'}.`,reason:'Use real service information and customer questions. Publishing requires the normal approval.',subjectKind:chosen?.url?'page' as const:'site' as const,subjectValue:chosen?.url,targetService:chosen?.name,cadence:p.reportScope?.postingCadence||'weekly',dueRule:'Weekly during the planned month, after approval'},
    {slot:'client',kind:'service-page',title:`Prepare an improvement proposal for ${chosen?.name||'the next confirmed service'}.`,reason:gap?.reason||(chosen?.keywords?.length?`Use the saved target searches for ${chosen.name}: ${chosen.keywords.slice(0,3).join(', ')}.`:'Review the saved service page and available measurements before choosing an implementation.'),subjectKind:chosen?.url?'page' as const:'site' as const,subjectValue:chosen?.url,targetService:chosen?.name,cadence:'monthly',dueRule:'Agree scope and timing before implementation'},
  ];
  for(const spec of specs){
    if((spec.slot==='posts'||spec.slot==='client')&&!chosen)continue;
    if(p.reportScope?.exceptions?.includes(spec.slot))continue;
    if(spec.slot==='client'&&existingSpecific){reused.push(existingSpecific.id);continue;}
    const exact=mine.find(w=>w.dedupeKey===`scope:${month}:${spec.slot}` || (w.source==='monthly-standard-v3'&&w.plannedFor===month&&w.stepKey===spec.slot));
    const equivalent=exact||planned.find(w=>spec.slot==='listing'?['gmb-services','gmb-categories','gmb-hours'].includes(w.kind):spec.slot==='posts'?w.kind==='gmb-post':w.kind===spec.kind&&normalized(w.subjectValue||'')===normalized(spec.subjectValue||'')&&!!spec.subjectValue);
    if(equivalent){reused.push(equivalent.id);continue;}
    const {slot,...fields}=spec;
    const row=buildWorkItem({projectId:p.id,kind:spec.kind,title:spec.title,subjectKind:spec.subjectKind,subjectValue:spec.subjectValue,status:'planned',plannedFor:month,dedupeKey:`scope:${month}:${slot}`,source:'monthly-standard-v3',reason:spec.reason,createdBy:'report-policy',evidence:`${WORK_SCOPE_VERSION}; services:${own.map(s=>s.id).join(',')}`},`wi|scope|${p.id}|${month}|${slot}`,clock);
    puts.push({...row,...fields,owner,planStatus:'proposed',policyVersion:WORK_SCOPE_VERSION,stepKey:slot,clientLine:spec.title});
  }
  if(!own.length||owner==='Unassigned agency role'||puts.some(w=>w.planStatus==='proposed'))exceptions.push({id:`work-plan:${p.id}:${month}`,message:`Review the ${month} internal plan${!own.length?'; confirmed core services are missing':''}${owner==='Unassigned agency role'?'; assign an agency owner':''}. Proposed timing is not a client commitment.`,action:'Open Work Plan, assign ownership and approve or adjust the proposed work.'});
  return {puts,exceptions,reused};
}
