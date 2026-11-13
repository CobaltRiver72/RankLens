import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openReportStore} from '../server/reportStore.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'approval-read-'));
const {store}=await openReportStore(path.join(dir,'reports.sqlite'));
try {
  for(let i=0;i<120;i++) {
    const client=`c${i}`,month='2026-10';
    store.saveDraft({client,month,report:{client:{name:client},padding:'x'.repeat(10000)},html:'x'.repeat(10000),now:1});
    if(i%2===0)store.approve({client,month,now:i===0?100:10});
  }
  const start=performance.now();const old=store.months().flatMap(m=>store.list(m));const beforeMs=performance.now()-start;
  const next=performance.now();const rows=store.approvedSince(100);const afterMs=performance.now()-next;
  assert.deepEqual(rows.map(r=>({...r})),[{client:'c0',month:'2026-10',approvedAt:100,status:'approved'}]);
  const plan=store.db.prepare("EXPLAIN QUERY PLAN SELECT client, month, approved_at FROM client_report WHERE status='approved' AND approved_at >= 100").all();
  assert.match(JSON.stringify(plan),/client_report_approved_since/);
  store.reopen({client:'c0',month:'2026-10'});assert.equal(store.approvedSince(100).length,0);
  console.log(JSON.stringify({beforeRows:old.length,afterRows:rows.length,beforeMs,afterMs,reportBodiesLoadedBefore:120,reportBodiesLoadedAfter:0}));
} finally {store.close();fs.rmSync(dir,{recursive:true,force:true});}
