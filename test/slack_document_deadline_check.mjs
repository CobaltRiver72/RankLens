import assert from 'node:assert/strict';
import {openSlackStore} from '../server/slackStore.mjs';
import {createSlackBot} from '../server/slackBot.mjs';
import {beforeAbort,deadline} from '../server/slackDeadline.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// A plain one-at-a-time queue: the bot's document deadline is what this file tests, not the PDF job list (test/slack_serial_pdf_check.mjs).
const serialPdf=make=>{let chain=Promise.resolve();return(...a)=>{const run=chain.then(()=>make(...a));chain=run.catch(()=>{});return run;};};
const response=body=>({ok:true,status:200,json:async()=>body});
const documentTools=['report_pdf','refresh_report','client_document'];
const results=[];
for(const tool of [...documentTools,'read']){
  const {store}=await openSlackStore(':memory:');
  const posts=[],methods=[];
  let modelCalls=0,renderFinished;
  const done=new Promise(resolve=>renderFinished=resolve);
  const render=serialPdf(async()=>{await sleep(150);return Buffer.from('PDF');});
  const earlier=render(); // The requested document queues behind this real serialPdf job.
  const bot=createSlackBot({store,spend:{reserve:async()=>({ok:true}),record:async()=>{}},
    tools:{definitions:[{function:{name:tool}}],run:async(_name,_args,ctx)=>{
      try{const bytes=await render();await ctx.uploadFile({filename:'test.pdf',title:'Test',bytes});return {text:'Attached'};}
      finally{renderFinished();}
    }},
    env:{SLACK_BOT_TOKEN:'fake',OPENAI_API_KEY:'fake'},answerTimeoutMs:180,documentAnswerTimeoutMs:700,networkTimeoutMs:1000,holdAfterMs:5000,
    fetchImpl:async(url,init)=>{
      if(url.includes('api.openai.com'))return response({choices:[{message:modelCalls++===0?{tool_calls:[{id:'call',function:{name:tool,arguments:'{}'}}]}:{content:'Attached'}}]});
      if(url==='https://files.test/upload'){await sleep(60);init.signal.throwIfAborted();return {ok:true};}
      const method=new URL(url).pathname.split('/').pop();methods.push(method);
      if(method==='files.getUploadURLExternal')return response({ok:true,file_id:'F',upload_url:'https://files.test/upload'});
      if(method==='chat.postMessage')posts.push(JSON.parse(init.body).text);
      return response({ok:true,user:{real_name:'User'}});
    },sendJson(){},log:{warn(){}}});
  const start=performance.now();
  await bot.processEvent({authorizations:[{user_id:'BOT'}],event:{type:'app_mention',channel:'C',user:'U',ts:'1',text:'please read stored data'}});
  const elapsed=performance.now()-start;
  if(documentTools.includes(tool)){
    assert.ok(elapsed>180 && elapsed<700,`${tool}: ${elapsed} ms`);
    assert.deepEqual(posts,['Attached']);assert.ok(methods.includes('files.completeUploadExternal'));
  }else{
    assert.match(posts[0],/too long/);assert.ok(elapsed<280,'ordinary reads retain the short budget');
  }
  await earlier;await done;
  if(tool==='read')assert.ok(!methods.includes('files.getUploadURLExternal'),'late render cannot upload after the short deadline');
  results.push({tool,elapsedMs:Math.round(elapsed),attached:posts[0]==='Attached'});
  store.close();
}
// The longer budget still expires; repeated document rounds cannot renew it.
const total=deadline(60),started=performance.now();
try {
  total.extendTo(180);
  const repeat=setInterval(()=>total.extendTo(180),25);
  try {await assert.rejects(beforeAbort(total.signal,()=>new Promise(()=>{})),{name:'TimeoutError'});}
  finally {clearInterval(repeat);}
  assert.ok(performance.now()-started<300);
  total.extendTo(1000);assert.ok(total.signal.aborted,'extension cannot revive expired work');
}finally{total.close();}
console.log(JSON.stringify({normalProductionBudgetMs:90000,documentProductionBudgetMs:300000,queueRenderUpload:results}));
// A stalled document still times out and frees admission; it does not become an unlimited job.
{
  const {store}=await openSlackStore(':memory:');let hang=true;const posts=[];
  const bot=createSlackBot({store,spend:{reserve:async()=>({ok:true}),record:async()=>{}},
    tools:{definitions:[{function:{name:'report_pdf'}}],run:async()=>new Promise(()=>{})},
    env:{SLACK_BOT_TOKEN:'fake',OPENAI_API_KEY:'fake'},answerTimeoutMs:100,documentAnswerTimeoutMs:300,networkTimeoutMs:1000,holdAfterMs:5000,
    fetchImpl:async(url,init)=>{
      if(url.includes('api.openai.com'))return response({choices:[{message:hang?{tool_calls:[{id:'call',function:{name:'report_pdf',arguments:'{}'}}]}:{content:'Ready'}}]});
      if(url.includes('chat.postMessage'))posts.push(JSON.parse(init.body).text);
      return response({ok:true,user:{real_name:'User'}});
    },sendJson(){},log:{warn(){}}});
  const payload={authorizations:[{user_id:'BOT'}],event:{type:'app_mention',channel:'C',user:'U',ts:'1',text:'send report'}};
  const start=performance.now();await bot.processEvent(payload);const elapsed=performance.now()-start;
  assert.ok(elapsed>=200 && elapsed<450,`document timeout: ${elapsed} ms`);
  assert.match(posts[0],/too long/);
  hang=false;await bot.processEvent({...payload,event:{...payload.event,ts:'2'}});assert.equal(posts[1],'Ready');
  store.close();console.log('stalled document: longer deadline expires and the next answer is admitted');
}
