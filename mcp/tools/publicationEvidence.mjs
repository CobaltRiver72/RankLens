import {registerCheckedPublicationLogoTool} from './checkedPublicationLogo.mjs';
// Explicit, preview-first historical attestations. No network requests or workflow transitions.
import { z } from 'zod';
import { dedupeKey, normalizeSyndicationUrl } from '../../src/lib/pr/syndication.ts';
import { syndicationId, uncheckedRow } from '../../src/lib/pr/syndicationRows.ts';
import { validPublicationDay } from '../../src/lib/pr/publicationEvidence.ts';
import { CLAUDE, clock, writeTables } from '../vaultWrite.mjs';
import { PROJECT, DAY, MONTH, guarded, json, resolveProject, projectRef, writeReport } from '../toolkit.mjs';

const ownerDay = now => new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
const notFuture = (date, now) => validPublicationDay(date) && date <= ownerDay(now);
export function publicationOps(t, projectId, input, now) {
  const release=(t.prRelease||[]).find(r=>r.id===input.releaseId && r.projectId===projectId);
  if(!release) throw Error('Release does not belong to this client.');
  if(input.expectedReleaseMonth && release.month!==input.expectedReleaseMonth) throw Error('Stored release month differs; reconcile before attaching evidence.');
  if(input.campaignMonth && !/^\d{4}-(0[1-9]|1[0-2])$/.test(input.campaignMonth)) throw Error('A real owner-attested campaign month is required.');
  if(!notFuture(input.recordedOn,now) || input.publishedOn && !notFuture(input.publishedOn,now)) throw Error('Invalid publication or evidence date.');
  if(input.publishedOn && input.publishedOn>input.recordedOn) throw Error('Publication cannot postdate the owner confirmation.');
  const ev={status:'published',evidenceType:'owner-confirmed',recordedOn:input.recordedOn,...(input.campaignMonth?{campaignMonth:input.campaignMonth}:{}),...(input.publishedOn?{publishedOn:input.publishedOn}:{}),note:input.evidence,...(input.publicHeadline?{publicHeadline:input.publicHeadline}:{}),...(input.indexing?.length?{indexing:input.indexing.map(channel=>({channel,status:'indexed',evidenceType:'owner-confirmed'}))}: {})};
  if(release.publicationEvidence && JSON.stringify(release.publicationEvidence)!==JSON.stringify(ev)) throw Error('Existing publication evidence differs; review it before changing it.');
  const placementEv={...ev}; delete placementEv.indexing; delete placementEv.publishedOn; delete placementEv.campaignMonth;
  const ops=[];
  if(!release.publicationEvidence) ops.push({op:'put',table:'prRelease',row:{...release,publicationEvidence:ev,updatedAt:now,updatedBy:CLAUDE}});
  const existing=(t.syndication||[]).filter(r=>r.projectId===projectId && r.prReleaseId===release.id);
  const seen=new Set();
  for(const p of input.placements) {
    const url=normalizeSyndicationUrl(p.url); if(!url || !/^https?:\/\//i.test(p.url) || !p.outlet.trim()) throw Error('Each placement requires a public HTTP URL and outlet name.');
    if(p.publishedOn && (!notFuture(p.publishedOn,now) || p.publishedOn>input.recordedOn)) throw Error('Invalid or future individual placement date.');
    const key=dedupeKey(url); if(seen.has(key)) continue; seen.add(key);
    const old=existing.find(r=>dedupeKey(r.url)===key);
    if(old?.publicationEvidence && (old.outletName!==p.outlet || (p.publishedOn && old.publicationDate!==p.publishedOn) || JSON.stringify(old.publicationEvidence)!==JSON.stringify(placementEv))) throw Error('Existing placement evidence differs; review it before changing it.');
    if(old?.publicationEvidence) continue;
    const base=old || uncheckedRow(url,{projectId,prReleaseId:release.id,actor:CLAUDE,now});
    ops.push({op:'put',table:'syndication',row:{...base,outletName:p.outlet,publicationStatus:'published',...(p.publishedOn?{publicationDate:p.publishedOn}:{}),publicationEvidence:placementEv,updatedAt:now,updatedBy:CLAUDE}});
  }
  return ops;
}
export function indexObservationOps(t, projectId, input, now) {
  const release=(t.prRelease||[]).find(r=>r.id===input.releaseId && r.projectId===projectId);
  if(!release?.publicationEvidence || release.publicationEvidence.status!=="published") throw Error("Publication must be recorded before indexing observations.");
  if(input.observedOn && !notFuture(input.observedOn,now)) throw Error("Invalid observation date.");
  const observation={channel:input.channel,status:input.status,evidenceType:input.evidenceType,...(input.observedOn?{observedOn:input.observedOn}:{}),note:input.evidence};
  if(input.placementId) {
    const row=(t.syndication||[]).find(s=>s.id===input.placementId&&s.projectId===projectId&&s.prReleaseId===release.id);
    if(!row || row.publicationStatus!=="published") throw Error("Published placement not found for this campaign and client.");
    const observations=row.indexObservations||[]; if(observations.some(o=>JSON.stringify(o)===JSON.stringify(observation)))return [];
    return [{op:'put',table:'syndication',row:{...row,indexObservations:[...observations,observation],updatedAt:now,updatedBy:CLAUDE}}];
  }
  const observations=release.publicationEvidence.indexing||[]; if(observations.some(o=>JSON.stringify(o)===JSON.stringify(observation)))return [];
  return [{op:'put',table:'prRelease',row:{...release,publicationEvidence:{...release.publicationEvidence,indexing:[...observations,observation]},updatedAt:now,updatedBy:CLAUDE}}];
}
export function distributionSummaryOps(t, projectId, input, now) {
  const release=(t.prRelease||[]).find(r=>r.id===input.releaseId && r.projectId===projectId);
  if(!release) throw Error('Release does not belong to this client.');
  if(!['distribution-network-size','published-placement-count','unspecified'].includes(input.scope) || !Number.isSafeInteger(input.count) || input.count<1 || !['approximate','exact'].includes(input.precision) || !notFuture(input.recordedOn,now) || !input.evidence?.trim()) throw Error('A valid scope, count, precision, recording date and owner evidence are required.');
  const summary={scope:input.scope,count:input.count,precision:input.precision,evidenceType:'owner-confirmed',recordedOn:input.recordedOn,note:input.evidence};
  if(release.distributionSummary) {if(JSON.stringify(release.distributionSummary)!==JSON.stringify(summary)) throw Error('Existing distribution summary differs; review it before changing it.'); return [];}
  return [{op:'put',table:'prRelease',row:{...release,distributionSummary:summary,updatedAt:now,updatedBy:CLAUDE}}];
}
export function cloudDeliveryCandidates(rows, projectId, month) {
  return (rows||[]).filter(w=>w.projectId===projectId && w.status==='done' && [w.doneMonth,w.doneOn?.slice(0,7),w.plannedFor].includes(month) && (w.kind==='cloud-links' || /\bcloud[ -]?(?:links?|stack|stacking)\b|\b(?:10|ten)\s+(?:backlinks?|website links?)\b/i.test([w.title,w.clientLine,w.notes].filter(Boolean).join(' '))));
}
/** Review-only conversion: no storage is changed by this function. */
export function previewCloudDeliveryConversion(t, projectId, input, now) {
  const row=(t.workItem||[]).find(w=>w.id===input.id && w.projectId===projectId);
  if(!row || !cloudDeliveryCandidates([row],projectId,input.month).length) throw Error('No matching completed cloud-delivery candidate for this client and month.');
  if(input.confirmedDayUnknown!==true || !input.evidence?.trim()) throw Error('Review requires explicit owner confirmation that the exact completion day is unknown.');
  if(row.doneBy==='evidence' || row.proof?.at) throw Error('A dated proof exists; preserve the dated record and review it rather than converting.');
  const history=[...(row.completionPrecisionHistory||[]),{reviewedAt:now,previousDoneOn:row.doneOn??null,previousDoneMonth:row.doneMonth??null,previousDoneBy:row.doneBy??null,previousEvidence:row.evidence??null,previousNotes:row.notes??null,reason:input.evidence}];
  const after={...row,doneMonth:input.month,doneBy:'owner',completionPrecisionHistory:history,updatedAt:now,updatedBy:CLAUDE};
  delete after.doneOn;
  return {previewOnly:true,before:structuredClone(row),after};
}
export function monthWorkOps(t, projectId, input, now) {
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month) || !Number.isInteger(input.count) || input.count<1) throw Error('A real completion month and positive count are required.');
  if(input.month>ownerDay(now).slice(0,7)) throw Error('A completion month cannot be in the future.');
  const key=`owner-cloud-delivery|${input.month}`;
  const old=(t.workItem||[]).find(w=>w.projectId===projectId && w.dedupeKey===key);
  const candidates=cloudDeliveryCandidates(t.workItem,projectId,input.month);
  if(input.legacyWorkId) {
    const source=(t.workItem||[]).find(w=>w.id===input.legacyWorkId && w.projectId===projectId);
    if(!source) throw Error('Legacy work item does not belong to this client.');
    if(candidates.some(w=>w.id!==source.id) || old && old.id!==source.id) throw Error('Another possible cloud delivery already exists; reconcile it before converting this item.');
    if(source.doneMonth && source.doneMonth!==input.month || source.doneOn && source.doneOn.slice(0,7)!==input.month) throw Error('The existing completion month differs; review it before converting.');
    if(source.deliveredCount!=null && source.deliveredCount!==input.count) throw Error('The existing delivery count differs; review it before converting.');
    const review=previewCloudDeliveryConversion(t,projectId,{id:source.id,month:input.month,confirmedDayUnknown:input.confirmedDayUnknown,evidence:input.evidence},now);
    if(source.status==='done' && source.kind==='cloud-links' && !source.doneOn && source.doneMonth===input.month && source.deliveredCount===input.count && source.doneBy==='owner') return [];
    const history=review.after.completionPrecisionHistory;
    const last=history[history.length-1];
    Object.assign(last,{previousKind:source.kind,previousClientLine:source.clientLine??null,previousDeliveredCount:source.deliveredCount??null});
    // Keep the original ID, title, source, owner, creator and dedupe key. Only the reviewed completion meaning changes.
    const after={...review.after,kind:'cloud-links',deliveredCount:input.count,clientLine:`${input.count} cloud links delivered during the month.`,evidence:input.evidence};
    return [{op:'put',table:'workItem',row:after}];
  }
  const other=candidates.filter(w=>w.id!==old?.id);
  if(other.length) throw Error('Existing possible cloud delivery requires review before creating another: '+other.map(w=>w.id).join(', '));
  if(old) { if(old.status!=='done' || old.kind!=='cloud-links' || old.doneOn || old.doneMonth!==input.month || old.deliveredCount!==input.count || old.doneBy!=="owner") throw Error("Existing month delivery differs; review it before changing it."); return []; }
  return [{op:'insert',table:'workItem',row:{id:`wi|claude|${projectId}|${key}`,projectId,kind:'cloud-links',area:'offpage',title:'Cloud links delivered',subjectKind:'site',status:'done',priority:'medium',plannedFor:input.month,doneMonth:input.month,doneBy:'owner',deliveredCount:input.count,clientLine:`${input.count} cloud links delivered during the month.`,evidence:input.evidence,dedupeKey:key,createdAt:now,updatedAt:now,createdBy:CLAUDE,updatedBy:CLAUDE}}];
}
export function registerPublicationEvidenceTools(server) {
 registerCheckedPublicationLogoTool(server);
 server.registerTool('reconcile_publication_evidence',{title:'Record historical publication evidence',description:'Preview by default. Record owner-confirmed campaign and outlet evidence without checking URLs, approving copy, sending, or changing release status. Existing conflicting evidence is never overwritten.',inputSchema:{project:PROJECT,releaseId:z.string(),expectedReleaseMonth:MONTH.optional(),campaignMonth:MONTH.optional(),recordedOn:DAY,publishedOn:DAY.optional(),publicHeadline:z.string().min(1).max(500).optional(),evidence:z.string().min(1).max(4000),placements:z.array(z.object({outlet:z.string().min(1).max(200),url:z.string().url().max(2000),publishedOn:DAY.optional()})).min(1).max(300),indexing:z.array(z.enum(['google','google-news','bing','yahoo'])).max(4).optional(),dryRun:z.boolean().optional()}},guarded(async ({project,dryRun=true,...input})=>{const p=await resolveProject(project);const out=await writeTables(['prRelease','syndication'],t=>({ops:publicationOps(t,p.id,input,clock().now)}),{dryRun});return json({project:projectRef(p),...writeReport(dryRun?'Publication evidence preview.':'Publication evidence recorded.',out)});}));
 server.registerTool('record_publication_index_observation',{title:'Record a publication indexing observation',description:'Preview by default. Record a supplied observation for one named channel at campaign or placement scope. This performs no search or paid check. Owner confirmation and automated-check evidence remain distinct; query links alone are not proof.',inputSchema:{project:PROJECT,releaseId:z.string(),placementId:z.string().optional(),channel:z.enum(['google','google-news','bing','yahoo']),status:z.enum(['indexed','not-indexed','unknown']),evidenceType:z.enum(['owner-confirmed','automated-check']),observedOn:DAY.optional(),evidence:z.string().min(1).max(4000),dryRun:z.boolean().optional()}},guarded(async ({project,dryRun=true,...input})=>{const p=await resolveProject(project);if(input.evidenceType==='automated-check'&&!input.observedOn) throw Error('Automated observations require their actual check date.');if(/^https?:\/\//i.test(input.evidence.trim()) && /(?:google|bing|yahoo)\.[^/]+\/search[?/?]/i.test(input.evidence)) throw Error('A search query URL alone is not indexing evidence.');const out=await writeTables(['prRelease','syndication'],t=>({ops:indexObservationOps(t,p.id,input,clock().now)}),{dryRun});return json({project:projectRef(p),...writeReport(dryRun?'Index observation preview.':'Index observation recorded.',out)});}));
 server.registerTool('record_pr_distribution_summary',{title:'Record owner-reported distribution summary',description:'Preview by default. Record a campaign-level owner estimate with explicit scope. Network size is not published placements; no estimate is a URL count, verified backlink count, indexing result, or number additional to highlighted outlets. Unspecified scope remains internal until clarified.',inputSchema:{project:PROJECT,releaseId:z.string(),scope:z.enum(['distribution-network-size','published-placement-count','unspecified']),count:z.number().int().min(1).max(100000000),precision:z.enum(['approximate','exact']),recordedOn:DAY,evidence:z.string().min(1).max(4000),dryRun:z.boolean().optional()}},guarded(async ({project,dryRun=true,...input})=>{const p=await resolveProject(project);const out=await writeTables(['prRelease'],t=>({ops:distributionSummaryOps(t,p.id,input,clock().now)}),{dryRun});return json({project:projectRef(p),...writeReport(dryRun?'Distribution summary preview.':'Distribution summary recorded.',out)});}));
 server.registerTool('record_month_cloud_delivery',{title:'Record month-only cloud delivery',description:'Preview by default. Record an owner-confirmed delivery count for a single client and month, without inventing a day or claiming verified backlinks. Explicit legacyWorkId plus confirmedDayUnknown reviews an existing owner-recorded delivery in place; dated proof, count/month conflicts and duplicate candidates are refused. Original identity, source and prior completion evidence are retained.',inputSchema:{project:PROJECT,month:MONTH,count:z.number().int().min(1).max(100000),legacyWorkId:z.string().min(1).optional(),confirmedDayUnknown:z.boolean().optional(),evidence:z.string().min(1).max(4000),dryRun:z.boolean().optional()}},guarded(async ({project,dryRun=true,...input})=>{const p=await resolveProject(project);const out=await writeTables(['workItem'],t=>({ops:monthWorkOps(t,p.id,input,clock().now)}),{dryRun});return json({project:projectRef(p),...writeReport(dryRun?'Month-only delivery preview.':'Month-only delivery recorded.',out)});}));
}
