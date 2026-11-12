// GET-only capture/replay acceptance harness. All report/evidence writes use isolated memory.
// Capture: node --import tsx scripts/reporting-repair-preview.mjs --capture --saved-connection
// Replay:  node --import tsx scripts/reporting-repair-preview.mjs --offline [--pdf]
// Private client evidence is intentionally kept outside git, never in source fixtures.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const args=new Set(process.argv.slice(2));
const capture=args.has('--capture');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const privateDir=process.env.RANKLENS_ACCEPTANCE_PRIVATE || '/private/tmp/ranklens-reporting-v3';
const outDir=process.env.RANKLENS_ACCEPTANCE_OUTPUT || path.join(root,'client-data/reporting-v3-preview');
const cacheFile=process.env.RANKLENS_ACCEPTANCE_CACHE || path.join(privateDir,'acceptance-cache.json');
await fs.mkdir(privateDir,{recursive:true});await fs.mkdir(outDir,{recursive:true});
let cache=await fs.readFile(cacheFile,'utf8').then(JSON.parse).catch(()=>({version:1,capturedAt:new Date().toISOString(),responses:{}}));
const missingFrozenReads=new Set();
let cookie,base,reads=0,active=0;const waiters=[],pending=new Map();
async function connection(){
 if(cookie)return;
 let env=process.env;
 if(!env.RANKLENS_URL||!env.RANKLENS_PASSWORD){
  if(!args.has('--saved-connection'))throw Error('Supply RankLens connection variables or --saved-connection.');
  const config=JSON.parse(await fs.readFile(path.join(os.homedir(),'.claude.json'),'utf8'));
  function find(v){if(v&&typeof v==='object'){if(v.env?.RANKLENS_URL&&v.env?.RANKLENS_PASSWORD)return v.env;for(const x of Object.values(v)){const got=find(x);if(got)return got;}}}
  env=find(config);if(!env)throw Error('Saved RankLens connection unavailable.');
 }
 base=env.RANKLENS_URL.replace(/\/$/,'');
 const r=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.RANKLENS_PASSWORD}),redirect:'manual'});
 cookie=r.headers.getSetCookie().find(c=>c.startsWith('rl_session='))?.split(';')[0];if(!cookie)throw Error('Read-only capture could not sign in.');
}
async function saveCache(){await fs.writeFile(cacheFile,JSON.stringify(cache));}
async function fetchRemote(url,init={}){
 if((init.method||'GET')!=='GET')throw Error(`External mutation refused: ${init.method} ${url}`);
 if(!url.startsWith('/'))throw Error('Only same-service GET paths are allowed.');
 if(cache.responses[url]){const r=cache.responses[url];return new Response(Buffer.from(r.bytes,'base64'),{status:r.status,headers:r.headers});}
 if(!capture){missingFrozenReads.add(url);throw Error(`Missing frozen GET: ${url}`);}
 if(!pending.has(url))pending.set(url,(async()=>{
  await connection();if(active>=3)await new Promise(r=>waiters.push(r));active++;
  try{
   const r=await fetch(base+url,{headers:{cookie},signal:AbortSignal.timeout(60_000)});const bytes=Buffer.from(await r.arrayBuffer());
   const saved={status:r.status,headers:{'content-type':r.headers.get('content-type')||'application/json'},bytes:bytes.toString('base64')};
   cache.responses[url]=saved;reads++;if(reads%15===0)console.log(JSON.stringify({capturedReads:reads,cached: Object.keys(cache.responses).length}));return saved;
  }finally{active--;waiters.shift()?.();}
 })());
 const r=await pending.get(url);return new Response(Buffer.from(r.bytes,'base64'),{status:r.status,headers:r.headers});
}
async function read(url){const r=await fetchRemote(url);const b=await r.json();if(!r.ok||b?.ok===false)throw Error(`Stored read unavailable: ${url} (${r.status}: ${b?.message||b?.code||''})`);return b;}
function jsonResponse(body){return new Response(JSON.stringify(body),{headers:{'content-type':'application/json'}});}
// Bootstrap from the parent's already captured small-table snapshot when available.
if(!Object.keys(cache.responses).length){
 const bootstrap=await fs.readFile(path.join(privateDir,'live-reads.json'),'utf8').then(JSON.parse).catch(()=>({}));
 for(const [url,body]of Object.entries(bootstrap))cache.responses[url]={status:200,headers:{'content-type':'application/json'},bytes:Buffer.from(JSON.stringify(body)).toString('base64')};
}
const names=['project','workItem','linkPlanItem','prRelease','syndication','issue','annotation','googleUpdate','trackedKeyword','servicePage','profileEntry','reportAgency'];
let tableRead=Object.entries(cache.responses).find(([url])=>url.startsWith('/__vault/tables?names=project,workItem'));
const rawTables=tableRead?JSON.parse(Buffer.from(tableRead[1].bytes,'base64')).tables:(await read('/__vault/tables?names='+encodeURIComponent(names.join(',')))).tables;
// The bootstrap intentionally omitted large issue histories. Fetch just missing small/report tables.
const missing=names.filter(n=>!Array.isArray(rawTables[n]));
if(missing.length){const extra=await read('/__vault/tables?names='+encodeURIComponent(missing.join(',')));Object.assign(rawTables,extra.tables);}
const selectedNames=process.env.RANKLENS_ACCEPTANCE_CLIENTS?.split('|') || ['407 Sunset Customs','Orlando Car Care','Harco Detailing','EVO Solution','Curbside Detail'];
const selected=selectedNames.map(name=>{const p=rawTables.project.find(p=>p.name===name&&!p.trashedAt&&!p.deletedAt);assert.ok(p,`Actual client ${name}`);return p;});
const months=process.env.RANKLENS_ACCEPTANCE_MONTHS?.split('|') || ['2026-10','2026-11'];
const clients=new Map();
for(const p of selected){
 const id=encodeURIComponent(p.id), layouts={},rows={};
 const [organic,maps,matrix,activity,baseline,grids]=await Promise.all([
  read(`/api/market/checks?client=${id}&days=120&items=100`),read(`/api/market/checks?client=${id}&days=120&items=100&kind=maps`),
  read(`/api/ai/matrix?client=${id}`).catch(()=>null),read(`/__vault/activity?project=${id}&limit=2000`).catch(()=>null),read(`/api/reports/baseline?client=${id}`).catch(()=>null),read(`/api/market/grid/scans?client=${id}&limit=1000`).catch(()=>null),
 ]);
 for(const month of months){[layouts[month],rows[month]]=await Promise.all([read(`/api/reports/layout?client=${id}&month=${month}`),read(`/api/reports/one?client=${id}&month=${month}`).then(x=>x.report)]);}
 const runs=[];
 if(matrix){const jobs=(p.aiPrompts??[]).flatMap(pr=>(matrix.platforms??[]).map(async pl=>{const cell=await read(`/api/ai/cell?client=${id}&prompt=${encodeURIComponent(pr.id)}&platform=${encodeURIComponent(pl)}`);runs.push(...cell.runs);}));await Promise.all(jobs);}
 clients.set(p.id,{p,layouts,rows,organic:organic.checks??[],maps:maps.checks??[],runs:[...new Map(runs.map(r=>[r.id,r])).values()],activity,baseline,grids});
 console.log(JSON.stringify({client:p.name,storedOrganicChecks:organic.checks?.length,storedMapsChecks:maps.checks?.length,storedAiRuns:runs.length,existingReports:months.map(m=>({month:m,status:rows[m]?.status??'none'})),customHidden:layouts['2026-10'].preferences.hidden}));
 await saveCache();
}
if(args.has('--capture-only')){await saveCache();console.log(JSON.stringify({captureComplete:true,cachedReads:Object.keys(cache.responses).length}));process.exit(0);}
const { setTransport } = await import('../mcp/vaultSource.mjs');
const { reportFor } = await import('../mcp/tools/clientReport.mjs');
const { openReportStore } = await import('../server/reportStore.mjs');
const { createReportService } = await import('../server/reportService.mjs');
const { createInProcessFetch } = await import('../server/inProcessFetch.mjs');
const { reportData } = await import('../server/reportData.mjs');
const { aiReportPart } = await import('../src/lib/ai/report.ts');
const { clientIdentity, isBrandPrompt } = await import('../src/lib/ai/identity.ts');
const { editsOf, normalisePrefs } = await import('../src/lib/report/custom.ts');
const { settingsOf } = await import('../src/lib/report/settings.ts');
const { createEvidence }=await import('../server/evidence.mjs');
const { createReportWorkPlan }=await import('../server/reportWorkPlan.mjs');
const { keywordBoardFor }=await import('../server/aiKeywords.mjs');
const { buildAiKeywordsPart }=await import('../src/lib/report/aiSearch.ts');
const keywordFixture=process.env.RANKLENS_ACCEPTANCE_KEYWORD_RUNS?JSON.parse(await fs.readFile(process.env.RANKLENS_ACCEPTANCE_KEYWORD_RUNS,'utf8')):null;
// The service still reads most frozen inputs through the real reportFor reader.
// Calculation endpoints are recomputed with this checkout from captured RAW evidence.
async function source(url,init={}){
 const u=new URL(url,'http://stored'),id=u.searchParams.get('client'),c=clients.get(id);
 if(c&&u.pathname==='/api/market/report-data'){
  const month=u.searchParams.get('month'),sel=u.searchParams.get('sel');
  const store={
   checksBetween(_id,{from=0,to=Infinity,kind}={}){return (kind==='maps'?c.maps:c.organic).filter(x=>x.checkedAt>=from&&x.checkedAt<=to);},
   mapsListings(){return[];},events(){return[];},
  };
  const tracked=rawTables.trackedKeyword.filter(k=>k.projectId===id);
  const original=await fetchRemote(url,init).then(r=>r.json()).catch(()=>({}));
  return jsonResponse({...original,ok:true,...reportData(store,c.p,month,sel?JSON.parse(sel):null,tracked,rawTables.profileEntry.filter(x=>x.projectId===id))});
 }
 if(c&&u.pathname==='/api/ai/report-keywords'&&keywordFixture?.client===id){
  const raw=keywordFixture.runs.map(run=>({...run,...(run.answer??{mentioned:false,rank:null,cited:false,citedUrls:[],competitors:[],sources:[],named:[]}),at:run.doneAt??run.postedAt??run.createdAt,keyword:run.keyword||run.promptText}));
  const between=(rows,opts)=>rows.filter(r=>r.at>=(opts?.from??0)&&r.at<=(opts?.to??Infinity));
  const aiStore={keywordRows:(_id,opts)=>between(raw.filter(r=>r.status==='done'&&r.answer),opts),keywordAttempts:(_id,opts)=>between(raw.filter(r=>r.status!=='done'),opts),keywordFailures:(_id,opts)=>between(raw.filter(r=>['error','failed','no-answer','unread'].includes(r.status)),opts)};
  const marketStore={checksBetween:(_id,{from=0,to=Infinity,kind}={})=>(kind==='maps'?c.maps:c.organic).filter(r=>r.checkedAt>=from&&r.checkedAt<=to),latest:()=>[...c.maps].sort((a,b)=>b.checkedAt-a.checkedAt)};
  const month=u.searchParams.get('month'),[y,m]=month.split('-').map(Number),end=Math.min(Date.UTC(y,m,1)-1,Date.parse('2026-11-06T20:00:00Z'));
  const base={project:c.p,tracked:rawTables.trackedKeyword.filter(k=>k.projectId===id&&k.status==='active'),aiStore,marketStore};
  const now=keywordBoardFor({...base,at:end,since:Date.UTC(y,m-1,1)}).board,before=keywordBoardFor({...base,at:Date.UTC(y,m-1,1)-1,since:Date.UTC(y,m-2,1)}).board;
  return jsonResponse({ok:true,part:buildAiKeywordsPart(now,before,{month,clientKey:'client'})});
 }
 if(c&&u.pathname==='/api/ai/report'){
  const identity=clientIdentity({name:c.p.name,domain:c.p.domain,aliases:c.p.aiAliases?.client});
  const brandIds=new Set((c.p.aiPrompts??[]).filter(pr=>isBrandPrompt(pr,identity)).map(pr=>pr.id));
  const runs=c.runs.filter(r=>!brandIds.has(r.promptId)&&!['queued','posted'].includes(r.status)).map(r=>({...r,...(r.answer??{mentioned:false,rank:null,cited:false,citedUrls:[],competitors:[],sources:[]}),at:r.doneAt??r.createdAt,cycleAt:r.cycleAt,cyclePending:c.runs.some(o=>o.cycleAt===r.cycleAt&&['queued','posted'].includes(o.status))}));
  return jsonResponse({ok:true,part:aiReportPart(runs,c.p.aiPrompts??[],{month:u.searchParams.get('month'),clientDomain:c.p.domain})});
 }
 if(u.pathname==='/__vault/tables')return jsonResponse({tables:rawTables,mtimeMs:1});
 return fetchRemote(url,init);
}
const prefsOf=l=>Object.fromEntries(Object.entries(l.preferences??{}).filter(([k])=>['settings','order','hidden','requirements','charts','selection','content','numberStrip','note'].includes(k)));
const clone=x=>JSON.parse(JSON.stringify(x));
const measurementSelections=selection=>Object.fromEntries(Object.entries(selection??{}).map(([id,value])=>{const {text,...kept}=value;return[id,kept];}));
const automaticEdits=layout=>editsOf({selection:measurementSelections(layout.draftEdits?.selection)});
const trackingLocks=await fs.readFile(path.join(privateDir,'tracking-locks.json'),'utf8').then(JSON.parse).then(x=>x.locks);
const results=[];
for(const mode of (process.env.RANKLENS_ACCEPTANCE_MODES?.split('|') || ['automatic','retained'])){
 const tables=clone(rawTables);tables.project=selected.map(clone);let mtime=1;
 const vault={read:async names=>({mtimeMs:mtime,tables:Object.fromEntries(names.map(n=>[n,tables[n]??[]]))}),patch:async(ops,baseMtime)=>{if(baseMtime!==mtime)return{ok:false,status:412};for(const op of ops){const rows=tables[op.table]??=[];const at=rows.findIndex(r=>r[op.keyPath??'id']===op.row[op.keyPath??'id']);if(at<0)rows.push(clone(op.row));else if(op.op!=='insert')rows[at]=clone(op.row);}mtime++;return{ok:true,status:200};}};
 const {store}=await openReportStore(':memory:');
 for(const p of selected){const c=clients.get(p.id),l=c.layouts['2026-10'];
  const prefs=prefsOf(l);if(mode==='automatic'){delete prefs.content;prefs.selection=measurementSelections(prefs.selection);}
  if(l.preferences.saved)store.custom.savePrefs({client:p.id,prefs:normalisePrefs(prefs),by:l.preferences.updatedBy,now:l.preferences.updatedAt});
  if(c.baseline?.baseline){const b=c.baseline.baseline;store.saveBaseline({client:p.id,startedOn:b.startedOn,snapshot:b.snapshot,now:b.takenAt??Date.parse(cache.capturedAt)});}
  for(const month of months){const row=c.rows[month],layout=c.layouts[month];
   if(row)store.saveDraft({client:p.id,month,report:clone(row.report),html:row.html,preparedBy:row.preparedBy,headlineEdit:mode==='retained'?(row.headlineEdit??(row.headlineEdited?row.report.headline:null)):null,now:row.builtAt});
   // First preserve genuine saved direction long enough for shared Work Plan reconciliation.
   const edits=editsOf(layout.draftEdits);
   store.custom.saveEdits({client:p.id,month,edits,by:'acceptance-copy',now:Date.parse(cache.capturedAt)});
   for(const goal of [layout.goals?.forThisMonth,layout.goals?.forNextMonth])if(goal?.goals&&!store.goals.get(p.id,goal.month))store.goals.save({client:p.id,month:goal.month,goals:goal.goals,by:'acceptance-copy',now:goal.updatedAt});
  }
  for(const month of ['2026-09',...months]){const s=await read(`/api/reports/market-share?client=${encodeURIComponent(p.id)}&month=${month}`);if(s.snapshot)store.marketShare.save({client:p.id,month,kind:s.kind,snapshot:s.snapshot,now:s.takenAt??Date.parse(cache.capturedAt)});}
 }
 const sendJson=(res,status,body)=>{res.statusCode=status;res.setHeader('content-type','application/json');res.end(JSON.stringify(body));};
 const fixedNow=()=>Date.parse('2026-11-06T20:00:00Z');
 const marketStore={
  checksBetween(id,{from=0,to=Infinity,kind}={}){const c=clients.get(id);return (kind==='maps'?c?.maps??[]:c?.organic??[]).filter(x=>x.checkedAt>=from&&x.checkedAt<=to).sort((a,b)=>a.checkedAt-b.checkedAt);},
  scansOf(id){const g=clients.get(id)?.grids;return g?.scans??[];},
  events(){return[];},reviewsOf(){return[];},mapsListings(){return[];},
 };
 const activity={read:async({project})=>{const a=clients.get(project)?.activity;return a?.entries??a?.rows??[];}};
 const evidence=createEvidence({vault,store:marketStore,activity,now:fixedNow,completionEvents:async(p)=>{const b=clients.get(p.id)?.baseline?.baseline;return b?.takenAt?[{id:`baseline:${b.id}`,projectId:p.id,at:b.takenAt,source:'baseline',actor:'RankLens baseline',ownership:'agency',action:'baseline-saved',stage:'research',line:'Saved the dated reporting baseline.',evidence:`report-baseline:${b.id}`}]:[];}});
 const svc=createReportService({store,vault,sendJson,evidence,workPlanGate:async id=>trackingLocks[id]??{locked:true,message:'Tracking lock fixture is unavailable; no new implementation work may be planned.'},now:()=>Date.parse('2026-11-06T20:00:00Z'),available:async()=>({rankings:[],grid:[]}),buildFor:async(p,month,o)=>reportFor({...p,reportSettings:settingsOf({settings:store.custom.prefs(p.id)?.prefs?.settings})},{...o,month,today:'2026-11-06',tables,withResults:true}),log:{warn:m=>console.error(m)}});
 const local=createInProcessFetch(async(req,res)=>{if(!await svc.handle(req,res,new URL(req.url,'http://isolated')))sendJson(res,404,{ok:false});});
 setTransport(async(url,init={})=>url.startsWith('/api/reports')&&!url.startsWith('/api/reports/gbp-performance')?local(url,init):source(url,init));
 if(mode==='automatic'){
  for(const p of selected)for(const month of months){const c=clients.get(p.id),layout=c.layouts[month];if(layout.draftEdits?.priorities?.length)await svc.build({clientId:p.id,month});}
  for(const p of selected)for(const month of months){const c=clients.get(p.id);store.custom.saveEdits({client:p.id,month,edits:automaticEdits(c.layouts[month]),by:'isolated-remove-manual-patches',now:fixedNow()});}
 }
 for(const p of selected)for(const month of months){
  const c=clients.get(p.id),before=c.rows[month]?.report;
  try{
   const row=await svc.build({clientId:p.id,month});const report=row.report,layout=await svc.layoutRead({clientId:p.id,month});
   const workBeforeRetry=JSON.stringify(tables.workItem);const reconciliationRetry=await evidence.run({clientId:p.id,storedOnly:true});
   const [yy,mm]=month.split('-').map(Number);const nextMonth=new Date(Date.UTC(yy,mm,1)).toISOString().slice(0,7);
   const planRetry=trackingLocks[p.id]?.locked?{created:0}:await createReportWorkPlan({vault,now:fixedNow}).reconcile({clientId:p.id,month:nextMonth,dryRun:false});
   const idempotentRetry=JSON.stringify(tables.workItem)===workBeforeRetry && (reconciliationRetry.created??0)===0 && (reconciliationRetry.marked??0)===0 && (planRetry.created??0)===0;
   const slug=p.name.replace(/[^a-z0-9]+/gi,'-');const stem=`${slug}-${month}-${mode}`;
   await fs.writeFile(path.join(outDir,stem+'.html'),row.html);await fs.writeFile(path.join(outDir,stem+'.json'),JSON.stringify({report,layout,workRecords:tables.workItem.filter(w=>w.projectId===p.id),projectRecord:tables.project.find(project=>project.id===p.id)},null,2));
   const preservedEdits=JSON.stringify(store.custom.edits(p.id,month)?.edits)===JSON.stringify(mode==='retained'?editsOf(c.layouts[month].draftEdits):automaticEdits(c.layouts[month]));
   const result={preservedEdits,idempotentRetry,trackingGateLocked:!!trackingLocks[p.id]?.locked,newScopeRecords:tables.workItem.filter(w=>w.projectId===p.id&&w.source==='monthly-standard-v3'&&!rawTables.workItem.some(original=>original.id===w.id)).length,client:p.name,id:p.id,month,mode,localOnly:true,sourceCaptureAt:cache.capturedAt,rawEvidence:{organic:c.organic.length,maps:c.maps.length,ai:c.runs.length},before:{cards:c.layouts[month].cards?.auto,work:before?.work,priorities:before?.next,rankingSummary:before?.rankings?.summary},after:{cards:layout.cards?.auto,work:report.work,priorities:report.next,rankingSummary:report.rankings?.summary},coverage:{search:!!report.search,maps:!!report.rankings?.keywords.some(k=>k.mapRead),ai:!!report.ai,aiKeywords:!!report.aiKeywords,gbp:!!report.gbp,ga4:!!report.analytics},warnings:layout.warnings,readiness:report.readiness??layout.readiness??null,sections:layout.sections.map(s=>({id:s.id,shown:s.shown})),html:path.join(outDir,stem+'.html')};
   results.push(result);console.log(JSON.stringify({client:p.name,month,mode,coverage:result.coverage,work:report.work.total,priorities:report.next.items.length,readiness:result.readiness?.state,exceptions:result.readiness?.exceptions?.length}));
   if(args.has('--pdf')&&p.name==='407 Sunset Customs'){
    try{const {reportPdf}=await import('../server/reportPdf.mjs');const bytes=await reportPdf(row.html);await fs.writeFile(path.join(outDir,stem+'.pdf'),bytes);result.pdf=path.join(outDir,stem+'.pdf');}catch(error){result.pdfError=String(error.message);console.error(JSON.stringify({client:p.name,month,mode,pdfError:result.pdfError}));}
   }
  }catch(error){results.push({client:p.name,month,mode,error:error.stack});console.error(JSON.stringify({client:p.name,month,mode,error:error.message}));}
  await saveCache();
 }
 store.close();
}
await fs.writeFile(path.join(outDir,'acceptance-results.json'),JSON.stringify({readOnlyRemote:true,externalMutations:0,paidChecks:0,missingFrozenReads:[...missingFrozenReads],captureAt:cache.capturedAt,cachedReads:Object.keys(cache.responses).length,results},null,2));
await saveCache();
console.log(JSON.stringify({finished:true,output:outDir,builds:results.length,failed:results.filter(x=>x.error).length,pdfErrors:results.filter(x=>x.pdfError).length,cachedReads:Object.keys(cache.responses).length}));
if(results.some(x=>x.error||x.pdfError)||missingFrozenReads.size)process.exitCode=1;
