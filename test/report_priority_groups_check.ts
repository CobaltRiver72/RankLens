import assert from 'node:assert/strict';
import {nativePriorityGroups,priorityGroupCards,groupedPriorityBacklog,type PriorityGroupWork}from'../src/lib/report/priorityGroups.ts';
import{buildReport,renderReportHtml}from'../src/lib/report/monthly.ts';import{autoCards,resolvedCards}from'../src/lib/report/cards.ts';
import {priorityDescriptionEdits,patchContent} from '../src/lib/report/content.ts';
import {openReportStore,Locked} from '../server/reportStore.mjs';
import {createReportService} from '../server/reportService.mjs';
import {normalisePrefs} from '../src/lib/report/custom.ts';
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
assert.match(priorityGroupCards(combinedGroups)![2].text,/13 new cloud links and 17 combined citations/);
assert.equal(nativePriorityGroups('a','2026-11',combined.map(w=>w.id==='citations'?{...w,clientLine:'Review ordinary citations.'}:w)),undefined,'A citation record alone does not invent a cloud delivery plan');
assert.equal(groups[1].items[0].plannedFor,'2026-10');assert.equal(groups[1].items[0].dueOn,'2026-10-30');assert.equal(groups[1].items[0].status,'doing');
for(const missing of ['listing','posts','schema','cloud','citations']){const rows=work.filter(w=>w.id!==missing && (missing!=='schema'||w.id!=='speed'));assert.equal(nativePriorityGroups('a','2026-11',rows),undefined,`Missing ${missing} keeps the ordinary priorities`);}
for(const status of ['done','dropped','inactive'])assert.equal(nativePriorityGroups('a','2026-11',work.map(w=>w.id==='cloud'?{...w,status}:w)),undefined);
assert.equal(nativePriorityGroups('a','2026-11',work.map(w=>w.id==='cloud'?{...w,active:false}:w)),undefined);
assert.equal(nativePriorityGroups('a','2026-11',work.map(w=>w.id==='cloud'?{...w,projectId:'other'}:w)),undefined,'Another client cannot supply a missing theme');
assert.equal(nativePriorityGroups('a','2026-11',work.map(w=>w.id==='cloud'?{...w,plannedFor:'2026-12'}:w)),undefined,'Future plans cannot enter this period');
const unnamed=work.map(w=>({...w,title:w.kind,clientLine:undefined,owner:undefined,planStatus:undefined,dueOn:undefined}));const plain=JSON.stringify(priorityGroupCards(nativePriorityGroups('a','2026-11',unnamed)!));assert.doesNotMatch(plain.replace(/\d{4}-\d{2}(?:-\d{2})?/g,''),/\b10\b|\b20\b|0 of|approved plan/,'No default targets, approval or dates');assert.doesNotMatch(plain,/To confirm|Proposed/,'Fix 9: no internal approval label in client priorities');assert.doesNotMatch(plain,/saved plan|Unassigned agency role|approval not recorded/);
const input={client:{id:'a',name:'Fixture shop'},month:'2026-10',today:'2026-11-06',gsc:null,work,links:[],prReleases:[],syndication:[],issues:[]};const report=buildReport(input);assert.equal(report.next.groups?.length,3);const cards=autoCards(report).priorities;assert.equal(cards.length,3);assert.match(cards[2].text,/10 new cloud links/);assert.match(cards[2].text,/List your business on more trusted local directories/);assert.doesNotMatch(cards[2].text,/20 combined citations/,'FIX 17: an item with no client line says what its kind says; its internal title "Build 20 combined citations" is never printed');assert.doesNotMatch(cards[1].text,/2026-10-30|Connect the saved social profiles/);assert.equal(report.next.backlog?.find(w=>w.id==='schema')?.dueOn,'2026-10-30');assert.ok(cards.every(card=>card.date==='In November 2026'));assert.match(cards[0].text,/Weekly updates:/);assert.doesNotMatch(JSON.stringify(cards),/Agency team|saved plan|approved plan|\(planned|\(doing|original due/);
const unassignedGroup=buildReport({...input,work:work.map(w=>w.id==='speed'?{...w,owner:undefined,planStatus:undefined}:w)});assert.ok(unassignedGroup.notes.some(note=>note.startsWith('Work preparation needs review: Confirm ownership')),'Grouped child exceptions enter the existing review queue, including children outside the first three raw items');
const custom=[{text:'Saved owner priority',date:'Owner date'}];assert.deepEqual(resolvedCards({...report,custom:{priorities:custom}}).priorities,custom,'Owner overrides remain intact');
const fallback=buildReport({...input,work:work.filter(w=>w.id!=='cloud')});assert.equal(fallback.next.groups,undefined);{const fc=autoCards(fallback).priorities;assert.ok(fc.length>=1&&fc.length<=Math.min(3,fallback.next.items.length),'batch 9: steps of one area are one card');assert.ok(fallback.next.items.slice(0,3).every(it=>fc.some(c=>c.text.includes(it.title))),'every plan item is still said');}

// A current plan can coexist with older work: only the current client lines go
// into cards, while even old primary choices are restored to the backlog.
const older:PriorityGroupWork[]=[{...base,id:'old-listing',kind:'gmb-services',title:'Old October listing work',plannedFor:'2026-10',dueOn:'2026-10-07'},{...base,id:'old-posts',kind:'gmb-post',title:'Old October post work',plannedFor:'2026-10',dueOn:'2026-10-10'}];
const rolloverInput=[...older,...work],rolloverBefore=JSON.stringify(rolloverInput),rollover=buildReport({...input,work:rolloverInput}),rolloverCards=autoCards(rollover).priorities;
assert.equal(rolloverCards.length,3);assert.doesNotMatch(JSON.stringify(rolloverCards),/Old October|saved social profiles|2026-10/);
for(const old of [...older,work.find(w=>w.id==='schema')!]){const row=rollover.next.backlog!.find(w=>w.id===old.id)!;assert.ok(row,old.id);assert.equal(row.status,old.status);assert.equal(row.dueOn,old.dueOn);assert.equal(rollover.next.backlog!.filter(w=>w.id===old.id).length,1);}
assert.equal(JSON.stringify(rolloverInput),rolloverBefore);
const cached={...rollover.next,backlog:[]};const cachedBefore=JSON.stringify(cached),recovered=groupedPriorityBacklog(cached);
assert.ok(recovered.some(w=>w.id==='old-listing'));assert.ok(recovered.some(w=>w.id==='schema'));assert.equal(JSON.stringify(cached),cachedBefore,'Read-time backlog repair does not rewrite cached data');
const duplicateGroups=nativePriorityGroups('a','2026-11',[...work,{...work[0],id:'duplicate-wording'}])!;
const concise=priorityGroupCards(duplicateGroups)!;
assert.equal((concise[0].text.match(/Update the services on your Google listing\./g)||[]).length,1,'Identical client wording appears once; distinct source IDs remain (the kind says it: FIX 17, the internal title is never printed)');
assert.equal(duplicateGroups[0].items.filter(w=>w.title==='Review listing services').length,2);
const mixedPlan=work.map(w=>w.id==='cloud'?{...w,planStatus:'proposed'}:w.id==='posts'?{...w,planStatus:undefined}:w);
const proposalCards=priorityGroupCards(nativePriorityGroups('a','2026-11',mixedPlan)!)!;
assert.match(proposalCards[2].text,/Prepare 10 new cloud links/);assert.doesNotMatch(JSON.stringify(proposalCards),/Proposed|To confirm/,'Fix 9: proposed or unconfirmed plan status is not printed to the client');
assert.equal(priorityGroupCards(groups,'2026-12'),undefined,'A different month never reuses the November plan as December work');
assert.equal(priorityGroupCards(groups.map(g=>g.id==='google-profile'?{...g,items:g.items.map(w=>w.kind==='gmb-post'?{...w,plannedFor:'2026-10'}:w)}:g),'2026-11'),undefined,'Old posts cannot supply a missing current-month activity');
const legacy='next/div.steps/priority.0/paragraph.google-listing-and-posts-previous-generated-words',stable='next/div.steps/priority.0/description';
const savedEdits={[legacy]:{text:'Keep the saved owner words.'}},savedEditsBefore=JSON.stringify(savedEdits);
assert.deepEqual(priorityDescriptionEdits(savedEdits),{[stable]:savedEdits[legacy]});assert.equal(JSON.stringify(savedEdits),savedEditsBefore);
assert.deepEqual(priorityDescriptionEdits({...savedEdits,[stable]:{auto:true}}),{[stable]:{auto:true}},'A current automatic reset overrides a historical alias');
assert.deepEqual(patchContent(savedEdits,{[stable]:null},()=>null),{},'Explicitly clearing the stable field also clears its legacy alias');
const conflicting={...savedEdits,'next/div.steps/priority.0/paragraph.google-listing-and-posts-other-old-words':{text:'Different owner words.'}};
assert.deepEqual(priorityDescriptionEdits(conflicting),conflicting,'Ambiguous historical edits are retained for review rather than guessed');
assert.deepEqual(priorityDescriptionEdits({'next/div.steps/priority.0/paragraph.unrelated-task':{text:'Other saved words.'}}),{'next/div.steps/priority.0/paragraph.unrelated-task':{text:'Other saved words.'}},'Unrelated legacy cards are not retargeted by position');
const {store}=await openReportStore(':memory:');
try{
 const project={id:'a',name:'Fixture shop',createdAt:1,reportingClassification:{status:'seo'}},service=createReportService({store,vault:{read:async()=>({tables:{project:[project]}})},buildFor:async()=>buildReport(input),available:async()=>({rankings:[],grid:[]}),now:()=>Date.parse('2026-11-06T12:00:00Z'),sendJson:(res:any,status:number,body:unknown)=>{res.status=status;res.body=body;},log:{warn(){}}});
 const ownerTemplate={prefs:{hidden:['ai']},blocks:[{id:'owner-block',title:'Owner default',text:'Keep this shared wording.'}],kpis:[],policy:{version:'previous',presentationVersion:'previous'}};
 store.templates.save({name:'Monthly standard v3',about:'Saved owner template description',spec:ownerTemplate,by:'owner',now:1});
 const target={clientId:'a',month:'2026-10'};await service.build(target);
 const upgraded=store.templates.byName('Monthly standard v3');assert.deepEqual(upgraded.spec.prefs,ownerTemplate.prefs);assert.deepEqual(upgraded.spec.blocks,ownerTemplate.blocks);assert.equal(upgraded.about,'Saved owner template description');assert.notEqual(upgraded.spec.policy.presentationVersion,'previous','A policy upgrade retains owner template defaults');
 store.custom.savePrefs({client:'a',prefs:normalisePrefs({content:{[legacy]:{text:'Keep the saved client wording.'}}}),by:'owner',now:1});
 const read=async()=>{const res:any={};await service.handle({method:'GET'},res,new URL('http://fixture/api/reports/one?client=a&month=2026-10'));assert.equal(res.status,200);return res.body.report;};
 const clientView=await read();assert.ok(clientView.html.includes('Keep the saved client wording.'));assert.equal(store.custom.prefs('a').prefs.content[legacy].text,'Keep the saved client wording.');
 const layout=await service.layoutRead(target);assert.equal(layout.editable.find((i:any)=>i.id===stable).text,'Keep the saved client wording.');assert.ok(!layout.warnings.some((w:string)=>w.startsWith(legacy+':')));
 await service.editDraft({...target,patch:{content:{[legacy]:{text:'Keep the saved draft wording.'}}}});assert.ok((await read()).html.includes('Keep the saved draft wording.'),'The original editor ID remains writable');
 await service.editDraft({...target,patch:{content:{[stable]:{auto:true}}}});assert.ok(!(await read()).html.includes('Keep the saved draft wording.'));
 await service.editDraft({...target,patch:{content:{[stable]:null}}});assert.ok((await read()).html.includes('Keep the saved client wording.'));
 await service.savePrefs({clientId:'a',prefs:{content:{[stable]:null}}});assert.ok(!(await read()).html.includes('Keep the saved client wording.'));
 const frozen=store.approve({client:'a',month:'2026-10',by:'fixture owner',now:2}).html;await service.savePrefs({clientId:'a',prefs:{hidden:['next']}});assert.equal((await read()).html,frozen,'Approved snapshots stay frozen');await assert.rejects(()=>service.build(target),Locked);
}finally{store.close();}

console.log('report_priority_groups_check PASS: six real records into three native groups; saved status/month/dates/ownership; no mutation/default counts/approval; complete-theme gate; no cross-client/inactive/future rows; native cards and owner override precedence');
