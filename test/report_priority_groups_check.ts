import assert from 'node:assert/strict';
import {nativePriorityGroups,priorityGroupCards,type PriorityGroupWork}from'../src/lib/report/priorityGroups.ts';
import{buildReport}from'../src/lib/report/monthly.ts';import{autoCards,resolvedCards}from'../src/lib/report/cards.ts';
const base={projectId:'a',status:'planned',plannedFor:'2026-11',owner:'Agency team',planStatus:'approved'};
const work:PriorityGroupWork[]=[
 {...base,id:'listing',kind:'gmb-services',title:'Review listing services',dueOn:'2026-11-09'},
 {...base,id:'posts',kind:'gmb-post',title:'Share actual service work',cadence:'weekly'},
 {...base,id:'schema',kind:'schema-sameas',title:'Connect the saved social profiles',plannedFor:'2026-10',dueOn:'2026-10-30',status:'doing'},
 {...base,id:'speed',kind:'speed',title:'Review saved technical findings'},
 {...base,id:'cloud',kind:'cloud-links',title:'Add 10 new cloud links',clientLine:'Prepare 10 new cloud links.'},
 {...base,id:'citations',kind:'citations-campaign',title:'Build 20 combined citations',dueOn:'2026-11-24'},
];
const before=JSON.stringify(work),groups=nativePriorityGroups('a','2026-11',work)!;assert.equal(groups.length,3);assert.equal(groups.flatMap(g=>g.items).length,6);assert.equal(JSON.stringify(work),before,'Grouping cannot mutate the ledger');
for(const child of groups.flatMap(g=>g.items)){const original=work.find(w=>w.id===child.id)!;for(const key of ['id','title','kind','status','plannedFor','dueOn','owner','planStatus','cadence']as const)assert.equal(child[key],original[key],`Original ${key} retained`);}
const seven=nativePriorityGroups('a','2026-11',[...work,{...base,id:'hours',kind:'gmb-hours',title:'Review recorded hours'}])!;assert.equal(seven.length,3);assert.equal(seven.flatMap(group=>group.items).length,7);
const combined=work.filter(w=>w.id!=='cloud').map(w=>w.id==='citations'?{...w,clientLine:'Prepare 13 new cloud links and 17 combined citations.'}:w),combinedBefore=JSON.stringify(combined);
const combinedGroups=nativePriorityGroups('a','2026-11',combined)!;
assert.equal(combinedGroups.length,3);assert.equal(combinedGroups[2].items.length,1,'A real combined campaign remains one child record');assert.equal(combinedGroups[2].items[0].id,'citations');assert.equal(JSON.stringify(combined),combinedBefore);
assert.match(priorityGroupCards(combinedGroups)[2].text,/13 new cloud links and 17 combined citations/);
assert.equal(nativePriorityGroups('a','2026-11',combined.map(w=>w.id==='citations'?{...w,clientLine:'Review ordinary citations.'}:w)),undefined,'A citation record alone does not invent a cloud delivery plan');
assert.equal(groups[1].items[0].plannedFor,'2026-10');assert.equal(groups[1].items[0].dueOn,'2026-10-30');assert.equal(groups[1].items[0].status,'doing');
for(const missing of ['listing','posts','schema','cloud','citations']){const rows=work.filter(w=>w.id!==missing && (missing!=='schema'||w.id!=='speed'));assert.equal(nativePriorityGroups('a','2026-11',rows),undefined,`Missing ${missing} keeps the ordinary priorities`);}
for(const status of ['done','dropped','inactive'])assert.equal(nativePriorityGroups('a','2026-11',work.map(w=>w.id==='cloud'?{...w,status}:w)),undefined);
assert.equal(nativePriorityGroups('a','2026-11',work.map(w=>w.id==='cloud'?{...w,active:false}:w)),undefined);
assert.equal(nativePriorityGroups('a','2026-11',work.map(w=>w.id==='cloud'?{...w,projectId:'other'}:w)),undefined,'Another client cannot supply a missing theme');
assert.equal(nativePriorityGroups('a','2026-11',work.map(w=>w.id==='cloud'?{...w,plannedFor:'2026-12'}:w)),undefined,'Future plans cannot enter this period');
const unnamed=work.map(w=>({...w,title:w.kind,clientLine:undefined,owner:undefined,planStatus:undefined,dueOn:undefined}));const plain=JSON.stringify(priorityGroupCards(nativePriorityGroups('a','2026-11',unnamed)!));assert.doesNotMatch(plain.replace(/\d{4}-\d{2}(?:-\d{2})?/g,''),/\b10\b|\b20\b|0 of|approved plan/,'No default targets, approval or dates');assert.match(plain,/approval not recorded/);
const input={client:{id:'a',name:'Fixture shop'},month:'2026-10',today:'2026-11-06',gsc:null,work,links:[],prReleases:[],syndication:[],issues:[]};const report=buildReport(input);assert.equal(report.next.groups?.length,3);const cards=autoCards(report).priorities;assert.equal(cards.length,3);assert.match(cards[2].text,/10 new cloud links/);assert.match(cards[2].text,/20 combined citations/);assert.match(cards[1].text,/2026-10-30/);
const unassignedGroup=buildReport({...input,work:work.map(w=>w.id==='schema'?{...w,owner:undefined,planStatus:undefined}:w)});assert.ok(unassignedGroup.notes.some(note=>note.startsWith('Work preparation needs review: Confirm ownership')),'Grouped child exceptions enter the existing review queue, including children outside the first three raw items');
const custom=[{text:'Saved owner priority',date:'Owner date'}];assert.deepEqual(resolvedCards({...report,custom:{priorities:custom}}).priorities,custom,'Owner overrides remain intact');
const fallback=buildReport({...input,work:work.filter(w=>w.id!=='cloud')});assert.equal(fallback.next.groups,undefined);assert.deepEqual(autoCards(fallback).priorities.length,Math.min(3,fallback.next.items.length));
console.log('report_priority_groups_check PASS: six real records into three native groups; saved status/month/dates/ownership; no mutation/default counts/approval; complete-theme gate; no cross-client/inactive/future rows; native cards and owner override precedence');
