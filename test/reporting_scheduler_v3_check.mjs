// The production monthly scheduler, isolated SQLite + vault and a controllable owner-zone clock. No provider calls.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {openReportStore} from '../server/reportStore.mjs';
import {createReportService} from '../server/reportService.mjs';
import {createEvidence} from '../server/evidence.mjs';
import {buildReport,monthRange} from '../src/lib/report/monthly.ts';
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ranklens-report-scheduler-v3-'));
const file=path.join(dir,'reports.sqlite');
let clock=Date.parse('2026-11-04T07:59:00Z'),sourceClicks=null,version=1;
const now=()=>clock;
const tables={project:[{id:'active',createdAt:1,reportingClassification:{status:'seo'},name:'Active Tint Shop',domain:'active.example',startedOn:'2026-10-27',onboarding:{profile:{id:'standard',name:'Standard',by:'fixture operator',at:Date.parse('2026-10-28T18:00:00Z')}}},{id:'locked',createdAt:1,reportingClassification:{status:'seo'},name:'Approved Client',domain:'approved.example'},{id:'sample',name:'Acme (Sample)'},{id:'inactive',name:'Inactive Client',status:'inactive'}],workItem:[],servicePage:[{id:'tint',projectId:'active',name:'Window Tinting',url:'https://active.example/window-tinting/',core:true,keywords:['window tinting near me']},{id:'ceramic',projectId:'locked',name:'Ceramic Coating',url:'https://approved.example/ceramic-coating/',core:true}],trackedKeyword:[],prRelease:[],linkPlanItem:[],syndication:[]};
const vault={read:async()=>({mtimeMs:version,tables}),patch:async(ops,base)=>{if(base!==version)return{ok:false,status:412};for(const op of ops){const xs=tables[op.table]??=[];const idx=xs.findIndex(r=>r.id===op.row.id);if(idx<0)xs.push(op.row);else if(op.op==='put')xs[idx]=op.row;}version++;return{ok:true,status:200};}};
const basic=(p,month)=>buildReport({client:p,month,today:new Date(now()).toISOString().slice(0,10),gsc:sourceClicks===null?null:{period:monthRange(month),prevPeriod:monthRange(month==='2026-10'?'2026-09':'2026-10'),totals:{clicks:sourceClicks,impressions:100,ctr:sourceClicks/100,position:12},prevTotals:null,pagesNow:[],pagesPrev:[],queriesNow:[],queriesPrev:[]},work:tables.workItem.filter(w=>w.projectId===p.id),links:[],prReleases:[],syndication:[],issues:[]});
let store,svc,evidence;
async function start(){({store}=await openReportStore(file));evidence=createEvidence({vault,now});svc=createReportService({store,vault,evidence,zone:()=> 'America/Los_Angeles',now,sendJson:()=>{},available:async()=>({rankings:[],grid:[]}),buildFor:async(p,m)=>basic(p,m),log:{warn(){}}});}
try{
 await start();
 const approved=basic(tables.project[1],'2026-10');store.saveDraft({client:'locked',month:'2026-10',report:approved,html:'<html>APPROVED FIXTURE: unchanged bytes</html>',now:1});store.approve({client:'locked',month:'2026-10',by:'fixture owner',now:2});
 const approvedBefore=store.get('locked','2026-10',{body:true});
 let run=await svc.autoBuild();assert.equal(run.built,0);assert.match(run.note,/before the 4th/);assert.equal(tables.workItem.length,0,'UTC fourth is still local third; no plan or migration runs yet');
 clock=Date.parse('2026-11-04T08:00:00Z');run=await svc.autoBuild();assert.equal(run.failed,0);assert.equal(run.built,1);assert.equal(run.skipped,1);assert.equal(store.get('active','2026-10').status,'draft');
 assert.equal(store.get('sample','2026-10'),null);assert.equal(store.get('inactive','2026-10'),null);
 assert.ok(tables.workItem.some(w=>w.projectId==='active'&&w.plannedFor==='2026-11'&&w.source==='monthly-standard-v3'));
 assert.ok(tables.workItem.some(w=>w.projectId==='active'&&w.doneOn==='2026-10-28'&&w.proof?.source==='saved-action'));
 const tasks=tables.workItem.map(w=>w.id);assert.equal(new Set(tasks).size,tasks.length);
 const migrationRows=store.db.prepare('SELECT COUNT(*) n FROM report_policy_migration').get().n;assert.equal(migrationRows,2,'eligible fleet discovered dynamically');
 await svc.editDraft({clientId:'active',month:'2026-10',patch:{notes:{search:'Keep this owner note.'}}});
 const edited=store.get('active','2026-10',{body:true});
 sourceClicks=17;run=await svc.autoBuild();assert.equal(run.failed,0);assert.equal(run.built,1,'late source data refreshes an existing draft');
 const fresh=store.get('active','2026-10',{body:true});assert.equal(fresh.report.search.totals.clicks,17);assert.equal(fresh.report.custom.notes.search,'Keep this owner note.');assert.ok(fresh.html.includes('Keep this owner note.'));
 assert.ok(fresh.builds>edited.builds);assert.deepEqual(store.get('locked','2026-10',{body:true}),approvedBefore,'approved report row and export remain byte-identical');
 const builds=fresh.builds,taskCount=tables.workItem.length;
 run=await svc.autoBuild();assert.equal(run.failed,0);assert.equal(run.built,0,'unchanged source does not create another report version');assert.equal(store.get('active','2026-10').builds,builds);assert.equal(tables.workItem.length,taskCount);
 store.close();await start();run=await svc.autoBuild();assert.equal(run.failed,0);assert.equal(run.built,0,'restart does not duplicate or rewrite reports');assert.equal(tables.workItem.length,taskCount);assert.equal(store.db.prepare('SELECT COUNT(*) n FROM report_policy_migration').get().n,migrationRows);assert.equal(store.templates.list().filter(t=>t.name==='Monthly standard v3').length,1);
 // A newly onboarded client inherits policy on the next run without any client report-writing prompt.
 tables.project.push({id:'new',createdAt:1,reportingClassification:{status:'seo'},name:'New Service Shop',domain:'new.example'});tables.servicePage.push({id:'glass',projectId:'new',name:'Auto Glass',url:'https://new.example/auto-glass/',core:true});version++;
 run=await svc.autoBuild();assert.equal(run.failed,0);assert.equal(store.get('new','2026-10',{body:true}).report.policy.name,'Monthly standard v3');assert.equal(store.db.prepare('SELECT COUNT(*) n FROM report_policy_migration').get().n,migrationRows+1);
 for(const w of tables.workItem.filter(w=>w.source==='monthly-standard-v3')){w.status='done';w.doneOn='2026-11-25';w.doneBy='owner';}version++;
 clock=Date.parse('2026-12-04T07:59:00Z');run=await svc.autoBuild();assert.equal(run.built,0,'next month also respects owner local fourth');
 clock=Date.parse('2026-12-04T08:00:00Z');run=await svc.autoBuild();assert.equal(run.month,'2026-11');assert.equal(run.failed,0);assert.equal(store.list('2026-11').length,3);assert.ok(tables.workItem.some(w=>w.plannedFor==='2026-12'&&w.source==='monthly-standard-v3'));
 const decemberCount=tables.workItem.filter(w=>w.plannedFor==='2026-12').length;run=await svc.autoBuild();assert.equal(run.failed,0);assert.equal(run.built,0);assert.equal(tables.workItem.filter(w=>w.plannedFor==='2026-12').length,decemberCount);
 assert.deepEqual(store.get('locked','2026-10',{body:true}),approvedBefore);
 // The existing tracking-first lock pauses execution tasks, while reports and setup evidence keep building.
 tables.project.push({id:'gated',createdAt:1,reportingClassification:{status:'seo'},name:'Tracking Incomplete Shop',domain:'gated.example',onboarding:{profile:{id:'standard',name:'Standard',by:'fixture operator',at:Date.parse('2026-11-10T18:00:00Z')}}});tables.servicePage.push({id:'gated-service',projectId:'gated',name:'Window Tinting',url:'https://gated.example/tint/',core:true});version++;
 const gated=createReportService({store,vault,evidence,workPlanGate:async()=>({locked:true,message:'Tracking is incomplete: first result missing.'}),zone:()=> 'America/Los_Angeles',now,sendJson:()=>{},available:async()=>({rankings:[],grid:[]}),buildFor:async(p,m)=>basic(p,m),log:{warn(){}}});
 const gatedReport=await gated.build({clientId:'gated',month:'2026-11'});
 assert.ok(gatedReport.report.notes.some(n=>n.includes('Tracking is incomplete')));assert.ok(!tables.workItem.some(w=>w.projectId==='gated'&&w.source==='monthly-standard-v3'),'tracking lock prevents new implementation tasks');assert.ok(tables.workItem.some(w=>w.projectId==='gated'&&w.completionStage==='configuration'),'setup evidence continues independently');
 console.log('reporting_scheduler_v3_check: passed owner-zone fourth-day boundary, late source refresh, owner note preservation, approved byte preservation, dynamic new client, next-month plans and persistent restart/idempotency.');
}finally{store?.close();await fs.rm(dir,{recursive:true,force:true});}
