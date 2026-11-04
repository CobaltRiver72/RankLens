import assert from "node:assert/strict";
import { openMarketStore } from "../server/marketStore.mjs";
import { openReportStore } from "../server/reportStore.mjs";
import { createMarketApi } from "../server/marketApi.mjs";
import { createMarketOverview } from "../server/marketOverview.mjs";
import { normalisePrefs } from "../src/lib/report/custom.ts";
import { createReportService } from "../server/reportService.mjs";
import { renderRankingsHtml } from "../src/lib/report/rankingsHtml.ts";
const now=Date.parse("2026-11-04"), month="2026-11";
const p={id:"407",name:"407 Sunset Customs",domain:"407sunsetcustoms.com",cities:["Kissimmee, FL"]};
const k={id:"kw",projectId:p.id,query:"paint protection kissimmee",location:"Kissimmee, FL",status:"active",tier:"money"};
const {store}=await openMarketStore(":memory:");
const reports=(await openReportStore(":memory:")).store;
for(const [id,device,locationName,rankGroup] of [["phone","mobile","Kissimmee,Florida,United States",3],["computer","desktop","Kissimmee,Florida,United States",17],["pm-test","mobile","Fresno,California,United States",1]]) store.addCheck({id,projectId:p.id,keyword:k.query,device,locationName,depth:20,checkedAt:now-100,items:[{type:"organic",domain:p.domain,rankGroup}]},"test");
const tables:any={project:[p],trackedKeyword:[k],profileEntry:[],workItem:[],servicePage:[{projectId:p.id,name:"PPF",core:true}]};
const readTables=async(names:string[])=>Object.fromEntries(names.map(n=>[n,tables[n]??[]]));
const reportPrefs=(id:string)=>reports.custom.prefs(id)?.prefs;
let response:any;
const api=createMarketApi({store,readTables,readProject:async()=>p,reportPrefs,now:()=>now,sendJson:(_res:any,status:number,body:any)=>{assert.equal(status,200);response=body;}});
const overview=createMarketOverview({store,readTables,reportPrefs,now:()=>now});
for(const device of ["mobile","desktop"]){
 reports.custom.savePrefs({client:p.id,prefs:normalisePrefs({settings:{device}}),now,by:"test"});
 const opposite=device==="mobile"?"desktop":"mobile";
 await api({method:"GET",headers:{}},{},new URL(`http://test/api/market/report-data?client=407&month=${month}&sel=${encodeURIComponent(JSON.stringify({devices:[opposite]}))}`));
 assert.equal(response.rankings.keywords.length,1);
 assert.equal(response.rankings.primaryDevice,device,"client setting beats conflicting draft device");
 const o=await overview.overviewAt(p.id);
 assert.equal(o.markets[0].cells.organic.label,`#${response.rankings.keywords[0].google.end}`);
 assert.match(renderRankingsHtml(response.rankings,"November"),device==="mobile"?/On Google, phone/:/On Google, computer/);
 await api({method:"GET",headers:{}},{},new URL("http://test/api/market/latest?client=407"));
 assert.deepEqual(new Set(response.checks.map((c:any)=>c.id)),new Set(["phone","computer"]));
}
assert.equal(store.checksBetween(p.id,{from:0,to:now,items:10}).length,3,"exploratory checks still stored");
// A final stored snapshot remains byte-for-byte frozen while new views use the current settings.
const saved={v:1,kind:"final",month:"2026-10",asOf:new Date(now).toISOString(),client:{id:p.id,name:p.name},markets:[],overall:{share:99,markets:0},notMeasured:[]};
reports.marketShare.save({client:p.id,month:"2026-10",kind:"final",snapshot:saved,now});
const svc=createReportService({store:reports,vault:{read:async()=>({tables})},overviewAt:overview.overviewAt,sendJson:()=>{},now:()=>now,log:{warn(){}}});
await svc.shareRead({clientId:p.id,month:"2026-10"});
assert.deepEqual(reports.marketShare.get(p.id,"2026-10").snapshot,saved);
store.close();reports.close();
console.log("report fixes: real-store route/market consistency, wrong-city preservation and frozen shares passed");
// Same-city-label proof can be wrong too: select the older eligible check before collapsing latest.
const fallbackStore=(await openMarketStore(":memory:")).store;
const located={...p,homePoint:{lat:28.288,lng:-81.355}};
for(const [id,time,coordinate] of [["city-good",now-1000,"28.288,-81.355,200"],["wrong-pin-test",now-500,"36.737,-119.787,200"]]) fallbackStore.addCheck({id,projectId:p.id,keyword:k.query,device:"mobile",locationName:"Kissimmee,Florida,United States",depth:20,checkedAt:time,askedLocation:{locationCoordinate:coordinate},items:[{type:"organic",domain:p.domain,rankGroup:id==="city-good"?3:1}]},"test");
const {eligibleLatest}=await import("../server/eligibleLatest.mjs");
assert.equal(eligibleLatest(fallbackStore,located,[k])[0].id,"city-good");
assert.equal(fallbackStore.checksBetween(p.id,{from:0,to:now}).length,2);
fallbackStore.close();
