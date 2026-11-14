import assert from 'node:assert/strict';import {Readable}from'node:stream';
import {openReportStore}from'../server/reportStore.mjs';import{createReportService}from'../server/reportService.mjs';import{buildReport}from'../src/lib/report/monthly.ts';
const{store}=await openReportStore(':memory:');const projects=['slow','sync','fail','approved','ui','pending','restart','flaky','cut'].map(id=>({id,name:id,createdAt:1,reportingClassification:{status:'seo'}}));let reads=0,builds=0,failNext=false;const gates=new Map();
const hold=id=>{let release;const promise=new Promise(r=>release=r);gates.set(id,{promise,release});return release;};
const until=async fn=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setImmediate(r));}throw Error('Fixture did not reach its real state');};
const makeService=()=>createReportService({store,vault:{read:async()=>{reads++;return{tables:{project:projects}};}},now:()=>Date.parse('2026-11-06T12:00:00Z'),buildFor:async p=>{builds++;if(gates.has(p.id))await gates.get(p.id).promise;if(p.id==='fail'&&failNext)throw Error('fixture source failure');return buildReport({client:p,month:'2026-10',today:'2026-11-06',gsc:null,work:[],links:[],prReleases:[],syndication:[],issues:[]});},sendJson(res,status,body){res.statusCode=status;res.body=body;},log:{warn(){}}});
let svc=makeService();
const route=async(method,url,body)=>{const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);req.method=method;req.headers={'content-type':'application/json'};const res={};await svc.handle(req,res,new URL(url,'http://fixture'));return{status:res.statusCode,body:res.body};};
const start=id=>route('POST',`/api/reports/build?client=${id}&month=2026-10`,{background:true});
const status=(id,job)=>route('GET',`/api/reports/build-status?client=${id}&month=2026-10${job?'&job='+job:''}`);
try{
 const dry=await route('POST','/api/reports/build?client=sync&month=2026-10',{dryRun:true});assert.equal(dry.body.dryRun,true);assert.equal(builds,0);assert.equal(store.get('sync','2026-10'),null);assert.equal((await route('POST','/api/reports/build?client=sync&month=invalid',{dryRun:true})).status,400);
 const release=hold('slow');let first=await start('slow');assert.equal(first.status,202,JSON.stringify(first));assert.equal(first.body.job.state,'running');await until(()=>builds===1);
 const second=await start('slow');assert.equal(second.body.job.id,first.body.job.id);assert.equal(builds,1,'Duplicate background requests coalesce');
 const beforeReads=reads;const pendingStatus=await status('slow',first.body.job.id);assert.equal(pendingStatus.body.job.state,'running');assert.equal(reads,beforeReads,'Status never scans the vault');assert.ok(!JSON.stringify(pendingStatus.body).includes('<html'),'Status does not return report HTML');
 const syncWait=route('POST','/api/reports/build?client=slow&month=2026-10',{});await new Promise(r=>setImmediate(r));release();await until(()=>store.get('slow','2026-10'));
 const syncJoined=await syncWait;assert.equal(syncJoined.status,200);assert.ok(syncJoined.body.report.html);assert.equal(builds,1,'Synchronous caller joins the existing builder');assert.equal((await status('slow',first.body.job.id)).body.job.state,'complete');
 const sync=await route('POST','/api/reports/build?client=sync&month=2026-10',{});assert.equal(sync.status,200);assert.ok(sync.body.report.html,'Default synchronous API remains compatible');
 await route('POST','/api/reports/build?client=fail&month=2026-10',{});const prior=JSON.stringify(store.get('fail','2026-10',{body:true}));failNext=true;const bad=await start('fail');await until(()=>store.get('fail','2026-10')&&builds>=4);await new Promise(r=>setImmediate(r));assert.equal((await status('fail',bad.body.job.id)).body.job.state,'failed');assert.equal(JSON.stringify(store.get('fail','2026-10',{body:true})),prior,'Failed updates retain the saved draft');
 await route('POST','/api/reports/build?client=approved&month=2026-10',{});store.approve({client:'approved',month:'2026-10',by:'fixture owner',now:1});const frozen=JSON.stringify(store.get('approved','2026-10',{body:true}));const count=builds;assert.equal((await start('approved')).status,409);assert.equal(builds,count);assert.equal((await status('approved')).body.job.state,'idle');assert.equal(JSON.stringify(store.get('approved','2026-10',{body:true})),frozen);
 const oldId=first.body.job.id;svc=makeService();assert.equal((await status('slow',oldId)).body.job.state,'complete','Jobs are kept in the job list: an update that really finished before the restart is still complete (jobs v1)');
 const originalFetch=globalThis.fetch;let oneReads=0;globalThis.fetch=async(url,init={})=>{if(String(url).includes('/one?'))oneReads++;const result=await route(init.method??'GET',url,init.body?JSON.parse(init.body):undefined);return new Response(JSON.stringify(result.body),{status:result.status,headers:{'content-type':'application/json'}});};
 try{
  const{reportBuildBackground}=await import('../src/lib/reports/client.ts');const releaseUi=hold('ui');setTimeout(releaseUi,5);const ui=await reportBuildBackground('ui','2026-10',undefined,{pollMs:1,maxWaitMs:1000});assert.ok('report'in ui);assert.equal(oneReads,1,'UI fetches the full report exactly once after completion');
  await assert.rejects(reportBuildBackground('fail','2026-10',undefined,{pollMs:1,maxWaitMs:1000}),/previous saved draft is unchanged/,'Actual job failures reach the UI clearly');
  const releasePending=hold('pending');const pending=await reportBuildBackground('pending','2026-10',undefined,{pollMs:1,maxWaitMs:5});assert.equal(pending.pending,true,'A long build is still-running, not a false error');const same=await start('pending');assert.equal(same.body.job.id,pending.job.id);releasePending();
  const releaseRestart=hold('restart');const previousFetch=globalThis.fetch;globalThis.fetch=async(url,init)=>{const response=await previousFetch(url,init);if(String(url).includes('/build?client=restart'))svc=makeService();return response;};
  await assert.rejects(reportBuildBackground('restart','2026-10',undefined,{pollMs:1,maxWaitMs:1000}),error=>error.code==='build-interrupted','UI explicitly detects a restarted server instead of reporting success');releaseRestart();
  // A restart while the draft is being followed is not a dead end (2026-11-13, live: "Couldn't check the report update").
  // (a) The poll itself fails for a while (the server is starting): it keeps asking and the report arrives.
  {
    let lost=0;const keep=globalThis.fetch;globalThis.fetch=async(url,init)=>{if(String(url).includes('/build-status')&&lost<4){lost++;throw new TypeError('fetch failed');}return keep(url,init);};
    const releaseFlaky=hold('flaky');setTimeout(releaseFlaky,20);
    try{const flaky=await reportBuildBackground('flaky','2026-10',undefined,{pollMs:2,maxWaitMs:3000});assert.ok('report'in flaky&&!flaky.interrupted,'transient poll failures are retried');assert.ok(lost>=1,'the poll really failed');}finally{globalThis.fetch=keep;}
  }
  // (b) The server forgot the update (restart) and a saved draft exists: that draft is shown and the result says the update was cut off.
  {
    await route('POST','/api/reports/build?client=cut&month=2026-10',{});
    const releaseCut=hold('cut');const keep=globalThis.fetch;globalThis.fetch=async(url,init)=>{const response=await keep(url,init);if(String(url).includes('/build?client=cut'))svc=makeService();return response;};
    try{const cut=await reportBuildBackground('cut','2026-10',undefined,{pollMs:1,maxWaitMs:1000});assert.equal(cut.interrupted,true,'an interrupted update says so');assert.ok(cut.report?.html,'and the saved draft is returned');}finally{globalThis.fetch=keep;releaseCut();}
  }
 }finally{globalThis.fetch=originalFetch;}
 console.log('report_background_build_check PASS: real async routes, sync compatibility, coalescing, lightweight status, failures, approved freeze, restart detection, UI completion/pending and one full-report fetch');
}finally{for(const g of gates.values())g.release();await new Promise(r=>setImmediate(r));store.close();}
