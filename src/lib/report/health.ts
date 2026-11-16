import type { DataState } from "./measurement.ts";
import {monthWindow} from './clientZone.ts';
import type { ClientReport } from './monthly.ts';
import { isHiddenGridNote } from './local.ts';
import { plainCopyWarning } from './readinessWords.ts';
/** `details`: the separate items behind a grouped message, each said once without the repeated prefix. */
export interface ReviewException {id:string;level:'review'|'invalid';message:string;action:string;source?:string;details?:string[]}
export interface ReportReadiness {state:'ready'|'needs-review'|'invalid';exceptions:ReviewException[];dataHealth:{source:string;state:string;reason:string}[]}
/** The source response, not the absence of rendered figures, determines connection health. */
export function analyticsSourceState(snapshot:Record<string,any>|null|undefined,o:{enabled:boolean;configured:boolean;error?:string}):{state:DataState;reason:string}{
 if(!o.enabled)return {state:'not-applicable',reason:"Google Analytics is excluded by this client's saved report source settings."};
 if(!o.configured)return {state:'disconnected',reason:'No Google Analytics property is connected for this client.'};
 if(o.error)return {state:'unread',reason:o.error};
 if(!snapshot)return {state:'unread',reason:'Google Analytics is configured, but no source response was available.'};
 if(snapshot.connected && snapshot.ga4)return {state:'measured',reason:`${snapshot.ga4.period.start} to ${snapshot.ga4.period.end}; ${snapshot.ga4.timeZone??'property time zone not recorded'}. Lead events: ${(snapshot.ga4.leadEvents??[]).join(', ')||'none configured'}.`};
 const reason=(snapshot.gaps??[]).join(' ')||snapshot.reason||snapshot.message;
 if(snapshot.connected)return {state:'insufficient-sample',reason:reason||'Google Analytics is connected, but stored days do not cover the requested reporting period.'};
 return {state:'disconnected',reason:reason||'The saved Google Analytics property is not authorized on the current Google connection.'};
}
/** Coherent missing data is disclosed; impossible comparisons and unsupported completed claims fail validation. */
export function reportReadiness(r:ClientReport, warnings:string[]=[]):ReportReadiness {
 const exceptions:ReviewException[]=[], add=(id:string,level:ReviewException['level'],message:string,action:string,details?:string[])=>{if(!exceptions.some(e=>e.id===id))exceptions.push({id,level,message,action,...(details&&details.length>1?{details}:{})});};
 const through=monthWindow(r.month,r.rankings?.zone).end; // the client's own month (FIX 21 item 1)
 for(const k of r.rankings?.keywords??[]){
  if(k.endAt>through || k.startAt!=null && (k.startAt>k.endAt||k.startAt>through))add('ranking-dates','invalid','A ranking comparison uses an impossible or future endpoint.','Rebuild with eligible stored checks.');
  for(const m of Object.values(k.measurements??{}))if(m.state==='measured'&&m.value==null)add('missing-measured-value','invalid','A measured result has no value.','Check the stored reading.');
 }
 const workLines=(r.workGroups??[]).flatMap(g=>g.items);
 if(workLines.some(w=>w.proven && (!w.proof?.source || !w.proof.at || w.proof.at!==w.doneOn)))add('unsupported-completed-work','invalid','A claimed evidence-based completion has no matching dated proof.','Reconcile the original completion evidence in the Work Plan.');
 if(r.work.total!==workLines.length)add('work-total','invalid','The completed work total does not match its visible source records.','Reconcile the Work Plan evidence.');
 // A line is in period when its report month (the one chosen, else its finish month) is this report's month. The finish day may fall in a later month (an October
 // press release that went live in November). The started-before-the-client-start rule still holds for the finish date unless the item has its own report month.
 if(workLines.some(w=>(w.reportMonth??w.doneOn.slice(0,7))!==r.month || !w.reportMonth && !(w.doneOn.length===7&&!w.proven) && r.startedOn && (w.doneOn.length===7 ? w.doneOn < r.startedOn.slice(0,7) : w.doneOn<r.startedOn)))add('work-dates','invalid','Completed work is outside the eligible period.','Review its original completion evidence.');
 const hiddenGrids=[...new Set(r.notes.filter(isHiddenGridNote))];
 if(hiddenGrids.length)add('map-grid-hidden','review',hiddenGrids.length===1?hiddenGrids[0]:`${hiddenGrids.length} map grids are hidden: ${hiddenGrids.map(n=>/^Map grid for "(.*)" hidden:/.exec(n)?.[1]).map(k=>`"${k}"`).join(', ')}. Check those scans.`,'Open the map scans for that search and look at both scans. The other grids stay in the report.',hiddenGrids);
 for(const n of r.notes.filter(n=>n.startsWith('Publication needs review:')))add('publication-state','review',n,'Reconcile submission, approval and verified publication dates in the release record.');
 for(const n of r.notes.filter(n=>n.startsWith('Completed-work evidence needs review:')))add('completed-evidence','review',n,'Record the original dated evidence and who performed this work; observed public changes are excluded.');
 const preparation=[...new Set(r.notes.filter(n=>n.startsWith('Work preparation needs review:')).map(n=>n.replace(/^Work preparation needs review:\s*/,'').replace(/^Work Plan reconciliation:\s*/,'').trim()).filter(Boolean))];if(preparation.length)add('next-plan','review',preparation.length===1?`Next month's work plan: ${preparation[0]}`:`Next month's work plan needs ${preparation.length} decisions.`,'Open Work Plan, assign the agency role and confirm proposed work or timing.',preparation);
 if(r.next.items.length<3 || r.next.items.slice(0,3).some(i=>i.planStatus==='proposed'||!i.owner||i.owner.startsWith('Unassigned')))add('next-plan','review','The next work plan contains proposals or unassigned work.','Assign the agency role and confirm any proposed work or timing in the Work Plan.');
 if(r.search?.queryRows?.some(q=>q.brandClass==='unclassified'))add('identity-classification','review','Some searches may name this business or a competitor.','Review the unclassified searches and save approved aliases or exclusions.');
 if(r.goals?.comparison?.verified===false)add('goal-measurement-basis','review',r.goals.comparison.reason,'Review the goal against the saved calculation version and measured searches; target values are unchanged.');
 if(warnings.length){const lines=[...new Set(warnings.map(plainCopyWarning))];add('owner-copy-conflict',warnings.some(w=>/edited numbers no longer match|edited label changes (?:a completed-work count into a search count|a map-scan count into a picture count)/.test(w))?'invalid':'review',lines.length===1?lines[0]:`${lines.length} edited lines need a look.`,'Check each edited line against the refreshed report, or remove the edit.',lines);}
 const health=(key:string,source:string,fallback:{state:string;reason:string})=>({source,...(r.dataStates?.[key]??fallback)});
 const dataHealth=[
  health('search','Search Console',{state:r.search?'measured':'disconnected',reason:r.search?`${r.search.period.start} to ${r.search.period.end}; ${r.search.timeZone??'source days'}`:r.gaps?.find(x=>/Search Console|search data/i.test(x))??'No eligible stored Search Console period.'}),
  health('analytics','Google Analytics',{state:r.analytics?'measured':'disconnected',reason:r.analytics?`${r.analytics.period.start} to ${r.analytics.period.end}; ${r.analytics.timeZone??'property time zone not recorded'}`:r.notes.find(x=>x.startsWith('Visits and leads from Google are not in this report:'))??r.gaps?.find(x=>/Analytics/i.test(x))??'No eligible stored Analytics period.'}),
  health('rankings','Rankings',{state:r.rankings?'measured':'not-checked-in-period',reason:r.rankings?'Each search shows its actual dates and reading status.':'No eligible ranking checks in this period.'}),
  health('ai','AI questions',{state:r.ai?'measured':'not-checked-in-period',reason:r.ai?'Stored readable answers; brand prompts excluded.':'No eligible stored AI answer sample.'}),
  health('gbpPerformance','Native Google profile actions',{state:r.gbp?.performance?.state??'disconnected',reason:r.gbp?.performance?.reason??(r.gbp?.performance?`${r.gbp.performance.period.start} to ${r.gbp.performance.period.end}; ${r.gbp.performance.timeZone??'source time zone not recorded'}`:'No authorized native profile source or dated native export is stored.')}),
  health('gbpAttribution','GA4 profile-link attribution',{state:r.gbp?.visitsStatus?.state??'disconnected',reason:r.gbp?.visitsStatus?.reason??'No profile-link attribution source is available; this does not establish zero profile traffic.'})
 ];
 return {state:exceptions.some(e=>e.level==='invalid')?'invalid':exceptions.length?'needs-review':'ready',exceptions,dataHealth};
}
