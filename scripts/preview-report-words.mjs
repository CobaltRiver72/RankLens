// Build review copies with this checkout and the live server's stored inputs.
// Remote access is GET-only after sign-in. Draft writes are confined to an in-memory store.
// Usage: RANKLENS_URL=... RANKLENS_PASSWORD=... node --import tsx scripts/preview-client-reports.mjs CLIENT_ID OUT_DIR
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import {setTransport} from "../mcp/vaultSource.mjs";
import {registerReportCustomTools} from "../mcp/tools/reportCustom.mjs";
import {registerClientReportTools,reportFor} from "../mcp/tools/clientReport.mjs";
import {openReportStore} from "../server/reportStore.mjs";
import {createReportService} from "../server/reportService.mjs";
import {createInProcessFetch} from "../server/inProcessFetch.mjs";
import {normalisePrefs,editsOf} from "../src/lib/report/custom.ts";
import {settingsOf} from "../src/lib/report/settings.ts";
import {syncHeadlineNumbers} from "../src/lib/report/headlineNumbers.ts";
const [clientId,outDir]=process.argv.slice(2);
if(!clientId || !path.isAbsolute(outDir??"")) throw Error("Give a client id and an absolute output directory.");
const base=process.env.RANKLENS_URL?.replace(/\/$/,"");
const login=await fetch(`${base}/auth/login`,{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({password:process.env.RANKLENS_PASSWORD??""}),redirect:"manual"});
const cookie=login.headers.getSetCookie().find(c=>c.startsWith("rl_session="))?.split(";")[0];
if(!cookie) throw Error("Could not sign in to read stored report data.");
const cache=new Map();
async function remote(url,init={}) {
 if((init.method??"GET")!=="GET") throw Error(`Remote writes are disabled in preview: ${url}`);
 if(!cache.has(url)) cache.set(url,(async()=>{const r=await fetch(base+url,{headers:{cookie}});const bytes=await r.arrayBuffer();return {status:r.status,headers:Object.fromEntries(r.headers),bytes};})());
 const r=await cache.get(url);return new Response(r.bytes,{status:r.status,headers:r.headers});
}
async function read(url) {const r=await remote(url);const b=await r.json();if(!r.ok||b.ok===false) throw Error(`${url}: ${b.message??r.status}`);return b;}
const names=["project","workItem","linkPlanItem","prRelease","syndication","issue","annotation","googleUpdate","trackedKeyword","servicePage","profileEntry","reportAgency"];
const snap=await read(`/__vault/tables?names=${encodeURIComponent(names.join(","))}`);
const tables=snap.tables;
const p=tables.project.find(p=>p.id===clientId);assert.ok(p);
const rows={}, layouts={};
for(const month of ["2026-10"]) {
 rows[month]=(await read(`/api/reports/one?client=${clientId}&month=${month}`)).report;
 layouts[month]=await read(`/api/reports/layout?client=${clientId}&month=${month}`);
 assert.equal(rows[month]?.status,"draft","Only draft review copies are built.");
}
const prefsOfLayout = l => Object.fromEntries(Object.entries(l.preferences).filter(([k])=>["settings","order","hidden","requirements","charts","selection","content","numberStrip","note"].includes(k)));
const {store}=await openReportStore(":memory:");
store.custom.savePrefs({client:clientId,prefs:normalisePrefs(prefsOfLayout(layouts["2026-10"])),by:"claude",now:Date.now()});
for(const month of ["2026-09","2026-10","2026-11"]) {
 const s=await read(`/api/reports/market-share?client=${clientId}&month=${month}`);
 if(s.snapshot) store.marketShare.save({client:clientId,month,kind:s.kind,snapshot:s.snapshot,now:s.takenAt??Date.now()});
}
for(const [month,row] of Object.entries(rows)) {
 const l=layouts[month];
 store.saveDraft({client:clientId,month,report:row.report,html:row.html,preparedBy:row.preparedBy,headlineEdit:row.headlineEdit??(row.headlineEdited?row.report.headline:null),now:row.builtAt});
 store.custom.saveEdits({client:clientId,month,edits:editsOf(l.draftEdits),by:"claude",now:Date.now()});
 for(const target of [l.goals?.forThisMonth,l.goals?.forNextMonth]) if(target?.goals) store.goals.save({client:clientId,month:target.month,goals:target.goals,by:"claude",now:Date.now()});
}
const vault={read:async()=>({tables:{...tables,project:[p]}})};
const sendJson=(res,status,body)=>{res.statusCode=status;res.setHeader("content-type","application/json");res.end(JSON.stringify(body));};
const svc=createReportService({store,vault,sendJson,available:async()=>({rankings:[],grid:[]}),buildFor:async(project,month,o)=>reportFor({...project,reportSettings:settingsOf(normalisePrefs(prefsOfLayout(layouts[month])))},{...o,month,today:"2026-11-04",tables,withResults:true}),log:{warn:message=>console.error(message)}});
const local=createInProcessFetch(async(req,res)=>{if(!await svc.handle(req,res,new URL(req.url,"http://local")))sendJson(res,404,{ok:false,message:"Unknown local route"});});
setTransport(async(url,init={})=>url.startsWith("/api/reports") ? local(url,init) : remote(url,init));
const tools=new Map();registerClientReportTools({registerTool:(name,_schema,fn)=>tools.set(name,fn)});
registerReportCustomTools({registerTool:(name,_schema,fn)=>tools.set(name,fn)});
const call=async(name,args)=>{const r=await tools.get(name)(args);if(r.isError)throw Error(r.content[0].text);return JSON.parse(r.content[0].text);};
const results=[];
for(const month of ["2026-10"]) {
 const row=await svc.build({clientId,month});
 const lines=syncHeadlineNumbers(row.report.headline,row.report);
 if(JSON.stringify(lines)!==JSON.stringify(row.report.headline)) await svc.editHeadline({clientId,month,lines});
 // Demonstrate the exact per-draft MCP fields, then restore inheritance
 // before exporting the review copy. All writes remain in the local store.
 const beforeWords=store.get(clientId,month,{body:true});
 await call("edit_report_draft",{project:clientId,month,note:{text:"**A Note Before You Read This Report**\n\nThis month's report uses the numbers we can check."},glossary:{Clicks:"People tapped the shop link."},dryRun:true});
 assert.equal(store.get(clientId,month,{body:true}).html,beforeWords.html);
 await call("edit_report_draft",{project:clientId,month,note:{text:"**A Note Before You Read This Report**\n\nThis month's report uses the numbers we can check."},glossary:{Clicks:"People tapped the shop link."}});
 const changed=store.get(clientId,month,{body:true});
 assert.match(changed.html,/People tapped the shop link/);
 assert.match(changed.html,/This month&#39;s report uses the numbers we can check/);
 await call("edit_report_draft",{project:clientId,month,note:null,glossary:{Clicks:null}});
 const r=store.get(clientId,month,{body:true});
 assert.equal(r.html,beforeWords.html,"Both draft edits revert to identical original HTML");
 const layout=await svc.layoutRead({clientId,month});
 await fs.mkdir(outDir,{recursive:true});
 const exported=await tools.get("client_reports")({month,projects:[clientId],outDir});
 if(exported.isError)throw Error(exported.content[0].text);
 const summary={noteSource:layout.note.source,noteFirst:r.html.indexOf('id="note"')<r.html.indexOf("Section 1"),glossaryLast:/<section id="glossary">[\s\S]*?<\/section><\/main>/.test(r.html),glossaryTerms:r.report.glossary.map(t=>t.term),draftEditAndRevert:true,month,localPreview:true,notDeployed:true,primaryDevice:r.report.rankings?.primaryDevice,page1:r.report.rankings?.summary.googlePage1Now,tracked:r.report.rankings?.summary.tracked,mapTop3:r.report.rankings?.summary.mapTop3Now,headline:r.report.headline,editableIds:layout.editable.length,warnings:layout.warnings,files:JSON.parse(exported.content[0].text).reports.map(r=>r.file)};
 results.push(summary);
 console.log(JSON.stringify(summary));
 await fs.writeFile(path.join(outDir,`407-${month}-preview-layout.json`),JSON.stringify(layout,null,2));
 await fs.writeFile(path.join(outDir,`407-${month}-preview-data.json`),JSON.stringify(r.report,null,2));
}
await fs.writeFile(path.join(outDir,"407-report-words-verification.json"),JSON.stringify({readOnlyRemote:true,remoteReads:cache.size,results},null,2));
store.close();
