import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Readable} from 'node:stream';
import {publicationOps} from '../mcp/tools/publicationEvidence.mjs';
import {openReportStore,Locked} from '../server/reportStore.mjs';
import {createReportService} from '../server/reportService.mjs';
import {buildReport} from '../src/lib/report/monthly.ts';
const f=JSON.parse(fs.readFileSync(new URL('../fixtures/publication/407-owner-confirmation.json',import.meta.url),'utf8'));
const client=f.projectId,now=Date.parse('2026-11-06T20:00:00Z');
const draft={id:f.releaseId,projectId:client,month:'2026-11',version:1,status:'draft',headline:'Original draft',body:'Keep source',links:[],images:[],createdAt:1,updatedAt:1};
const ops=publicationOps({prRelease:[draft],syndication:[]},client,f,now),current=ops.find(o=>o.table==='prRelease').row,rows=ops.filter(o=>o.table==='syndication').map(o=>o.row);
const old={...current,id:'older-release',publicationEvidence:{...current.publicationEvidence,campaignMonth:'2026-09',recordedOn:'2026-10-01',publishedOn:'2026-10-01'}};
const oldRows=rows.slice(0,2).map((r,i)=>({...r,id:'old-'+i,prReleaseId:old.id,url:`https://old${i}.example/news`,publicationDate:'2026-10-01',publicationEvidence:{...r.publicationEvidence,campaignMonth:'2026-09',recordedOn:'2026-10-01',publishedOn:'2026-10-01'}}));
const later={...current,id:'later-release',publicationEvidence:{...current.publicationEvidence,campaignMonth:'2026-11'}};
const laterRows=rows.slice(0,1).map(r=>({...r,id:'later-row',prReleaseId:later.id,url:'https://later.example/news',publicationEvidence:{...r.publicationEvidence,campaignMonth:'2026-11'}}));
const future={...old,id:'future-release',publicationEvidence:{...old.publicationEvidence,campaignMonth:'2026-12',recordedOn:'2026-12-01',publishedOn:'2026-12-01'}};
const foreign={...old,id:'foreign-release',projectId:'other'};
const releases=[current,old,later,future,foreign],syndication=[...rows,...oldRows,...laterRows,...oldRows.map(r=>({...r,id:'foreign-'+r.id,projectId:'other',prReleaseId:'foreign-release'}))];
const projects=[{id:client,name:'Shop',reportingClassification:{status:'seo'}},{id:'other',name:'Other',reportingClassification:{status:'seo'}}];
const vault={read:async()=>({tables:{project:projects,prRelease:releases,syndication,trackedKeyword:[]}})};
const {store}=await openReportStore(':memory:');
try{
 const service=createReportService({store,vault,now:()=>now,available:async()=>({rankings:[],grid:[]}),sendJson(res,status,body){res.status=status;res.body=body;},log:{warn(){}},buildFor:async(p,month)=>buildReport({client:p,month,today:'2026-11-06',gsc:null,work:[],links:[],prReleases:releases,syndication,issues:[]})});
 const library={};await service.handle({method:'GET'},library,new URL('http://local/api/reports/publication-library'));assert.equal(library.status,200);assert.equal(library.body.outlets.find(o=>o.domain==='apnews.com').display,'logo');assert.equal(library.body.outlets.find(o=>o.domain==='old0.example').display,'plain-name');
 const month='2026-10',base={clientId:client,month};const first=await service.build(base);
 assert.deepEqual(new Set(first.report.publicationCampaigns.map(c=>c.releaseId)),new Set([current.id,old.id,later.id]));
 const layout=await service.layoutRead(base),available=layout.selections.find(s=>s.section==='pr').available.publications;
 assert.deepEqual(available.map(c=>c.releaseId).sort(),[current.id,old.id,later.id].sort());
 await assert.rejects(service.editDraft({...base,patch:{selection:{pr:{include:['foreign-release']}}},dryRun:true}),/not eligible/);
 await assert.rejects(service.editDraft({...base,patch:{selection:{pr:{include:['future-release']}}},dryRun:true}),/not eligible/);
 const url=available.find(c=>c.releaseId===old.id).placements[0].url;
 // Fix 9 (2026-11-13): every eligible outlet is shown. A saved include list or limit is a legacy choice: still accepted and kept in the draft's history, but no longer applied.
 const allCampaigns=new Set([current.id,old.id,later.id]);
 const preview=await service.editDraft({...base,patch:{selection:{pr:{include:[url,'later-release'],limit:1}},notes:{rankings:'Owner note retained.'}},dryRun:true});assert.equal(preview.dryRun,true);assert.equal(store.custom.edits(client,month),null);
 await service.editDraft({...base,patch:{selection:{pr:{include:[url,'later-release'],limit:1}},notes:{rankings:'Owner note retained.'}}});
 let saved=store.get(client,month,{body:true});assert.deepEqual(new Set(saved.report.publicationCampaigns.map(c=>c.releaseId)),allCampaigns,'an include list or limit no longer narrows the report');
 const picked=saved.report.publicationCampaigns.find(c=>c.releaseId===old.id);assert.equal(picked.campaignMonth,'2026-09');assert.equal(saved.report.publicationCampaigns.find(c=>c.releaseId==='later-release').campaignMonth,'2026-11');assert.equal(picked.placements.length,2,'every eligible outlet of the older campaign is shown');assert.ok(picked.placements.some(p=>p.url===url));assert.equal(store.custom.edits(client,month).edits.notes.rankings.text,'Owner note retained.');
 // An explicit exclude is still honoured.
 await service.editDraft({...base,patch:{selection:{pr:{exclude:[url]}}}});saved=store.get(client,month,{body:true});assert.equal(saved.report.publicationCampaigns.find(c=>c.releaseId===old.id).placements.length,1);assert.ok(!saved.report.publicationCampaigns.find(c=>c.releaseId===old.id).placements.some(p=>p.url===url));
 const currentOptions=available.find(c=>c.releaseId===current.id).placements,ap=currentOptions.find(p=>p.outlet==='AP News'),street=currentOptions.find(p=>p.outlet==='StreetInsider');assert.ok(ap.logoOptions.includes('AP News'));
 await assert.rejects(service.editDraft({...base,patch:{selection:{pr:{logos:{[ap.url]:'StreetInsider'}}}},dryRun:true}),/Logo choice is not supported/);
 await service.editDraft({...base,patch:{selection:{pr:{pin:[street.url,ap.url],logos:{[ap.url]:'AP News'}}}}});saved=store.get(client,month,{body:true});
 const shown=saved.report.publicationCampaigns.flatMap(c=>c.placements.map(p=>p.url));assert.ok(shown.indexOf(ap.url)>=0&&shown.indexOf(street.url)>=0,'both pinned outlets are shown');assert.ok(shown.indexOf(ap.url)<shown.indexOf(street.url),'AP News leads, then USA Today, then StreetInsider (the house order beats a pin)');assert.equal(saved.report.publicationCampaigns.flatMap(c=>c.placements).find(p=>p.url===ap.url).logoKey,'AP News');
 await service.editDraft({...base,patch:{selection:{pr:null}}});saved=store.get(client,month,{body:true});assert.deepEqual(new Set(saved.report.publicationCampaigns.map(c=>c.releaseId)),new Set([current.id,old.id,later.id]),'restore all campaigns');
 assert.equal(releases[0].body,'Keep source');assert.equal(releases[0].status,'draft');assert.equal(old.publicationEvidence.campaignMonth,'2026-09');
 const fresh={...later,id:'newly-recorded'},freshRow={...laterRows[0],id:'newly-recorded-row',prReleaseId:'newly-recorded',url:'https://fresh.example/story',outletName:'Fresh Example News'};releases.push(fresh);syndication.push(freshRow);
 const storedBefore=JSON.stringify(store.get(client,month,{body:true})),read={};await service.handle({method:'GET'},read,new URL(`http://local/api/reports/one?client=${client}&month=${month}`));assert.ok(read.body.report.html.includes(freshRow.url),'existing draft reads newly recorded publication');assert.equal(JSON.stringify(store.get(client,month,{body:true})),storedBefore,'reading does not write the draft');
 const req=Readable.from([Buffer.from(JSON.stringify({confirm:true}))]);req.method='POST';const approved={};await service.handle(req,approved,new URL(`http://local/api/reports/approve?client=${client}&month=${month}`));assert.equal(approved.status,200);const frozen=store.get(client,month,{body:true});assert.ok(frozen.html.includes(freshRow.url),'approval freezes the evidence-backed preview');
 await assert.rejects(service.editDraft({...base,patch:{selection:{pr:null}}}),Locked);releases.push({...fresh,id:'later-change'});const after={};await service.handle({method:'GET'},after,new URL(`http://local/api/reports/one?client=${client}&month=${month}`));assert.equal(after.body.report.html,frozen.html,'approved read remains frozen');
 // Fix 9: publication months are shown once; an older campaign's outlet card carries only its published month (no "<Month> campaign" label).
 assert.ok(/Published (?:September|October|November) 2026/.test(saved.html),'an outlet shows the month it was actually published');{const names=[...saved.html.matchAll(/class="publication-outlet"[^>]*>(?:<span class="publication-logo[^>]*>.*?<\/span>)?<span>([^<]+)</g)].map(m=>m[1].toLowerCase());assert.equal(new Set(names).size,names.length,'FIX 17 stage 6: an outlet is listed once, whatever the number of campaigns');}assert.ok(!saved.html.includes('September 2026 campaign'),'no campaign-month label any more');
 console.log('report_publication_highlights_check: client isolation, real evidence, older URL/release, future exclusion, draft preview, legacy include/limit ignored, exclude/pin/logo kept, owner notes and approved freeze passed');
}finally{store.close();}
