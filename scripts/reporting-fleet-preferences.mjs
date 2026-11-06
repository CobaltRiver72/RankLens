// Read-only, private fleet preference inventory used to preview the authorized policy migration.
import fs from 'node:fs/promises';
import os from 'node:os';
const output=process.env.RANKLENS_FLEET_PREFERENCES || '/private/tmp/ranklens-reporting-v3/fleet-preferences.json';
const small=JSON.parse(await fs.readFile('/private/tmp/ranklens-reporting-v3/live-reads.json','utf8'));
const tables=Object.values(small).find(v=>v.tables)?.tables;
if(!tables?.project)throw Error('Capture small project tables first.');
let env=process.env;
if(!env.RANKLENS_URL||!env.RANKLENS_PASSWORD){const config=JSON.parse(await fs.readFile(os.homedir()+'/.claude.json','utf8'));function find(v){if(v&&typeof v==='object'){if(v.env?.RANKLENS_URL&&v.env?.RANKLENS_PASSWORD)return v.env;for(const x of Object.values(v)){const got=find(x);if(got)return got;}}}env=find(config);}
if(!env)throw Error('Saved RankLens connection unavailable.');
const base=env.RANKLENS_URL.replace(/\/$/,'');
const login=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.RANKLENS_PASSWORD}),redirect:'manual'});
const cookie=login.headers.getSetCookie().find(c=>c.startsWith('rl_session='))?.split(';')[0];if(!cookie)throw Error('Could not sign in.');
const result=await fs.readFile(output,'utf8').then(JSON.parse).catch(()=>({readOnly:true,capturedAt:new Date().toISOString(),clients:[]}));
result.clients=result.clients.filter(x=>x.status!==0);
const seen=new Set(result.clients.map(x=>x.id));
for(const p of tables.project){if(seen.has(p.id))continue;
 const url=`/api/reports/layout?client=${encodeURIComponent(p.id)}&month=2026-11`;
 let r,b;try{r=await fetch(base+url,{headers:{cookie},signal:AbortSignal.timeout(45_000)});b=await r.json();}catch(error){result.clients.push({id:p.id,name:p.name,status:0,error:String(error.message)});await fs.writeFile(output,JSON.stringify(result));console.log(JSON.stringify({unavailableClient:p.name,reason:error.name}));continue;}
 result.clients.push({id:p.id,name:p.name,trashed:!!p.trashedAt,deleted:!!p.deletedAt,status:r.status,...(r.ok?{preferences:b.preferences,draftEdits:b.draftEdits,locked:b.locked,reportStatus:b.status,goals:b.goals}:{error:b.message??b.code})});
 await fs.writeFile(output,JSON.stringify(result));
 if(result.clients.length%10===0)console.log(JSON.stringify({readClients:result.clients.length}));
}
console.log(JSON.stringify({readOnly:true,clients:result.clients.length,unavailable:result.clients.filter(x=>x.status!==200).map(x=>({name:x.name,status:x.status,error:x.error})),output}));
