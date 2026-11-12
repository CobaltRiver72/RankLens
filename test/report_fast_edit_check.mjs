import assert from 'node:assert/strict';
import {openReportStore} from '../server/reportStore.mjs';
import {createReportService} from '../server/reportService.mjs';
import {createInProcessFetch} from '../server/inProcessFetch.mjs';
import {buildReport} from '../src/lib/report/monthly.ts';
import {monthlyInput} from './lib/brandFixture.ts';
import {setTransport} from '../mcp/vaultSource.mjs';
import {registerReportCustomTools} from '../mcp/tools/reportCustom.mjs';
const project={id:'fast-fixture',name:'Fixture Shop',domain:'fixture.invalid',reportingClassification:{status:'seo'}};
const {store}=await openReportStore(':memory:');let availabilityReads=0,editBodies=[];
const sendJson=(res,status,body)=>{res.statusCode=status;res.setHeader('content-type','application/json');res.end(JSON.stringify(body));};
const svc=createReportService({store,vault:{read:async()=>({tables:{project:[project],trackedKeyword:[],prRelease:[],syndication:[]}})},available:async()=>{availabilityReads++;return {rankings:[],grid:[]};},sendJson,now:()=>Date.parse('2026-11-04'),buildFor:async(p,month)=>buildReport(monthlyInput({client:p,month})),log:{warn(){}}});
const target={clientId:project.id,month:'2026-10'};
try {
 await svc.build(target);
 const local=createInProcessFetch((req,res)=>svc.handle(req,res,new URL(req.url,'http://fixture')));
 const post=async b=>{const r=await local('/api/reports/edits?client=fast-fixture&month=2026-10',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)});return {status:r.status,body:await r.json()};};
 const block={title:'Fixture block',text:'Owner-approved test copy.',after:'short'};
 let before=availabilityReads;let fast=await post({patch:{blocks:[block]},dryRun:true,includeLayout:false});assert.equal(fast.status,200);assert.equal(fast.body.after.blocks[0].id,'cb1');assert.equal(fast.body.layout,undefined);assert.equal(fast.body.warningsLoaded,false);assert.match(fast.body.layoutWarning,/warnings were not loaded.*report_layout/);assert.equal(availabilityReads,before,'Fast preview does not load layout options');assert.equal(store.custom.edits(project.id,target.month),null);
 const normal=await post({patch:{blocks:[block]},dryRun:true});assert.equal(normal.status,200);assert.ok(normal.body.layout);assert.ok(availabilityReads>before,'Default response retains its full layout');
 before=availabilityReads;fast=await post({patch:{blocks:[block]},includeLayout:false});assert.equal(fast.body.saved,true);assert.equal(fast.body.after.blocks[0].id,'cb1');assert.equal(availabilityReads,before);assert.equal(store.custom.edits(project.id,target.month).edits.blocks.length,1);
 const noChange=await post({patch:{blocks:[{id:'cb1',on:true}]},includeLayout:false});assert.equal(noChange.body.saved,false);assert.equal(noChange.body.after.blocks[0].id,'cb1');
 const invalid=await post({patch:{blocks:[block]},includeLayout:'false'});assert.equal(invalid.status,400);assert.equal(store.custom.edits(project.id,target.month).edits.blocks.length,1);
 before=availabilityReads;const invalidSelection=await post({patch:{selection:{rankings:{items:{missing:{before:'2026-10-01'}}}}},dryRun:true,includeLayout:false});assert.equal(invalidSelection.status,400);assert.ok(availabilityReads>before,'Fast response does not skip selection evidence validation');
 setTransport(async(path,init={})=>{
  if(path.startsWith('/__vault/meta'))return Response.json({mtimeMs:1});
  if(path.startsWith('/__vault/tables'))return Response.json({mtimeMs:1,tables:{project:[project]}});
  if(path.startsWith('/api/reports/edits?')){editBodies.push(JSON.parse(init.body));return local(path,init);}
  return Response.json({ok:false},{status:404});
 });
 const registered=new Map();registerReportCustomTools({registerTool:(name,def,handler)=>registered.set(name,handler)});
 const call=async args=>{const r=await registered.get('edit_report_draft')(args);assert.ok(!r.isError,JSON.stringify(r));return JSON.parse(r.content[0].text);};
 before=availabilityReads;let result=await call({project:project.id,month:target.month,blocks:[{title:'Second',text:'Another test item.',after:'short'}],dryRun:true});assert.equal(editBodies.at(-1).includeLayout,false);assert.equal(result.blocks.at(-1).id,'cb2');assert.equal(result.wrote,false);assert.equal(result.warningsLoaded,false);assert.match(result.warnings.join(' '),/warnings were not loaded.*report_layout/);assert.equal(availabilityReads,before);
 result=await call({project:project.id,month:target.month,blocks:[{title:'Second',text:'Another test item.',after:'short'}],dryRun:false});assert.equal(editBodies.at(-1).includeLayout,false);assert.equal(result.blocks.at(-1).id,'cb2');assert.equal(result.wrote,true);assert.equal(result.warningsLoaded,false);assert.match(result.warnings.join(' '),/warnings were not loaded.*report_layout/);assert.equal(availabilityReads,before);
 const saved=structuredClone(store.custom.edits(project.id,target.month).edits);saved.content={...(saved.content??{}),'retired-fixture/item':{text:'Kept owner wording'}};store.custom.saveEdits({client:project.id,month:target.month,edits:saved,by:'owner',now:10});
 const full=await post({patch:{blocks:[{id:'cb2',on:true}]},dryRun:true});assert.ok(full.body.layout.warnings.some(w=>w.includes('retired-fixture/item')),'The fixture has an actual saved report warning');
 before=availabilityReads;const noop=await call({project:project.id,month:target.month,blocks:[{id:'cb2',on:true}],dryRun:true});assert.equal(noop.wrote,false);assert.equal(noop.warningsLoaded,false);assert.match(noop.warnings.join(' '),/warnings were not loaded.*report_layout/);assert.equal(availabilityReads,before,'No-op leaves detailed warnings unloaded');
 const savedNoop=await call({project:project.id,month:target.month,blocks:[{id:'cb2',on:true}],dryRun:false});assert.equal(savedNoop.wrote,false);assert.equal(savedNoop.warningsLoaded,false);assert.match(savedNoop.warnings.join(' '),/warnings were not loaded.*report_layout/);assert.equal(availabilityReads,before);
 store.approve({client:project.id,month:target.month,by:'test',now:5});const locked=await post({patch:{blocks:[block]},includeLayout:false});assert.equal(locked.status,409);assert.equal(store.custom.edits(project.id,target.month).edits.blocks.length,2);
 console.log('Fast edit response: default full layout, preview, saved block IDs, no-op, invalid option, MCP transport and approved lock PASS');
} finally {setTransport(null);store.close();}
