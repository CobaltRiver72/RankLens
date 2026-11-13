import assert from "node:assert/strict";
import { collectKeywordAi, keywordBoardFor } from "../server/aiKeywords.mjs";
import { buildOverview } from "../src/lib/market/overview.ts";
import { snapshotOf } from "../src/lib/market/share.ts";
import { buildMarketShare } from "../src/lib/report/marketShare.ts";
import { buildAiKeywordsPart, renderAiKeywordsHtml, aiHeadline } from "../src/lib/report/aiSearch.ts";
const now=Date.parse("2026-11-04T12:00:00Z"), start=Date.parse("2026-11-01");
const p={id:"407",name:"407 Sunset Customs",domain:"407sunsetcustoms.com",names:["407 Sunset Customs"],cities:["Kissimmee, FL"]};
const tracked=[{query:"paint protection kissimmee",location:"Kissimmee, FL",status:"active",tier:"money"}];
const check=(id:string,at:number,show=true)=>({id,keyword:tracked[0].query,location:"Kissimmee,Florida,United States",device:"mobile",checkedAt:at,depth:20,items:[{type:"organic",rankGroup:3,domain:p.domain},...(show ? [{type:"ai_overview",description:"407 Sunset Customs offers paint protection."}] : [])]});
const base:any={now,project:p,coreServices:["PPF"],keywords:tracked,aiPrompts:[],maps:[{...check("map",now),items:[{type:"maps",rankGroup:2,domain:p.domain}]}],grid:[],aiRuns:[],volumes:[],distanceMiles:{},issues:[],cannibalisation:[],aiSources:null,backlinkGap:null,gbpGap:null,refDomains:{},playbook:[],citationUnitUsd:null,history:{organic:[],maps:[],grid:[]},changes:[],volumesAt:null,gridAt:null};
for(const n of [1,9,10]){
 const rows=Array.from({length:n},(_,i)=>check(`c${i}`,start+i*1000));
 rows.push(check("no-box",start+50000,false),check("last-month",start-1));
 rows.push({...check("wrong-city",now),location:"Fresno,California,United States"});
 const marketStore={checksBetween:()=>rows,latest:()=>{throw Error("must pool history")}};
 const args={project:p,tracked,aiStore:null,marketStore,at:now};
 const all=collectKeywordAi(args);
 assert.equal(all.overviews.length,n+2,"all valid Google checks retained, including previous month before filtering");
 const board=keywordBoardFor({...args,since:start}).board;
 const part=buildAiKeywordsPart(board,null,{month:"2026-11"})!;
 assert.equal(part.rows[0].overviewCounts?.searches,n+1);
 assert.equal(part.rows[0].overviewCounts?.named,n);
 const html=renderAiKeywordsHtml(part);
 // Since 2026-11-09 the report prints a search's AI-box answers as a count in a table, and a search with fewer than 5 readable answers is named as 'Too few AI answers yet'
 // (the whole-month counts asserted above are unchanged).
 if(n<5){assert.match(html,/Too few AI answers yet for: paint protection kissimmee\./);assert.doesNotMatch(html,/<table/);}
 else{assert.match(html,new RegExp(`paint protection kissimmee</td><td>${n} of ${n} answers</td>`));assert.match(html,/Google's AI box named you/);assert.doesNotMatch(html,/Too few/);}
 const overview=buildOverview({...base,organic:rows.filter(r=>r.id!=="wrong-city"),aiKeywordRuns:all.overviews.map(v=>v.run).filter(Boolean),aiKeywordOverviews:all.overviews});
 const c=overview.markets[0].cells.aiOverview;
 assert.equal(c.value,n<10?null:1);
 if(n<10) assert.match(c.label,/Too few readings yet/);
 const share=buildMarketShare(snapshotOf(overview,{month:"2026-11",kind:"sofar"}),null)!;
 assert.ok(share.markets[0].rows.some(r=>r.place==="aiOverview"));
 assert.equal(share.charts?.bars.some(b=>b.place==="aiOverview"),n>=10);
 if(n<10) assert.notEqual(share.charts?.strongest,"aiOverview");
 assert.equal(aiHeadline(null,part,p.name).length,0);
}
console.log("report fixes: whole-month AI counts; 1/9/10 sample boundaries; no small-sample share or headline passed");
for(const n of [9,10]){
 const runs=Array.from({length:n},(_,i)=>({id:`paid${i}`,keyword:tracked[0].query,promptId:`kw:${tracked[0].query}`,platform:"chatgpt",at:start+i,cycleAt:start,kind:"daily",sample:i+1,mentioned:true,rank:1,cited:false,citedUrls:[],competitors:[],sources:[],named:[]}));
 const board=keywordBoardFor({project:p,tracked,aiStore:{keywordRows:()=>runs},marketStore:{checksBetween:()=>[]},at:now,since:start}).board;
 const part=buildAiKeywordsPart(board,null,{month:"2026-11"})!;
 assert.equal(part.rows[0].named.of,n);
 assert.equal(part.rows[0].sufficient,n>=10);
 assert.equal(aiHeadline(null,part,p.name).length,n>=10?1:0);
 const overview=buildOverview({...base,organic:[],aiKeywordRuns:runs,aiKeywordOverviews:[]});
 assert.equal(overview.markets[0].cells.aiKeyword.value,n>=10?1:null);
}
