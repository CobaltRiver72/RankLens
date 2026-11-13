import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {Readable} from 'node:stream';
import {openSlackStore} from '../server/slackStore.mjs';
import {createSlackBot} from '../server/slackBot.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const never=()=>new Promise(()=>{});
const response=body=>({ok:true,status:200,json:async()=>body});
const say={choices:[{message:{content:'Ready'},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:10}};
const payload=n=>({type:'event_callback',event_id:`ev${n}`,authorizations:[{user_id:'UBOT'}],event:{type:'app_mention',channel:'C1',user:'UUSER',ts:String(n),text:'show rankings'}});
async function fixture({mode='ok',answerTimeoutMs=160,networkTimeoutMs=1000}={}) {
  const {store}=await openSlackStore(':memory:');store.setTeamMember({slackId:'UUSER0001',name:'User',role:'team'});
  let aiCalls=0,active=0,peak=0,lateResolve;
  const posts=[],signals=[];
  const fetchImpl=async(url,init)=>{
    signals.push(init.signal);assert.ok(init.signal);
    if(url.includes('api.openai.com')){
      aiCalls++;active++;peak=Math.max(peak,active);
      init.signal.addEventListener('abort',()=>active--,{once:true});
      if(mode==='hang-headers')return never();
      if(mode==='hang-body')return {ok:true,status:200,json:never};
      if(mode==='error')throw new Error('connection failed');
      if(mode==='429')return {ok:false,status:429,json:async()=>({error:{message:'rate limited'}})};
      if(mode==='slow-round')await sleep(70);
      if(['tool','slow-round','upload'].includes(mode))return response({choices:[{message:{tool_calls:[{id:'t',function:{name:'read',arguments:'{}'}}]}}]});
      return response(say);
    }
    if(url==='https://files.test/upload')return never();
    const method=new URL(url).pathname.split('/').pop();
    if(method==='files.getUploadURLExternal')return response({ok:true,upload_url:'https://files.test/upload',file_id:'F'});
    if(mode==='hang-slack'||(mode==='hang-delivery'&&method==='chat.postMessage'))return never();
    if(mode==='hang-history'&&method==='conversations.replies')return {ok:true,status:200,json:never};
    if(method==='chat.postMessage'||method==='chat.update')posts.push(JSON.parse(init.body));
    return response({ok:true,ts:'hold.1',user:{real_name:'User'},messages:[]});
  };
  const tools={definitions:[{type:'function',function:{name:'read',parameters:{type:'object',properties:{}}}}],run:async(_name,_args,ctx)=>mode==='slow-round'?{text:'Read'}:mode==='upload'?ctx.uploadFile({filename:'test.pdf',bytes:Buffer.from('test'),title:'test'}):new Promise(r=>lateResolve=r)};
  const bot=createSlackBot({store,spend:{reserve:async()=>({ok:true}),record:async()=>{}},tools,env:{SLACK_BOT_TOKEN:'fake',SLACK_SIGNING_SECRET:'secret',OPENAI_API_KEY:'fake'},fetchImpl,sendJson:(r,code,body)=>Object.assign(r,{code,body}),answerTimeoutMs,networkTimeoutMs,holdAfterMs:5000,log:{warn(){}}});
  return {bot,store,posts,signals,counts:()=>({aiCalls,peak}),release:()=>lateResolve?.({text:'Late result'}),setMode:m=>mode=m};
}
// Retry header on the first delivery must process; duplicates stay deduplicated.
const f=await fixture();
const event=payload(1),raw=JSON.stringify(event),ts=String(Math.floor(Date.now()/1000));
const signature='v0='+crypto.createHmac('sha256','secret').update(`v0:${ts}:${raw}`).digest('hex');
async function deliver(){const req=Readable.from([Buffer.from(raw)]);req.method='POST';req.headers={'x-slack-request-timestamp':ts,'x-slack-signature':signature,'x-slack-retry-num':'1'};const res={};await f.bot.handle(req,res);assert.equal(res.code,200);await f.bot.idle();}
await deliver();await deliver();assert.equal(f.counts().aiCalls,1);assert.equal(f.posts.length,1);f.store.close();
// Reserve five slots before any awaits, bound stalled bodies, release them, then admit a fresh answer.
const c=await fixture({mode:'hang-body'}),began=performance.now();
await Promise.all(Array.from({length:8},(_,i)=>c.bot.processEvent(payload(i+10))));
const elapsed=performance.now()-began;
assert.equal(c.counts().peak,5);assert.equal(c.counts().aiCalls,5);
assert.equal(c.posts.filter(p=>p.text.includes('at once')).length,3);
assert.equal(c.posts.filter(p=>p.text.includes('too long')).length,5);
assert.ok(elapsed<500,`hung bodies took ${elapsed} ms`);
c.setMode('ok');await c.bot.processEvent(payload(30));assert.equal(c.posts.at(-1).text,'Ready');c.store.close();
for(const mode of ['hang-headers','hang-history','hang-slack','hang-delivery','tool','slow-round','upload','error','429']) {
  const x=await fixture({mode});const e=payload(40);if(mode==='hang-history')e.event.thread_ts='older';
  const start=performance.now();await x.bot.processEvent(e);assert.ok(performance.now()-start<500,mode);
  if(mode==='tool'){const n=x.counts().aiCalls,p=x.posts.length;x.release();await sleep(20);assert.equal(x.counts().aiCalls,n);assert.equal(x.posts.length,p,'late tool result cannot post or start a new model round');}
  if(!['hang-slack','hang-delivery'].includes(mode))assert.equal(x.posts.length,1,mode);
  x.store.close();
}
console.log(JSON.stringify({unseenRetryAnswersBefore:0,unseenRetryAnswersAfter:1,peakAnswersBefore:6,peakAnswersAfter:5,fixtureDeadlineMs:160,observedHungBatchMs:+elapsed.toFixed(1),productionOverallDeadlineMs:90000}));
