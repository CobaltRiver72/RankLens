import assert from 'node:assert/strict';
import {openReportStore, Locked} from '../server/reportStore.mjs';
import {createReportService} from '../server/reportService.mjs';
import {buildReport} from '../src/lib/report/monthly.ts';
import {monthlyInput} from './lib/brandFixture.ts';
import {richText} from '../src/lib/report/content.ts';
import {setTransport} from '../mcp/vaultSource.mjs';
import {registerReportCustomTools} from '../mcp/tools/reportCustom.mjs';

const project={id:'safe-fixture',name:'Fixture Shop',domain:'fixture.invalid',reportingClassification:{status:'seo'}};
const {store}=await openReportStore(':memory:');
let calls=0, loseResponse=false;
const svc=createReportService({store,vault:{read:async()=>({tables:{project:[project]}})},available:async()=>({rankings:[],grid:[]}),sendJson(){},now:()=>Date.parse('2026-11-04'),buildFor:async(p,month)=>buildReport(monthlyInput({client:p,month})),log:{warn(){}}});
const target={clientId:project.id,month:'2026-10'};
await svc.build(target);
setTransport(async(path,init={})=>{
  if(path.startsWith('/__vault/meta')) return Response.json({mtimeMs:1});
  if(path.startsWith('/__vault/tables')) return Response.json({mtimeMs:1,tables:{project:[project]}});
  if(path.startsWith('/api/reports/edits?')) {
    calls++;
    const b=JSON.parse(init.body);
    const result=await svc.editDraft({...target,patch:b.patch,dryRun:b.dryRun});
    if(loseResponse) throw Error('connection lost after save');
    return Response.json({ok:true,...result,layout:await svc.layoutRead(target)});
  }
  return Response.json({ok:false},{status:404});
});
const registered=new Map();registerReportCustomTools({registerTool:(name,def,handler)=>registered.set(name,handler)});
const call=async args=>{const r=await registered.get('edit_report_draft')(args);return {error:!!r.isError,body:JSON.parse(r.content[0].text)};};
const base={project:project.id,month:target.month};
const block={title:'Publication highlights',text:'Owner press release words and [Shop news](https://example.com/story?a=1&b=2).',after:'short'};
const preview=await call({...base,blocks:[block],dryRun:true});assert.equal(preview.body.wrote,false);assert.equal(store.custom.edits(project.id,target.month),null);calls=0;
const result=await call({...base,blocks:[block]});
assert.equal(calls,1);assert.equal(result.body.wrote,true);assert.equal(result.body.changes.find(c=>c.field==='blocks').after[0].id,'cb1');
assert.equal(store.custom.edits(project.id,target.month).edits.blocks.length,1);
const html=store.get(project.id,target.month,{body:true}).html;
assert.match(html,/Owner press release words and/);assert.match(html,/href="https:\/\/example.com\/story\?a=1&amp;b=2"/);
const noop=await call({...base,blocks:[{id:'cb1',on:true}]});assert.equal(noop.body.wrote,false);
loseResponse=true;
const uncertain=await call({...base,blocks:[{title:'Second block',text:'Saved once.',after:'short'}]});
assert.equal(uncertain.error,true);assert.match(uncertain.body.error,/may have been saved.*Read report_layout/);assert.equal(calls,3);assert.equal(store.custom.edits(project.id,target.month).edits.blocks.length,2);
loseResponse=false;
// Failure after save: fail only the refresh's project/vault reads, after initial validation.
let reads=0; // separate injected service uses the same real store
const broken=createReportService({store,vault:{read:async()=>{if(++reads>1)throw Error('redraw failed');return {tables:{project:[project]}};}},available:async()=>({rankings:[],grid:[]}),sendJson(){},now:()=>2,buildFor:async(p,month)=>buildReport(monthlyInput({client:p,month})),log:{warn(){}}});
const partial=await broken.editDraft({...target,patch:{blocks:[{id:'cb1',text:'Saved owner copy.'}]}});
assert.equal(partial.saved,true);assert.match(partial.warning,/edits were saved/);assert.equal(store.custom.edits(project.id,target.month).edits.blocks[0].text,'Saved owner copy.');
for(const text of ['[bad](javascript:alert)', '[bad](https://example.com/"onmouseover="x)', '[bad](https://user:pass@example.com/)','[bad](https://example.com\\@evil.test/)']) {
  const rendered=richText(text);assert.doesNotMatch(rendered,/<a /,text);assert.doesNotMatch(rendered,/<script/i);
}
assert.match(richText('[A < B](https://example.com/?a=1&b=2)'),/<a href="https:\/\/example.com\/\?a=1&amp;b=2" rel="noopener noreferrer">A &lt; B<\/a>/);
store.approve({client:project.id,month:target.month,by:'fixture',now:5});
await assert.rejects(()=>svc.editDraft({...target,patch:{blocks:[block]}}),Locked);
setTransport(null);store.close();console.log('Custom block tool and service write safety: PASS');
