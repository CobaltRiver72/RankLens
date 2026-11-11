// Compare a read-only November capture against the owner's ID-based migration manifest.
import fs from 'node:fs/promises';
import path from 'node:path';
const dir=path.resolve(process.argv[2]||'');
if(!process.argv[2])throw Error('Supply a capture directory.');
const manifest=JSON.parse(await fs.readFile('client-data/2026-11-11-reporting-packages/package-migration.json','utf8'));
const assignments=JSON.parse(await fs.readFile(path.join(dir,'assignments.json'),'utf8')).clients;
const packages=JSON.parse(await fs.readFile(path.join(dir,'packages.json'),'utf8')).packages;
const table=manifest.assignments.map(expected=>{const actual=assignments.find(x=>x.client===expected.projectId);const wanted=manifest.catalog.find(x=>x.name===expected.package);const catalog=packages.find(x=>x.name===expected.package);const e=actual?.effective;const problems=[];if(!actual)problems.push('client ID absent');if(actual?.packageName!==expected.package)problems.push('package mismatch or not effective');if(!catalog||actual?.packageId!==catalog.id)problems.push('package ID mismatch');if(actual?.startDate!==expected.startDate)problems.push('effective date mismatch');if(e?.scope!==wanted.scope||e?.serviceCap!==wanted.serviceCap)problems.push('effective scope/service mismatch');for(const [key,value] of Object.entries(wanted.allowances))if(e?.allowances?.[key]!==value)problems.push(`${key} mismatch`);return {client:expected.client,id:expected.projectId,expected:expected.package,actual:actual?.packageName??null,effective:e??null,problems};});
const result={clients:table.length,violations:table.reduce((n,r)=>n+r.problems.length,0),table};const output=path.resolve(process.argv[3]||path.join(dir,'package-acceptance.json'));await fs.writeFile(output,JSON.stringify(result,null,2));console.log(JSON.stringify({clients:result.clients,violations:result.violations,output}));if(result.violations)process.exitCode=1;
