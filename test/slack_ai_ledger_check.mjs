import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {openSlackStore} from '../server/slackStore.mjs';
import {chargeFor,createSlackBot} from '../server/slackBot.mjs';
import {createSlackApi} from '../server/slackApi.mjs';
import {createCostMeasurer} from '../server/costMeasured.mjs';
const at=Date.parse('2026-11-13T20:00:00Z'),day='2026-11-13',month='2026-11';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-12,`${a} != ${b}`);
const usage={prompt_tokens:12000,prompt_tokens_details:{cached_tokens:4000,cache_write_tokens:7000,cache_write_tokens_details:{ttl_30m_tokens:3000,ttl_12h_tokens:4000}},completion_tokens:2000,completion_tokens_details:{reasoning_tokens:1000}};
const charge=chargeFor('gpt-6-luna',usage);
near(charge.usd,0.002515); // 1000 ordinary + 4000 cached + 3000 short writes + 4000 long writes, plus output.
assert.equal(charge.reasoningTokens,1000);
near(chargeFor('gpt-6-luna',{...usage,completion_tokens_details:{reasoning_tokens:0}}).usd,charge.usd);
near(chargeFor('gpt-6-luna',{prompt_tokens:300000,completion_tokens:1000}).usd,0.06075);
assert.equal(chargeFor('gpt-6-luna',null),null);
assert.equal(chargeFor('gpt-6-luna',{prompt_tokens:1,completion_tokens:1,prompt_tokens_details:{cached_tokens:2}}),null);
assert.equal(chargeFor('custom-model',{prompt_tokens:10,completion_tokens:10}).basis,'estimated');
console.log('PASS cache read/write pricing, long-context rates, reasoning counted once, and unknown usage');

const file=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'ranklens-ai-ledger-')),'slack.sqlite');
const {store}=await openSlackStore(file,{now:()=>at});
store.addAiUsage({day,usd:0.2,tokensIn:100,tokensOut:20});
store.beginAiCall({id:'one',day,model:'gpt-6-luna',purpose:'slack-answer',estimatedUsd:0.01});
const finished={model:'gpt-6-luna',status:'ok',charge,usage,requestId:'req_1',responseId:'chat_1',httpStatus:200,latencyMs:123};
store.finishAiCall('one',finished);store.finishAiCall('one',finished);
store.beginAiCall({id:'unknown',day,model:'gpt-5-nano',purpose:'model-test',estimatedUsd:0.005});
store.finishAiCall('unknown',{model:'gpt-5-nano',status:'error',latencyMs:4,httpStatus:500});
store.beginAiCall({id:'pending',day,model:'gpt-6-luna',purpose:'slack-answer',estimatedUsd:0.01});
const report=store.aiCostReport({month});
near(report.totals.usd,0.2+charge.usd);assert.equal(report.totals.calls,2);assert.equal(report.total,3);assert.equal(report.totals.unknownCalls,2);
near(report.historicalUsd,0.2);assert.equal(report.historicalCalls,1);
assert.equal(report.calls.find(r=>r.id==='one').rates.input,0.1);
assert.equal(report.calls.find(r=>r.id==='unknown').usd,null);
assert.equal(store.aiCostReport({month:'2026-10'}).totals.usd,0);
assert.throws(()=>store.aiCostReport({month:'bad'}),/Choose a month/);
const reopened=(await openSlackStore(file,{now:()=>at})).store;
near(reopened.aiCostReport({month}).totals.usd,report.totals.usd);
assert.equal(reopened.aiCostReport({month}).calls.find(r=>r.id==='pending').basis,'unknown');
const measured=await createCostMeasurer({slack:()=>store}).measured(month,month);
const openai=measured.items.find(r=>r.vendor==='OpenAI');near(openai.amount,Math.round(report.totals.usd*1e6)/1e6);
assert.equal(openai.category,'ai');
console.log('PASS persistent attempts, unknown failures, immutable pricing, historical totals, restart, idempotent settlement and Costs integration');
for(let i=0;i<55;i++)store.beginAiCall({id:`page-${i}`,day,model:'gpt-6-luna',purpose:'slack-answer',estimatedUsd:0.01});
const page1=store.aiCostReport({month,limit:50}),page2=store.aiCostReport({month,limit:50,offset:50});
assert.equal(page1.total,58);assert.equal(page1.calls.length,50);assert.equal(page2.calls.length,8);
assert.equal(new Set([...page1.calls,...page2.calls].map(r=>r.id)).size,58);
console.log('PASS complete paginated history with no duplicate rows');

let active='gpt-4.1-mini',requests=[],mode='ok',allow=true,blockedCalls=0;
const {store:testStore}=await openSlackStore(':memory:',{now:()=>at});testStore.setSetting('model',active);
const fetchImpl=async(url,init)=>{
  assert.equal(new URL(url).hostname,'api.openai.com','tests must never send a Slack message');
  const body=JSON.parse(init.body);requests.push(body);
  if(mode==='network')throw Error('network failed');
  const first=body.tool_choice!=='none';
  const proof=first?null:JSON.parse(body.messages.at(-1).content).value;
  const j={id:'chat_test',model:body.model,service_tier:'default',usage:mode==='no-usage'?undefined:usage,
    choices:[{finish_reason:'stop',message:first?{role:'assistant',content:null,tool_calls:[{id:'test_call',type:'function',function:{name:'ranklens_model_check',arguments:'{}'}}]}:{role:'assistant',content:proof}}]};
  return {ok:true,status:200,headers:new Headers({'x-request-id':'req_test'}),json:async()=>j};
};
const spend={reserve:async()=>{if(!allow)blockedCalls++;return allow?{ok:true}:{ok:false,reason:'daily limit'};},record:async()=>{}};
const bot=createSlackBot({store:testStore,spend,tools:{definitions:[]},env:{OPENAI_API_KEY:'sk-test-only'},fetchImpl,now:()=>at});
for(const id of ['gpt-5-nano','gpt-6-luna']){
  requests=[];const result=await bot.testModel(id);assert.equal(result.ok,true);assert.equal(result.model,id);assert.equal(requests.length,2);assert.ok(requests.every(r=>r.model===id));
  assert.equal(testStore.setting('model'),active,'testing does not select the model');
}
let totals=testStore.aiCostReport({month});assert.equal(totals.total,4);assert.equal(totals.totals.unknownCalls,0);
mode='network';assert.equal((await bot.testModel('gpt-6-luna')).ok,false);
mode='no-usage';assert.equal((await bot.testModel('gpt-6-luna')).ok,true);
totals=testStore.aiCostReport({month});assert.equal(totals.totals.unknownCalls,3);assert.equal(totals.total,7);
allow=false;requests=[];assert.equal((await bot.testModel('gpt-6-luna')).ok,false);assert.equal(requests.length,0);assert.equal(blockedCalls,1);
const api=createSlackApi({store:testStore,bot,sendJson:(res,code,body)=>Object.assign(res,{code,body})});
const get={};await api({method:'GET'},get,new URL('http://x/api/slack/ai-usage?month=2026-11'));assert.equal(get.code,200);assert.equal(get.body.total,7);
const bad={};await api(Object.assign(Readable.from([JSON.stringify({model:'bad model'})]),{method:'POST'}),bad,new URL('http://x/api/slack/models/test'));assert.equal(bad.code,400);
console.log('PASS both selected models complete tool tests, tests are billed and logged, no Slack messages, failed/missing usage stays unknown, and allowance is enforced');
