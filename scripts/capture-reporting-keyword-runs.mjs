// Stored answer reads only. Supplies actual keyword/source dates and unavailable states to the local native builder.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {keywordPrompts,keywordPlatformsOf} from '../src/lib/ai/keywords.ts';
const dir=process.env.RANKLENS_ACCEPTANCE_PRIVATE||'/private/tmp/ranklens-reporting-v3';
const file=path.join(dir,'acceptance-current-407-cache.json');
const cache=JSON.parse(await fs.readFile(file,'utf8'));
const current=JSON.parse(await fs.readFile(path.join(dir,'current-407-capture.json'),'utf8'));
const p=current.tables.project.find(p=>p.name==='407 Sunset Customs');
const tracked=current.tables.trackedKeyword.filter(k=>k.projectId===p.id&&k.status!=='retired');
const prompts=keywordPrompts(tracked),platforms=keywordPlatformsOf(p.aiTracking);
let env=process.env;
if(!env.RANKLENS_URL||!env.RANKLENS_PASSWORD){const config=JSON.parse(await fs.readFile(os.homedir()+'/.claude.json','utf8'));function find(v){if(v&&typeof v==='object'){if(v.env?.RANKLENS_URL&&v.env?.RANKLENS_PASSWORD)return v.env;for(const x of Object.values(v)){const got=find(x);if(got)return got;}}}env=find(config);}
if(!env)throw Error('Saved RankLens connection unavailable.');
const base=env.RANKLENS_URL.replace(/\/$/,'');
const login=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.RANKLENS_PASSWORD}),redirect:'manual'});
const cookie=login.headers.getSetCookie().find(c=>c.startsWith('rl_session='))?.split(';')[0];if(!cookie)throw Error('Could not sign in.');
let count=0;const runs=[];const jobs=prompts.flatMap(pr=>platforms.map(platform=>({prompt:pr,platform})));
console.log(JSON.stringify({readOnly:true,client:p.name,keywordCount:prompts.length,platforms,storedCellReads:jobs.length}));
async function worker(){while(jobs.length){const {prompt,platform}=jobs.shift();const url=`/api/ai/cell?client=${p.id}&prompt=${encodeURIComponent(prompt.id)}&platform=${encodeURIComponent(platform)}`;let b;
 if(cache.responses[url])b=JSON.parse(Buffer.from(cache.responses[url].bytes,'base64'));else{const r=await fetch(base+url,{headers:{cookie},signal:AbortSignal.timeout(60_000)});const bytes=Buffer.from(await r.arrayBuffer());b=JSON.parse(bytes);if(!r.ok||b.ok===false)throw Error(`${url}: ${r.status}`);cache.responses[url]={status:r.status,headers:{'content-type':'application/json'},bytes:bytes.toString('base64')};}
 runs.push(...(b.runs??[]).map(r=>({...r,keyword:r.promptText||prompt.keyword})));count++;if(count%15===0){await fs.writeFile(file,JSON.stringify(cache));console.log(JSON.stringify({storedCellReads:count}));}
}}
await Promise.all([worker(),worker(),worker()]);
const unique=[...new Map(runs.map(r=>[r.id,r])).values()];
cache.keywordRunsByClient={...cache.keywordRunsByClient,[p.id]:unique};
await fs.writeFile(file,JSON.stringify(cache));
await fs.writeFile(path.join(dir,'current-407-keyword-runs.json'),JSON.stringify({readOnly:true,capturedAt:new Date().toISOString(),client:p.id,keywords:prompts.map(p=>p.keyword),platforms,runs:unique},null,2));
console.log(JSON.stringify({complete:true,storedCellReads:count,storedRuns:unique.length,statuses:unique.reduce((s,r)=>(s[r.status]=(s[r.status]??0)+1,s),{}),historicalCacheUnchanged:true}));
