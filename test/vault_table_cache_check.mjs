import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createVaultTableCache} from '../server/vaultTableCache.mjs';
import {createVaultRoutes} from '../server/vaultCore.mjs';
import {createInProcessVault} from '../server/placementMonitor.mjs';
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vault-cache-')),file=path.join(dir,'ranklens-vault.json');
try {
  const blob={project:[{id:'p',name:'Original'}],workItem:[{id:'w',projectId:'p',title:'Old',status:'planned'}],queryRow:Array.from({length:72000},(_,i)=>({id:`q${i}`,text:'x'.repeat(980)}))};
  await fs.writeFile(file,JSON.stringify(blob));
  const cache=createVaultTableCache({file,allowed:new Set(['project','workItem'])});
  const p95=a=>a.sort((a,b)=>a-b)[Math.ceil(a.length*.95)-1];
  const cold=[],warm=[];
  for(let i=0;i<5;i++){cache.clear();const at=performance.now();await cache.read(['project','workItem']);cold.push(performance.now()-at);}
  for(let i=0;i<20;i++){const at=performance.now();await cache.read(['project','workItem']);warm.push(performance.now()-at);}
  cache.clear();const scans=cache.stats().scans;
  await Promise.all(Array.from({length:10},()=>cache.read(['project','workItem'])));
  assert.equal(cache.stats().scans-scans,1,'concurrent readers share one scan');
  assert.equal(await cache.read(['queryRow']),null,'large tables excluded');
  const stat=await fs.stat(file);
  await fs.writeFile(file+'.next',JSON.stringify({project:[{id:'p',name:'Replaced'}],workItem:[]}));
  await fs.utimes(file+'.next',stat.atime,stat.mtime);await fs.rename(file+'.next',file);
  assert.equal(JSON.parse(await cache.read(['project'])).tables.project[0].name,'Replaced','same-mtime replacement invalidates');
  await fs.writeFile(file,JSON.stringify({project:[{id:'p',name:'In place'}],workItem:[]}));await fs.utimes(file,stat.atime,stat.mtime);
  assert.equal(JSON.parse(await cache.read(['project'])).tables.project[0].name,'In place','in-place edit invalidates');
  // The cache must return Node's exact numeric mtime, not a rounded nanosecond conversion:
  // write preconditions compare it to fs.stat().mtimeMs using strict equality.
  for(let i=0;i<30;i++){
    await fs.writeFile(file,JSON.stringify({project:[{id:'p',name:'In place'}],workItem:[]}));
    assert.equal(JSON.parse(await cache.read(['project'])).mtimeMs,(await fs.stat(file)).mtimeMs);
  }
  const small=createVaultTableCache({file,allowed:new Set(['project']),maxBytes:20,maxTableBytes:20});
  assert.equal(await small.read(['project']),null);const n=small.stats().scans;
  assert.equal(await small.read(['project']),null);assert.equal(small.stats().scans,n,'oversized table bypasses subsequent cache scans');assert.equal(small.stats().bytes,0);
  const routes=createVaultRoutes({dataDir:dir,requirePrecondition:true}), reader=createInProcessVault(routes.handle);
  const old=await reader.read(['project']);old.tables.project[0].name='Caller mutation';
  assert.equal((await reader.read(['project'])).tables.project[0].name,'In place');
  await new Promise(r=>setTimeout(r,5));
  const put={op:'put',table:'project',keyPath:'id',row:{id:'p',name:'Saved'}};
  assert.equal((await reader.patch([put],old.mtimeMs)).status,200);
  assert.equal((await reader.read(['project'])).tables.project[0].name,'Saved','successful write invalidates immediately');
  assert.equal((await reader.patch([put],old.mtimeMs)).status,412,'stale cached versions never bypass write checks');
  console.log(JSON.stringify({fixtureMB:+(Buffer.byteLength(JSON.stringify(blob))/1e6).toFixed(2),beforeColdP95Ms:+p95(cold).toFixed(2),afterWarmP95Ms:+p95(warm).toFixed(2),concurrentScansBefore:10,concurrentScansAfter:1,cacheBytes:cache.stats().bytes}));
} finally {await fs.rm(dir,{recursive:true,force:true});}
