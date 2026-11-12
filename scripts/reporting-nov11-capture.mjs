// Read-only live evidence capture. No build, mutation, approval, sharing or paid calls.
import fs from 'node:fs/promises';
import path from 'node:path';
import {loadSavedConnection} from './reporting-native-mcp.mjs';
const dir=path.resolve(process.argv[2]||'client-data/2026-11-11-reporting-packages/baseline');
await fs.mkdir(dir,{recursive:true});
const env=await loadSavedConnection();
const base=env.RANKLENS_URL.replace(/\/$/,'');
const login=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.RANKLENS_PASSWORD}),redirect:'manual'});
const cookie=login.headers.getSetCookie().find(c=>c.startsWith('rl_session='))?.split(';')[0];
if(!cookie)throw Error('RankLens authentication failed.');
async function read(url){const r=await fetch(base+url,{headers:{cookie},signal:AbortSignal.timeout(90000)});if(!r.ok)throw Error(`Read failed ${url}: HTTP ${r.status}`);return r.json();}
async function save(name,value){await fs.writeFile(path.join(dir,name),JSON.stringify(value,null,2));}
const endpoints={'fleet.json':'/api/reports?month=2026-10','packages.json':'/api/packages','assignments.json':'/api/client-package?month=2026-11','tables.json':'/__vault/tables?names=project,workItem'};
for(const [name,url] of Object.entries(endpoints)){try{await save(name,await read(url));console.log(`Captured ${name}`);}catch(e){console.error(`${name}: ${e.message}`);process.exitCode=1;}}
const fleet=JSON.parse(await fs.readFile(path.join(dir,'fleet.json'),'utf8'));
const rows=[...(fleet.reports||[]),...(fleet.excluded||[])];
await fs.mkdir(path.join(dir,'reports'),{recursive:true});
const queue=rows.filter(row=>row.client&&row.status!=='none');
await Promise.all(Array.from({length:5},async()=>{while(queue.length){const row=queue.shift();try{const id=encodeURIComponent(row.client);const one=await read(`/api/reports/one?client=${id}&month=2026-10`);await save(`reports/${row.client}.json`,one);if(['Buffalo Car Care','Eclipse Auto Pros','Alta Mere Plano'].includes(row.name))await save(`reports/${row.client}-layout.json`,await read(`/api/reports/layout?client=${id}&month=2026-10`));console.log(`Captured report ${row.name}`);}catch(e){console.error(`Report ${row.name}: ${e.message}`);process.exitCode=1;}}}));
