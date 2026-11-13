// Fix 12: "Where you show up" platform cards (Kalraj, 2026-11-13). Numbers come from the same stored readings as the headline, rankings, map and AI sections.
import assert from 'node:assert/strict';
import {monthlyInput} from './lib/brandFixture.ts';
import {buildReport,renderReportHtml} from '../src/lib/report/monthly.ts';
import {v2Sections,platformCardValues,V2_ORDER} from '../src/lib/report/layoutV2.ts';
import {phoneReport} from '../src/lib/report/phoneView.ts';

const r=buildReport(monthlyInput());
const cards=platformCardValues(r);
assert.deepEqual(cards.map(c=>c.key),['google','map','area','ai'],'four cards in order');
const p=phoneReport(r),sum=p.rankings!.summary,checked=sum.googleChecked??sum.tracked;
assert.equal(cards[0].value,Math.round(sum.googlePage1Now/checked*100),'Google card = the headline page 1 count');
const ai=p.ai!.platforms,hits=ai.reduce((n,x)=>n+x.named.hits,0),of=ai.reduce((n,x)=>n+x.named.of,0);
if(of>0)assert.equal(cards[3].value,Math.round(hits/of*100),'AI card = the AI section count');
for(const c of cards)assert.ok(c.value==null||(Number.isInteger(c.value)&&c.value>=0&&c.value<=100),'whole percentages');

const html=renderReportHtml(r);
assert.ok(/id="platformCards"/.test(html),'/id="platformCards"/');
assert.ok(html.indexOf('id="overview"')<html.indexOf('id="platformCards"')&&html.indexOf('id="platformCards"')<html.indexOf('id="onpageWork"'),'after At a glance, before Progress We Made For You');
assert.equal((html.match(/class="platform"/g)||[]).length,4);
assert.deepEqual(cards.map(c=>[c.name,c.tag??null]),[['Google search',null],['SE&#82;P top 3 map','Google map box'],['Map grids','Google Maps'],['AI answers',null]],'titles and tags');
assert.ok(/SERP top 3 map/.test(html.replace(/&#82;/g,'R')),'SERP title survives the wording pass');
assert.ok(!/Google&#39;s results top 3 map/.test(html),'not rewritten');
assert.ok(html.includes('class="ptag">Google map box<')&&html.includes('class="ptag">Google Maps<'),'tags are drawn');
assert.ok(/Where you show up/.test(html),'/Where you show up/');
assert.ok(V2_ORDER.indexOf('platformCards')===V2_ORDER.indexOf('overview')+1);
// the section after the cards is still number 2
assert.ok(/<div class="ey">2 · Our work<\/div>/.test(html),"section 2 is still Our work");
// default strip: impressions replaces the AI tile
const glance=v2Sections(r).find(s=>s.id==='overview')!.html;
assert.ok(/Times shown in Google/.test(glance),'impressions tile in At a glance');
assert.ok(!/AI answers that named you/.test(glance),'no AI tile in At a glance');

// no AI card when the AI section is hidden (level 1-4 packages)
const noAi=renderReportHtml({...r,hidden:['ai']});
assert.equal((noAi.match(/class="platform"/g)||[]).length,3,'3 cards, no gap');
assert.ok(!/AI answers/.test(noAi.slice(noAi.indexOf('id="platformCards"'),noAi.indexOf('id="onpageWork"'))),"no AI card");

// client-level switch
const off=renderReportHtml({...r,custom:{order:[],hidden:['platformCards'],blocks:[],notes:{},charts:{donut:true,bars:true}} as any});
assert.ok(!/id="platformCards"/.test(off),'not /id="platformCards"/');

// no data: "Not measured this month", never 0%
const bare=renderReportHtml({...r,rankings:null,ai:null,local:undefined});
const block=bare.slice(bare.indexOf('id="platformCards"'),bare.indexOf('id="onpageWork"'));
assert.ok(/Not meas(?:ured|&#117;red) this month/.test(block),'not measured words');
assert.ok(!/>0%</.test(block),'not />0%</');
console.log('platform cards ok',cards.map(c=>`${c.key}:${c.value}${c.change?` (${c.change})`:''}`).join(' '));
