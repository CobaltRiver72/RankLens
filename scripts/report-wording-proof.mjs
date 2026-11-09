// Authorized November 9 wording proof: stored reads and exactly five free draft rebuilds.
// Never approves/sends, never calls a paid provider, never rebuilds the fleet.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {loadSavedConnection} from './reporting-native-mcp.mjs';
import {renderedText} from '../src/lib/report/editorial.ts';
import {CLOUD_DONE,CLOUD_NEXT,CLOUD_DEFINITION} from '../src/lib/report/cloudWords.ts';
const mode=process.argv[2]??'--probe';
if(!['--probe','--rebuild','--verify'].includes(mode))throw Error('Use --probe, --rebuild or --verify');
const dir=path.resolve('client-data/report-wording-2026-11-09');await fs.mkdir(dir,{recursive:true});
const selected=JSON.parse(await fs.readFile(path.join(dir,'selected.json'),'utf8'));
assert.deepEqual(selected.map(p=>p.name),['SoFlo Suds','407 Sunset Customs','Orlando Car Care','Buffalo Car Care','Huncho Tints']);
const env=await loadSavedConnection(),base=env.RANKLENS_URL.replace(/\/$/,'');
const login=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.RANKLENS_PASSWORD}),redirect:'manual'});
const cookie=login.headers.getSetCookie().find(c=>c.startsWith('rl_session='))?.split(';')[0];if(!cookie)throw Error('Sign in failed.');
const previous=mode==='--verify'?JSON.parse(await fs.readFile(path.join(dir,'LIVE-PROOF.json'),'utf8')):null;
const mutations=previous?.mutations??[];
async function request(route,body){
 if(body!==undefined){assert.ok(mode==='--rebuild'||route==='/api/reports/policy');assert.ok(route==='/api/reports/policy'||selected.some(p=>route===`/api/reports/build?client=${encodeURIComponent(p.id)}&month=2026-10`));mutations.push({route,free:true});}
 const response=await fetch(base+route,{method:body===undefined?'GET':'POST',headers:{cookie,...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(180000)});
 if(!response.headers.get('content-type')?.includes('json'))throw Error('Expected live JSON: '+response.status);
 const data=await response.json();if(!response.ok||data.ok===false)throw Error('Live request failed: '+route+' '+(data.message??response.status));return data;
}
const policy=await request('/api/reports/policy');
console.log(JSON.stringify({phase:'live-policy',release:policy.release,presentationVersion:policy.presentationVersion,eligible:policy.eligible,kpis:policy.policy?.clientWords?.kpis}));
if(mode==='--probe')process.exit(0);
assert.equal(policy.policy.clientWords.kpis,'plain outcomes; saved chart data retained internally');assert.equal(policy.release,'report-plain-words-2026-11-09-r2');assert.equal(policy.presentationVersion,'2026-11-09-results-and-hope');
const hash=x=>crypto.createHash('sha256').update(typeof x==='string'?x:JSON.stringify(x)).digest('hex');
const banned=/best measured|saved service|\bUTC\b|readings|Measured;|2026-10-/gi;
const report={at:new Date().toISOString(),release:policy.release,presentationVersion:policy.presentationVersion,paidChecks:0,approvals:0,sends:0,results:[],mutations};
for(const p of selected){
 const suffix=`?client=${encodeURIComponent(p.id)}&month=2026-10`;
 const current=(await request('/api/reports/one'+suffix)).report,currentLayout=await request('/api/reports/layout'+suffix);
 const saved=mode==='--verify'?JSON.parse(await fs.readFile(path.join(dir,p.id+(previous.results.some(x=>x.id===p.id)?'-after.json':'-before.json')),'utf8')):null;
 const before=saved?.report??current,beforeLayout=saved?.layout??currentLayout;
 assert.equal(before.status,'draft');
 if(mode==='--rebuild'){const started=await request('/api/reports/build'+suffix,{background:true});let job=started.job;const deadline=Date.now()+600000;while(job.state==='running'){if(Date.now()>deadline)throw Error('Build still running; use --verify to read its saved result.');await new Promise(resolve=>setTimeout(resolve,3000));job=(await request('/api/reports/build-status'+suffix+'&job='+encodeURIComponent(job.id))).job;}assert.equal(job.state,'complete',JSON.stringify(job));}
 const after=(await request('/api/reports/one'+suffix)).report,afterLayout=await request('/api/reports/layout'+suffix);
 assert.equal(after.status,'draft');assert.equal(after.report.builtWith.release,policy.release);assert.equal(after.report.builtWith.presentationVersion,policy.presentationVersion);
 const preserve={preferences:hash(beforeLayout.preferences)===hash(afterLayout.preferences),draftEdits:hash(beforeLayout.draftEdits)===hash(afterLayout.draftEdits),headlineEdit:hash(before.headlineEdit??null)===hash(after.headlineEdit??null)};
 assert.ok(Object.values(preserve).every(Boolean),'A saved owner field changed');
 const text=renderedText(after.html),hits=[...text.matchAll(banned)].map(m=>m[0]);assert.deepEqual(hits,[],p.name+' banned text');
 const cells=[...after.html.matchAll(/<(?:td|span|li)[^>]*data-competitor-cell="true"[^>]*>([\s\S]*?)<\/(?:td|span|li)>/g)].map(m=>renderedText(m[1]));assert.ok(cells.every(c=>!/[a-z0-9-]+\.[a-z]{2,}/i.test(c)),p.name+' competitor domain');
 assert.ok(text.includes(CLOUD_DONE),p.name+' October cloud line');assert.ok(text.includes(CLOUD_NEXT),p.name+' November cloud card');assert.ok(text.includes('Cloud links: '+CLOUD_DEFINITION),p.name+' cloud glossary');assert.doesNotMatch(text,/\b\d+\s+(?:new\s+)?cloud[- ]links?\b/i);
 await fs.writeFile(path.join(dir,p.id+'-after.html'),after.html);await fs.writeFile(path.join(dir,p.id+'-after.txt'),text);
 await fs.writeFile(path.join(dir,p.id+'-after.json'),JSON.stringify({report:after,layout:afterLayout},null,2));
 const entry={client:p.name,id:p.id,status:after.status,beforeBuilds:previous?.results.find(x=>x.id===p.id)?.beforeBuilds??before.builds,afterBuilds:after.builds,release:after.report.builtWith.release,preserve,bannedHits:hits.length,competitorDomains:0,verbatimCloudCopy:true,htmlSha256:hash(after.html),internalEvidenceRetained:!!after.report.setup?.cohort&&!!after.report.rankings?.keywords?.some(k=>k.keyword&&k.measurements)};
 report.results.push(entry);await fs.writeFile(path.join(dir,'LIVE-PROOF.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(entry));
}
await request('/api/reports/policy',{dryRun:false});
const templates=await request('/api/reports/templates');report.template=templates.templates.find(t=>t.name==='Monthly standard v3');assert.equal(report.template?.spec?.policy?.presentationVersion,policy.presentationVersion);assert.equal(report.template?.spec?.policy?.clientWords?.kpis,policy.policy.clientWords.kpis);
report.health=await request('/healthz');report.complete=true;await fs.writeFile(path.join(dir,'LIVE-PROOF.json'),JSON.stringify(report,null,2));
const sections=['baselineSetup','next','marketShare','aiKeywords'];const soflo=selected[0];const old=await fs.readFile(path.join(dir,soflo.id+'-before.html'),'utf8'),updated=await fs.readFile(path.join(dir,soflo.id+'-after.html'),'utf8');
let comparison='# SoFlo October: four sections before and after\n\nLive rebuilt draft. No paid checks, approvals or sending.\n\n';
for(const id of sections){const pattern=new RegExp(`<section id="${id}"[^>]*>[\\s\\S]*?<\\/section>`);comparison+=`## ${id}\n\nBefore:\n\n${renderedText(old.match(pattern)?.[0]??'Section not present.')}\n\nAfter:\n\n${renderedText(updated.match(pattern)?.[0]??'Section not present.')}\n\n`;}
await fs.writeFile(path.join(dir,'SOFLO-BEFORE-AFTER.md'),comparison);
console.log(JSON.stringify({complete:true,drafts:report.results.length,paidChecks:0,approvals:0,sends:0,proof:path.join(dir,'LIVE-PROOF.json')}));
