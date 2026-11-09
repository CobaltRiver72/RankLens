import assert from 'node:assert/strict';
import { rankWords, aiWords, competingShop, marketWords, coreResult, EARLY_WORDS, clientResultText } from '../src/lib/report/resultWords.ts';
import { CLOUD_DONE, CLOUD_NEXT, CLOUD_DEFINITION } from '../src/lib/report/cloudWords.ts';
import { renderAiKeywordsHtml } from '../src/lib/report/aiSearch.ts';
import { buildReport, renderReportHtml } from '../src/lib/report/monthly.ts';
import { glossaryEntries, resolveEditorial, renderedText } from '../src/lib/report/editorial.ts';
import { authoredResultBlock } from '../src/lib/report/authoredResults.ts';
import { monthlyInput } from './lib/brandFixture.ts';

for(const [place,rank,words] of [
 ['mapPack',1,'top shop'],['mapPack',2,'top three'],['mapPack',3,'top three'],['mapPack',4,'just outside'],['mapPack',20,'just outside'],['mapPack',21,'not showing'],['mapPack',null,'not showing'],
 ['organic',1,'near the top'],['organic',3,'near the top'],['organic',4,'first page'],['organic',10,'first page'],['organic',11,'close to the first page'],['organic',20,'close to the first page'],['organic',21,'not on'],['organic',null,'not on'],
] as const){assert.match(rankWords(place,rank,'window tinting'),new RegExp(words));assert.doesNotMatch(rankWords(place,rank,'window tinting'),/\d/);}
assert.equal(rankWords('organic',null,'coating',false),EARLY_WORDS,'No check must never become a negative result');
assert.equal(aiWords({hits:9,of:9},'coating'),EARLY_WORDS,'Even all mentions in a small sample stay uncertain');
assert.match(aiWords({hits:1,of:10},'coating'),/mention your shop/);
assert.match(aiWords({hits:0,of:10},'coating'),/do not mention/);
assert.match(aiWords({hits:2,of:10},undefined,true,'ChatGPT'),/ChatGPT mentions/);
for(const name of ['ceramicpro.com','local.yahoo.com','yelp.com','realshop.com','cid:1234567890','Ceramic Pro','Yelp','3M','https://shop.example'])assert.equal(competingShop(name),null,name);
assert.equal(competingShop('Real Tint Shop'),'Real Tint Shop');
assert.equal(marketWords(undefined,'coating'),EARLY_WORDS);
assert.equal(marketWords({place:'organic',now:'not in the top 10'} as never,'coating'),EARLY_WORDS,'A shallow missing result cannot claim absence from the first pages');
assert.equal(clientResultText('<p>readings 2026-10-29 UTC</p><a href="https://x.com/2026-10-29">shop</a>'),'<p>results October 29, 2026 </p><a href="https://x.com/2026-10-29">shop</a>','Human dates apply to visible text only');
const r=buildReport(monthlyInput());
r.setup={asOf:'2026-11-09',baselineOn:null,keywords:2,scheduledGrids:1,completedScans:1,prompts:1,answers:12,version:'test',cohort:'evidence',services:[{name:'Ceramic coating',query:'ceramic coating near me'}]};
r.marketShare={month:r.month,against:null,sofar:false,overall:{share:1,was:null,move:'first',markets:2},line:'internal formula',more:0,markets:[
 {id:'weak',title:'Window tinting in Town',share:0,was:null,move:'first',rows:[{place:'organic',word:'Google',now:'not in the top 20',was:null,move:'first',leader:{you:false,name:'ceramicpro.com'}}]},
 {id:'win',title:'Ceramic coating in Town',share:50,was:null,move:'first',rows:[{place:'organic',word:'Google',now:'#4',was:null,move:'first',leader:{you:false,name:'Real Tint Shop'}},{place:'mapPack',word:'map',now:'#1',was:null,move:'first',leader:null}]},
]};
r.workGroups=[{area:'off',label:'Away from your site',items:[{id:'cloud',kind:'cloud-links',line:'10 cloud links delivered during the month.',doneOn:'2026-10',proven:true}]}] as never;
r.custom={charts:{donut:true,bars:true},priorities:[{text:'Review Google listing services.',date:'In November'},{text:'Improve website details.',date:'In November'},{text:'Add 10 cloud links and 20 business listings.',date:'In November'}],blocks:[{id:'owner',title:'Owner note',text:'Keep this owner note.',after:'next'}]} as never;
const before=JSON.stringify(r);
const html=renderReportHtml(r),text=renderedText(html);
assert.equal(JSON.stringify(r),before,'Rendering must preserve every owner field and every source measurement');
assert.match(text,/Keep this owner note/);
assert.match(text,new RegExp(CLOUD_DONE.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
assert.ok(text.includes(CLOUD_NEXT));assert.ok(text.includes('Cloud links: '+CLOUD_DEFINITION));
assert.doesNotMatch(text,/10 cloud|20 business|best measured|saved service|UTC|readings|Measured;|2026-10-|#\d|\d+ of \d+/i);
assert.ok(html.indexOf('Ceramic coating in Town')<html.indexOf('Window tinting in Town'),'Service wins lead');
assert.match(html,/data-competitor-cell="true">Real Tint Shop/);assert.doesNotMatch(html,/data-competitor-cell="true">ceramicpro/);
assert.doesNotMatch(html,/Measurement status|Supporting search|Actual source dates|Average of measured/);
assert.match(coreResult(r.setup.services[0],r).text,/top shop/);
const forced=resolveEditorial({glossary:{'cloud links':{term:'Cloud links',forms:[],definition:'Old count wording',off:true}}},{} as never,{glossary:{'cloud links':false}} as never);
assert.equal(glossaryEntries('<p>cloud links</p>',forced).find(t=>t.term==='Cloud links')?.definition,CLOUD_DEFINITION,'The explicit always rule overrides obsolete hidden/edited definitions');
assert.equal(glossaryEntries('<p>no specialist terms here</p>',forced).length,0);
const k={month:'2026-10',tools:['ChatGPT'],named:{hits:1,of:3},before:null,rows:[{keyword:'ceramic coating near me',named:{hits:1,of:3},before:null,overview:null,sufficient:false,instead:['Real Tint Shop','yelp.com']}]} as never;
assert.match(renderedText(renderAiKeywordsHtml(k)),/Too early to tell/);assert.doesNotMatch(renderedText(renderAiKeywordsHtml(k)),/near me|UTC|3|yelp/);
const authored={title:'Selected Google positions by service',text:'ceramic coating near me: Google 4; Maps 1.'};
const authoredBefore=JSON.stringify(authored);assert.match(authoredResultBlock(authored,r)!,/first page/);assert.equal(JSON.stringify(authored),authoredBefore);
console.log('report plain words: rank boundaries, missing evidence, AI sufficiency, real shop filtering, wins first, owner/source preservation, verbatim cloud copy and glossary passed');

const kpiReport=structuredClone(r);kpiReport.custom!.kpis=[{id:'owner-kpi',metric:'gsc.clicks',title:'Google visits',caption:'Internal sample method: 999',after:'next',on:true}];kpiReport.kpis=[{id:'owner-kpi',metric:'gsc.clicks',period:'2026-10',against:'2026-09',value:12345,was:999}];const kpiBefore=JSON.stringify(kpiReport);const kpiHtml=renderReportHtml(kpiReport);assert.match(kpiHtml,/This improved this month/);assert.doesNotMatch(renderedText(kpiHtml),/12345|Internal sample method: 999/);assert.equal(JSON.stringify(kpiReport),kpiBefore,'Saved owner charts keep their full data while the client sees results in words');
