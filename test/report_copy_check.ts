import assert from "node:assert/strict";
import { monthlyReport, monthlyInput } from "./lib/brandFixture.ts";
import { buildReport, renderReportHtml, reportStats } from "../src/lib/report/monthly.ts";
import { reportCopy, numbersAllowed } from "../src/lib/report/content.ts";
import { applyPatch, EMPTY_EDITS, normalisePrefs, resolveCustom } from "../src/lib/report/custom.ts";
import { syncHeadlineNumbers, headlineNumberWarnings } from "../src/lib/report/headlineNumbers.ts";
const report = buildReport(monthlyInput());
report.local!.grid!.pictures = [{keyword:"ceramic coating naples",now:{day:"2026-10-28",size:2,spacingMiles:1,shareTop3:75,foundAt:100,cells:[[1,2],[3,4]]},before:null}];
const original = renderReportHtml(report);
const auto = renderReportHtml(report, undefined, true);
const catalog = reportCopy(auto).items;
assert.equal(new Set(catalog.map(i=>i.id)).size,catalog.length,"ids unique");
const find = (fn:(i:typeof catalog[number])=>boolean) => { const i = catalog.find(fn); assert.ok(i,"editable item exists"); return i!; };
const targets = [
 find(i=>i.id.startsWith("honest/") && i.kind==="text" && i.auto.includes("Nothing")===false),
 find(i=>i.id.startsWith("short/") && i.id.includes("/page1/") && i.auto === "tracked searches on page 1 of Google"),
 find(i=>i.id==="closing"),
 find(i=>i.kind==="subpart" && i.id.includes("posts-and-photos")),
 find(i=>i.kind==="column" && i.auto === "On Google, computer"),
 find(i=>i.kind==="text" && i.auto.includes("Only scan so far")),
 find(i=>i.id.includes("work.w4") && i.kind==="text" && i.auto.includes("Got a link")),
 find(i=>i.id.startsWith("gbp/") && i.kind==="text" && i.auto === "Rival One"),
 find(i=>i.id.startsWith("ai/") && i.kind==="subpart" && i.auto.includes("No longer named")),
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
const column=find(i=>i.kind==="column" && i.auto==="On Google, computer");
const colHtml=reportCopy(auto,{}, {[column.id]:{hidden:true}}).html;
const beforeTable=/<table[^>]*><thead><tr><th>Search[\s\S]*?<\/table>/.exec(original)![0];
const afterTable=/<table[^>]*><thead><tr><th>Search[\s\S]*?<\/table>/.exec(colHtml)![0];
assert.equal((beforeTable.match(/<td\b/g)??[]).length-(afterTable.match(/<td\b/g)??[]).length,(beforeTable.match(/<tr>/g)??[]).length-1);
const label=targets[1];
const prefs=normalisePrefs({content:{[label.id]:{text:"Searches on Google's first page"}}});
let edits=applyPatch(EMPTY_EDITS,{content:{[label.id]:{text:"Tracked searches on the first page"}}});
assert.match(renderReportHtml({...report,custom:resolveCustom(prefs,edits)!}),/Tracked searches on the first page/);
edits=applyPatch(edits,{content:{[label.id]:{auto:true}}});
assert.match(renderReportHtml({...report,custom:resolveCustom(prefs,edits)!}),/tracked searches on page 1 of Google/);
edits=applyPatch(edits,{content:{[label.id]:null}});
assert.match(renderReportHtml({...report,custom:resolveCustom(prefs,edits)!}),/Searches on Google&#39;s first page/);
for(const bad of ["Shop Positioner wrote this.","A long — dash.","SERP authority.","We guarantee you will rank.","<img src=x onerror=bad>"]) assert.throws(()=>applyPatch(EMPTY_EDITS,{content:{[label.id]:{text:bad}}}));
assert.equal(numbersAllowed("99 searches",label.auto),false);
const big=applyPatch(EMPTY_EDITS,{blocks:Array.from({length:15},(_,i)=>({title:`Note ${i}`,text:"**Progress**\n1. Check the page.\n2. Read the results.\n"+"More detail. ".repeat(65),after:"short"}))});
const rich=renderReportHtml({...report,custom:resolveCustom(normalisePrefs({}),big)!});
assert.match(rich,/<strong>Progress<\/strong>/);assert.match(rich,/<ol><li>Check the page\.<\/li><li>Read the results\.<\/li><\/ol>/);
const strip=resolveCustom(normalisePrefs({}),applyPatch(EMPTY_EDITS,{numberStrip:["impressions"]}))!;
assert.match(renderReportHtml({...report,custom:strip}),/times you appeared in Google/);
assert.equal(reportStats(report).some(s=>s.id==="reviews"),false);
const input=monthlyInput({startedOn:"2026-10-27"});
const r=buildReport(input);assert.ok(r.didItWork.every(w=>w.doneOn >= input.startedOn!));
r.custom=resolveCustom(normalisePrefs({hidden:["didItWork"]}),EMPTY_EDITS)!;
assert.doesNotMatch(renderReportHtml(r),/the detail is under Did it work\? below/);
const lines=["2 of the 20 searches we track are now on page 1. Spots in the map's top 3 (99 searches, 12 at the start)."];
report.builtHeadline=report.headline;report.headline=lines;
assert.ok(headlineNumberWarnings(report).length);
assert.match(syncHeadlineNumbers(lines,report)[0],new RegExp(`${report.rankings!.summary.googlePage1Now} of the ${report.rankings!.summary.tracked}`));
console.log(`report copy: ${catalog.length} unique editable ids; all G1-G10 categories, edit/hide/revert, client inheritance, column removal, rich copy, review suppression, pre-start work and number sync passed`);

const startLine="5 of the 20 searches we track are now on page 1 (999 at the start).";
assert.match(syncHeadlineNumbers([startLine],report)[0],new RegExp(`\\(${report.rankings!.summary.sinceStart!.page1.start} at the start\\)`));
