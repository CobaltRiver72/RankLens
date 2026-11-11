import assert from 'node:assert/strict';
import {openReportStore,Locked} from '../server/reportStore.mjs';
import {createReportService} from '../server/reportService.mjs';
import {buildReport} from '../src/lib/report/monthly.ts';
import {monthlyInput} from './lib/brandFixture.ts';
const {store}=await openReportStore(':memory:');
const project={id:'concurrent-fixture',name:'Fixture Shop',domain:'fixture.invalid',reportingClassification:{status:'seo'}};
let pause=false, resume, arrived, gate;
function pauseValidation() {
  pause=true;
  const reached=new Promise(r=>{arrived=r;});
  gate=new Promise(r=>{resume=r;});
  return reached;
}
const vault={read:async names=>{if(pause && names.includes('prRelease')){pause=false;arrived();await gate;}return {tables:{project:[project],prRelease:[],syndication:[]}};}};
const svc=createReportService({store,vault,available:async()=>({rankings:[],grid:[]}),sendJson(){},now:()=>Date.parse('2026-11-04'),buildFor:async(p,month)=>buildReport(monthlyInput({client:p,month})),log:{warn(){}}});
const target={clientId:project.id,month:'2026-10'};
await svc.build(target);
let reached=pauseValidation();
const first=svc.editDraft({...target,patch:{selection:{pr:{limit:3}}}});
await reached;
const second=svc.editDraft({...target,patch:{blocks:[{title:'Owner note',text:'Keep these words.',after:'short'}]}});
resume();
const [a,b]=await Promise.all([first,second]);
assert.equal(a.saved,true);assert.equal(b.saved,true);
const edits=store.custom.edits(project.id,target.month).edits;
assert.equal(edits.selection.pr.limit,3);assert.equal(edits.blocks.length,1);assert.equal(edits.blocks[0].text,'Keep these words.');
assert.equal(b.before.selection.pr.limit,3);assert.equal(b.after.blocks[0].id,'cb1');
const noop=await svc.editDraft({...target,patch:{blocks:[{id:'cb1',on:true}]}});assert.equal(noop.saved,false);
// A UI section toggle also writes the whole edits object: it must wait for the
// pending selection edit, then preserve that edit as well as existing blocks.
reached=pauseValidation();
const third=svc.editDraft({...target,patch:{selection:{pr:{limit:4}}}});
await reached;
const toggle=svc.setSection({...target,section:'marketShare',hidden:true});
resume();
await Promise.all([third,toggle]);
const toggled=store.custom.edits(project.id,target.month).edits;
assert.equal(toggled.selection.pr.limit,4);assert.equal(toggled.blocks[0].text,'Keep these words.');assert.ok(toggled.hide.includes('marketShare'));
// Approval during awaited validation wins: no draft edits or approved snapshot change.
reached=pauseValidation();
const pending=svc.editDraft({...target,patch:{selection:{pr:{limit:5}}}});
await reached;
const savedBefore=JSON.stringify(store.custom.edits(project.id,target.month));
store.approve({client:project.id,month:target.month,by:'fixture',now:10});
const frozen=store.get(project.id,target.month,{body:true});
resume();
await assert.rejects(()=>pending,Locked);
assert.equal(JSON.stringify(store.custom.edits(project.id,target.month)),savedBefore);
assert.equal(store.get(project.id,target.month,{body:true}).html,frozen.html);
await assert.rejects(()=>svc.editDraft({...target,patch:{blocks:[{title:'Late',text:'No.',after:'short'}]}}),Locked);
store.close();console.log('Concurrent draft edits: delayed validation, section toggle, no-op and approval during validation passed');
