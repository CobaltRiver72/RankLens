import assert from "node:assert/strict";
import fs from "node:fs";
import {snapshotOf} from "../src/lib/market/share.ts";
import {buildMarketShare} from "../src/lib/report/marketShare.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { buildReport, renderReportHtml, reportStats } from "../src/lib/report/monthly.ts";
import { reportCopy, numbersAllowed } from "../src/lib/report/content.ts";
import { applyPatch, EMPTY_EDITS, normalisePrefs, resolveCustom } from "../src/lib/report/custom.ts";
import { syncHeadlineNumbers, headlineNumberWarnings } from "../src/lib/report/headlineNumbers.ts";
const report = buildReport(monthlyInput());
report.local!.grid!.pictures = [{keyword:"ceramic coating naples",now:{day:"2026-10-28",size:2,spacingMiles:1,shareTop3:75,foundAt:100,cells:[[1,2],[3,4]]},before:null},{keyword:"ppf naples",now:{day:"2026-10-28",size:2,spacingMiles:1,shareTop3:0,foundAt:null,cells:[[null,null],[null,null]]},before:null}]; // FIX 17: strongest and weakest need two grids that differ (a 0% grid counts)
const fixture=JSON.parse(fs.readFileSync(new URL("./fixtures/market-overview.json",import.meta.url),"utf8"));
report.marketShare=buildMarketShare(snapshotOf(fixture,{month:"2026-10",kind:"final"}),null)!;
const original = renderReportHtml(report);
const auto = renderReportHtml(report, undefined, true);
const catalog = reportCopy(auto).items;
assert.equal(new Set(catalog.map(i=>i.id)).size,catalog.length,"ids unique");
const find = (fn:(i:typeof catalog[number])=>boolean) => { const i = catalog.find(fn); assert.ok(i,"editable item exists"); return i!; };
const targets = [
 find(i=>i.kind==="text" && i.auto==="Strongest"),
 find(i=>i.id.startsWith("marketShare/") && i.kind==="text" && i.auto==="Results by service and city"),
 find(i=>i.kind==="label" && i.auto.startsWith("Map grid for")),
 find(i=>i.id.startsWith("honest/") && i.kind==="text" && i.auto.includes("Nothing")===false),
 find(i=>i.id.startsWith("overview/") && i.auto === "Search visibility"),
 find(i=>i.id==="closing"),
 // Fix 13/15: the Posts column is empty in every row on the finished page (the work-volume guard) and is not printed, so another listing column stands in.
 find(i=>i.id.startsWith("gbp/") && i.kind==="column" && i.auto==="Rating"),
 find(i=>i.id.startsWith("rankings/") && i.kind==="column" && i.auto === "Google map"),
 find(i=>i.id.startsWith("mapGrid/") && i.kind==="text" && /^(?:Starting point|First scan)$/.test(i.auto)),
 find(i=>i.id.includes("work.w4") && i.kind==="text" && i.auto.includes("Got a link")),
 find(i=>i.id.startsWith("gbp/") && i.kind==="text" && i.auto === "Rival One"),
 find(i=>i.id.startsWith("ai/") && i.kind==="text" && i.auto==="Other shops AI tools mention"),
];
for (const item of targets) {
 for(const change of [{text:"Words chosen for this client."},{hidden:true}]) {
  const edits=applyPatch(EMPTY_EDITS,{content:{[item.id]:change}});
  const custom=resolveCustom(normalisePrefs({}),edits)!;
  const html=renderReportHtml({...report,custom});
  if("text" in change) assert.match(html,/Words chosen for this client\./,item.id);
  else assert.notEqual(html,original,item.id);
  const reverted=applyPatch(edits,{content:{[item.id]:null}});
  assert.equal(renderReportHtml({...report,custom:resolveCustom(normalisePrefs({}),reverted)??undefined}),original,`revert ${item.id}`);
 }
}
// Column hide removes the entire column, across all rows, while retaining other cells.
const column=find(i=>i.id.startsWith("rankings/") && i.kind==="column" && i.auto==="Google map");
const colHtml=reportCopy(auto,{}, {[column.id]:{hidden:true}}).html;
const beforeTable=/<table[^>]*><thead><tr><th[^>]*>Search<\/th><th[^>]*>Google<\/th>[\s\S]*?<\/table>/.exec(original)![0];
const afterTable=/<table[^>]*><thead><tr><th[^>]*>Search<\/th><th[^>]*>Google<\/th>[\s\S]*?<\/table>/.exec(colHtml)![0];
assert.equal((beforeTable.match(/<td\b/g)??[]).length-(afterTable.match(/<td\b/g)??[]).length,(beforeTable.match(/<tr>/g)??[]).length-1);
const label=targets[1];
const prefs=normalisePrefs({content:{[label.id]:{text:"Searches on Google's first page"}}});
let edits=applyPatch(EMPTY_EDITS,{content:{[label.id]:{text:"Tracked searches on the first page"}}});
assert.match(renderReportHtml({...report,custom:resolveCustom(prefs,edits)!}),/Tracked searches on the first page/);
edits=applyPatch(edits,{content:{[label.id]:{auto:true}}});
assert.match(renderReportHtml({...report,custom:resolveCustom(prefs,edits)!}),/Results by service and city/);
edits=applyPatch(edits,{content:{[label.id]:null}});
assert.match(renderReportHtml({...report,custom:resolveCustom(prefs,edits)!}),/Searches on Google&#39;s first page/);
for(const bad of ["Shop Positioner wrote this.","A long — dash.","SERP authority.","We guarantee you will rank.","<img src=x onerror=bad>"]) assert.throws(()=>applyPatch(EMPTY_EDITS,{content:{[label.id]:{text:bad}}}));
assert.equal(numbersAllowed("99 searches",label.auto),false);
const big=applyPatch(EMPTY_EDITS,{blocks:Array.from({length:15},(_,i)=>({title:`Note ${i}`,text:"**Progress**\n1. Check the page.\n2. Read the results.\n"+"More detail. ".repeat(65),after:"short"}))});
const rich=renderReportHtml({...report,custom:resolveCustom(normalisePrefs({}),big)!});
assert.match(rich,/<strong>Progress<\/strong>/);assert.match(rich,/<ol><li>Check the page\.<\/li><li>Read the results\.<\/li><\/ol>/);
const strip=resolveCustom(normalisePrefs({}),applyPatch(EMPTY_EDITS,{numberStrip:["impressions"]}))!;
assert.match(renderReportHtml({...report,custom:strip}),/Times shown in Google/);
assert.equal(reportStats(report).some(s=>s.id==="reviews"),false);
const input=monthlyInput({startedOn:"2026-10-27"});
const r=buildReport(input);assert.ok(r.didItWork.every(w=>w.doneOn >= input.startedOn!));
r.custom=resolveCustom(normalisePrefs({hidden:["didItWork"]}),EMPTY_EDITS)!;
assert.doesNotMatch(renderReportHtml(r),/the detail is under Did it work\? below/);
const lines=["2 of the 20 searches we track are now on page 1. Spots in the map's top 3 (99 searches, 12 at the start)."];
report.builtHeadline=report.headline;report.headline=lines;
assert.ok(headlineNumberWarnings(report).length);
assert.match(syncHeadlineNumbers(lines,report)[0],new RegExp(`${report.rankings!.summary.googlePage1Now} of your ${report.rankings!.summary.tracked}`));
console.log(`report copy: ${catalog.length} unique editable ids; all G1-G10 categories, edit/hide/revert, client inheritance, column removal, rich copy, review suppression, pre-start work and number sync passed`);

const startLine="5 of the 20 searches we track are now on page 1 (999 at the start).";
assert.match(syncHeadlineNumbers([startLine],report)[0],new RegExp(`\\(${report.rankings!.summary.sinceStart!.page1.start} at the start\\)`));

// Copy identities follow a column or labelled paragraph when adjacent content is added.
const oneDevice='<section data-report-scope="r"><table><thead><tr><th>Search</th><th>On Google, phone</th></tr></thead><tbody><tr><td>tint</td><td>Position 5</td></tr></tbody></table><p><b>About these readings.</b> A short note.</p></section>';
const bothDevices=oneDevice.replace('<th>On Google, phone</th>','<th>On Google, computer</th><th>On Google, phone</th>').replace('<td>Position 5</td>','<td>Position 8</td><td>Position 5</td>').replace('<p><b>About','<p>Another paragraph.</p><p><b>About');
const tiny=reportCopy(oneDevice).items;
const phone=tiny.find(i=>i.kind==='column' && i.auto==='On Google, phone')!;
const phoneCell=tiny.find(i=>i.kind==='text' && i.auto==='Position 5')!;
const note=tiny.find(i=>i.kind==='text' && i.auto==='A short note.')!;
const changed=reportCopy(bothDevices,{}, {[phone.id]:{text:'Phone results'},[phoneCell.id]:{text:'Place 5'},[note.id]:{text:'A clearer note.'}});
assert.match(changed.html,/<th>On Google, computer<\/th><th>Phone results<\/th>/);
assert.match(changed.html,/<td>Position 8<\/td><td>Place 5<\/td>/);
assert.match(changed.html,/Another paragraph.*A clearer note/s);
