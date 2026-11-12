// Offline preview only: accepts a JSON snapshot and an explicit reviewed client ID list.
// It cannot write to a vault or execute the proposed operations.
import fs from 'node:fs';
import { publicationOps, monthWorkOps, distributionSummaryOps } from '../mcp/tools/publicationEvidence.mjs';
const [snapshotPath, idsPath]=process.argv.slice(2);
if(!snapshotPath || !idsPath) throw Error('Usage: tsx scripts/preview-publication-migration.mjs snapshot.json reviewed-real-client-ids.json');
const snapshot=JSON.parse(fs.readFileSync(snapshotPath,'utf8'));
const t=snapshot.tables || snapshot;
const ids=JSON.parse(fs.readFileSync(idsPath,'utf8'));
if(!Array.isArray(ids) || !ids.length || new Set(ids).size!==ids.length) throw Error('Supply a nonempty, unique array of reviewed real client IDs.');
for(const id of ids) if(!(t.project||[]).some(p=>p.id===id&&!p.trashedAt&&!p.deletedAt)) throw Error(`Missing or inactive client ${id}; review the list.`);
const fixture=JSON.parse(fs.readFileSync(new URL('../fixtures/publication/407-owner-confirmation.json',import.meta.url),'utf8'));
const now=Date.now();
const ops=[];
const reviews=[];
if(ids.includes(fixture.projectId)) {
 const pubOps=publicationOps(t,fixture.projectId,fixture,now);
 const releaseOp=pubOps.find(op=>op.table==='prRelease');
 const release=releaseOp?.row || (t.prRelease||[]).find(r=>r.id===fixture.releaseId && r.projectId===fixture.projectId);
 const summaryOps=distributionSummaryOps({prRelease:[release]},fixture.projectId,{releaseId:fixture.releaseId,...fixture.distributionSummary},now);
 // Both changes may target the same release: preview one merged put, preserving all its fields.
 if(releaseOp && summaryOps.length) releaseOp.row=summaryOps[0].row;
 else if(summaryOps.length) pubOps.push(...summaryOps);
 ops.push(...pubOps);
}
for(const id of ids) {
 try { ops.push(...monthWorkOps(t,id,{month:'2026-10',count:10,evidence:'Owner confirmed ten cloud links delivered gradually during October 2026; no exact day or URLs supplied.'},now)); } catch (error) { reviews.push({clientId:id,kind:'october-cloud-delivery',reason:error.message}); }
 for(const [kind,key,title,line] of [['cloud-links','cloud','10 new cloud links','Deliver 10 new cloud links.'],['citations-campaign','citations','20 new combined GMB and website citations','Deliver 20 new citations combined for Google Business Profile and website.']]) {
  const dedupeKey=`owner-november-2026-plan|${key}`;
  const candidate=(t.workItem||[]).find(w=>w.projectId===id && w.plannedFor==='2026-11' && ['planned','doing'].includes(w.status) && (w.dedupeKey===dedupeKey || (key==='cloud' ? /\bcloud[ -]?(?:links?|stack|stacking)\b/i : /\b(?:citations?|business listings?)\b/i).test([w.title,w.clientLine].filter(Boolean).join(' '))));
  if(candidate){reviews.push({clientId:id,kind:`november-${key}`,reason:'Existing plan requires scope review; no duplicate created.',workId:candidate.id});continue;}
  ops.push({op:'insert',table:'workItem',row:{id:`wi|claude|${id}|${dedupeKey}`,projectId:id,kind,area:'offpage',title,subjectKind:'site',status:'planned',priority:'medium',plannedFor:'2026-11',planStatus:'recorded',clientLine:line,dedupeKey,createdAt:now,updatedAt:now,createdBy:'claude',updatedBy:'claude',evidence:'Owner confirmed November plan; separate from October completed delivery.'}});
 }
}
console.log(JSON.stringify({mode:'offline-preview-only',clientIds:ids,ops,reviews},null,2));
