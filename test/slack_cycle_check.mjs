import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {Readable} from 'node:stream';
import {openSlackStore} from '../server/slackStore.mjs';
import {createSlackCycle} from '../server/slackCycle.mjs';
import {createSlackWork} from '../server/slackWork.mjs';
import {createSlackBot} from '../server/slackBot.mjs';
let time=Date.parse('2026-12-02T17:05:00Z'); // 2 Dec, 9:05 AM Pacific: too early (Search Console not settled)
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'slack-cycle-')),file=path.join(dir,'slack.sqlite');
let {store}=await openSlackStore(file,{now:()=>time});
for(const m of [{slackId:'UKALRAJ01',name:'Kalraj',role:'owner'},{slackId:'UCARLOS01',name:'Carlos',role:'owner'},{slackId:'UALI00001',name:'Ali Asghar',role:'team'},{slackId:'UNAVEED01',name:'Naveed Ahmad',role:'team',does:'website team lead'},{slackId:'UWRITER01',name:'Writer',role:'team',does:'content writing'}])store.setTeamMember(m);
const reports=new Map([['c2:2026-11',{client:'c2',month:'2026-11',status:'approved',approvedAt:time-1000,builtAt:time-2000}]]);
const active=[{client:'c1',name:'SoFlo',eligibility:{included:true}},{client:'c2',name:'Old approved',eligibility:{included:true}},{client:'c3',name:'Excluded',eligibility:{included:false}}];
let built=0,approved=0,failPdf=false;
const readReport=async(c,m)=>reports.get(`${c}:${m}`)??null;
const options=()=>({store,now:()=>time,listReports:async month=>{assert.ok(month,'minute pass must never list all reports');return active;},listApprovedReports:async since=>[...reports.values()].filter(r=>r.status==='approved'&&r.approvedAt>=since).map(r=>({...r,name:r.client})),readReport,buildReport:async(c,m)=>{built++;reports.set(`${c}:${m}`,{client:c,month:m,status:'draft',builtAt:time});},reportPdf:async(c,m)=>{if(failPdf)throw new Error('PDF busy');return {bytes:Buffer.from('%PDF-fake'),stored:await readReport(c,m)};},approveReport:async(c,m,version)=>{approved++;assert.equal(reports.get(`${c}:${m}`).builtAt,version);reports.set(`${c}:${m}`,{...await readReport(c,m),status:'approved',approvedAt:time});}});
let cycle=createSlackCycle(options());const dms=[],files=[],buttons=[];
const transport={dm:async(...x)=>dms.push(x),uploadToUser:async(...x)=>files.push(x),approvalButton:async(...x)=>buttons.push(x)};
store.rememberThread("COLD","1");
await cycle.tick(transport);assert.equal(built,0,'before the 4th nothing is built and nobody is told');assert.equal(dms.length,0);
time=Date.parse('2026-12-04T17:05:00Z'); // the 4th: the monthly pass starts
await cycle.tick(transport);assert.equal(built,1);assert.equal(buttons.length,1,'one message for the month');assert.equal(files.length,0);assert.match(buttons[0][1].head,/^1 draft ready for November 2026/);assert.equal(buttons[0][1].items.length,1);assert.equal(dms.length,0,'the count is in the same message');
store.close();({store}=await openSlackStore(file,{now:()=>time}));cycle=createSlackCycle(options());assert.ok(store.inThread("COLD","1"));await cycle.tick(transport);assert.equal(built,1);assert.equal(buttons.length,1);assert.equal(dms.length,0);
const nonce=buttons[0][1].items[0].nonce;
assert.equal((await cycle.approve(nonce,'UCARLOS01')).ok,false);assert.equal(approved,0);
assert.equal((await cycle.approve('made-up','UKALRAJ01')).ok,false);
const original=reports.get('c1:2026-11');reports.set('c1:2026-11',{...original,builtAt:time+1});assert.match((await cycle.approve(nonce,'UKALRAJ01')).text,/draft changed/i);reports.set('c1:2026-11',original);
// Signed interactivity: raw form bytes, 5-minute window, Kalraj id, no model or arbitrary URL.
const slack=[],sendJson=(res,code,body)=>Object.assign(res,{code,body});
const bot=createSlackBot({store,cycle,tools:{definitions:[]},spend:{},env:{SLACK_BOT_TOKEN:'fake',SLACK_SIGNING_SECRET:'test-secret'},fetchImpl:async(url,init)=>{assert.ok(url.startsWith('https://slack.com/api/'));slack.push(JSON.parse(init.body));return {ok:true,json:async()=>({ok:true})};},sendJson,now:()=>time,log:{warn(){}}});
async function click(user,secret='test-secret',offset=0){const body=new URLSearchParams({payload:JSON.stringify({type:'block_actions',user:{id:user},channel:{id:'D1'},message:{ts:'1'},actions:[{action_id:'ranklens_approve',value:nonce}]})}).toString();const ts=String(Math.floor(time/1000)+offset),sig='v0='+crypto.createHmac('sha256',secret).update(`v0:${ts}:${body}`).digest('hex');const req=Readable.from([Buffer.from(body)]);req.method='POST';req.headers={'x-slack-request-timestamp':ts,'x-slack-signature':sig};const res={};await bot.handleInteraction(req,res);await bot.idle();return res;}
assert.equal((await click('UKALRAJ01','wrong')).code,401);assert.equal((await click('UKALRAJ01','test-secret',-600)).code,401);assert.equal(approved,0);
assert.match((await click('UCARLOS01')).body.text,/Only Kalraj/);assert.equal(approved,0);
assert.equal((await click('UKALRAJ01')).code,200);assert.equal(approved,1);assert.match(slack.at(-1).text,/Nothing was sent to the client/);
await click('UKALRAJ01');assert.equal(approved,1);
failPdf=true;await assert.rejects(()=>cycle.tick(transport));assert.equal(files.length,0);failPdf=false;await cycle.tick(transport);assert.equal(files.length,1);assert.equal(files[0][0],'UALI00001');assert.match(files[0][1].comment,/approved by Kalraj/);assert.match(files[0][1].comment,/Client message draft/);await cycle.tick(transport);assert.equal(files.length,1);
// Team closure with exact matching, Does, kind allowlist, ownership and link from the actual user's words.
let work=[{id:'w1',projectId:'c1',kind:'title-meta',area:'onpage',title:'Fix homepage title',status:'planned',plannedFor:'2026-12'},{id:'w2',projectId:'c1',kind:'tracking-setup',area:'technical',title:'Set up tracking',status:'planned'},{id:'w3',projectId:'c1',kind:'blog',area:'content',title:'Write a tint guide',status:'planned'},{id:'w4',projectId:'c1',kind:'schema',area:'onpage',title:'Fix schema',status:'planned',owner:'Someone Else'}];
const vault={read:async()=>({mtimeMs:1,tables:{workItem:structuredClone(work)}}),patch:async ops=>{for(const op of ops)work=work.map(w=>w.id===op.row.id?op.row:w);return {ok:true};}};
const close=createSlackWork({store,vault,now:()=>time});
const ctx={fromSlackId:'UNAVEED01',text:'done: Fix homepage title, https://soflosuds.com/proof'};
assert.match((await close({project:'c1',task:'w1',proof:'https://soflosuds.com/proof'},ctx)).exactReply,/Marked done/);assert.equal(work[0].status,'done');assert.equal(work[0].doneOn,'2026-12-04');assert.deepEqual(work[0].evidenceUrls,['https://soflosuds.com/proof']);assert.equal(work[0].doneBy,'owner');assert.equal(store.recentCompletions(0).length,1);
assert.match((await close({project:'c1',task:'w2',proof:'https://proof.test'}, {...ctx,text:'done: Set up tracking, https://proof.test'})).exactReply,/stays with Kalraj/);assert.equal(work[1].status,'planned');
assert.match((await close({project:'c1',task:'w4',proof:'https://proof.test'}, {...ctx,text:'done: Fix schema, https://proof.test'})).exactReply,/named owner/);
assert.match((await close({project:'c1',task:'w3',proof:'https://proof.test'}, {...ctx,fromSlackId:'UWRITER01',text:'done: Write a tint guide, https://proof.test'})).exactReply,/Marked done/);
assert.match((await close({project:'c1',task:'w1',proof:'https://invented.test'},ctx)).exactReply,/your own/);
assert.match((await close({project:'c1',task:'w1',proof:'https://proof.test'}, {...ctx,text:'please close task https://proof.test'})).exactReply,/only when it fits/);
store.close();fs.rmSync(dir,{recursive:true,force:true});console.log('slack_cycle_check: all passed (monthly, restart, signed approval, Kalraj only, stale draft, Ali handoff, allowed/refused task closure)');
