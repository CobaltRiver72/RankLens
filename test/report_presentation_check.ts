import assert from 'node:assert/strict';
import {monthlyInput} from './lib/brandFixture.ts';
import {buildReport,renderReportHtml} from '../src/lib/report/monthly.ts';
import {buildGbpPart} from '../src/lib/report/gbpPart.ts';
import {MONTHLY_STANDARD,REPORT_PRESENTATION_VERSION} from '../server/reportPolicy.mjs';
import {normalisePrefs,resolveCustom,applyPatch,EMPTY_EDITS} from '../src/lib/report/custom.ts';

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
  assert.match(html,/Profile-attributed website sessions/);
  assert.equal(JSON.stringify(gbp),before,'Presentation does not delete internal performance evidence');
}
assert.equal(MONTHLY_STANDARD.presentationVersion,REPORT_PRESENTATION_VERSION);
assert.equal(MONTHLY_STANDARD.visibility.profileActions,false,'Current and future onboarding share the universal owner preference');
const custom=resolveCustom(normalisePrefs({}),applyPatch(EMPTY_EDITS,{blocks:[{title:'Saved owner note',text:'Preserve the original words.',after:'short'}]}))!;
const html=renderReportHtml({...base,custom});
assert.ok(/<section data-report-authored="true"[^>]*><h2[^>]*>Saved owner note/.test(html),'Saved authored block has print grouping');
assert.match(html,/Preserve the original words/);
assert.match(html,/\[data-report-authored\]\{break-inside:avoid;page-break-inside:avoid\}/);
console.log('PASS presentation: native profile actions universally hidden, listing/attribution/evidence retained, shared future default, authored print blocks kept whole');
