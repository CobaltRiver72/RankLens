// Owner-authorized send-ready defaults. Preserve original copy, evidence and approval states in history.
import {createHash,randomUUID} from 'node:crypto';
export const SEND_READY_VERSION='2026-11-13-fix9';
export function cleanSendReadyChoices(input){
 const value=structuredClone(input??{});const pr=value.selection?.pr;
 if(pr){delete pr.include;delete pr.limit;delete pr.exclude;}
 if(value.blocks)value.blocks=value.blocks.map(b=>/(?:tracking setup|not connected|agency team|unassigned|Indexing will be checked|scheduled for November|Planned outlets)/i.test(`${b.title} ${b.text}`)?{...b,on:false}:b);
 return value;
}
export function createSendReadyMigration({store,vault,now=Date.now}){
 const previews=new Map();
 return async function migrate({dryRun=true,reviewToken}={}){
  const snap=await vault.read(['project','prRelease']);if(!snap)throw Error('Publication source unavailable.');
  const prefs=[],drafts=[],ops=[];
  for(const p of snap.tables.project??[]){if(p.trashedAt||p.deletedAt)continue;
   const before=store.custom.prefs(p.id)?.prefs;if(before){const after=cleanSendReadyChoices(before);if(JSON.stringify(before)!==JSON.stringify(after))prefs.push({client:p.id,before,after});}
   for(const month of store.draftMonths(p.id)){const before=store.custom.edits(p.id,month)?.edits;if(!before)continue;const after=cleanSendReadyChoices(before);if(JSON.stringify(before)!==JSON.stringify(after))drafts.push({client:p.id,month,before,after});}
  }
  for(const r of snap.tables.prRelease??[])if(r.month==='2026-11'&&r.status!=='superseded'&&(r.campaignMonth!=='2026-10'||r.publicationEvidence&&r.publicationEvidence.campaignMonth!=='2026-10')){
   const row={...r,campaignMonth:'2026-10',...(r.publicationEvidence?{publicationEvidence:{...r.publicationEvidence,campaignMonth:'2026-10'}}:{}),campaignMonthHistory:[...(r.campaignMonthHistory??[]),{at:now(),before:r.publicationEvidence?.campaignMonth??r.campaignMonth??null,after:'2026-10',evidence:'Kalraj Fix 9: November releases are the October campaign.'}],updatedAt:now(),updatedBy:'report-send-ready'};
   ops.push({op:'put',table:'prRelease',keyPath:'id',row});
  }
  const digest=createHash('sha256').update(JSON.stringify({mtime:snap.mtimeMs,prefs,drafts,releases:ops.map(o=>({id:o.row.id,before:snap.tables.prRelease.find(r=>r.id===o.row.id)}))})).digest('hex');
  const summary={version:SEND_READY_VERSION,preferenceChanges:prefs.length,draftChanges:drafts.length,campaignChanges:ops.length,approvals:0,sends:0,approvedReportsUntouched:true};
  if(dryRun){const token=randomUUID();previews.set(token,{digest,expires:now()+900000});return {...summary,dryRun:true,reviewToken:token};}
  const preview=previews.get(reviewToken);if(!preview||preview.digest!==digest||preview.expires<now())throw Object.assign(Error('Preview the current send-ready migration before applying.'),{status:409});
  if(ops.length){const saved=await vault.patch(ops,snap.mtimeMs);if(!saved.ok)throw Object.assign(Error('Source changed; preview again.'),{status:409});}
  store.db.exec('BEGIN IMMEDIATE');
  try{for(const x of prefs)store.custom.savePrefs({...x,prefs:x.after,by:'report-send-ready',now:now()});for(const x of drafts)store.custom.saveEdits({...x,edits:x.after,by:'report-send-ready',now:now()});store.db.exec('COMMIT');}catch(e){store.db.exec('ROLLBACK');throw e;}
  previews.delete(reviewToken);return {...summary,dryRun:false};
 };
}
