import assert from 'node:assert/strict';
import {monthlyInput} from './lib/brandFixture.ts';
import {buildReport,renderReportHtml} from '../src/lib/report/monthly.ts';
import {buildGbpPart} from '../src/lib/report/gbpPart.ts';
import {MONTHLY_STANDARD,REPORT_PRESENTATION_VERSION} from '../server/reportPolicy.mjs';
import {normalisePrefs,resolveCustom,applyPatch,EMPTY_EDITS} from '../src/lib/report/custom.ts';
import {marketShareScope,overallLine,type MarketSharePart} from '../src/lib/report/marketShare.ts';
import {buildCharts} from '../src/lib/report/marketCharts.ts';

const base=buildReport(monthlyInput());
for(const state of ['measured','disconnected','insufficient-sample']) {
  const gbp=buildGbpPart({
    race:{you:{name:'Saved shop',rating:4.8,total:52},rivalRows:[{name:'Saved competitor',rating:4.7,total:40}]},
    profile:{connected:true,taggedVisitsSeen:true,totals:{sessions:12,leads:3}},
    performance:{version:'test',month:base.month,state,reason:'Internal access dependency sentinel',period:{start:'2026-10-01',end:'2026-10-31'},metrics:{CALL_CLICKS:{value:state==='measured'?7:null,state,days:31,expectedDays:31}},discovery:[]}
  },base.month)!;
  const report={...base,gbp},before=JSON.stringify(gbp),html=renderReportHtml(report);
  assert.doesNotMatch(html,/Actions on your Google profile|Internal access dependency sentinel|Native profile call clicks/);
  assert.match(html,/Saved competitor/);
  assert.match(html,/Website visits from your profile link/);
  assert.match(html,/Visits to your website from your Google listing/);assert.doesNotMatch(html,/Leads from those visits|Not available yet/); // Fix 15: no lead events were counted for the profile link, so that tile is left out (it used to say 'Not available yet') // plain-words label (clientAnalyticsWords.listingVisitLabels) replaced 'Profile-attributed website sessions'
  assert.equal(JSON.stringify(gbp),before,'Presentation does not delete internal performance evidence');
}
assert.equal(MONTHLY_STANDARD.presentationVersion,REPORT_PRESENTATION_VERSION);
assert.equal(MONTHLY_STANDARD.visibility.profileActions,false,'Current and future onboarding share the universal owner preference');
const custom=resolveCustom(normalisePrefs({}),applyPatch(EMPTY_EDITS,{blocks:[{title:'Saved owner note',text:'Preserve the original words.',after:'short'}]}))!;
const html=renderReportHtml({...base,custom});
assert.ok(/<section data-report-authored="true"[^>]*><h2[^>]*>Saved owner note/.test(html),'Saved authored block has print grouping');
assert.match(html,/Preserve the original words/);

const subset:MarketSharePart={month:base.month,against:'2026-09',sofar:false,overall:{share:0,was:3,move:'down',markets:1},line:'Saved score',more:0,markets:[19,8,46,3,0].map((share,i)=>({id:String(i),title:`Service ${i} in City B`,share,was:i===4?3:null,move:i===4?'down':'first',rows:[]}))};
assert.match(marketShareScope(subset),/compares 1 of 5.*Service 4 in City B/);
assert.match(marketShareScope(subset),/Service scores and channel bars use the available readings/);
const scoped=renderReportHtml({...base,marketShare:subset});
assert.ok(scoped.includes('compares 1 of 5'),'Rendered overall score discloses the matching subset');
assert.ok(scoped.includes('1 comparable market'),'Hero score names its sample');
assert.match(overallLine(subset.overall,'Service 4 in City B'),/from 3 out of 100 last month/);
assert.match(marketShareScope({...subset,overall:{...subset.overall,was:null,markets:5}}),/covers 5 measured.*No comparable earlier overall/);
const barMarkets=[{places:[{place:'organic',measured:true,value:1,before:{value:0.5}}]},{places:[{place:'organic',measured:true,value:0,before:null}]}] as Parameters<typeof buildCharts>[0];
assert.equal(buildCharts(barMarkets,{share:50,before:50})!.bars[0].value,50);
assert.equal(buildCharts(barMarkets,{share:50,before:50})!.bars[0].was,null,'A current all-market bar cannot compare with a smaller previous sample');
barMarkets[1].places[0].before={value:0.5,label:'Recorded before'};
assert.equal(buildCharts(barMarkets,{share:50,before:50})!.bars[0].was,50);
console.log('PASS presentation: native profile actions universally hidden, listing/attribution/evidence retained, shared future default, authored copy retained for continuous print flow');
