// Exercise browser-visible detection, including hidden markup and separate KPI/table cells.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nov11-acceptance-'));
try{
 await fs.writeFile(path.join(dir,'fixture.html'),`<html><body><div style="display:none">Coming from ChatGPT 99 cloud links</div><script>const x='100 backlinks';</script><p>10 <b>cloud</b> links; two business listings; 3 posts.</p><p>232 clicks, 37 of 99 AI answers, October 2026</p><div class="tile"><span>New links confirmed live</span><b>12</b></div><table><tr><th>Articles</th></tr><tr><td>4</td></tr></table></body></html>`);
 const run=spawnSync(process.execPath,['scripts/reporting-nov11-acceptance.mjs',dir,path.join(dir,'result.json')],{encoding:'utf8'});assert.equal(run.status,1,run.stderr);const x=JSON.parse(await fs.readFile(path.join(dir,'result.json'),'utf8'));
 assert.equal(x.summary.comingFromChatGPT,0,'hidden text');
 assert.equal(x.summary.workVolume,3,'inline quantities');
 assert.equal(x.summary.possibleWorkKpiTotals,1,'KPI');
 assert.equal(x.summary.possibleWorkTableCounts,1,'table');
 assert.match(x.reports[0].visibleText,/232 clicks/);assert.doesNotMatch(x.reports[0].visibleText,/99 cloud links|100 backlinks/);
 console.log('Visible acceptance fixture passed.');
}finally{await fs.rm(dir,{recursive:true,force:true});}
