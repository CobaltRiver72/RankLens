import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
// Reproduce Passenger's unavailable stdin without changing the parent's stream.
Object.defineProperty(process, 'stdin', {get() {throw Object.assign(new Error('open EEXIST'), {code:'EEXIST'});}});
net.Socket.prototype.connect = function() {throw new Error('The report browser must use a process pipe, not a network port.');};
const {reportPdf,stageChromium,runChrome,reportPdfStatus} = await import('../server/reportPdf.mjs');
const fixture=await fs.mkdtemp(path.join(os.tmpdir(),'report-engine-test-'));
try {
  const source=path.join(fixture,'source');await fs.mkdir(source);
  await fs.writeFile(path.join(source,'chromium'),'vendor binary');
  await fs.writeFile(path.join(source,'libEGL.so'),'vendor library');
  const cache=path.join(fixture,'cache');
  const executable=await stageChromium(path.join(source,'chromium'),cache);
  assert.equal(await fs.readFile(executable,'utf8'),'vendor binary');
  assert.equal((await fs.stat(executable)).mode&0o777,0o700);
  assert.equal(await fs.readFile(path.join(cache,'libEGL.so'),'utf8'),'vendor library');
  await stageChromium(path.join(source,'chromium'),cache);
  assert.equal(await fs.readFile(executable,'utf8'),'vendor binary','cache reuse preserves vendor binary');
  const start=Date.now();
  await assert.rejects(()=>runChrome(process.execPath,['-e','setTimeout(()=>{},10000)'],{stderrFile:path.join(fixture,'timeout.log'),timeoutMs:100}),/time limit/);
  assert.ok(Date.now()-start<2000,'a stuck child has a hard deadline');
} finally {await fs.rm(fixture,{recursive:true,force:true});}
const bytes = await reportPdf('<!doctype html><html><head><style>@page{size:Letter;margin:0}</style></head><body><h1>A saved report</h1></body></html>');
assert.equal(bytes.subarray(0,5).toString(), '%PDF-');
assert.ok(bytes.length > 1000);
const cliBytes=await reportPdf('<!doctype html><html><head><style>@page{size:Letter;margin:0}</style></head><body><h1>A saved report</h1></body></html>',{cli:true});
assert.equal(cliBytes.subarray(0,5).toString(), '%PDF-');
assert.equal(reportPdfStatus().busy,false);
assert.equal(reportPdfStatus().phase,'ready');
console.log('PDF export works with unavailable host stdin and no loopback connection.');
