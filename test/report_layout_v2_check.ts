import {phoneReport} from '../src/lib/report/phoneView.ts';
import assert from 'node:assert/strict';
import {monthlyInput} from './lib/brandFixture.ts';
import {buildReport,renderReportHtml,htmlRuleProblem} from '../src/lib/report/monthly.ts';
import {v2Sections,V2_ORDER,comparableGrids} from '../src/lib/report/layoutV2.ts';
import {autoCards} from '../src/lib/report/cards.ts';
import {applyPatch,EMPTY_EDITS,normalisePrefs,resolveCustom} from '../src/lib/report/custom.ts';
import {reportCopy} from '../src/lib/report/content.ts';
import {queryInArea} from '../src/lib/report/queryArea.ts';
const r=buildReport(monthlyInput());
r.client.cities=['Naples'];
const auto=renderReportHtml(r), sections=v2Sections(r);
assert.deepEqual(sections.map(s=>s.id),V2_ORDER.filter(id=>sections.some(s=>s.id===id)),'sections come in the default order');
assert.deepEqual(sections.map(s=>s.id).slice(0,8),['overview','platformCards','onpageWork','next','analytics','search','honest','wins'],'Fix 15: this fixture has no service results, so there is no core services section');
assert.ok(auto.indexOf('id="note"')<auto.indexOf('class="part"'));
assert.ok(auto.indexOf('id="glossary"')<auto.indexOf('class="end"'));
assert.match(auto,/content: "Page " counter\(page\) " of " counter\(pages\)/);
assert.match(auto,/@media screen and \(max-width:760px\)/);
assert.match(auto,/thead\{display:table-header-group\}/);
assert.match(auto,/td,th\{overflow-wrap:break-word\}/,"desktop tables keep whole words");
assert.match(auto,/td,th\{padding:6px 3px;overflow-wrap:anywhere\}/,"phone tables can wrap long names");
assert.match(auto,/print-color-adjust:exact/);
assert.match(auto,/trend-icon rise/);
assert.match(auto,/ul\.check li:after/);
assert.doesNotMatch(auto,/[▲▼✓]/,'print marks must not depend on absent host glyphs');

assert.doesNotMatch(auto,/—|&mdash;|Checked from|\[object Object\]|example\.com/);
assert.equal(htmlRuleProblem(auto),null);
const blank=buildReport({...monthlyInput(),gsc:null,ai:null,analytics:null,rankings:null,marketShare:null,local:undefined,gbp:null,prReleases:[],links:[],work:[]});
const empty=renderReportHtml(blank);
assert.ok(v2Sections(blank).every(s=>V2_ORDER.includes(s.id)),'Fix 15: a report with almost no data prints only the sections that have data (none of them empty)');assert.doesNotMatch(renderReportHtml(blank),/class="empty"/);
assert.ok(V2_ORDER.includes("aiKeywords")&&V2_ORDER.includes("baselineSetup"),"restored keyword AI and generated setup sections are real display paths");
for(const words of ['press release is being prepared','No eligible Google Analytics source period is available','No AI answers are saved','rank tracking has no results for'])assert.ok(!empty.includes(words),`Fix 15: "${words}" is no longer printed`);
const scan={day:'2026-10-29',size:2,spacingMiles:1,shareTop3:25,foundAt:100,cells:[[1,4],[7,14]],depth:20};
assert.equal(comparableGrids({...scan,day:'2026-09-29'},scan),true,'the same grid from an earlier month');
assert.equal(comparableGrids({...scan,day:'2026-10-01'},scan),false,'two scans of one month are never a before and an after (Fix 14 item 3)');
for(const change of [{size:3},{spacingMiles:2},{source:'brightlocal'},{depth:100}])assert.equal(comparableGrids({...scan,day:'2026-09-29',...change},scan),false);
r.local={grid:{month:r.month,rows:[],pictures:[{keyword:'one search',now:scan,before:{...scan,day:'2026-09-29'}}]}};
assert.match(renderReportHtml(r),/grid-pair/);assert.match(renderReportHtml(r),/<b>Before<\/b>/);assert.match(renderReportHtml(r),/How to read the map/);
r.local.grid!.pictures[0].before!.size=3;assert.doesNotMatch(renderReportHtml(r),/<b>Before<\/b>/);
r.local.grid!.pictures[0].before={...scan,day:'2026-10-01'};assert.doesNotMatch(renderReportHtml(r),/<b>Before<\/b>/,'two scans of one month: no Before');
r.pr={releases:[{headline:'A live news story',status:'sent',sentAt:'2026-10-05',service:'News service',placements:3,live:2,independentSources:2},{headline:'A hidden draft news story',status:'draft',placements:0,live:0,independentSources:0}],spend:'',summary:''};
r.links={planned:3,live:1,verified:1,lostOrWrong:0,committed:'',paid:'',costPerVerified:'',items:[{vendor:'live-shop.org',status:'live',target:'/',anchor:'Shop',cost:'',liveAt:'2026-10-08'},{vendor:'planned-shop.org',status:'planned',target:'/',anchor:'Shop',cost:''},{vendor:'old-shop.org',status:'verified',target:'/',anchor:'Shop',cost:'',liveAt:'2026-09-08'}]};
let html=renderReportHtml(r);assert.match(html,/Your press release has been sent for publication\./);assert.doesNotMatch(html,/A live news story/); // Fix 9: a release headline is printed only from a checked placement (publication evidence), never from the saved release row
assert.match(html,/live-shop.org/);assert.doesNotMatch(html,/hidden draft news|planned-shop|old-shop/);
for(const [key,value] of Object.entries({wins:[{number:'2',title:'A clear gain',sentence:'The saved checks show more visits.'}],drops:[{title:'A recorded dip',why:'The cause is not known yet.',whatWeDo:'Read the next check.'}],priorities:[1,2,3].map(()=>({text:'Check the page.',date:'Date to be agreed'}))})) {
 const edit=applyPatch(EMPTY_EDITS,{[key]:value});
 const custom=resolveCustom(normalisePrefs({}),edit)!;
 assert.ok(renderReportHtml({...r,custom}).includes(key==='wins'?'A clear gain':key==='drops'?'A recorded dip':'Check the page.'));
 const back=applyPatch(edit,{[key]:null});assert.equal(renderReportHtml({...r,custom:resolveCustom(normalisePrefs({}),back)??undefined}),renderReportHtml(r),`${key} reverts`);
}
assert.throws(()=>applyPatch(EMPTY_EDITS,{priorities:[]}));
assert.throws(()=>applyPatch(EMPTY_EDITS,{wins:[{number:'2',title:'Wrong — words',sentence:'A check.'}]}));
assert.throws(()=>applyPatch(EMPTY_EDITS,{drops:[{title:'A dip',why:'We guarantee growth.',whatWeDo:'Check.'}]}));
const catalog=reportCopy(renderReportHtml(r,undefined,true)).items;
assert.equal(new Set(catalog.map(i=>i.id)).size,catalog.length);
// 'sources' is gone on purpose: the 'Source: Google Search Console, ...' lines are no longer printed (layoutV2 source() returns '', plain-words rounds of 2026-11-09)
for(const scope of ['overview','wins','honest','next','marketShare','rankings','mapGrid','analytics','search','pr','gbp','ai','cover','closing','glossaryTitle','glossaryLabel','glossaryEntry.ranking']) {
 const item=catalog.find(i=>i.id.startsWith(scope+'/')&&i.kind==='text'&&i.editable);
 // Fix 15: a section with no data this month is not printed, so it has no words to edit (this fixture has no market comparison, no AI answers and no map).
 if(!item){assert.ok(sections.every(x=>x.id!==scope)&&['marketShare','mapGrid','ai','honest'].includes(scope),`${scope} is only missing when its section is left out`);continue;}
 const custom=resolveCustom(normalisePrefs({}),applyPatch(EMPTY_EDITS,{content:{[item!.id]:{text:'Words chosen here.'}}}))!;
 assert.ok(renderReportHtml({...r,custom}).includes('Words chosen here.'),scope);
 const reset=applyPatch(applyPatch(EMPTY_EDITS,{content:{[item!.id]:{text:'Words chosen here.'}}}),{content:{[item!.id]:null}});
 assert.equal(renderReportHtml({...r,custom:resolveCustom(normalisePrefs({}),reset)??undefined}),renderReportHtml(r),`${scope}: revert text`);
 const hidden=applyPatch(EMPTY_EDITS,{content:{[item!.id]:{hidden:true}}});
 assert.notEqual(renderReportHtml({...r,custom:resolveCustom(normalisePrefs({}),hidden)!}),renderReportHtml(r),`${scope}: hide`);
 const restored=applyPatch(hidden,{content:{[item!.id]:{auto:true}}});
 assert.equal(renderReportHtml({...r,custom:resolveCustom(normalisePrefs({}),restored)!}),renderReportHtml(r),`${scope}: revert hide`);
}
assert.equal(queryInArea('paint protection film indian rocks beach',['Kissimmee']),false);
assert.equal(queryInArea('paint protection film indian shores, fl',['Kissimmee']),false);
assert.equal(queryInArea('window tinting kissimmee',['Kissimmee']),true);
assert.equal(queryInArea('window tinting near me',['Kissimmee']),true);
const measured=autoCards({...r,analytics:{period:{start:'2026-10-01',end:'2026-10-31'},previousPeriod:null,visits:{now:178,prev:177,changePct:0.6},dailyChange:{visits:-2.7,leads:null},stayed:{now:.62,prev:.66,changePct:-6},leads:null,leadRate:null,topPages:[],approx:false}});
assert.ok(!measured.drops.some(d=>d.title.startsWith('Visits from Google')),'an increase in monthly visits does not become a daily-rate decline card');
assert.ok(measured.drops.some(d=>d.title.includes('62%')));
console.log(`layout v2: order, empty states, print rules, grid matching, publication filters, all card edit/revert and ${catalog.length} unique copy ids passed`);

const gridDrop={...r,local:{grid:{month:r.month,rows:[],pictures:[{keyword:"A saved search",now:{...scan,shareTop3:25},before:{...scan,day:"2026-09-29",shareTop3:75}}]}}};
assert.ok(autoCards(gridDrop).drops.some(d=>d.title.includes("map top 3: 25%, from 75%")));
gridDrop.local.grid.pictures[0].before.size=3;
assert.ok(!autoCards(gridDrop).drops.some(d=>d.title.includes("map top 3: 25%, from 75%")),"mismatched grids produce no decline claim");
gridDrop.local.grid.pictures[0].before={...scan,day:"2026-10-01",shareTop3:75};
assert.ok(!autoCards(gridDrop).drops.some(d=>d.title.includes("map top 3: 25%, from 75%")),"two scans of one month produce no decline claim");

const preStart={...r,startedOn:'2026-11-01',rankings:{...r.rankings!,primaryDevice:'mobile' as const,summary:{...r.rankings!.summary,comparable:0,mapTop3Now:0,sinceStart:{checked:10,page1:{start:0,now:0},top3:{start:0,now:0},mapTop3:{start:11,now:0}}}}};
assert.equal(phoneReport(preStart).rankings!.summary.sinceStart,undefined,'future start baseline is not shown');
assert.equal(preStart.rankings.summary.sinceStart.mapTop3.start,11,'stored evidence is untouched');
assert.ok(!autoCards(phoneReport(preStart)).drops.some(d=>d.title==='Top 3 on the Google map: 0, from 11'));
