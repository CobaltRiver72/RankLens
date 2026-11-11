// Render the 38 saved October models with the current renderer and November-only package fixtures.
// This is not a rebuild: saved source measurements, owner content and saved priority inputs are retained.
import fs from 'node:fs/promises';
import path from 'node:path';
import {renderReportHtml} from '../src/lib/report/monthly.ts';
import {EMPTY_TERMS,resolvePackage,packagePlan} from '../src/lib/packages/model.ts';
const root=path.resolve('client-data/2026-11-11-reporting-packages');
const out=path.resolve(process.argv[2]||path.join(root,'model-preview'));await fs.mkdir(out,{recursive:true});
const manifest=JSON.parse(await fs.readFile(path.join(root,'package-migration.json'),'utf8'));
const tables=JSON.parse(await fs.readFile(path.join(root,'baseline/tables.json'),'utf8')).tables;
const packages=manifest.catalog.map((p,i)=>({...EMPTY_TERMS,...p,id:`fixture-${i}`,archived:false,revision:1}));
const assignments=Object.fromEntries(manifest.assignments.map(a=>[a.projectId,[{at:1,after:{packageId:packages.find(p=>p.name===a.package).id,startDate:a.startDate,notes:a.notes,overrides:{}}}]]));
const state={packages,assignments};const results=[];
for(const a of manifest.assignments){const file=path.join(root,'baseline/reports',`${a.projectId}.json`);const row=JSON.parse(await fs.readFile(file,'utf8')).report;if(row?.status!=='draft')throw Error(`Expected saved draft: ${a.client}`);const model=structuredClone(row.report);const before=JSON.stringify(model);const october=resolvePackage(state,a.projectId,a.client,'2026-10');const november=resolvePackage(state,a.projectId,a.client,'2026-11');model.clientPackage=october;model.nextClientPackage=november;const rendered=renderReportHtml(model);await fs.writeFile(path.join(out,`${a.projectId}.html`),rendered);const plan=packagePlan(november,'2026-11',tables.workItem||[]);results.push({id:a.projectId,client:a.client,package:a.package,octoberState:october.state,novemberState:november.state,effective:november.effective,drafts:plan.drafts,sourceModelPreserved:before===JSON.stringify(row.report)});}
await fs.writeFile(path.join(out,'manifest.json'),JSON.stringify({localOnly:true,notRebuilt:true,generatedAt:new Date().toISOString(),clients:results},null,2));console.log(JSON.stringify({rendered:results.length,output:out,octoberPackageApplied:results.filter(r=>r.octoberState==='set').length}));
