// Preview/apply the real fleet inventory only in an in-memory store; prove preservation and restart safety.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {openReportStore} from '../server/reportStore.mjs';
import {createReportPolicy} from '../server/reportPolicy.mjs';
import {normalisePrefs} from '../src/lib/report/custom.ts';
import {buildReport,renderReportHtml} from '../src/lib/report/monthly.ts';
const privateDir=process.env.RANKLENS_ACCEPTANCE_PRIVATE||'/private/tmp/ranklens-reporting-v3';
const output=path.resolve(process.argv[2]||'client-data/reporting-v3-preview/fleet-migration-proof.json');
const raw=JSON.parse(await fs.readFile(path.join(privateDir,'live-reads.json'),'utf8'));
const tables=Object.values(raw).find(x=>x.tables)?.tables;
const inventory=JSON.parse(await fs.readFile(path.join(privateDir,'fleet-preferences.json'),'utf8'));
const {store}=await openReportStore(':memory:');
for(const client of inventory.clients.filter(c=>c.preferences?.saved)){
 const prefs=Object.fromEntries(Object.entries(client.preferences).filter(([k])=>['settings','order','hidden','requirements','charts','selection','content','numberStrip','note'].includes(k)));
 store.custom.savePrefs({client:client.id,prefs:normalisePrefs(prefs),by:client.preferences.updatedBy,now:client.preferences.updatedAt});
}
const beforePrefs=Object.fromEntries(tables.project.map(p=>[p.id,store.custom.prefs(p.id)]));
const locked=buildReport({client:{id:'acceptance-approved-lock',name:'Approved lock fixture'},month:'2026-10',today:'2026-11-06',gsc:null,work:[],links:[],prReleases:[],syndication:[],issues:[]});
store.saveDraft({client:locked.client.id,month:locked.month,report:locked,html:renderReportHtml(locked),now:1});
store.approve({client:locked.client.id,month:locked.month,by:'isolated-test-fixture',now:2});
const hash=()=>crypto.createHash('sha256').update(JSON.stringify(store.get(locked.client.id,locked.month,{body:true}))).digest('hex');const beforeApproved=hash();
let policy=createReportPolicy({store,now:()=>3});
const preview=policy.migrate(tables.project,{dryRun:true});
assert.equal(policy.history().length,0,'Preview writes no migration history');
const applied=policy.migrate(tables.project,{dryRun:false});
assert.equal(hash(),beforeApproved,'Approved fixture remains byte-for-byte unchanged');
const changedPreferenceFields=[];
for(const p of tables.project){
 const before=beforePrefs[p.id],after=store.custom.prefs(p.id),outcome=applied.outcomes.find(x=>x.client===p.id);
 if(outcome?.restoreLegacyAi){
  assert.deepEqual(after.prefs,{...before.prefs,hidden:before.prefs.hidden.filter(id=>id!=='aiKeywords')},'Only known legacy AI visibility is changed');
  const history=JSON.parse(store.db.prepare('SELECT history FROM report_prefs WHERE client=?').get(p.id).history);
  assert.deepEqual(history.at(-1),{prefs:before.prefs,at:before.updatedAt,by:before.updatedBy},'Original preference version retained verbatim in history');
  changedPreferenceFields.push({client:p.id,name:p.name,field:'preferences.hidden.aiKeywords',before:true,after:false,originalVersionRetained:true});
 }else assert.deepEqual(after,before,'Unrelated/client exception preferences remain byte-for-byte unchanged');
}
const historyCount=policy.history().length;
policy=createReportPolicy({store,now:()=>4});
const repeated=policy.migrate(tables.project,{dryRun:false});
assert.equal(repeated.updated,0,'A restarted policy service creates no duplicate migration');
assert.equal(policy.history().length,historyCount,'No duplicate migration run');
const templates=store.templates.list().filter(t=>t.name==='Monthly standard v3');
assert.equal(templates.length,1,'Exactly one fleet standard template');
assert.ok(!JSON.stringify(templates[0].spec).includes('407'),'Template contains no 407 copy or numbers');
const result={localOnly:true,externalChanges:0,inventoryCapturedAt:inventory.capturedAt,preview,applied,repeated,preservedPreferencesExceptVersionedLegacyVisibility:true,changedPreferenceFields,approvedFixture:{id:locked.client.id,beforeHash:beforeApproved,afterHash:hash(),unchanged:hash()===beforeApproved,note:'Isolated approved fixture, not a production approval or production approved-report count.'},unavailableInventory:inventory.clients.filter(c=>c.status!==200).map(c=>({id:c.id,name:c.name,status:c.status,error:c.error})),singleDynamicTemplate:true};
await fs.mkdir(path.dirname(output),{recursive:true});await fs.writeFile(output,JSON.stringify(result,null,2));
console.log(JSON.stringify({localOnly:true,eligible:applied.eligible,updated:applied.updated,skipped:applied.skipped,customExceptions:applied.customExceptions,repeatedUpdates:repeated.updated,preservedPreferencesExceptVersionedLegacyVisibility:true,legacyAiRestored:changedPreferenceFields.length,approvedFixtureUnchanged:true,output}));
store.close();
