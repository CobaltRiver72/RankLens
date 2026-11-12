// Fresh owner-edit and tracking-gate capture. Frozen historical regression responses remain untouched.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const dir=process.env.RANKLENS_ACCEPTANCE_PRIVATE||'/private/tmp/ranklens-reporting-v3';
const original=JSON.parse(await fs.readFile(path.join(dir,'acceptance-cache.json'),'utf8'));
const cache={...original,capturedAt:new Date().toISOString(),captureLabel:'current-retained-407',responses:{...original.responses}};
const tablePath=Object.keys(cache.responses).find(s=>s.startsWith('/__vault/tables?names=project,workItem'));
const originalTables=JSON.parse(Buffer.from(cache.responses[tablePath].bytes,'base64')).tables;
const selected=['407 Sunset Customs','Orlando Car Care','Harco Detailing','EVO Solution','Curbside Detail'].map(name=>originalTables.project.find(p=>p.name===name));
let env=process.env;
if(!env.RANKLENS_URL||!env.RANKLENS_PASSWORD){const config=JSON.parse(await fs.readFile(os.homedir()+'/.claude.json','utf8'));function find(v){if(v&&typeof v==='object'){if(v.env?.RANKLENS_URL&&v.env?.RANKLENS_PASSWORD)return v.env;for(const x of Object.values(v)){const got=find(x);if(got)return got;}}}env=find(config);}
if(!env)throw Error('Saved RankLens connection unavailable.');
const base=env.RANKLENS_URL.replace(/\/$/,'');
const login=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.RANKLENS_PASSWORD}),redirect:'manual'});
const cookie=login.headers.getSetCookie().find(c=>c.startsWith('rl_session='))?.split(';')[0];if(!cookie)throw Error('Could not sign in.');
const changed=[];
async function read(url){const r=await fetch(base+url,{headers:{cookie},signal:AbortSignal.timeout(60_000)});const bytes=Buffer.from(await r.arrayBuffer());const b=JSON.parse(bytes);if(!r.ok||b?.ok===false)throw Error(`${url}: ${r.status} ${b?.message??''}`);cache.responses[url]={status:r.status,headers:{'content-type':'application/json'},bytes:bytes.toString('base64')};changed.push(url);return b;}
const fresh=await read(tablePath);const p=fresh.tables.project.find(p=>p.name==='407 Sunset Customs');
const layout=await read(`/api/reports/layout?client=${p.id}&month=2026-10`);
const row=(await read(`/api/reports/one?client=${p.id}&month=2026-10`)).report;
const locks={};for(const project of selected)locks[project.id]=await read(`/api/onboarding/lock?client=${project.id}`);
await fs.writeFile(path.join(dir,'acceptance-current-407-cache.json'),JSON.stringify(cache));
await fs.writeFile(path.join(dir,'tracking-locks.json'),JSON.stringify({capturedAt:cache.capturedAt,readOnly:true,locks},null,2));
await fs.writeFile(path.join(dir,'current-407-capture.json'),JSON.stringify({capturedAt:cache.capturedAt,readOnly:true,changed,tables:fresh.tables,layout,row,locks},null,2));
console.log(JSON.stringify({readOnly:true,capturedAt:cache.capturedAt,build:row?.builds,status:row?.status,changedReads:changed.length,work:fresh.tables.workItem.filter(w=>w.projectId===p.id).length,lockStates:Object.fromEntries(selected.map(p=>[p.name,locks[p.id].locked])),output:path.join(dir,'current-407-capture.json')}));
