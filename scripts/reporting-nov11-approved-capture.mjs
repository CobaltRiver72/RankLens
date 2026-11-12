// Read-only inventory and byte capture of approved report HTML for every reported month.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {loadSavedConnection} from './reporting-native-mcp.mjs';
const dir=path.resolve(process.argv[2]||'client-data/2026-11-11-reporting-packages/approved-baseline');await fs.mkdir(dir,{recursive:true});
const env=await loadSavedConnection(),base=env.RANKLENS_URL.replace(/\/$/,'');
const login=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.RANKLENS_PASSWORD}),redirect:'manual'});const cookie=login.headers.getSetCookie().find(c=>c.startsWith('rl_session='))?.split(';')[0];if(!cookie)throw Error('Authentication failed.');
async function read(url){const r=await fetch(base+url,{headers:{cookie},signal:AbortSignal.timeout(90000)});if(!r.ok)throw Error(`Read failed ${url}: ${r.status}`);return r.json();}
const seed=await read('/api/reports?month=2026-10');const inventory=[];for(const month of seed.months||[]){const fleet=await read(`/api/reports?month=${encodeURIComponent(month)}`);const rows=[...(fleet.reports||[]),...(fleet.excluded||[])].filter(r=>r.status==='approved');for(const row of rows){const one=await read(`/api/reports/one?client=${encodeURIComponent(row.client)}&month=${encodeURIComponent(month)}`);const html=one.report?.html;if(typeof html!=='string')throw Error(`Approved HTML missing for ${row.client} ${month}`);const file=`${row.client}-${month}.html`;await fs.writeFile(path.join(dir,file),html);inventory.push({client:row.client,name:row.name,month,file,sha256:crypto.createHash('sha256').update(html).digest('hex')});}console.log(`Read ${month}: ${rows.length} approved`);}
await fs.writeFile(path.join(dir,'inventory.json'),JSON.stringify({months:seed.months,approved:inventory},null,2));console.log(`Captured ${inventory.length} approved reports.`);
