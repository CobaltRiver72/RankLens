import assert from 'node:assert/strict';
import fs from 'node:fs';
import {publicationOps,monthWorkOps,distributionSummaryOps} from '../mcp/tools/publicationEvidence.mjs';
import {openReportStore,Locked} from '../server/reportStore.mjs';
import {createReportService} from '../server/reportService.mjs';
import {buildReport,renderReportHtml} from '../src/lib/report/monthly.ts';
import {gatherReport} from '../src/lib/report/gather.ts';
import {EMPTY_EDITS} from '../src/lib/report/custom.ts';
const NOW=Date.parse('2026-11-06T20:00:00Z');
const f=JSON.parse(fs.readFileSync(new URL('../fixtures/publication/407-owner-confirmation.json',import.meta.url),'utf8'));
const draftRelease={id:f.releaseId,projectId:f.projectId,month:'2026-11',version:1,status:'draft',headline:'Draft copy must remain',body:'Original draft',links:[],images:[],createdAt:1,updatedAt:1};
const ops=publicationOps({prRelease:[draftRelease],syndication:[]},f.projectId,f,NOW);
const initialRelease=ops.find(o=>o.table==='prRelease').row;
const release=distributionSummaryOps({prRelease:[initialRelease]},f.projectId,{releaseId:f.releaseId,...f.distributionSummary},NOW)[0].row;
const syndication=ops.filter(o=>o.table==='syndication').map(o=>o.row);
const work=monthWorkOps({workItem:[]},f.projectId,{month:'2026-10',count:10,evidence:'Owner confirmation'},NOW)[0].row;
const {store}=await openReportStore(':memory:');
// Historical 407 data in an isolated active-client fixture, not a live roster override.
const projects=[{id:f.projectId,name:'407 Sunset Customs',reportingClassification:{status:'seo'}},{id:'other',name:'Other client',reportingClassification:{status:'seo'}}];
const svc=createReportService({store,vault:{read:async()=>({tables:{project:projects,prRelease:[release],syndication}})},available:async()=>({rankings:[],grid:[]}),sendJson:()=>{},now:()=>NOW,log:{warn(){}},buildFor:async(p,month,o)=>buildReport(await gatherReport({client:{id:p.id,name:p.name},month,today:'2026-11-06',readers:null,tables:{prRelease:[release],syndication,workItem:[work]},hidden:o.hidden??[]}))});
const month='2026-10';
const first=await svc.build({clientId:f.projectId,month});
assert.equal(first.report.publicationCampaigns.length,1);
assert.equal(first.report.publicationCampaigns[0].placements.length,6);assert.ok(!first.report.publicationCampaigns[0].placements.some(p=>p.outlet==='USA Today'));
assert.match(first.html,/Your press release appeared on/);
for(const p of f.placements){assert.ok(first.html.includes(p.outlet)); assert.ok(first.html.includes(p.url));}
assert.equal((first.html.match(/class="publication-outlet"/g)||[]).length,6);assert.ok((first.html.match(/<img src="data:image\/(?:png|jpeg|webp);base64/g)||[]).length>=1);assert.match(first.html,/Published November 2026/);assert.doesNotMatch(first.html,/October 2026 campaign|November 2026 campaign/);assert.ok(first.report.publicationCampaigns[0].indexing.some(x=>x.channel==='google'&&x.status==='reported-indexed'));assert.doesNotMatch(first.html,/Owner supplied|provider index|Original draft|independent editorial/i);
assert.equal(first.report.publicationCampaigns[0].distributionSummary.count,350);assert.doesNotMatch(first.html,/around 350 reported publication placements/);
const workSec=/id="onpageWork"[\s\S]*?<\/section>/.exec(first.html)[0],prSec=/id="pr"[\s\S]*?<\/section>/.exec(first.html)[0];assert.equal(workSec.split('Added cloud links that tell Google who you are and what you do.').length-1,1,'cloud line once in onpageWork');assert.ok(!prSec.includes('Added cloud links that tell Google who you are and what you do.'),'cloud line not repeated in the press section');assert.equal(first.html.split('Added cloud links that tell Google who you are and what you do.').length-1,1);assert.doesNotMatch(first.html,/10 cloud links/);
const hiddenWork=structuredClone(first.report); hiddenWork.startedOn='2026-10-27';hiddenWork.custom={...(hiddenWork.custom||{}),order:[],hidden:[],blocks:[],notes:{},charts:{donut:true,bars:true},selection:{},content:{'onpageWork/ul.check':{hidden:true,auto:false}}};const keptCloud=renderReportHtml(hiddenWork);assert.equal((keptCloud.match(/Added cloud links that tell Google who you are and what you do\./g)||[]).length,0,'hiding the work list hides the cloud line; the press section does not repeat it');
const edits={...structuredClone(EMPTY_EDITS),blocks:[{id:'cb9',title:'Press and cloud links',text:'Existing clean PR and cloud-link copy.',after:'pr',on:true},{id:'cb10',title:'Other saved edit',text:'Keep this text.',after:'pr',on:true}],notes:{rankings:{text:'Keep this note.',on:true}}};
store.custom.saveEdits({client:f.projectId,month,edits,by:'owner',now:1});
const rebuilt=await svc.build({clientId:f.projectId,month});
// This arbitrary owner block is retained alongside the native publication section.
assert.match(rebuilt.html,/Existing clean PR and cloud-link copy/);assert.match(rebuilt.html,/Keep this text/);assert.match(rebuilt.html,/Keep this note/);assert.match(rebuilt.html,/Your press release appeared on/);
assert.equal(store.custom.edits(f.projectId,month).edits.blocks.find(b=>b.id==='cb9').on,true);
const again=await svc.build({clientId:f.projectId,month});assert.match(again.html,/Existing clean PR and cloud-link copy/);assert.equal(again.report.publicationCampaigns[0].placements.length,6);
// Switching the legacy block off is simulated only in memory; the stored text is retained.
await svc.editDraft({clientId:f.projectId,month,patch:{blocks:[{id:'cb9',on:false}]}});
const native=await svc.build({clientId:f.projectId,month});assert.match(native.html,/Your press release appeared on/);assert.doesNotMatch(native.html,/Existing clean PR and cloud-link copy/);assert.match(native.html,/Keep this text/);assert.equal(store.custom.edits(f.projectId,month).edits.blocks.find(b=>b.id==='cb9').text,'Existing clean PR and cloud-link copy.');
await svc.editDraft({clientId:f.projectId,month,patch:{blocks:[{id:'cb9',on:true}]}});
assert.match(store.get(f.projectId,month,{body:true}).html,/Existing clean PR and cloud-link copy/);
const second=await svc.build({clientId:'other',month});assert.doesNotMatch(second.html,/AP News|Your press release appeared on/);
// Simulate a previously approved report in the in-memory store only; no actual approval occurs.
const frozen=store.approve({client:f.projectId,month,by:'test',now:10});const beforeHtml=frozen.html;const beforeReport=JSON.stringify(frozen.report);
await assert.rejects(()=>svc.build({clientId:f.projectId,month}),Locked);
await svc.savePrefs({clientId:f.projectId,prefs:{hidden:['pr']}});
const after=store.get(f.projectId,month,{body:true});assert.equal(after.html,beforeHtml);assert.equal(JSON.stringify(after.report),beforeReport);assert.equal(after.status,'approved');
assert.equal(release.status,'draft');assert.equal(release.body,'Original draft');assert.ok(syndication.every(x=>!x.lastCheckedAt&&!x.indexed));
console.log('Integrated rebuild: six placements, evidence, cb9 and unrelated edits preserved, approved snapshot frozen, client isolation: PASS');
