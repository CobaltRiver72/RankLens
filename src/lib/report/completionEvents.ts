/** Durable saved actions become evidence; the current position of a switch is not a dated action. */
import type { WorkItem } from '../work/types.ts';
export const COMPLETION_VERSION = '2026-11-06-completion-v1';
export interface CompletionEvent {
  id: string; projectId: string; action: string; at: number; source: 'activity' | 'stored-result' | 'baseline' | 'recorded-external';
  actor: string; ownership: 'agency' | 'unknown' | 'client' | 'third-party';
  stage: 'configuration' | 'first-result' | 'research' | 'monitoring' | 'implementation' | 'publication';
  line: string; evidence: string; url?: string; subjectKind?: WorkItem['subjectKind']; subjectValue?: string; targetService?: string;
  workItemId?: string; count?: number; completedOn?: string; targets?: string[]; originalEventIds?: string[];
}
export interface ActivityLike { uid?: string; at: number; n?: number; actor?: string; table: string; key?: string; projectId?: string; before?: Record<string, any> | null; after?: Record<string, any> | null }
const changed=(a:unknown,b:unknown)=>JSON.stringify(a??null)!==JSON.stringify(b??null);
const config:Record<string,string>={rankSchedule:'Google search checks',mapsSchedule:'Google map checks',mapGrid:'map-grid checks',gbpTracking:'Google listing monitoring',aiTracking:'AI answer checks',aiPrompts:'AI customer questions',aiAliases:'approved business names'};
/** Only changes that were actually saved, with the activity log's original event time/id. No gate approval is execution proof. */
export function completionsFromActivity(projectId:string, entries:readonly ActivityLike[]):CompletionEvent[] {
  const out:CompletionEvent[]=[];
  for(const e of entries){
    if(e.projectId!==projectId || !e.after || !Number.isFinite(e.at) || e.at<=0 || !e.actor)continue;
    const before=e.before??{}, after=e.after;
    const base={projectId,at:e.at,source:'activity' as const,actor:e.actor,ownership:'agency' as const,evidence:`activity:${e.uid??`${e.at}:${e.n??0}:${e.table}:${e.key??''}`}`};
    const emit=(action:string,line:string,extra:Partial<CompletionEvent>={})=>out.push({...base,id:`${base.evidence}:${action}`,action,stage:'configuration',line,...extra});
    if(e.table==='project'){
      for(const [field,label] of Object.entries(config)){
        if(!changed(before[field],after[field]) || after[field]==null)continue;
        const value=after[field];
        if(field==='aiPrompts' && !Array.isArray(value))continue;
        if(field==='aiPrompts' && !value.length)continue;
        // Saved disabling and cadence changes are recorded accurately, never described as a completed scan.
        if(typeof value==='object' && value.on===false)emit(field,`Updated the saved ${label} settings; automatic checks are off.`);
        else emit(field,field==='aiPrompts'?`Saved ${value.length} AI customer questions for monitoring.`:`Configured ${label}. This records setup, not a completed check.`);
      }
    }
    if(e.table==='trackedKeyword' && after.status==='active' && (before.status!=='active' || !e.before))emit('keyword-tracking','Added a selected search to the tracking roster.',{subjectKind:'keyword',subjectValue:after.query,count:1});
    if(e.table==='servicePage' && after.nameConfirmed===true && (before.nameConfirmed!==true || changed(before.keywords,after.keywords)))emit('service-research',after.keywords?.length?`Saved the confirmed service and keyword plan for ${after.name}.`:`Saved confirmed service details for ${after.name}.`,{stage:'research',subjectKind:after.url?'page':'site',subjectValue:after.url,targetService:after.name,url:after.url});
  }
  return out;
}
/** Concise configuration/monitoring summaries keep all event ids, never count every scan as a new setup deliverable. */
export function groupedCompletions(events:readonly CompletionEvent[], timeZone='America/Los_Angeles'):(CompletionEvent & {eventIds:string[]})[]{
  const day=(at:number)=>new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(at));
  const unique=[...new Map(events.map(e=>[`${e.projectId}|${e.id}`,e])).values()];
  const groups=new Map<string,CompletionEvent[]>();
  for(const e of unique){
    const group=(['monitoring','configuration'].includes(e.stage)||e.action==='keyword-filed')?`${e.projectId}|${(e.completedOn??day(e.at)).slice(0,7)}|${e.stage}|${['keyword-tracking','keyword-filed'].includes(e.action)?e.action:e.stage}`:`${e.projectId}|${e.id}`;
    groups.set(group,[...(groups.get(group)??[]),e]);
  }
  return [...groups.entries()].map(([id,es])=>{
    es.sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id));const last=es[es.length-1];
    const line=es.length===1?last.line:last.stage==='monitoring'?`Stored completed monitoring results from ${es.length} tracking sources during the month.`:last.action==='keyword-tracking'?`Added ${es.length} selected searches to the tracking roster.`:last.action==='keyword-filed'?`Filed ${es.length} selected searches in the saved keyword roster. Filing is separate from tracking.`:'Updated saved tracking settings during the month. Setup is separate from receiving results.';
    return {...last,id,line,completedOn:last.completedOn??day(last.at),eventIds:[...new Set(es.flatMap(e=>e.originalEventIds??[e.id]))].sort(),targets:[...new Set(es.flatMap(e=>e.targets??(e.subjectValue?[e.subjectValue]:[])))],count:es.length};
  });
}

/** Idempotent historical backfill from records with a purpose-specific original timestamp and recorded actor. */
export function completionsFromSavedRows(p:{id:string;onboarding?:{profile?:{id?:string;name?:string;at?:number;by?:string}}}, tables:{trackedKeyword?:readonly {id:string;projectId:string;query:string;addedAt:number;createdBy?:string}[]}):CompletionEvent[]{
  const out:CompletionEvent[]=[];
  const profile=p.onboarding?.profile;
  if(profile?.at&&profile.by)out.push({id:`profile-applied:${profile.id}:${profile.at}`,projectId:p.id,action:'profile-applied',at:profile.at,source:'activity',actor:profile.by,ownership:'agency',stage:'configuration',line:`Applied the saved ${profile.name||profile.id||'monitoring'} setup profile. Results are recorded separately.`,evidence:`project:${p.id}:onboarding.profile:${profile.at}`});
  for(const k of tables.trackedKeyword??[]){
    if(k.projectId!==p.id||!k.addedAt||!k.createdBy)continue;
    out.push({id:`roster-filed:${k.id}:${k.addedAt}`,projectId:p.id,action:'keyword-filed',at:k.addedAt,source:'activity',actor:k.createdBy,ownership:'agency',stage:'research',line:'Filed a selected search in the saved keyword roster. Filing alone does not mean tracking was enabled.',evidence:`trackedKeyword:${k.id}:addedAt`,subjectKind:'keyword',subjectValue:k.query,count:1});
  }
  return out;
}
