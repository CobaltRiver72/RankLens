import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createVaultTableCache} from '../server/vaultTableCache.mjs';
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vault-budget-')),file=path.join(dir,'vault.json');
const allowed=new Set(['project','trackedKeyword']);
const logs=[],log={warn:message=>logs.push(message)};
try {
  const data={project:[{id:'p',text:'x'.repeat(480000)}],trackedKeyword:[{id:'k',text:'x'.repeat(1200000)}]};
  await fs.writeFile(file,JSON.stringify(data));
  const old=createVaultTableCache({file,allowed,maxBytes:8*1024*1024,maxTableBytes:1024*1024,log:{warn(){}}});
  assert.equal(await old.read([...allowed]),null);
  const cache=createVaultTableCache({file,allowed,log});
  assert.ok(await cache.read([...allowed]));
  assert.ok(await cache.read([...allowed]));
  assert.equal(cache.stats().scans,1);assert.equal(cache.stats().entries,2);assert.equal(logs.length,0);
  // Multiple rows after the threshold prove the log carries the entire size, including UTF-8 text.
  const large=Array.from({length:5},(_,i)=>({id:String(i),text:'é'.repeat(500000)}));
  await fs.writeFile(file,JSON.stringify({project:large,trackedKeyword:[]}));
  await Promise.all(Array.from({length:5},()=>cache.read(['project'])));
  assert.equal(logs.length,1);
  assert.ok(logs[0].includes(`JSON ${Buffer.byteLength(JSON.stringify(large))} bytes`));
  assert.ok(logs[0].includes(`estimated string memory ${JSON.stringify(large).length*2} bytes`));
  assert.match(logs[0],/per-table budget 4194304 bytes; total budget 16777216 bytes; version/);
  cache.clear();await cache.read(['project']);assert.equal(logs.length,1,'same version logs once even after eviction');
  await fs.writeFile(file+'.next',JSON.stringify({project:large,trackedKeyword:[]}));await fs.rename(file+'.next',file);
  await cache.read(['project']);assert.equal(logs.length,2,'new version can log again');
  assert.equal(cache.stats().bytes,0,'oversized strings are not retained');
  console.log(JSON.stringify({projectJsonBytes:Buffer.byteLength(JSON.stringify(data.project)),keywordJsonBytes:Buffer.byteLength(JSON.stringify(data.trackedKeyword)),oldCombinedReadCacheable:false,newCombinedReadCacheable:true,perTableBudgetBefore:1048576,perTableBudgetAfter:4194304,totalBudgetBefore:8388608,totalBudgetAfter:16777216,warningsPerTablePerVersion:1}));
} finally {await fs.rm(dir,{recursive:true,force:true});}
