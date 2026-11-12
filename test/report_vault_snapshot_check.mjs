// Scoped stored reads only: no network, provider calls, persistent cache or owner writes.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createVaultRoutes} from '../server/vaultCore.mjs';
import {createInProcessVault} from '../server/placementMonitor.mjs';
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ranklens-report-scope-'));
const file=path.join(dir,'ranklens-vault.json');
try{
 const routes=createVaultRoutes({dataDir:dir}), reader=createInProcessVault(routes.handle);
 let stamp=Date.parse('2026-11-01T00:00:00Z');
 const write=async(name)=>{await fs.writeFile(file,JSON.stringify({project:[{id:'c',name}],workItem:[],annotation:[{id:'note',text:name}]}));stamp+=1000;await fs.utimes(file,new Date(stamp),new Date(stamp));};
 await write('Original');
 const fresh=await reader.read(['project','workItem']);
 // A sentinel in the trusted supplied snapshot proves the hit did not run the disk scanner.
 const snapshot={...fresh,tables:{...fresh.tables,project:[{id:'c',name:'Scoped sentinel'}]}};
 await routes.withReadSnapshot(snapshot,async()=>{
  assert.equal((await reader.read(['project'])).tables.project[0].name,'Scoped sentinel');
  assert.equal((await reader.read(['annotation'])).tables.annotation[0].text,'Original','Missing table falls back to the normal file reader');
  const mutable=await reader.read(['project']);mutable.tables.project[0].name='Caller mutation';
  assert.equal((await reader.read(['project'])).tables.project[0].name,'Scoped sentinel','Serialization preserves caller isolation');
  await write('Owner changed');
  assert.equal((await reader.read(['project'])).tables.project[0].name,'Owner changed','Every hit checks the live version before serving a snapshot');
 });
 assert.equal((await reader.read(['project'])).tables.project[0].name,'Owner changed','Scope exit leaves no retained snapshot');
 const current=await reader.read(['project']);
 const make=name=>({...current,tables:{project:[{id:'c',name}]}});
 const parallel=await Promise.all(['Report A','Report B'].map(name=>routes.withReadSnapshot(make(name),async()=>{await new Promise(r=>setImmediate(r));return (await reader.read(['project'])).tables.project[0].name;})));
 assert.deepEqual(parallel,['Report A','Report B'],'Concurrent report scopes remain isolated');
 assert.equal((await reader.read(['project'])).tables.project[0].name,'Owner changed');
 assert.throws(()=>routes.withReadSnapshot({...current,tables:{linkVendor:[]}},()=>{}),/small reporting tables/,'Large unrelated tables cannot enter the reporting scope');
 console.log('report_vault_snapshot_check: PASS matching-version no-scan, missing-table fallback, live owner-version invalidation, caller isolation, concurrent scopes, bounded tables and scope exit');
}finally{await fs.rm(dir,{recursive:true,force:true});}
