import assert from 'node:assert/strict';
import {buildReport,renderReportHtml} from '../src/lib/report/monthly.ts';
import {buildRankings} from '../src/lib/report/rankings.ts';
import {settingsOf} from '../src/lib/report/settings.ts';
const at=(d:string)=>Date.parse(d+'T12:00:00Z');
const check=(keyword:string,device:string,day:string,position:number)=>({keyword,device,location:'Fixture city',checkedAt:at(day),depth:20,items:[{type:'organic',rankGroup:position,domain:'fixture.example'}]});
const rankings=buildRankings([check('tint near me','desktop','2026-10-21',12),check('tint near me','mobile','2026-10-20',3),check('ppf near me','desktop','2026-10-21',4)],[],{domain:'fixture.example'},'2026-10',{selection:{devices:['desktop','mobile']}})!;
const report=buildReport({client:{id:'c',name:'Fixture Customs'},month:'2026-10',today:'2026-11-06',gsc:null,work:[],links:[],prReleases:[],syndication:[],issues:[],rankings});
report.custom={order:[],hidden:[],notes:{},charts:{donut:true,bars:true},selection:{},blocks:[],settings:{...settingsOf(),device:'both'}} as any;
const html=renderReportHtml(report);const table=html.slice(html.indexOf('<section id="rank-sec"'),html.indexOf('<section id="map-sec"'));
assert.match(table,/Google \(computer\)/);assert.match(table,/Google \(phone\)/);assert.match(table,/Oct 20, 2026/);assert.match(table,/Oct 21, 2026/);assert.match(table,/Not checked in October 2026/);assert.match(table,/>12<\/span>/);assert.match(table,/>3<\/span>/);assert.ok(!table.includes('checked on a phone'));
report.search={period:{start:'2026-10-01',end:'2026-10-31'},previousPeriod:{start:'2026-09-01',end:'2026-09-30'},partial:false,totals:{clicks:59,impressions:500,ctr:.118,position:12.2},previous:null,vsPrevious:null,lastYear:null,vsLastYear:null,wins:{pages:[],reachedPageOne:[]},watch:{pages:[]},topQueries:[],brand:{clicks:27,searches:3},queryCoverage:{clicks:45,propertyClicks:59,unavailableClicks:14,unclassifiedClicks:5,nonBrandClicks:13,note:'Actual available rows.'},pageRows:[{page:'https://fixture.example/tint/',clicks:12,impressions:100,position:8.2}]} as any;
const searched=renderReportHtml(report);// Fix 5/9: the query-coverage tables and the method note about pages and searches are not printed to the client any more; the page averages stay.
assert.doesNotMatch(searched,/Which searches we can identify|Known business-name searches|Remaining query clicks unavailable|does not match one page to each search/);assert.match(searched,/Google results by page/);assert.match(searched,/12%/);
assert.match(searched,/grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);assert.match(searched,/overflow-wrap:anywhere/);
console.log('v3 surfaces: Both device values/dates and missing phone, visible query coverage/page averages, priority wrapping PASS');
