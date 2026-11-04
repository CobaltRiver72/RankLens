// Build review copies with this checkout and the live server's stored inputs.
// Remote access is GET-only after sign-in. Draft writes are confined to an in-memory store.
// Usage: RANKLENS_URL=... RANKLENS_PASSWORD=... node --import tsx scripts/preview-report-layout-v2.mjs CLIENT_ID OUT_DIR [yyyy-mm]
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import {setTransport} from "../mcp/vaultSource.mjs";
import {registerClientReportTools,reportFor} from "../mcp/tools/clientReport.mjs";
import {openReportStore} from "../server/reportStore.mjs";
import {createReportService} from "../server/reportService.mjs";
import {createInProcessFetch} from "../server/inProcessFetch.mjs";
import {normalisePrefs,editsOf} from "../src/lib/report/custom.ts";
import {settingsOf} from "../src/lib/report/settings.ts";
import {syncHeadlineNumbers} from "../src/lib/report/headlineNumbers.ts";
const [clientId,outDir,monthArg="2026-10"]=process.argv.slice(2);
const months=[monthArg];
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
console.log(JSON.stringify({client:p.name,analyticsConnected:!!p.ga4?.propertyId}));
const rows={}, layouts={};
for(const month of months) {
 rows[month]=(await read(`/api/reports/one?client=${clientId}&month=${month}`)).report;
 layouts[month]=await read(`/api/reports/layout?client=${clientId}&month=${month}`);
 assert.ok(!rows[month] || rows[month].status==="draft","Only draft review copies are built.");
}
const prefsOfLayout = l => Object.fromEntries(Object.entries(l.preferences).filter(([k])=>["settings","order","hidden","requirements","charts","selection","content","numberStrip","note"].includes(k)));
const {store}=await openReportStore(":memory:");
store.custom.savePrefs({client:clientId,prefs:normalisePrefs(prefsOfLayout(layouts[monthArg])),by:"claude",now:Date.now()});
for(const month of ["2026-09","2026-10","2026-11"]) {
 const s=await read(`/api/reports/market-share?client=${clientId}&month=${month}`);
 if(s.snapshot) store.marketShare.save({client:clientId,month,kind:s.kind,snapshot:s.snapshot,now:s.takenAt??Date.now()});
}
for(const [month,row] of Object.entries(rows)) {
 const l=layouts[month];
 if(row)store.saveDraft({client:clientId,month,report:row.report,html:row.html,preparedBy:row.preparedBy,headlineEdit:row.headlineEdit??(row.headlineEdited?row.report.headline:null),now:row.builtAt});
 store.custom.saveEdits({client:clientId,month,edits:editsOf(l.draftEdits),by:"claude",now:Date.now()});
 for(const target of [l.goals?.forThisMonth,l.goals?.forNextMonth]) if(target?.goals) store.goals.save({client:clientId,month:target.month,goals:target.goals,by:"claude",now:Date.now()});
}
const vault={read:async()=>({tables:{...tables,project:[p]}})};
const sendJson=(res,status,body)=>{res.statusCode=status;res.setHeader("content-type","application/json");res.end(JSON.stringify(body));};
const svc=createReportService({store,vault,sendJson,available:async()=>({rankings:[],grid:[]}),buildFor:async(project,month,o)=>reportFor({...project,reportSettings:settingsOf(normalisePrefs(prefsOfLayout(layouts[month])))},{...o,month,today:"2026-11-04",tables,withResults:true}),log:{warn:message=>console.error(message)}});
const local=createInProcessFetch(async(req,res)=>{if(!await svc.handle(req,res,new URL(req.url,"http://local")))sendJson(res,404,{ok:false,message:"Unknown local route"});});
setTransport(async(url,init={})=>url.startsWith("/api/reports") ? local(url,init) : remote(url,init));
const tools=new Map();registerClientReportTools({registerTool:(name,_schema,fn)=>tools.set(name,fn)});
const results=[];
for(const month of months) {
 if(p.name==="407 Sunset Customs" && month==="2026-10") {
   await svc.savePrefs({clientId,prefs:{order:[]}});
   await svc.editDraft({clientId,month,patch:{order:[],content:{short:{hidden:true}},blocks:layouts[month].draftEdits.blocks.map(b=>({id:b.id,on:false})),notes:{mapGrid:null,rankings:null},priorities:[{text:"Add answers to window tint law questions on the window tinting page.",date:"By November 20"},{text:"Check your Google map results. Review anything that holds you back.",date:"Starting this week"},{text:"Track the news sites that run your press release.",date:"In the November report"}]}});
 }
 const row=await svc.build({clientId,month});
 const lines=syncHeadlineNumbers(row.report.headline,row.report);
 if(JSON.stringify(lines)!==JSON.stringify(row.report.headline)) await svc.editHeadline({clientId,month,lines});
 const r=store.get(clientId,month,{body:true});
 const layout=await svc.layoutRead({clientId,month});
 await fs.mkdir(outDir,{recursive:true});
 const exported=await tools.get("client_reports")({month,projects:[clientId],outDir,formats:["html","pdf"]});
 if(exported.isError)throw Error(exported.content[0].text);
 const summary={month,localPreview:true,notDeployed:true,primaryDevice:r.report.rankings?.primaryDevice,page1:r.report.rankings?.summary.googlePage1Now,tracked:r.report.rankings?.summary.tracked,mapTop3:r.report.rankings?.summary.mapTop3Now,headline:r.report.headline,editableIds:layout.editable.length,warnings:layout.warnings,files:JSON.parse(exported.content[0].text).reports.map(r=>({html:r.file,pdf:r.pdf}))};
 results.push(summary);
 console.log(JSON.stringify(summary));
 await fs.writeFile(path.join(outDir,`${p.name.replace(/[^a-z0-9]/gi,"-")}-${month}-preview-layout.json`),JSON.stringify(layout,null,2));
 await fs.writeFile(path.join(outDir,`${p.name.replace(/[^a-z0-9]/gi,"-")}-${month}-preview-data.json`),JSON.stringify(r.report,null,2));
}
await fs.writeFile(path.join(outDir,`${p.name.replace(/[^a-z0-9]/gi,"-")}-report-preview-verification.json`),JSON.stringify({readOnlyRemote:true,remoteReads:cache.size,results},null,2));
store.close();
