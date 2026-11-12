import assert from "node:assert/strict";
import {buildRankings} from "../src/lib/report/rankings.ts";
import {rankingsHeadline} from "../src/lib/report/rankingsHtml.ts";
import {syncHeadlineNumbers,headlineNumberWarnings} from "../src/lib/report/headlineNumbers.ts";
import {buildReport,renderReportHtml} from '../src/lib/report/monthly.ts';
import {openReportStore} from '../server/reportStore.mjs';
import {createReportService} from '../server/reportService.mjs';
import type {ClientReport} from "../src/lib/report/monthly.ts";
const check=(n:number,day:string,pos:number)=>({keyword:`service search ${n}`,device:"mobile",location:"Buffalo, NY",checkedAt:Date.parse(day),items:[{type:"organic",rankGroup:pos,domain:"shop.test"}]});
// One real start/end pair, plus33 later additions: the full roster must not
// be presented against the one-search baseline as a growth comparison.
const current=Array.from({length:34},(_,n)=>check(n,"2026-10-31",n>0&&n<=17?5:20));
const partial=buildRankings([check(0,"2026-10-27",20),...current],[],{domain:"shop.test"},"2026-10",{startedOn:"2026-10-27"})!;
assert.equal(partial.summary.tracked,34);assert.equal(partial.summary.comparable,1);
assert.equal(partial.summary.googlePage1Now,17);assert.equal(partial.summary.googlePage1ComparableNow,0);
const partialLine=rankingsHeadline(partial).find(x=>/searches we track/.test(x.t))!.t;
assert.match(partialLine,/17 of the 34/);
assert.doesNotMatch(partialLine,/against|at the start/);
assert.deepEqual(syncHeadlineNumbers([partialLine],{rankings:partial} as ClientReport),[partialLine]);
// The map sample is independent; a full map sample cannot authorize the
// incomplete Google comparison. Real map achievements remain separate lines.
const mapSeparate={...partial,summary:{...partial.summary,mapComparable:34,mapTop3Now:34,mapReachedTop3:["map-only search"]}};
const mapLines=rankingsHeadline(mapSeparate).map(x=>x.t);
assert.ok(mapLines.some(x=>/Google map: map-only search/.test(x)));
assert.doesNotMatch(mapLines.find(x=>/searches we track/.test(x))!,/against|at the start/);
// The complete matching roster retains the existing valid comparison.
const full=buildRankings([...Array.from({length:34},(_,n)=>check(n,"2026-10-27",20)),...current],[],{domain:"shop.test"},"2026-10")!;
assert.equal(full.summary.comparable,34);
assert.match(rankingsHeadline(full).find(x=>/searches we track/.test(x.t))!.t,/against 0 of 34/);
// Missing baseline is current status only. Rendering is pure, including owner
// authored headline fields held alongside the ranking model.
const noBefore=buildRankings(current,[],{domain:"shop.test"},"2026-10")!;
assert.doesNotMatch(rankingsHeadline(noBefore).find(x=>/searches we track/.test(x.t))!.t,/against|at the start/);
const owner={rankings:partial,headline:["Owner approved wording remains as saved."],builtHeadline:["Earlier generated wording."]};
const saved=structuredClone(owner);rankingsHeadline(owner.rankings);assert.deepEqual(owner,saved);
const legacyLine='17 of the 34 searches we track are on page 1 of Google (phone), against 0 of 1 at the start of the month.';
assert.ok(headlineNumberWarnings({...owner,headline:[legacyLine]} as ClientReport).some(w=>w.includes('smaller earlier sample')),'Invalid owner comparisons are flagged while their words are retained');
const {store}=await openReportStore(':memory:');
try {
 const project={id:'cached',name:'Saved fixture',domain:'shop.test'};
 const legacy={...buildReport({client:project,month:'2026-10',today:'2026-11-06',gsc:null,rankings:partial,work:[],links:[],prReleases:[],syndication:[],issues:[]}),headline:[legacyLine]};
 const html=renderReportHtml(legacy);store.saveDraft({client:project.id,month:legacy.month,report:legacy,html,now:1});
 const svc=createReportService({store,vault:{read:async()=>({tables:{project:[project]}})},buildFor:async()=>legacy,available:async()=>({rankings:[],grid:[]}),sendJson:(res:any,status:number,body:unknown)=>{res.status=status;res.body=body;},log:{warn(){}}});
 const read=async()=>{const res:any={};await svc.handle({method:'GET'},res,new URL('http://test/api/reports/one?client=cached&month=2026-10'));assert.equal(res.status,200);return res.body.report;};
 assert.doesNotMatch((await read()).report.headline[0],/against/,'A cached generated headline is safe immediately without a fleet rewrite');
 assert.equal(store.get(project.id,legacy.month,{body:true}).report.headline[0],legacyLine,'Read-only presentation preserves stored history');
 store.editHeadline({client:project.id,month:legacy.month,report:legacy,html,headlineEdit:[legacyLine]});
 assert.equal((await read()).report.headline[0],legacyLine,'Even a legacy owner headline without builtHeadline is preserved');
} finally {store.close();}
console.log("ranking headline cohort: partial1/34, full roster, absent baseline, independent maps, sync compatibility and owner text preservation PASS");
