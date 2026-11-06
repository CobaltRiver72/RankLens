import assert from 'node:assert/strict';
import{setTransport}from'../mcp/vaultSource.mjs';
import{forgetProjects}from'../mcp/toolkit.mjs';
import{clearTableCache,forgetVaultVersion}from'../mcp/vaultWrite.mjs';
import{monthWorkOps,registerPublicationEvidenceTools}from'../mcp/tools/publicationEvidence.mjs';
const now=Date.parse('2026-11-06T20:00:00Z');
const legacy={id:'original-owner-record',projectId:'a',kind:'outreach',title:'10 backlinks drip-fed during October',clientLine:'Original owner wording',status:'done',plannedFor:'2026-10',dueOn:'2026-10-31',doneOn:'2026-10-31',doneBy:'owner',priority:'high',owner:'Original team',source:'original-source',dedupeKey:'original-key',createdBy:'original-creator',createdAt:12,evidence:'Earlier recorded basis',notes:'Original notes',completionPrecisionHistory:[{reviewedAt:11,reason:'Earlier history'}]};
const input={month:'2026-10',count:10,legacyWorkId:legacy.id,confirmedDayUnknown:true,evidence:'Owner confirms October delivery count; exact completion day was not supplied.'};
const snapshot=JSON.stringify(legacy);const ops=monthWorkOps({workItem:[legacy]},'a',input,now);assert.equal(ops.length,1);assert.equal(ops[0].op,'put');const row=ops[0].row;
assert.equal(JSON.stringify(legacy),snapshot,'Preview calculation does not mutate the supplied ledger');
for(const field of ['id','projectId','title','plannedFor','dueOn','owner','source','dedupeKey','createdBy','createdAt','priority','notes'])assert.deepEqual(row[field],legacy[field],`${field} remains unchanged`);
assert.equal(row.doneMonth,'2026-10');assert.equal(row.doneOn,undefined);assert.ok(!Object.hasOwn(row,'doneOn'));assert.equal(row.doneBy,'owner');assert.equal(row.status,'done');assert.equal(row.kind,'cloud-links');assert.equal(row.deliveredCount,10);assert.equal(row.clientLine,'10 cloud links delivered during the month.');assert.equal(row.evidence,input.evidence);
assert.deepEqual(row.completionPrecisionHistory[0],legacy.completionPrecisionHistory[0]);const history=row.completionPrecisionHistory.at(-1);assert.equal(history.previousDoneOn,'2026-10-31');assert.equal(history.previousDoneBy,'owner');assert.equal(history.previousEvidence,legacy.evidence);assert.equal(history.previousNotes,legacy.notes);assert.equal(history.previousKind,'outreach');assert.equal(history.previousClientLine,legacy.clientLine);assert.equal(history.previousDeliveredCount,null);
assert.deepEqual(monthWorkOps({workItem:[row]},'a',input,now+1000),[],'Same explicit conversion is idempotent and does not append history');
for(const bad of [{...input,confirmedDayUnknown:false},{...input,confirmedDayUnknown:undefined},{...input,evidence:''}])assert.throws(()=>monthWorkOps({workItem:[legacy]},'a',bad,now),/explicit owner confirmation/);
assert.throws(()=>monthWorkOps({workItem:[legacy]},'b',input,now),/belong/);
assert.throws(()=>monthWorkOps({workItem:[legacy]},'a',{...input,legacyWorkId:'missing'},now),/belong/);
assert.throws(()=>monthWorkOps({workItem:[{...legacy,doneBy:'evidence'}]},'a',input,now),/dated proof/);
assert.throws(()=>monthWorkOps({workItem:[{...legacy,proof:{at:'2026-10-31',source:'placement'}}]},'a',input,now),/dated proof/);
assert.throws(()=>monthWorkOps({workItem:[{...legacy,deliveredCount:11}]},'a',input,now),/count differs/);
assert.throws(()=>monthWorkOps({workItem:[{...legacy,doneOn:'2026-11-01'}]},'a',input,now),/month differs/);
assert.throws(()=>monthWorkOps({workItem:[{...legacy,status:'planned'}]},'a',input,now),/completed cloud/);
assert.throws(()=>monthWorkOps({workItem:[legacy,{...legacy,id:'other-candidate'}]},'a',input,now),/Another possible/);
const existing=monthWorkOps({workItem:[]},'a',{month:'2026-10',count:10,evidence:'Owner confirmation'},now)[0].row;
assert.throws(()=>monthWorkOps({workItem:[legacy,existing]},'a',input,now),/Another possible/);
assert.throws(()=>monthWorkOps({workItem:[legacy]},'a',{month:'2026-10',count:10,evidence:'owner'},now),/requires review/,'Omitting the legacy ID retains the original duplicate safeguard');
assert.throws(()=>monthWorkOps({workItem:[]},'a',{month:'2026-12',count:10,evidence:'owner'},now),/future/);
const tools=new Map();registerPublicationEvidenceTools({registerTool(name,meta,handler){tools.set(name,{meta,handler});}});const schema=tools.get('record_month_cloud_delivery').meta.inputSchema;assert.equal(schema.legacyWorkId.parse(legacy.id),legacy.id);assert.equal(schema.confirmedDayUnknown.parse(true),true);assert.equal(schema.dryRun.parse(undefined),undefined,'Native handler keeps preview default rather than defaulting apply');
// Execute the actual native handler against an in-memory fake transport: no live application or network.
const virtual={project:[{id:'a',name:'Fixture client'}],workItem:[structuredClone(legacy)]};let version=1,writes=0;
setTransport(async(url,init={})=>{
 const u=new URL(url,'http://fixture');const response=body=>new Response(JSON.stringify(body),{headers:{'content-type':'application/json'}});
 if(u.pathname==='/api/settings/owner')return response({ok:true,timeZone:'America/Los_Angeles'});
 if(u.pathname==='/__vault/meta')return response({ok:true,mtimeMs:version});
 if(u.pathname==='/__vault/tables')return response({ok:true,mtimeMs:version,tables:Object.fromEntries(u.searchParams.get('names').split(',').map(name=>[name,virtual[name]??[]]))});
 if(u.pathname==='/__vault/patch'){
  writes++;const {ops}=JSON.parse(init.body),results=ops.map(op=>{const before=virtual[op.table].find(row=>row.id===op.row.id);virtual[op.table]=virtual[op.table].filter(row=>row.id!==op.row.id).concat([op.row]);return{table:op.table,key:op.row.id,status:'update',before,after:op.row};});version++;return response({ok:true,mtimeMs:version,changed:ops.length,results});
 }
 throw Error('Unexpected fixture route '+u.pathname);
});forgetProjects();clearTableCache();forgetVaultVersion();
try{
 const handler=tools.get('record_month_cloud_delivery').handler;
 const previewResult=await handler({project:'a',...input});assert.ok(!previewResult.isError,JSON.stringify(previewResult));const previewBody=JSON.parse(previewResult.content[0].text);assert.equal(previewBody.dryRun,true);assert.equal(previewBody.wrote,false);assert.equal(writes,0);assert.equal(virtual.workItem[0].doneOn,'2026-10-31');assert.equal(previewBody.changes[0].after.doneMonth,'2026-10');
 const applyResult=await handler({project:'a',...input,dryRun:false});assert.ok(!applyResult.isError,JSON.stringify(applyResult));assert.equal(JSON.parse(applyResult.content[0].text).wrote,true);assert.equal(writes,1);assert.equal(virtual.workItem[0].doneOn,undefined);assert.equal(virtual.workItem[0].doneMonth,'2026-10');
 const repeated=await handler({project:'a',...input,dryRun:false});assert.ok(!repeated.isError);assert.equal(JSON.parse(repeated.content[0].text).wrote,false);assert.equal(writes,1,'Idempotent native retry performs no additional fake write');
}finally{setTransport(null);forgetProjects();clearTableCache();forgetVaultVersion();}
console.log('cloud_month_conversion_check PASS explicit owner in-place conversion, preserved identity/source/history, no fabricated day, idempotence, dated-proof/count/month/duplicate/foreign-client refusals, future month guard and native schema');
