import assert from "node:assert/strict";
import fs from "node:fs";
import {CEO_NOTE,REPORT_GLOSSARY,resolveEditorial,glossaryEntries,patchEditorial,noteHtml} from "../src/lib/report/editorial.ts";
import {normalisePrefs,applyPatch,EMPTY_EDITS,resolveCustom,clientTextProblem} from "../src/lib/report/custom.ts";
import {buildReport,renderReportHtml} from "../src/lib/report/monthly.ts";
import {monthlyInput} from "./lib/brandFixture.ts";
assert.equal(CEO_NOTE,fs.readFileSync(new URL('./fixtures/report-ceo-note.txt',import.meta.url),'utf8'));
assert.equal(REPORT_GLOSSARY.length,20); // 20 terms ("SERP top 3 map" was added in FIX 17 stage 6, so the card is a word the report explains); 19 before that: "Google's AI box" was added and "Page 1" became "First page" (plain words, 2026-11-09)
for(const t of REPORT_GLOSSARY) assert.equal(clientTextProblem(t.definition,{label:'definition',max:600}),null,t.term);
const report=buildReport(monthlyInput());
let html=renderReportHtml(report);
assert.ok(html.indexOf('id="note"')>html.indexOf('class="cover"'));
assert.ok(html.indexOf('id="note"')<html.indexOf('class="part"'));
assert.ok(html.indexOf('id="glossary"')<html.indexOf('class="end"'));
assert.ok(/<\/footer><\/main>/.test(html));
assert.equal((html.match(/id="note"/g)??[]).length,1);
assert.equal((html.match(/id="glossary"/g)??[]).length,1);
const prefs=normalisePrefs({note:{text:'**For this shop**\n\nWe check the numbers.'}});
let edits=applyPatch(EMPTY_EDITS,{note:{text:'**This month**\n\nWe read each line.'}});
assert.equal(resolveEditorial({},prefs,edits).note.source,'draft');
assert.match(noteHtml(resolveEditorial({},prefs,edits).note),/<h2>This month<\/h2><p>We read each line\.<\/p>/);
edits=applyPatch(edits,{note:null});assert.equal(resolveEditorial({},prefs,edits).note.source,'client');
const reverted=normalisePrefs({note:null},prefs);assert.equal(resolveEditorial({},reverted,edits).note.text,CEO_NOTE);
const off=normalisePrefs({note:{off:true}});assert.equal(noteHtml(resolveEditorial({},off).note),'');
assert.equal(resolveEditorial({},off,applyPatch(EMPTY_EDITS,{note:{text:'Read this month.'}})).note.source,'draft');
let defaults=patchEditorial({}, {note:{text:'Shared words for every shop.'},entries:[{term:'Clicks',definition:'People tapped your link.'},{term:'Organic',off:true},{term:'Workshop',definition:'A place where we work.',forms:['workshops']}]});
assert.equal(resolveEditorial(defaults).note.source,'agency');assert.equal(resolveEditorial(defaults).note.text,'Shared words for every shop.');
assert.equal(glossaryEntries('<p>organic clicks workshops</p>',resolveEditorial(defaults)).length,2);
defaults=patchEditorial(defaults,{note:null,entries:[{term:'Clicks',revert:true},{term:'Organic',revert:true},{term:'Workshop',revert:true}]});
assert.equal(resolveEditorial(defaults).note.text,CEO_NOTE);
assert.equal(resolveEditorial(defaults).glossary.find(t=>t.term==='Clicks')?.definition,REPORT_GLOSSARY.find(t=>t.term==='Clicks')?.definition);
assert.equal(glossaryEntries('<p>organic workshops</p>',resolveEditorial(defaults)).length,1);
const raw='<head><title>Schema</title></head><body><style>.leads {}</style><p>CLICKS clicked click. Map grids. Page 1. Appearances. Rank rankings. AI answers.</p><img alt="Algorithm" src="listings"><p>inorganic linkages</p></body>';
assert.deepEqual(glossaryEntries(raw,resolveEditorial()).map(t=>t.term),['Clicks','Map grid','First page','Appearances (impressions)','Ranking','AI search']);
edits=applyPatch(EMPTY_EDITS,{glossary:{Clicks:'People tapped the shop link.',Ranking:false}});
let entries=glossaryEntries(raw,resolveEditorial({},undefined,edits));assert.equal(entries[0].definition,'People tapped the shop link.');assert.equal(entries[0].source,'draft');assert.ok(!entries.some(t=>t.term==='Ranking'));
edits=applyPatch(edits,{glossary:{Clicks:null,Ranking:null}});assert.equal(glossaryEntries(raw,resolveEditorial({},undefined,edits))[0].definition,REPORT_GLOSSARY.find(t=>t.term==='Clicks')?.definition);
// These invented words appear in a custom block. Turning it off removes its
// terms from the final page; glossary definitions never add each other's terms.
let block=applyPatch(EMPTY_EDITS,{blocks:[{title:'One thing',text:'Workshop and organic.',after:'short'}]});
const dict=patchEditorial({}, {entries:[{term:'Workshop',definition:'A space with schema.',forms:[]}]});
function draw(){return renderReportHtml({...report,custom:resolveCustom(normalisePrefs({}),block)!,editorial:resolveEditorial(dict)});}
assert.ok(glossaryEntries(draw().split('<section id="glossary">')[0],resolveEditorial(dict)).some(t=>t.term==='Workshop'));
block=applyPatch(block,{blocks:[{id:'cb1',on:false}]});assert.ok(!draw().includes('<strong>Workshop:</strong>'));
for(const text of ['Shop Positioner','Too — long.','SERP','We guarantee results.','x'.repeat(2001)]) assert.throws(()=>normalisePrefs({note:{text}}));
for(const definition of ['Shop Positioner','Too — long.','SERP','We guarantee results.']) assert.throws(()=>patchEditorial({}, {entries:[{term:'Clicks',definition}]}));
assert.throws(()=>normalisePrefs({order:['note']}));assert.throws(()=>applyPatch(EMPTY_EDITS,{hide:['glossary']}));
console.log('report editorial: verbatim seeds, fixed first/last, three-level inheritance, off, all reverts, final-text matching/order, hidden blocks, no definition recursion and plain-words checks passed');
